-- A confirmed quote is the order. Projects and project tasks exist only for labor orders.
-- Legacy views keep old API paths usable during the transition.

begin;

alter table public.jobs rename to projects;
alter table public.job_lines rename to project_tasks;
alter table public.project_tasks add column done boolean not null default false;

-- Material usage belongs to an order line directly; material order lines are not project tasks.
alter table public.material_usages add column order_line_id uuid;
alter table public.material_usages
  add constraint material_usages_order_line_fkey foreign key (tenant_id, order_line_id)
    references public.quote_lines (tenant_id, id) on delete set null (order_line_id);
update public.material_usages m
   set order_line_id = pt.quote_line_id
  from public.project_tasks pt
 where pt.tenant_id = m.tenant_id and pt.id = m.job_line_id and pt.quote_line_id is not null;
update public.material_usages set job_line_id = null where order_line_id is not null;
delete from public.project_tasks where kind <> 'arbeid';
create index material_usages_order_line_idx on public.material_usages (tenant_id, order_line_id)
  where order_line_id is not null;

-- Every invoice records the confirmed order it came from. Existing project invoices are backfilled.
alter table public.invoices add column order_id uuid;
alter table public.invoices
  add constraint invoices_order_fkey foreign key (tenant_id, order_id)
    references public.quotes (tenant_id, id);
update public.invoices i
   set order_id = p.quote_id
  from public.projects p
 where p.tenant_id = i.tenant_id and p.id = i.job_id and p.quote_id is not null;
create index invoices_order_idx on public.invoices (tenant_id, order_id) where order_id is not null;

create function app.require_invoice_order() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_customer uuid;
begin
  if new.order_id is null and new.job_id is not null then
    select quote_id into new.order_id from public.projects
     where tenant_id = new.tenant_id and id = new.job_id;
  end if;
  if new.order_id is null then
    raise exception 'Een factuur vereist een bevestigde order' using errcode = 'check_violation';
  end if;
  select customer_id into v_customer from public.quotes
   where tenant_id = new.tenant_id and id = new.order_id and status = 'geaccepteerd';
  if not found then
    raise exception 'Factureren kan alleen vanuit een bevestigde order' using errcode = 'check_violation';
  end if;
  if new.customer_id is distinct from v_customer then
    raise exception 'De factuurklant moet overeenkomen met de orderklant' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger invoices_require_order before insert or update of order_id, customer_id on public.invoices
  for each row execute function app.require_invoice_order();

create view public.jobs with (security_invoker = true) as
  select id, tenant_id, customer_id, quote_id, title, site_address, status, starts_on, ends_on,
         attributes, created_at, updated_at, billing
    from public.projects;
create view public.job_lines with (security_invoker = true) as
  select id, tenant_id, job_id, quote_line_id, item_id, kind, description, budget_quantity,
      unit, unit_price, vat_rate, position, created_at, done
    from public.project_tasks;
grant select, insert, update, delete on public.jobs, public.job_lines to authenticated, service_role;

-- One project task is created for each labor order line; material and note lines are excluded.
create or replace function app.copy_quote_lines_to_job(p_tenant uuid, p_job uuid, p_quote uuid) returns void
language sql set search_path = '' as $$
  insert into public.project_tasks (tenant_id, job_id, quote_line_id, item_id, kind, description, budget_quantity, unit, unit_price, vat_rate, position)
  select l.tenant_id, p_job, l.id, l.item_id, 'arbeid', l.description, l.quantity, l.unit, l.unit_price, l.vat_rate, l.position
    from public.quote_lines l
    left join public.items i on i.tenant_id = l.tenant_id and i.id = l.item_id
   where l.tenant_id = p_tenant and l.quote_id = p_quote and not l.is_note
     and (i.kind = 'arbeid' or (i.kind is null and lower(l.unit) in ('uur', 'uren', 'dag', 'dagen')))
   order by l.position, l.id;
$$;

-- Akkoord maakt alleen een project als de order minstens een arbeidsregel bevat.
drop function public.accept_quote(uuid, uuid, text, date);
create function public.accept_quote(p_tenant uuid, p_quote uuid, p_title text default null,
                                    p_starts_on date default null)
