-- De eigenaar is de eerste medewerker en gebruiker: de naam uit het bedrijf (contact_name, "Jouw naam" bij het aanmaken)
-- wordt de naam van die medewerker. Bedrijfsgegevens vraagt daar niet meer naar.

create or replace function app.employee_for_member() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.employees (tenant_id, name, email, user_id)
  select new.tenant_id,
         coalesce(case when new.role = 'owner' then nullif(btrim(t.contact_name), '') end,
                  initcap(replace(split_part(u.email, '@', 1), '.', ' '))),
         u.email, new.user_id
    from auth.users u
    join public.tenants t on t.id = new.tenant_id
   where u.id = new.user_id
  on conflict do nothing;
  return new;
end;
$$;

-- Bestaande eigenaren: de naam uit de bedrijfsgegevens, tenzij de medewerker al een eigen naam kreeg.
update public.employees e
   set name = btrim(t.contact_name)
  from public.tenants t, public.memberships m
 where t.id = e.tenant_id
   and m.tenant_id = e.tenant_id and m.user_id = e.user_id and m.role = 'owner'
   and nullif(btrim(t.contact_name), '') is not null
   and e.name = initcap(replace(split_part(coalesce(e.email, ''), '@', 1), '.', ' '));
