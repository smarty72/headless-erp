-- Opdracht met begroting: de regels van de offerte komen op de opdracht, met begrote aantallen en wat er echt is geboekt.
--
--   * job_lines: de begrote regels (uit de offerte) van een opdracht. Uren en materiaal kunnen op zo'n regel worden geboekt.
--   * jobs.billing: factureren op basis van de offerte, of nacalculatie (de werkelijk geboekte uren en hoeveelheden).
--     De standaard staat in de instellingen (Facturatie) en wordt bij het aanmaken van de opdracht overgenomen.
--   * Start- en einddatum (jobs.starts_on / ends_on) bestonden al; de planning gebruikt ze.

-------------------------------------------------------------------------------
-- Begrote regels
-------------------------------------------------------------------------------

alter table public.jobs
  add column billing text not null default 'nacalculatie' check (billing in ('offerte', 'nacalculatie'));
-- Bestaande opdrachten met offerte werden altijd op basis van de offerte gefactureerd.
update public.jobs set billing = 'offerte' where quote_id is not null;

create table public.job_lines (
  id               uuid not null default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants on delete cascade,
  job_id           uuid not null,
  quote_line_id    uuid,
  item_id          uuid,
  kind             text not null check (kind in ('arbeid', 'materiaal', 'overig')),
  description      text not null,
  budget_quantity  numeric(12,3) not null check (budget_quantity >= 0),
  unit             text not null,
  unit_price       numeric(12,2) not null,
  vat_rate         numeric(4,2) not null check (vat_rate in (0, 9, 21)),
  position         int not null default 0,
  created_at       timestamptz not null default now(),
  primary key (tenant_id, id),
  foreign key (tenant_id, job_id) references public.jobs (tenant_id, id) on delete cascade,
  foreign key (tenant_id, item_id) references public.items (tenant_id, id)
);
create index job_lines_job_idx on public.job_lines (tenant_id, job_id, position);

alter table public.job_lines enable row level security;
create policy job_lines_select on public.job_lines for select to authenticated
  using (app.is_member(tenant_id));
create policy job_lines_insert on public.job_lines for insert to authenticated
  with check (app.can_write(tenant_id));
create policy job_lines_update on public.job_lines for update to authenticated
  using (app.can_write(tenant_id)) with check (app.can_write(tenant_id));
create policy job_lines_delete on public.job_lines for delete to authenticated
  using (app.can_write(tenant_id));
revoke truncate on public.job_lines from authenticated, anon;

-- Geboekte uren en materiaal kunnen bij een begrote regel horen.
alter table public.time_entries
  add column job_line_id uuid,
  add constraint time_entries_job_line_fkey foreign key (tenant_id, job_line_id)
    references public.job_lines (tenant_id, id) on delete set null (job_line_id);
alter table public.material_usages
  add column job_line_id uuid,
  add constraint material_usages_job_line_fkey foreign key (tenant_id, job_line_id)
    references public.job_lines (tenant_id, id) on delete set null (job_line_id);
create index time_entries_job_line_idx on public.time_entries (tenant_id, job_line_id) where job_line_id is not null;
create index material_usages_job_line_idx on public.material_usages (tenant_id, job_line_id) where job_line_id is not null;

