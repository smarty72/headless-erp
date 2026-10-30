-- Planning: blokken van een medewerker mogen overlappen.
-- Of iemand te veel uren op een dag heeft, laat de planning zien (de dag kleurt rood); de database weigert het niet.

create or replace function app.guard_planning_block() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.assignee_id is not null
     and not exists (select 1 from public.memberships m where m.tenant_id = new.tenant_id and m.user_id = new.assignee_id) then
    raise exception 'Deze medewerker hoort niet bij het bedrijf' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
