-- Klantportaal: de ontvanger bekijkt en accepteert een offerte via een persoonlijke link, zonder account.
--
--   * Authenticatie: een willekeurig token van 256 bit in de link. In de database staat alleen de sha256-hash,
--     dus een gelekte database geeft geen werkende links. Een link verloopt, kan worden ingetrokken en
--     houdt bij wanneer hij is bekeken.
--   * De portaalfuncties zijn security definer en voor anon aanroepbaar; de tabel zelf is dat niet.
--     Wie het token kent, ziet precies een offerte. Het token is ook de sleutel voor straks een chat per offerte.
--   * Akkoord legt de naam van de ondertekenaar vast in het logboek (events) en maakt, net als accept_quote,
--     meteen de opdracht aan.

create table public.portal_links (
  id               uuid not null default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants on delete cascade,
  quote_id         uuid not null,
  token_hash       text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at       timestamptz not null,
  revoked_at       timestamptz,
  first_viewed_at  timestamptz,
  last_viewed_at   timestamptz,
  view_count       int not null default 0,
  created_by       uuid default auth.uid(),
  created_at       timestamptz not null default now(),
  primary key (tenant_id, id),
  foreign key (tenant_id, quote_id) references public.quotes (tenant_id, id) on delete cascade
);
create index portal_links_quote_idx on public.portal_links (tenant_id, quote_id, created_at desc);

alter table public.portal_links enable row level security;
create policy portal_links_select on public.portal_links for select to authenticated
  using (app.is_member(tenant_id));
create policy portal_links_insert on public.portal_links for insert to authenticated
  with check (app.can_write(tenant_id));
create policy portal_links_update on public.portal_links for update to authenticated
  using (app.can_write(tenant_id)) with check (app.can_write(tenant_id));
revoke delete, truncate on public.portal_links from authenticated;
revoke all on public.portal_links from anon;

-- Zoekt de actieve link bij een token-hash; onbekend, ingetrokken of verlopen is hetzelfde antwoord (niet gevonden).
create function app.portal_link(p_token_hash text) returns public.portal_links
language plpgsql security definer set search_path = '' as $$
declare
  v_link public.portal_links;
begin
  select * into v_link from public.portal_links
   where token_hash = p_token_hash and revoked_at is null and expires_at > now();
  if not found then
    raise exception 'Deze link is niet (meer) geldig' using errcode = 'no_data_found';
  end if;
  return v_link;
end;
$$;
revoke execute on function app.portal_link(text) from public, anon, authenticated;

-- De offerte zoals de ontvanger hem ziet. Een concept (wordt aangepast) toont geen inhoud.
create function public.portal_quote(p_token_hash text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_link  public.portal_links := app.portal_link(p_token_hash);
  v_quote public.quotes;
  v_open  boolean;
begin
  update public.portal_links set
    view_count = view_count + 1,
    first_viewed_at = coalesce(first_viewed_at, now()),
    last_viewed_at = now()
   where tenant_id = v_link.tenant_id and id = v_link.id;

  select * into v_quote from public.quotes where tenant_id = v_link.tenant_id and id = v_link.quote_id;
  if v_quote.status = 'concept' then
    return jsonb_build_object('status', 'concept');
  end if;
  v_open := v_quote.status = 'verzonden' and (v_quote.valid_until is null or v_quote.valid_until >= current_date);

  return jsonb_build_object(
    'status', v_quote.status,
    'can_accept', v_open,
    'expired', v_quote.status = 'verzonden' and not v_open,
    'quote', jsonb_build_object('number', v_quote.number, 'title', v_quote.title, 'notes', v_quote.notes, 'valid_until', v_quote.valid_until),
    'lines', coalesce((
      select jsonb_agg(jsonb_build_object('description', l.description, 'quantity', l.quantity, 'unit', l.unit,
                                          'unit_price', l.unit_price, 'vat_rate', l.vat_rate, 'is_note', l.is_note)
                       order by l.position, l.id)
        from public.quote_lines l where l.tenant_id = v_quote.tenant_id and l.quote_id = v_quote.id), '[]'),
    'tenant', (select jsonb_build_object('name', t.name, 'address', t.address, 'phone', t.phone, 'email', t.email,
                                         'kvk_number', t.kvk_number, 'vat_number', t.vat_number, 'iban', t.iban,
                                         'logo_path', t.logo_path)
                 from public.tenants t where t.id = v_quote.tenant_id),
    'customer', (select jsonb_build_object('name', c.name, 'address', c.address, 'vat_number', c.vat_number)
                   from public.customers c where c.tenant_id = v_quote.tenant_id and c.id = v_quote.customer_id)
  );
end;
$$;

-- Akkoord van de ontvanger: zelfde gevolg als accept_quote (offerte geaccepteerd, opdracht aangemaakt),
-- plus de naam van wie akkoord gaf. accept_quote zelf kan hier niet worden gebruikt: dat vereist een ingelogde gebruiker.
create function public.portal_accept_quote(p_token_hash text, p_name text) returns jsonb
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
  insert into public.jobs (tenant_id, customer_id, quote_id, title, site_address)
  select v_quote.tenant_id, v_quote.customer_id, v_quote.id,
         coalesce(v_quote.title, 'Offerte ' || v_quote.number), c.address
    from public.customers c where c.tenant_id = v_quote.tenant_id and c.id = v_quote.customer_id
  returning * into v_job;

  insert into public.events (tenant_id, actor_user_id, entity, entity_id, type, payload)
  values (v_quote.tenant_id, null, 'quote', v_quote.id, 'quote.accepted',
          jsonb_build_object('number', v_quote.number, 'job_id', v_job.id, 'via', 'portal', 'accepted_by', v_name));
  return jsonb_build_object('status', 'geaccepteerd');
end;
$$;

revoke execute on function public.portal_quote(text), public.portal_accept_quote(text, text) from public;
grant execute on function public.portal_quote(text), public.portal_accept_quote(text, text) to anon, authenticated, service_role;
