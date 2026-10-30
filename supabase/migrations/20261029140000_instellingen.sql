-- Instellingen per organisatie, onderverdeeld in type (verkoop, inkoop, facturatie).
--
--   * Eén rij per organisatie en type; de opties staan in een jsonb-object.
--   * Iedereen in de organisatie leest ze (om schermen aan/uit te zetten); alleen eigenaar/beheerder wijzigt ze.
--   * De Mollie API-sleutel staat NIET in deze tabel maar in tenant_secrets, dat voor gebruikers
--     helemaal dicht zit. Alleen de functies hieronder komen erbij.

create table public.tenant_settings (
  tenant_id   uuid not null references public.tenants on delete cascade,
  type        text not null check (type in ('verkoop', 'inkoop', 'facturatie')),
  options     jsonb not null default '{}' check (jsonb_typeof(options) = 'object'),
  updated_by  uuid default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  primary key (tenant_id, type)
);

create trigger touch_updated_at before update on public.tenant_settings
  for each row execute function app.touch_updated_at();

alter table public.tenant_settings enable row level security;
create policy tenant_settings_select on public.tenant_settings for select to authenticated
  using (app.is_member(tenant_id));
create policy tenant_settings_insert on public.tenant_settings for insert to authenticated
  with check (app.is_admin(tenant_id));
create policy tenant_settings_update on public.tenant_settings for update to authenticated
  using (app.is_admin(tenant_id)) with check (app.is_admin(tenant_id));
revoke delete, truncate on public.tenant_settings from authenticated, anon;

create table public.tenant_secrets (
  tenant_id   uuid not null references public.tenants on delete cascade,
  name        text not null check (name in ('mollie_api_key')),
  value       text not null,
  updated_at  timestamptz not null default now(),
  primary key (tenant_id, name)
);
alter table public.tenant_secrets enable row level security;   -- geen policies: alleen via de functies
revoke all on public.tenant_secrets from authenticated, anon;

-- Facturatie opslaan. p_api_key null of leeg laat de bestaande sleutel staan.
create function public.save_invoicing_settings(p_tenant uuid, p_invoicing boolean, p_mollie_enabled boolean, p_api_key text default null)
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
create function public.mollie_api_key(p_tenant uuid) returns text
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
