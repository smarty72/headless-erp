-- E-mail vanuit de app: sjablonen per organisatie en een logboek van verstuurde berichten.
--
--   * email_templates: onderwerp en tekst per soort (offerte, factuur); ontbreekt een rij, dan geldt de standaardtekst van de API.
--   * email_log: wie heeft wat naar wie gemaild. Onveranderlijk, ook een mislukte poging komt erin.

create table public.email_templates (
  tenant_id   uuid not null references public.tenants on delete cascade,
  kind        text not null check (kind in ('offerte', 'factuur')),
  subject     text not null check (btrim(subject) <> ''),
  body        text not null check (btrim(body) <> ''),
  updated_by  uuid default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  primary key (tenant_id, kind)
);
create trigger touch_updated_at before update on public.email_templates
  for each row execute function app.touch_updated_at();

alter table public.email_templates enable row level security;
create policy email_templates_select on public.email_templates for select to authenticated
  using (app.is_member(tenant_id));
create policy email_templates_insert on public.email_templates for insert to authenticated
  with check (app.is_admin(tenant_id));
create policy email_templates_update on public.email_templates for update to authenticated
  using (app.is_admin(tenant_id)) with check (app.is_admin(tenant_id));
create policy email_templates_delete on public.email_templates for delete to authenticated
  using (app.is_admin(tenant_id));
revoke truncate on public.email_templates from authenticated, anon;

create table public.email_log (
  id                    uuid not null default gen_random_uuid(),
  tenant_id             uuid not null references public.tenants on delete cascade,
  entity                text not null check (entity in ('quote', 'invoice')),
  entity_id             uuid not null,
  to_email              text not null,
  subject               text not null,
  status                text not null check (status in ('verzonden', 'mislukt')),
  provider_message_id   text,
  error                 text,
  created_by            uuid default auth.uid(),
  created_at            timestamptz not null default now(),
  primary key (tenant_id, id)
);
create index email_log_entity_idx on public.email_log (tenant_id, entity, entity_id, created_at desc);

alter table public.email_log enable row level security;
create policy email_log_select on public.email_log for select to authenticated
  using (app.is_member(tenant_id));
create policy email_log_insert on public.email_log for insert to authenticated
  with check (app.can_write(tenant_id));
revoke update, delete, truncate on public.email_log from authenticated, anon;
