-- Leveranciers en inkoop: leverancier -> inkooporder -> ontvangst -> voorraad.
--
--   * Leveranciers zijn een eigen relatie; een artikel heeft een voorkeursleverancier.
--   * Een inkooporder is een concept tot je hem bestelt; dan krijgt hij een doorlopend
--     nummer en liggen leverancier en regels vast.
--   * Ontvangen kan in delen. Elke ontvangst is een onveranderlijke regel (purchase_receipts)
--     en boekt voor artikelen met voorraad automatisch een voorraadmutatie 'inkoop' met de
--     echte inkoopprijs. De laatst betaalde inkoopprijs komt op het artikel.
--   * Status en ontvangen aantallen veranderen alleen via de functies hieronder.

-------------------------------------------------------------------------------
-- Leveranciers
-------------------------------------------------------------------------------

create table public.suppliers (
  id              uuid not null default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants on delete cascade,
  name            text not null,
  contact_name    text,
  email           text,
  phone           text,
  address         jsonb,
  vat_number      text,
  customer_number text,                                        -- ons klantnummer bij deze leverancier
  payment_days    int check (payment_days >= 0),
  notes           text,
  archived_at     timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  primary key (tenant_id, id)
);
create unique index suppliers_name_unique on public.suppliers (tenant_id, lower(name)) where archived_at is null;

alter table public.items
  add column supplier_id  uuid,                                -- voorkeursleverancier
  add column supplier_sku text,                                -- artikelcode bij die leverancier
  add constraint items_supplier_fkey foreign key (tenant_id, supplier_id) references public.suppliers (tenant_id, id);
create index items_supplier_idx on public.items (tenant_id, supplier_id) where supplier_id is not null;

-------------------------------------------------------------------------------
-- Inkooporders
-------------------------------------------------------------------------------

create table public.purchase_orders (
  id           uuid not null default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants on delete cascade,
  supplier_id  uuid not null,
  number       text,
  status       text not null default 'concept'
               check (status in ('concept', 'besteld', 'deels_ontvangen', 'ontvangen', 'geannuleerd')),
  reference    text,                                           -- bijv. opdracht of bonnummer
  notes        text,
  expected_on  date,
  ordered_at   timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  primary key (tenant_id, id),
  unique (tenant_id, number),
  foreign key (tenant_id, supplier_id) references public.suppliers (tenant_id, id)
);
create index purchase_orders_supplier_idx on public.purchase_orders (tenant_id, supplier_id);

create table public.purchase_order_lines (
  id                uuid not null default gen_random_uuid(),
  tenant_id         uuid not null,
  order_id          uuid not null,
  item_id           uuid,
  description       text not null,
  quantity          numeric(12,3) not null check (quantity > 0),
  unit              text not null,
  unit_price        numeric(12,2) not null check (unit_price >= 0),   -- inkoopprijs excl. btw
  vat_rate          numeric(4,2) not null default 21 check (vat_rate in (0, 9, 21)),
  position          int not null default 0,
  received_quantity numeric(12,3) not null default 0 check (received_quantity >= 0),
  primary key (tenant_id, id),
  foreign key (tenant_id, order_id) references public.purchase_orders (tenant_id, id) on delete cascade,
  foreign key (tenant_id, item_id) references public.items (tenant_id, id)
);
create index purchase_order_lines_order_idx on public.purchase_order_lines (tenant_id, order_id);

-- Eén rij per ontvangen regel per ontvangst. Onveranderlijk: corrigeren = voorraadcorrectie.
create table public.purchase_receipts (
  id             bigint generated always as identity,
  tenant_id      uuid not null references public.tenants on delete cascade,
  order_id       uuid not null,
  order_line_id  uuid not null,
  quantity       numeric(12,3) not null check (quantity > 0),
  received_on    date not null default current_date,
  note           text,
  created_by     uuid default auth.uid(),
  created_at     timestamptz not null default now(),
  primary key (tenant_id, id),
  foreign key (tenant_id, order_id) references public.purchase_orders (tenant_id, id),
  foreign key (tenant_id, order_line_id) references public.purchase_order_lines (tenant_id, id)
);
create index purchase_receipts_order_idx on public.purchase_receipts (tenant_id, order_id);