-- Standaard factureerwijze van een bedrijf (Instellingen > Facturatie); zonder keuze: op basis van de offerte.
create function app.default_billing(p_tenant uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case when s.options ->> 'default_billing' = 'nacalculatie' then 'nacalculatie' else 'offerte' end
    from (select 1) x
    left join public.tenant_settings s on s.tenant_id = p_tenant and s.type = 'facturatie';
$$;
grant execute on function app.default_billing(uuid) to authenticated, service_role;

-- Zet de regels van een offerte (zonder opmerkingen) als begrote regels op een opdracht.
create function app.copy_quote_lines_to_job(p_tenant uuid, p_job uuid, p_quote uuid) returns void
language sql set search_path = '' as $$
  insert into public.job_lines (tenant_id, job_id, quote_line_id, item_id, kind, description, budget_quantity, unit, unit_price, vat_rate, position)
  select l.tenant_id, p_job, l.id, l.item_id,
         case when i.kind is not null then i.kind
              when lower(l.unit) in ('uur', 'uren', 'dag', 'dagen') then 'arbeid'
              else 'overig' end,
         l.description, l.quantity, l.unit, l.unit_price, l.vat_rate, l.position
    from public.quote_lines l
    left join public.items i on i.tenant_id = l.tenant_id and i.id = l.item_id
   where l.tenant_id = p_tenant and l.quote_id = p_quote and not l.is_note
   order by l.position, l.id;
$$;
grant execute on function app.copy_quote_lines_to_job(uuid, uuid, uuid) to authenticated, service_role;

-- Bestaande opdrachten met offerte krijgen hun begrote regels alsnog.
do $$
declare
  j record;
begin
  for j in
    select tenant_id, id, quote_id from public.jobs
     where quote_id is not null
       and not exists (select 1 from public.job_lines l where l.tenant_id = jobs.tenant_id and l.job_id = jobs.id)
  loop
    perform app.copy_quote_lines_to_job(j.tenant_id, j.id, j.quote_id);
  end loop;
end $$;

-------------------------------------------------------------------------------
-- Akkoord op een offerte: opdracht met begrote regels en de standaard factureerwijze
-------------------------------------------------------------------------------

create or replace function public.accept_quote(p_tenant uuid, p_quote uuid, p_title text default null,
                                               p_starts_on date default null)
returns public.jobs
language plpgsql set search_path = '' as $$
declare
  v_quote public.quotes;
  v_job   public.jobs;
begin
  select * into v_quote from public.quotes where tenant_id = p_tenant and id = p_quote for update;
  if not found then
    raise exception 'Offerte niet gevonden' using errcode = 'no_data_found';
  end if;
  if v_quote.status = 'concept' then
    v_quote := public.send_quote(p_tenant, p_quote);   -- mondeling akkoord: eerst een nummer
  elsif v_quote.status <> 'verzonden' then
    raise exception 'Offerte is al %', v_quote.status using errcode = 'check_violation';
  end if;

  update public.quotes set status = 'geaccepteerd' where tenant_id = p_tenant and id = p_quote;

  insert into public.jobs (tenant_id, customer_id, quote_id, title, site_address, starts_on, billing)
  select p_tenant, v_quote.customer_id, p_quote,
         coalesce(nullif(trim(p_title), ''), v_quote.title, 'Offerte ' || v_quote.number),
         c.address, p_starts_on, app.default_billing(p_tenant)
    from public.customers c
   where c.tenant_id = p_tenant and c.id = v_quote.customer_id
  returning * into v_job;

  perform app.copy_quote_lines_to_job(p_tenant, v_job.id, p_quote);

  perform app.log_event(p_tenant, 'quote', p_quote, 'quote.accepted',
                        jsonb_build_object('number', v_quote.number, 'job_id', v_job.id));
  return v_job;
end;
$$;

create or replace function public.portal_accept_quote(p_token_hash text, p_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_link  public.portal_links := app.portal_link(p_token_hash);
  v_quote public.quotes;
  v_job   public.jobs;
  v_name  text := nullif(btrim(p_name), '');
begin
  if v_name is null then
    raise exception 'Vul je naam in om akkoord te geven' using errcode = 'check_violation';
  end if;

  select * into v_quote from public.quotes where tenant_id = v_link.tenant_id and id = v_link.quote_id for update;
  if v_quote.status = 'geaccepteerd' then
    return jsonb_build_object('status', 'geaccepteerd');                    -- dubbel klikken is geen fout
  end if;
  if v_quote.status <> 'verzonden' then
    raise exception 'Deze offerte kan niet meer worden geaccepteerd' using errcode = 'check_violation';
  end if;
  if v_quote.valid_until is not null and v_quote.valid_until < current_date then
    raise exception 'Deze offerte is verlopen. Neem contact op met het bedrijf.' using errcode = 'check_violation';
  end if;

  update public.quotes set status = 'geaccepteerd' where tenant_id = v_quote.tenant_id and id = v_quote.id;
  insert into public.jobs (tenant_id, customer_id, quote_id, title, site_address, billing)
  select v_quote.tenant_id, v_quote.customer_id, v_quote.id,
         coalesce(v_quote.title, 'Offerte ' || v_quote.number), c.address, app.default_billing(v_quote.tenant_id)
    from public.customers c where c.tenant_id = v_quote.tenant_id and c.id = v_quote.customer_id
  returning * into v_job;

  perform app.copy_quote_lines_to_job(v_quote.tenant_id, v_job.id, v_quote.id);

  insert into public.events (tenant_id, actor_user_id, entity, entity_id, type, payload)
  values (v_quote.tenant_id, null, 'quote', v_quote.id, 'quote.accepted',
          jsonb_build_object('number', v_quote.number, 'job_id', v_job.id, 'via', 'portal', 'accepted_by', v_name));
  return jsonb_build_object('status', 'geaccepteerd');
end;
$$;

-------------------------------------------------------------------------------
-- Timer starten op een begrote regel
-------------------------------------------------------------------------------

drop function public.start_timer(uuid, uuid, text);

-- Start een timer op een opdracht, eventueel op een begrote arbeidsregel. Een lopende timer stopt eerst.
-- Uren zijn factureerbaar bij nacalculatie; bij factureren op basis van de offerte zitten ze al in de offerte.
create function public.start_timer(p_tenant uuid, p_job uuid, p_note text default null, p_job_line uuid default null)
returns public.time_entries
language plpgsql set search_path = '' as $$
declare
  v_job   public.jobs;
  v_line  public.job_lines;
  v_entry public.time_entries;
begin
  select * into v_job from public.jobs where tenant_id = p_tenant and id = p_job;
  if not found then
    raise exception 'Opdracht niet gevonden' using errcode = 'no_data_found';
  end if;
  if v_job.status in ('gefactureerd', 'geannuleerd') then
    raise exception 'Deze opdracht is al afgesloten' using errcode = 'check_violation';
  end if;
  if p_job_line is not null then
    select * into v_line from public.job_lines where tenant_id = p_tenant and job_id = p_job and id = p_job_line;
    if not found then
      raise exception 'Regel niet gevonden op deze opdracht' using errcode = 'no_data_found';
    end if;
    if v_line.kind <> 'arbeid' then
      raise exception 'Alleen op een arbeidsregel kun je uren starten' using errcode = 'check_violation';
    end if;
  end if;

  if exists (select 1 from public.time_entries
              where tenant_id = p_tenant and user_id = (select auth.uid()) and hours is null) then
    perform public.stop_timer(p_tenant);
  end if;

  insert into public.time_entries (tenant_id, job_id, item_id, job_line_id, started_at, billable, note, source)
  values (p_tenant, p_job, coalesce(v_line.item_id, app.default_labour_item(p_tenant)), p_job_line, now(),
          v_job.billing = 'nacalculatie', p_note, 'app')
  returning * into v_entry;

  if v_job.status = 'gepland' then
    update public.jobs set status = 'bezig' where tenant_id = p_tenant and id = p_job;
  end if;
  return v_entry;
end;
$$;

revoke execute on function public.start_timer(uuid, uuid, text, uuid) from public, anon;
grant execute on function public.start_timer(uuid, uuid, text, uuid) to authenticated, service_role;

-------------------------------------------------------------------------------
-- Factuur uit een opdracht: offerte of nacalculatie
-------------------------------------------------------------------------------

-- Conceptfactuur uit een opdracht: op basis van de offerte of per begrote regel de werkelijke aantallen (nacalculatie),
-- plus los geboekte factureerbare uren en materiaal. Bestaat er al een concept, dan komt dat terug.
create or replace function public.create_invoice_from_job(p_tenant uuid, p_job uuid)
returns public.invoices
language plpgsql set search_path = '' as $$
declare
  v_job     public.jobs;
  v_invoice public.invoices;
  v_pos     int := 0;
  v_line    uuid;
  v_default uuid := app.default_labour_item(p_tenant);
  r         record;
  v_qty     numeric;
begin
  select * into v_job from public.jobs where tenant_id = p_tenant and id = p_job for update;
  if not found then
    raise exception 'Opdracht niet gevonden' using errcode = 'no_data_found';
  end if;

  select * into v_invoice from public.invoices
   where tenant_id = p_tenant and job_id = p_job and status = 'concept';
  if found then
    return v_invoice;
  end if;

  insert into public.invoices (tenant_id, customer_id, job_id)
  values (p_tenant, v_job.customer_id, p_job)
  returning * into v_invoice;

  -- 1. Op basis van de offerte: de regels van de geaccepteerde offerte.
  if v_job.billing = 'offerte' then
    for r in
      select l.description, l.quantity, l.unit, l.unit_price, l.vat_rate
        from public.quote_lines l join public.quotes q on q.tenant_id = l.tenant_id and q.id = l.quote_id
       where l.tenant_id = p_tenant and l.quote_id = v_job.quote_id and q.status = 'geaccepteerd' and not l.is_note
       order by l.position, l.id
    loop
      v_pos := v_pos + 1;
      insert into public.invoice_lines (tenant_id, invoice_id, description, quantity, unit, unit_price, vat_rate, position)
      values (p_tenant, v_invoice.id, r.description, r.quantity, r.unit, r.unit_price, r.vat_rate, v_pos);
    end loop;
  else
    -- 1. Nacalculatie: per begrote regel wat er werkelijk is geboekt, tegen de prijs uit de offerte.
    for r in
      select jl.id as job_line_id, jl.kind, jl.description, jl.unit, jl.unit_price, jl.vat_rate,
             coalesce((select sum(t.hours) from public.time_entries t
                        where t.tenant_id = jl.tenant_id and t.job_line_id = jl.id and t.billable
                          and t.hours is not null and t.invoice_line_id is null), 0) as hrs,
             coalesce((select sum(m.quantity) from public.material_usages m
                        where m.tenant_id = jl.tenant_id and m.job_line_id = jl.id and m.billable
                          and m.invoice_line_id is null), 0) as qty
        from public.job_lines jl
       where jl.tenant_id = p_tenant and jl.job_id = p_job
       order by jl.position, jl.id
    loop
      v_qty := case when r.kind = 'arbeid' then r.hrs else r.qty end;
      continue when v_qty <= 0;
      v_pos := v_pos + 1;
      insert into public.invoice_lines (tenant_id, invoice_id, description, quantity, unit, unit_price, vat_rate, position)
      values (p_tenant, v_invoice.id, r.description, v_qty, r.unit, r.unit_price, r.vat_rate, v_pos)
      returning id into v_line;
      update public.time_entries set invoice_line_id = v_line
       where tenant_id = p_tenant and job_line_id = r.job_line_id and billable and hours is not null and invoice_line_id is null;
      update public.material_usages set invoice_line_id = v_line
       where tenant_id = p_tenant and job_line_id = r.job_line_id and billable and invoice_line_id is null;
    end loop;
  end if;

  -- 2. Factureerbare uren, per tarief samengevoegd.
  for r in
    select i.id as item_id, i.name, i.sale_price, i.vat_rate, sum(t.hours) as hours
      from public.time_entries t
      join public.items i on i.tenant_id = t.tenant_id and i.id = coalesce(t.item_id, v_default)
     where t.tenant_id = p_tenant and t.job_id = p_job and t.billable
       and t.hours is not null and t.invoice_line_id is null and t.job_line_id is null
     group by i.id, i.name, i.sale_price, i.vat_rate
     order by i.name
  loop
    v_pos := v_pos + 1;
    insert into public.invoice_lines (tenant_id, invoice_id, description, quantity, unit, unit_price, vat_rate, position)
    values (p_tenant, v_invoice.id, r.name, r.hours, 'uur', r.sale_price, r.vat_rate, v_pos)
    returning id into v_line;
    update public.time_entries set invoice_line_id = v_line
     where tenant_id = p_tenant and job_id = p_job and billable and hours is not null
       and invoice_line_id is null and job_line_id is null and coalesce(item_id, v_default) = r.item_id;
  end loop;

  if exists (select 1 from public.time_entries
              where tenant_id = p_tenant and job_id = p_job and billable
                and hours is not null and invoice_line_id is null and job_line_id is null) then
    raise exception 'Leg eerst een uurtarief vast bij Artikelen' using errcode = 'check_violation';
  end if;

  -- 3. Factureerbaar materiaal.
  for r in
    select m.id, m.description, m.quantity, m.unit,
           coalesce(m.unit_price, i.sale_price, 0) as unit_price, coalesce(i.vat_rate, 21) as vat_rate
      from public.material_usages m
      left join public.items i on i.tenant_id = m.tenant_id and i.id = m.item_id
     where m.tenant_id = p_tenant and m.job_id = p_job and m.billable and m.invoice_line_id is null and m.job_line_id is null
     order by m.created_at
  loop
    v_pos := v_pos + 1;
    insert into public.invoice_lines (tenant_id, invoice_id, description, quantity, unit, unit_price, vat_rate, position)
    values (p_tenant, v_invoice.id, r.description, r.quantity, r.unit, r.unit_price, r.vat_rate, v_pos)
    returning id into v_line;
    update public.material_usages set invoice_line_id = v_line where tenant_id = p_tenant and id = r.id;
  end loop;

  if v_pos = 0 then
    raise exception 'Er is nog niets te factureren op deze opdracht' using errcode = 'check_violation';
  end if;

  perform app.log_event(p_tenant, 'invoice', v_invoice.id, 'invoice.created', jsonb_build_object('job_id', p_job));
  return v_invoice;
end;
$$;

-------------------------------------------------------------------------------
-- Instelling: standaard factureerwijze
-------------------------------------------------------------------------------

drop function public.save_invoicing_settings(uuid, boolean, boolean, text);

-- Facturatie opslaan. p_api_key null of leeg laat de bestaande sleutel staan; p_default_billing null laat de keuze staan.
create function public.save_invoicing_settings(p_tenant uuid, p_invoicing boolean, p_mollie_enabled boolean,
                                               p_api_key text default null, p_default_billing text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_key     text := nullif(btrim(p_api_key), '');
  v_hint    text;
  v_billing text;
begin
  if not app.is_admin(p_tenant) then
    raise exception 'Alleen een eigenaar of beheerder mag facturatie instellen' using errcode = 'insufficient_privilege';
  end if;
  if p_default_billing is not null and p_default_billing not in ('offerte', 'nacalculatie') then
    raise exception 'Kies factureren op basis van de offerte of nacalculatie' using errcode = 'check_violation';
  end if;
  if v_key is not null then
    if v_key !~ '^(test|live)_[A-Za-z0-9]{8,}$' then
      raise exception 'Een Mollie API-sleutel begint met test_ of live_' using errcode = 'check_violation';
    end if;
    insert into public.tenant_secrets (tenant_id, name, value) values (p_tenant, 'mollie_api_key', v_key)
      on conflict (tenant_id, name) do update set value = excluded.value, updated_at = now();
  end if;

  select case when value is null then null else left(value, 5) || '…' || right(value, 4) end
    into v_hint from public.tenant_secrets where tenant_id = p_tenant and name = 'mollie_api_key';
  if p_mollie_enabled and v_hint is null then
    raise exception 'Vul een Mollie API-sleutel in om Mollie aan te zetten' using errcode = 'check_violation';
  end if;
  v_billing := coalesce(p_default_billing, app.default_billing(p_tenant));

  insert into public.tenant_settings (tenant_id, type, options)
    values (p_tenant, 'facturatie',
      jsonb_build_object('invoicing', p_invoicing, 'mollie_enabled', p_mollie_enabled, 'mollie_key_hint', v_hint,
                         'default_billing', v_billing))
    on conflict (tenant_id, type) do update set options = excluded.options;
  return jsonb_build_object('invoicing', p_invoicing, 'mollie_enabled', p_mollie_enabled, 'mollie_key_hint', v_hint,
                            'default_billing', v_billing);
end $$;

revoke execute on function public.save_invoicing_settings(uuid, boolean, boolean, text, text) from public, anon;
grant execute on function public.save_invoicing_settings(uuid, boolean, boolean, text, text) to authenticated;