returns jsonb
language plpgsql set search_path = '' as $$
declare
  v_quote   public.quotes;
  v_project public.projects;
begin
  select * into v_quote from public.quotes where tenant_id = p_tenant and id = p_quote for update;
  if not found then
    raise exception 'Order niet gevonden' using errcode = 'no_data_found';
  end if;
  if v_quote.status = 'concept' then
    v_quote := public.send_quote(p_tenant, p_quote);
  elsif v_quote.status <> 'verzonden' then
    raise exception 'Order is al %', v_quote.status using errcode = 'check_violation';
  end if;

  update public.quotes set status = 'geaccepteerd' where tenant_id = p_tenant and id = p_quote;
  if exists (
    select 1
      from public.quote_lines l
      left join public.items i on i.tenant_id = l.tenant_id and i.id = l.item_id
     where l.tenant_id = p_tenant and l.quote_id = p_quote and not l.is_note
       and (i.kind = 'arbeid' or (i.kind is null and lower(l.unit) in ('uur', 'uren', 'dag', 'dagen')))
  ) then
    insert into public.projects (tenant_id, customer_id, quote_id, title, site_address, starts_on, billing)
    select p_tenant, v_quote.customer_id, p_quote,
           coalesce(nullif(trim(p_title), ''), v_quote.title, 'Order ' || v_quote.number),
           c.address, p_starts_on, app.default_billing(p_tenant)
      from public.customers c
     where c.tenant_id = p_tenant and c.id = v_quote.customer_id
    returning * into v_project;

    perform app.copy_quote_lines_to_job(p_tenant, v_project.id, p_quote);
    perform app.log_event(p_tenant, 'project', v_project.id, 'project.created',
                          jsonb_build_object('order_id', p_quote, 'number', v_quote.number));
  end if;

  perform app.log_event(p_tenant, 'quote', p_quote, 'quote.accepted',
                        jsonb_build_object('number', v_quote.number, 'project_id', v_project.id));
  return jsonb_build_object('project_id', v_project.id);
end;
$$;
revoke execute on function public.accept_quote(uuid, uuid, text, date) from public, anon;
grant execute on function public.accept_quote(uuid, uuid, text, date) to authenticated, service_role;

