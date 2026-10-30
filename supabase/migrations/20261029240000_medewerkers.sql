-- Medewerkers: wie er voor het bedrijf werkt, met naam, mobiel, e-mail en foto. Los van inloggen:
-- een medewerker kan een gebruiker met account zijn (user_id), maar dat hoeft niet. De planning gebruikt deze lijst.

create table public.employees (
  id            uuid not null default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants on delete cascade,
  name          text not null check (btrim(name) <> ''),
  phone         text,
  email         text,
  avatar_path   text,
  user_id       uuid references auth.users on delete set null,
  archived_at   timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  primary key (tenant_id, id),
  unique (tenant_id, user_id)
);
create index employees_tenant_idx on public.employees (tenant_id, archived_at, name);

create trigger touch_updated_at before update on public.employees
  for each row execute function app.touch_updated_at();

alter table public.employees enable row level security;
create policy employees_select on public.employees for select to authenticated
  using (app.is_member(tenant_id));
create policy employees_insert on public.employees for insert to authenticated
  with check (app.is_admin(tenant_id));
create policy employees_update on public.employees for update to authenticated
  using (app.is_admin(tenant_id)) with check (app.is_admin(tenant_id));
revoke delete, truncate on public.employees from authenticated, anon;

-- Elke gebruiker met account is ook medewerker (naam uit het e-mailadres, aan te passen); ook nieuwe leden.
insert into public.employees (tenant_id, name, email, user_id)
select m.tenant_id, initcap(replace(split_part(u.email, '@', 1), '.', ' ')), u.email, m.user_id
  from public.memberships m
  join auth.users u on u.id = m.user_id
on conflict do nothing;

create function app.employee_for_member() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.employees (tenant_id, name, email, user_id)
  select new.tenant_id, initcap(replace(split_part(u.email, '@', 1), '.', ' ')), u.email, new.user_id
    from auth.users u where u.id = new.user_id
  on conflict do nothing;
  return new;
end;
$$;
revoke execute on function app.employee_for_member() from public, anon, authenticated;
create trigger employee_for_member after insert on public.memberships
  for each row execute function app.employee_for_member();

-- De planning wijst blokken toe aan medewerkers (voorheen rechtstreeks aan gebruikers).
-- Eerst de oude controle weg: die zou de omzetting hieronder (gebruiker -> medewerker) afkeuren.
drop trigger guard_planning_block on public.planning_blocks;
drop function app.guard_planning_block();
alter table public.planning_blocks drop constraint planning_blocks_assignee_id_fkey;
update public.planning_blocks b set assignee_id = e.id
  from public.employees e
 where e.tenant_id = b.tenant_id and e.user_id = b.assignee_id and b.assignee_id is not null;
update public.planning_blocks set assignee_id = null
 where assignee_id is not null
   and not exists (select 1 from public.employees e where e.tenant_id = planning_blocks.tenant_id and e.id = planning_blocks.assignee_id);
alter table public.planning_blocks
  add constraint planning_blocks_assignee_fkey foreign key (tenant_id, assignee_id) references public.employees (tenant_id, id);

-- Foto's: openbaar leesbaar, alleen owner/admin uploadt. Pad: <tenant_id>/<bestandsnaam>. Overgeslagen waar Storage niet draait.
do $$
begin
  if to_regclass('storage.buckets') is null then
    raise notice 'Storage niet aanwezig, avatar-bucket overgeslagen';
    return;
  end if;

  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('avatars', 'avatars', true, 2097152, array['image/png', 'image/jpeg', 'image/webp'])
  on conflict (id) do nothing;

  execute $p$
    create policy avatars_insert on storage.objects for insert to authenticated
      with check (bucket_id = 'avatars' and app.is_admin(app.uuid_or_null((storage.foldername(name))[1])))
  $p$;
  execute $p$
    create policy avatars_update on storage.objects for update to authenticated
      using (bucket_id = 'avatars' and app.is_admin(app.uuid_or_null((storage.foldername(name))[1])))
  $p$;
  execute $p$
    create policy avatars_delete on storage.objects for delete to authenticated
      using (bucket_id = 'avatars' and app.is_admin(app.uuid_or_null((storage.foldername(name))[1])))
  $p$;
  execute $p$
    create policy avatars_select on storage.objects for select to authenticated
      using (bucket_id = 'avatars')
  $p$;
end;
$$;