alter table public.stock_movements
  add column purchase_order_id uuid,
  add constraint stock_movements_purchase_order_fkey
    foreign key (tenant_id, purchase_order_id) references public.purchase_orders (tenant_id, id);

-------------------------------------------------------------------------------
-- updated_at en Row Level Security
-------------------------------------------------------------------------------

create trigger touch_updated_at before update on public.suppliers
  for each row execute function app.touch_updated_at();
create trigger touch_updated_at before update on public.purchase_orders
  for each row execute function app.touch_updated_at();

do $$
declare t text;
begin
  foreach t in array array['suppliers', 'purchase_orders', 'purchase_order_lines'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select to authenticated
                    using (app.is_member(tenant_id))', t || '_select', t);
    execute format('create policy %I on public.%I for insert to authenticated
                    with check (app.can_write(tenant_id))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated
                    using (app.can_write(tenant_id)) with check (app.can_write(tenant_id))', t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated
                    using (app.can_write(tenant_id))', t || '_delete', t);
  end loop;
end;
$$;

alter table public.purchase_receipts enable row level security;
create policy purchase_receipts_select on public.purchase_receipts for select to authenticated
  using (app.is_member(tenant_id));
create policy purchase_receipts_insert on public.purchase_receipts for insert to authenticated
  with check (app.can_write(tenant_id));
revoke update, delete, truncate on public.purchase_receipts from authenticated, anon;

-------------------------------------------------------------------------------
-- Bewaking: status, nummer en ontvangen aantallen veranderen alleen via de functies
-------------------------------------------------------------------------------

create function app.guard_purchase_order() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if old.status <> 'concept' then
      raise exception 'Alleen een concept-inkooporder kan worden verwijderd' using errcode = 'check_violation';
    end if;
    return old;
  end if;

  if old.status in ('ontvangen', 'geannuleerd') then
    raise exception 'Inkooporder % is afgesloten', coalesce(old.number, '') using errcode = 'check_violation';
  end if;
  if (new.status is distinct from old.status or new.number is distinct from old.number)
     and coalesce(current_setting('app.po_transition', true), '') <> 'on' then
    raise exception 'Status en nummer van een inkooporder wijzigen via bestellen, ontvangen of annuleren'
      using errcode = 'check_violation';
  end if;
  if old.status <> 'concept' and new.supplier_id is distinct from old.supplier_id then
    raise exception 'De leverancier ligt vast zodra de inkooporder is besteld' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger guard_purchase_order before update or delete on public.purchase_orders
  for each row execute function app.guard_purchase_order();

create function app.guard_purchase_order_lines() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_row    public.purchase_order_lines := coalesce(new, old);
  v_status text;
begin
  select status into v_status from public.purchase_orders
   where tenant_id = v_row.tenant_id and id = v_row.order_id;
  if v_status is null then
    return coalesce(new, old);       -- de order zelf is al via cascade verwijderd
  end if;

  if tg_op = 'UPDATE' then
    if new.received_quantity is distinct from old.received_quantity
       and coalesce(current_setting('app.receiving', true), '') <> 'on' then
      raise exception 'Een ontvangst boek je met Ontvangen' using errcode = 'check_violation';
    end if;
    if v_status <> 'concept' and (new.item_id, new.description, new.quantity, new.unit, new.unit_price, new.vat_rate, new.position)
       is distinct from (old.item_id, old.description, old.quantity, old.unit, old.unit_price, old.vat_rate, old.position) then
      raise exception 'Regels van een bestelde inkooporder liggen vast' using errcode = 'check_violation';
    end if;
  else
    if v_status <> 'concept' then
      raise exception 'Regels van een bestelde inkooporder liggen vast' using errcode = 'check_violation';
    end if;
    if tg_op = 'INSERT' and new.received_quantity <> 0 then
      raise exception 'Een nieuwe regel kan nog niets ontvangen hebben' using errcode = 'check_violation';
    end if;
  end if;
  return coalesce(new, old);
end;
$$;

create trigger guard_purchase_order_lines before insert or update or delete on public.purchase_order_lines
  for each row execute function app.guard_purchase_order_lines();

-------------------------------------------------------------------------------
-- Bestellen, ontvangen, afsluiten, annuleren
-------------------------------------------------------------------------------

-- Bestellen: doorlopend nummer en vastleggen. Security definer voor de nummering.
create function public.place_purchase_order(p_tenant uuid, p_order uuid)
returns public.purchase_orders
language plpgsql security definer set search_path = '' as $$
declare
  v_order public.purchase_orders;
  v_year  int := extract(year from current_date)::int;
begin
  if not app.can_write(p_tenant) then
    raise exception 'Geen schrijfrechten voor dit bedrijf' using errcode = 'insufficient_privilege';
  end if;
  select * into v_order from public.purchase_orders where tenant_id = p_tenant and id = p_order for update;
  if not found then
    raise exception 'Inkooporder niet gevonden' using errcode = 'no_data_found';
  end if;
  if v_order.status <> 'concept' then
    raise exception 'Inkooporder % is al besteld', v_order.number using errcode = 'check_violation';
  end if;
  if not exists (select 1 from public.purchase_order_lines where tenant_id = p_tenant and order_id = p_order) then
    raise exception 'Inkooporder heeft geen regels' using errcode = 'check_violation';
  end if;

  perform set_config('app.po_transition', 'on', true);
  update public.purchase_orders set
    number     = 'IK' || v_year || '-' || lpad(app.next_number(p_tenant, 'purchase_order', v_year)::text, 4, '0'),
    status     = 'besteld',
    ordered_at = now()
  where tenant_id = p_tenant and id = p_order
  returning * into v_order;
  perform set_config('app.po_transition', 'off', true);

  perform app.log_event(p_tenant, 'purchase_order', p_order, 'purchase_order.placed',
                        jsonb_build_object('number', v_order.number));
  return v_order;
end;
$$;

-- Ontvangst boeken. p_lines = [{"line_id": uuid, "quantity": n}, ...]; je mag in delen ontvangen
-- en niet meer dan besteld. Artikelen met voorraad krijgen een mutatie 'inkoop'.
create function public.receive_purchase_order(p_tenant uuid, p_order uuid, p_lines jsonb,
                                              p_received_on date default current_date, p_note text default null)
returns public.purchase_orders
language plpgsql set search_path = '' as $$
declare
  v_order  public.purchase_orders;
  v_line   public.purchase_order_lines;
  v_tracked boolean;
  v_booked int := 0;
  v_done   boolean;
  r        record;
begin
  select * into v_order from public.purchase_orders where tenant_id = p_tenant and id = p_order for update;
  if not found then
    raise exception 'Inkooporder niet gevonden' using errcode = 'no_data_found';
  end if;
  if v_order.status not in ('besteld', 'deels_ontvangen') then
    raise exception 'Alleen een bestelde inkooporder kan worden ontvangen' using errcode = 'check_violation';
  end if;
  if jsonb_typeof(p_lines) is distinct from 'array' then
    raise exception 'Geef aan wat je hebt ontvangen' using errcode = 'check_violation';
  end if;

  perform set_config('app.receiving', 'on', true);
  for r in
    select (e ->> 'line_id')::uuid as line_id, (e ->> 'quantity')::numeric as quantity
      from jsonb_array_elements(p_lines) e
  loop
    if r.quantity is null or r.quantity < 0 then
      raise exception 'Ongeldig aantal ontvangen' using errcode = 'check_violation';
    end if;
    continue when r.quantity = 0;

    select * into v_line from public.purchase_order_lines
     where tenant_id = p_tenant and order_id = p_order and id = r.line_id for update;
    if not found then
      raise exception 'Regel hoort niet bij deze inkooporder' using errcode = 'no_data_found';
    end if;
    if v_line.received_quantity + r.quantity > v_line.quantity then
      raise exception 'Je ontvangt meer van "%" dan besteld', v_line.description using errcode = 'check_violation';
    end if;

    update public.purchase_order_lines set received_quantity = received_quantity + r.quantity
     where tenant_id = p_tenant and id = v_line.id;
    insert into public.purchase_receipts (tenant_id, order_id, order_line_id, quantity, received_on, note)
    values (p_tenant, p_order, v_line.id, r.quantity, coalesce(p_received_on, current_date), p_note);
    v_booked := v_booked + 1;

    if v_line.item_id is not null then
      select track_stock into v_tracked from public.items where tenant_id = p_tenant and id = v_line.item_id;
      if coalesce(v_tracked, false) then
        insert into public.stock_movements (tenant_id, item_id, quantity, reason, unit_cost, purchase_order_id, note)
        values (p_tenant, v_line.item_id, r.quantity, 'inkoop', v_line.unit_price, p_order,
                'Inkooporder ' || v_order.number);
      end if;
      update public.items set purchase_price = v_line.unit_price
       where tenant_id = p_tenant and id = v_line.item_id;   -- laatst betaalde inkoopprijs
    end if;
  end loop;
  perform set_config('app.receiving', 'off', true);

  if v_booked = 0 then
    raise exception 'Geef aan wat je hebt ontvangen' using errcode = 'check_violation';
  end if;

  select bool_and(received_quantity >= quantity) into v_done
    from public.purchase_order_lines where tenant_id = p_tenant and order_id = p_order;
  perform set_config('app.po_transition', 'on', true);
  update public.purchase_orders set status = case when v_done then 'ontvangen' else 'deels_ontvangen' end
   where tenant_id = p_tenant and id = p_order
   returning * into v_order;
  perform set_config('app.po_transition', 'off', true);

  perform app.log_event(p_tenant, 'purchase_order', p_order, 'purchase_order.received',
                        jsonb_build_object('number', v_order.number, 'complete', v_done));
  return v_order;
end;
$$;

-- Deels ontvangen en de rest komt niet meer: afsluiten.
create function public.close_purchase_order(p_tenant uuid, p_order uuid)
returns public.purchase_orders
language plpgsql set search_path = '' as $$
declare
  v_order public.purchase_orders;
begin
  select * into v_order from public.purchase_orders where tenant_id = p_tenant and id = p_order for update;
  if not found then
    raise exception 'Inkooporder niet gevonden' using errcode = 'no_data_found';
  end if;
  if v_order.status <> 'deels_ontvangen' then
    raise exception 'Alleen een deels ontvangen inkooporder kan worden afgesloten' using errcode = 'check_violation';
  end if;
  perform set_config('app.po_transition', 'on', true);
  update public.purchase_orders set status = 'ontvangen' where tenant_id = p_tenant and id = p_order
  returning * into v_order;
  perform set_config('app.po_transition', 'off', true);
  perform app.log_event(p_tenant, 'purchase_order', p_order, 'purchase_order.closed',
                        jsonb_build_object('number', v_order.number));
  return v_order;
end;
$$;

-- Annuleren kan zolang er niets is ontvangen.
create function public.cancel_purchase_order(p_tenant uuid, p_order uuid)
returns public.purchase_orders
language plpgsql set search_path = '' as $$
declare
  v_order public.purchase_orders;
begin
  select * into v_order from public.purchase_orders where tenant_id = p_tenant and id = p_order for update;
  if not found then
    raise exception 'Inkooporder niet gevonden' using errcode = 'no_data_found';
  end if;
  if v_order.status not in ('concept', 'besteld') then
    raise exception 'Deze inkooporder kan niet meer worden geannuleerd' using errcode = 'check_violation';
  end if;
  perform set_config('app.po_transition', 'on', true);
  update public.purchase_orders set status = 'geannuleerd' where tenant_id = p_tenant and id = p_order
  returning * into v_order;
  perform set_config('app.po_transition', 'off', true);
  perform app.log_event(p_tenant, 'purchase_order', p_order, 'purchase_order.cancelled',
                        jsonb_build_object('number', v_order.number));
  return v_order;
end;
$$;

revoke execute on function public.place_purchase_order(uuid, uuid),
  public.receive_purchase_order(uuid, uuid, jsonb, date, text),
  public.close_purchase_order(uuid, uuid), public.cancel_purchase_order(uuid, uuid)
  from public, anon;
grant execute on function public.place_purchase_order(uuid, uuid),
  public.receive_purchase_order(uuid, uuid, jsonb, date, text),
  public.close_purchase_order(uuid, uuid), public.cancel_purchase_order(uuid, uuid)
  to authenticated, service_role;