-- Portaalakkoord volgt dezelfde regel: alleen arbeidsorders krijgen een project.
create or replace function public.portal_accept_quote(p_token_hash text, p_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_link    public.portal_links := app.portal_link(p_token_hash);
  v_quote   public.quotes;
  v_project public.projects;
  v_name    text := nullif(btrim(p_name), '');
begin
  if v_name is null then
    raise exception 'Vul je naam in om akkoord te geven' using errcode = 'check_violation';
  end if;

  select * into v_quote from public.quotes where tenant_id = v_link.tenant_id and id = v_link.quote_id for update;
  if v_quote.status = 'geaccepteerd' then
    select * into v_project from public.projects where tenant_id = v_quote.tenant_id and quote_id = v_quote.id;
    return jsonb_build_object('status', 'geaccepteerd', 'project_id', v_project.id);
  end if;
  if v_quote.status <> 'verzonden' then
    raise exception 'Deze order kan niet meer worden geaccepteerd' using errcode = 'check_violation';
  end if;
  if v_quote.valid_until is not null and v_quote.valid_until < current_date then
    raise exception 'Deze order is verlopen. Neem contact op met het bedrijf.' using errcode = 'check_violation';
  end if;

  update public.quotes set status = 'geaccepteerd' where tenant_id = v_quote.tenant_id and id = v_quote.id;
  if exists (
    select 1
      from public.quote_lines l
      left join public.items i on i.tenant_id = l.tenant_id and i.id = l.item_id
     where l.tenant_id = v_quote.tenant_id and l.quote_id = v_quote.id and not l.is_note
       and (i.kind = 'arbeid' or (i.kind is null and lower(l.unit) in ('uur', 'uren', 'dag', 'dagen')))
  ) then
    insert into public.projects (tenant_id, customer_id, quote_id, title, site_address, billing)
    select v_quote.tenant_id, v_quote.customer_id, v_quote.id,
           coalesce(v_quote.title, 'Order ' || v_quote.number), c.address, app.default_billing(v_quote.tenant_id)
      from public.customers c where c.tenant_id = v_quote.tenant_id and c.id = v_quote.customer_id
    returning * into v_project;
    perform app.copy_quote_lines_to_job(v_quote.tenant_id, v_project.id, v_quote.id);
    perform app.log_event(v_quote.tenant_id, 'project', v_project.id, 'project.created',
                          jsonb_build_object('order_id', v_quote.id, 'number', v_quote.number));
  end if;

  insert into public.events (tenant_id, actor_user_id, entity, entity_id, type, payload)
  values (v_quote.tenant_id, null, 'quote', v_quote.id, 'quote.accepted',
          jsonb_build_object('number', v_quote.number, 'project_id', v_project.id, 'via', 'portal', 'accepted_by', v_name));
  return jsonb_build_object('status', 'geaccepteerd', 'project_id', v_project.id);
end;
$$;

-- Een factuur hoort altijd bij de geaccepteerde order; een project is optioneel.
create function public.create_invoice_from_order(p_tenant uuid, p_order uuid)
returns public.invoices
language plpgsql set search_path = '' as $$
declare
  v_order public.quotes;
  v_project public.projects;
  v_invoice public.invoices;
  v_has_project boolean := false;
  v_billing text := 'offerte';
  v_pos int := 0;
  v_line uuid;
  v_default uuid := app.default_labour_item(p_tenant);
  r record;
  v_qty numeric;
begin
  select * into v_order from public.quotes where tenant_id = p_tenant and id = p_order for update;
  if not found then
    raise exception 'Order niet gevonden' using errcode = 'no_data_found';
  end if;
  if v_order.status <> 'geaccepteerd' then
    raise exception 'Alleen een bevestigde order kan worden gefactureerd' using errcode = 'check_violation';
  end if;

  select * into v_project from public.projects where tenant_id = p_tenant and quote_id = p_order for update;
  v_has_project := found;
  if v_has_project then v_billing := v_project.billing; end if;

  select * into v_invoice from public.invoices
   where tenant_id = p_tenant and order_id = p_order and status = 'concept';
  if found then return v_invoice; end if;

  insert into public.invoices (tenant_id, customer_id, job_id, order_id)
  values (p_tenant, v_order.customer_id, case when v_has_project then v_project.id else null end, p_order)
  returning * into v_invoice;

  for r in
    select l.id as order_line_id, l.description, l.quantity, l.unit, l.unit_price, l.vat_rate,
           (i.kind = 'arbeid' or (i.kind is null and lower(l.unit) in ('uur', 'uren', 'dag', 'dagen'))) as is_labor,
           (select coalesce(sum(t.hours), 0)
              from public.project_tasks pt
              join public.time_entries t on t.tenant_id = pt.tenant_id and t.job_line_id = pt.id
             where pt.tenant_id = l.tenant_id and pt.job_id = v_project.id and pt.quote_line_id = l.id
               and t.billable and t.hours is not null and t.invoice_line_id is null) as actual_hours,
           (select coalesce(sum(m.quantity), 0)
              from public.material_usages m
             where m.tenant_id = l.tenant_id and m.job_id = v_project.id and m.order_line_id = l.id
               and m.billable and m.invoice_line_id is null) as actual_material,
           (select string_agg(distinct t.note, E'\n' order by t.note)
              from public.project_tasks pt
              join public.time_entries t on t.tenant_id = pt.tenant_id and t.job_line_id = pt.id
             where pt.tenant_id = l.tenant_id and pt.job_id = v_project.id and pt.quote_line_id = l.id
               and nullif(btrim(t.note), '') is not null) as work_notes
      from public.quote_lines l
      left join public.items i on i.tenant_id = l.tenant_id and i.id = l.item_id
     where l.tenant_id = p_tenant and l.quote_id = p_order and not l.is_note
     order by l.position, l.id
  loop
    v_qty := case
      when v_billing = 'offerte' or not v_has_project then r.quantity
      when r.is_labor then r.actual_hours
      else r.actual_material
    end;
    continue when v_qty <= 0 and v_billing = 'nacalculatie' and v_has_project;
    v_pos := v_pos + 1;
    insert into public.invoice_lines (tenant_id, invoice_id, description, quantity, unit, unit_price, vat_rate, position)
    values (p_tenant, v_invoice.id, r.description || coalesce(E'\n' || r.work_notes, ''),
            v_qty, r.unit, r.unit_price, r.vat_rate, v_pos)
    returning id into v_line;

    if v_has_project and v_billing = 'nacalculatie' then
      if r.is_labor then
        update public.time_entries t set invoice_line_id = v_line
          from public.project_tasks pt
         where pt.tenant_id = p_tenant and pt.job_id = v_project.id and pt.quote_line_id = r.order_line_id
           and t.tenant_id = pt.tenant_id and t.job_line_id = pt.id and t.billable
           and t.hours is not null and t.invoice_line_id is null;
      else
        update public.material_usages set invoice_line_id = v_line
         where tenant_id = p_tenant and job_id = v_project.id and order_line_id = r.order_line_id
           and billable and invoice_line_id is null;
      end if;
    end if;
  end loop;

  -- Los geboekt meerwerk (zonder taak of orderregel) wordt bij elke factureerwijze meegenomen.
  if v_has_project then
    for r in
      select i.id as item_id, i.name, i.sale_price, i.vat_rate, sum(t.hours) as hours,
             string_agg(distinct t.note, E'\n' order by t.note) as work_notes
        from public.time_entries t
        join public.items i on i.tenant_id = t.tenant_id and i.id = coalesce(t.item_id, v_default)
       where t.tenant_id = p_tenant and t.job_id = v_project.id and t.billable
         and t.hours is not null and t.invoice_line_id is null and t.job_line_id is null
       group by i.id, i.name, i.sale_price, i.vat_rate order by i.name
    loop
      v_pos := v_pos + 1;
      insert into public.invoice_lines (tenant_id, invoice_id, description, quantity, unit, unit_price, vat_rate, position)
      values (p_tenant, v_invoice.id, r.name || coalesce(E'\n' || r.work_notes, ''), r.hours, 'uur', r.sale_price, r.vat_rate, v_pos)
      returning id into v_line;
      update public.time_entries set invoice_line_id = v_line
       where tenant_id = p_tenant and job_id = v_project.id and billable and hours is not null
         and invoice_line_id is null and job_line_id is null and coalesce(item_id, v_default) = r.item_id;
    end loop;

    for r in
      select m.id, m.description, m.quantity, m.unit,
             coalesce(m.unit_price, i.sale_price, 0) as unit_price, coalesce(i.vat_rate, 21) as vat_rate
        from public.material_usages m
        left join public.items i on i.tenant_id = m.tenant_id and i.id = m.item_id
       where m.tenant_id = p_tenant and m.job_id = v_project.id and m.billable
         and m.invoice_line_id is null and m.job_line_id is null and m.order_line_id is null
       order by m.created_at
    loop
      v_pos := v_pos + 1;
      insert into public.invoice_lines (tenant_id, invoice_id, description, quantity, unit, unit_price, vat_rate, position)
      values (p_tenant, v_invoice.id, r.description, r.quantity, r.unit, r.unit_price, r.vat_rate, v_pos)
      returning id into v_line;
      update public.material_usages set invoice_line_id = v_line where tenant_id = p_tenant and id = r.id;
    end loop;
  end if;

  if v_pos = 0 then
    raise exception 'Er is nog niets te factureren op deze order' using errcode = 'check_violation';
  end if;
  perform app.log_event(p_tenant, 'invoice', v_invoice.id, 'invoice.created',
                        jsonb_build_object('order_id', p_order, 'project_id', case when v_has_project then v_project.id else null end));
  return v_invoice;
end;
$$;
revoke execute on function public.create_invoice_from_order(uuid, uuid) from public, anon;
grant execute on function public.create_invoice_from_order(uuid, uuid) to authenticated, service_role;

create or replace function public.create_invoice_from_job(p_tenant uuid, p_job uuid)
returns public.invoices
language plpgsql set search_path = '' as $$
declare
  v_order uuid;
begin
  select quote_id into v_order from public.projects where tenant_id = p_tenant and id = p_job;
  if not found or v_order is null then
    raise exception 'Een factuur vereist een bevestigde order' using errcode = 'check_violation';
  end if;
  return public.create_invoice_from_order(p_tenant, v_order);
end;
$$;

commit;
