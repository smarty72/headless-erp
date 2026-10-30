-- Betalingen -> Facturatie, met de nieuwe optie "factureren".
-- Voor databases waar 20261029140000 nog de eerste versie (type 'betalingen') was; op een nieuwe database
-- doet deze migratie niets bijzonders omdat 20261029140000 al de nieuwe vorm heeft.

alter table public.tenant_settings drop constraint if exists tenant_settings_type_check;
update public.tenant_settings set type = 'facturatie' where type = 'betalingen';
alter table public.tenant_settings
  add constraint tenant_settings_type_check check (type in ('verkoop', 'inkoop', 'facturatie'));

drop function if exists public.save_payment_settings(uuid, boolean, text);

-- Facturatie opslaan. p_api_key null of leeg laat de bestaande sleutel staan.
create or replace function public.save_invoicing_settings(p_tenant uuid, p_invoicing boolean, p_mollie_enabled boolean, p_api_key text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_key  text := nullif(btrim(p_api_key), '');
  v_hint text;
begin
  if not app.is_admin(p_tenant) then
    raise exception 'Alleen een eigenaar of beheerder mag facturatie instellen' using errcode = 'insufficient_privilege';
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

  insert into public.tenant_settings (tenant_id, type, options)
    values (p_tenant, 'facturatie',
      jsonb_build_object('invoicing', p_invoicing, 'mollie_enabled', p_mollie_enabled, 'mollie_key_hint', v_hint))
    on conflict (tenant_id, type) do update set options = excluded.options;
  return jsonb_build_object('invoicing', p_invoicing, 'mollie_enabled', p_mollie_enabled, 'mollie_key_hint', v_hint);
end $$;

-- De sleutel voor de Mollie-koppeling: alleen als factureren en Mollie aanstaan, en alleen voor wie mag schrijven.
create or replace function public.mollie_api_key(p_tenant uuid) returns text
language sql stable security definer set search_path = '' as $$
  select s.value
    from public.tenant_secrets s
    join public.tenant_settings t on t.tenant_id = s.tenant_id and t.type = 'facturatie'
   where s.tenant_id = p_tenant and s.name = 'mollie_api_key'
     and coalesce((t.options ->> 'invoicing')::boolean, true)
     and coalesce((t.options ->> 'mollie_enabled')::boolean, false)
     and app.can_write(p_tenant);
$$;

revoke execute on function public.save_invoicing_settings(uuid, boolean, boolean, text), public.mollie_api_key(uuid) from public, anon;
grant execute on function public.save_invoicing_settings(uuid, boolean, boolean, text), public.mollie_api_key(uuid) to authenticated;
