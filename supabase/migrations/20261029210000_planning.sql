-- Planning: opdrachten en uren op een tijdlijn per medewerker.
--
--   * planning_blocks: een blok is een periode (start- tot einddatum) waarin iemand aan een opdracht werkt, met het aantal
--     uren dat daarvoor is ingepland. Een begrote regel kan over meerdere blokken verdeeld worden (16 uur grasmaaien
--     = 2 blokken van 8 uur).
--   * Een medewerker kan niet twee overlappende blokken hebben; niet-toegewezen blokken mogen wel overlappen.
--   * Instellingen krijgen een eigen type 'planning' (aan/uit en uren per werkdag).

alter table public.tenant_settings drop constraint tenant_settings_type_check;
alter table public.tenant_settings
  add constraint tenant_settings_type_check check (type in ('verkoop', 'inkoop', 'facturatie', 'planning'));

create table public.planning_blocks (
  id            uuid not null default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants on delete cascade,
  job_id        uuid not null,
  job_line_id   uuid,
  assignee_id   uuid references auth.users,
  starts_on     date not null,
  ends_on       date not null,
  hours         numeric(6,2) not null default 8 check (hours > 0 and hours <= 999),
  note          text,
  created_by    uuid default auth.uid(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  primary key (tenant_id, id),
  check (ends_on >= starts_on),
  foreign key (tenant_id, job_id) references public.jobs (tenant_id, id) on delete cascade,
  foreign key (tenant_id, job_line_id) references public.job_lines (tenant_id, id) on delete set null (job_line_id)
);
create index planning_blocks_range_idx on public.planning_blocks (tenant_id, starts_on, ends_on);
create index planning_blocks_job_idx on public.planning_blocks (tenant_id, job_id);
create index planning_blocks_assignee_idx on public.planning_blocks (tenant_id, assignee_id, starts_on) where assignee_id is not null;

create trigger touch_updated_at before update on public.planning_blocks
  for each row execute function app.touch_updated_at();

alter table public.planning_blocks enable row level security;
create policy planning_blocks_select on public.planning_blocks for select to authenticated
  using (app.is_member(tenant_id));
create policy planning_blocks_insert on public.planning_blocks for insert to authenticated
  with check (app.can_write(tenant_id));
create policy planning_blocks_update on public.planning_blocks for update to authenticated
  using (app.can_write(tenant_id)) with check (app.can_write(tenant_id));
create policy planning_blocks_delete on public.planning_blocks for delete to authenticated
  using (app.can_write(tenant_id));
revoke truncate on public.planning_blocks from authenticated, anon;

-- De toegewezen medewerker hoort bij het bedrijf en heeft niet al een blok in dezelfde periode.
create function app.guard_planning_block() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.assignee_id is not null then
    if not exists (select 1 from public.memberships m where m.tenant_id = new.tenant_id and m.user_id = new.assignee_id) then
      raise exception 'Deze medewerker hoort niet bij het bedrijf' using errcode = 'check_violation';
    end if;
    if exists (select 1 from public.planning_blocks b
                where b.tenant_id = new.tenant_id and b.assignee_id = new.assignee_id and b.id <> new.id
                  and b.starts_on <= new.ends_on and b.ends_on >= new.starts_on) then
      raise exception 'Overlapt met een andere planning van deze medewerker' using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;
create trigger guard_planning_block before insert or update on public.planning_blocks
  for each row execute function app.guard_planning_block();

-- Medewerkers van het bedrijf (voor de rijen van de planning). Alleen leden mogen dit zien.
create function public.tenant_members(p_tenant uuid)
returns table (user_id uuid, email text, role text)
language sql stable security definer set search_path = '' as $$
  select m.user_id, u.email::text, m.role
    from public.memberships m
    join auth.users u on u.id = m.user_id
   where m.tenant_id = p_tenant and app.is_member(p_tenant)
   order by m.created_at;
$$;
revoke execute on function public.tenant_members(uuid) from public, anon;
grant execute on function public.tenant_members(uuid) to authenticated;
