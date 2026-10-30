-- Een verstuurde offerte weer aanpasbaar maken, bijvoorbeeld als de klant een wijziging wil.
--
--   * reopen_quote zet een verstuurde (nog niet geaccepteerde) offerte terug naar concept; het nummer blijft.
--   * Opnieuw versturen geeft dan geen nieuw nummer maar houdt het bestaande.

-- Versturen: doorlopend offertenummer, geldigheid en event. Security definer voor de nummering.
create or replace function public.send_quote(p_tenant uuid, p_quote uuid, p_valid_days int default 30)
returns public.quotes
language plpgsql security definer set search_path = '' as $$
declare
  v_quote public.quotes;
  v_year  int := extract(year from current_date)::int;
begin
  if not app.can_write(p_tenant) then
    raise exception 'Geen schrijfrechten voor dit bedrijf' using errcode = 'insufficient_privilege';
  end if;
  select * into v_quote from public.quotes where tenant_id = p_tenant and id = p_quote for update;
  if not found then
    raise exception 'Offerte niet gevonden' using errcode = 'no_data_found';
  end if;
  if v_quote.status <> 'concept' then
    raise exception 'Offerte % is al verstuurd', v_quote.number using errcode = 'check_violation';
  end if;
  if not exists (select 1 from public.quote_lines where tenant_id = p_tenant and quote_id = p_quote) then
    raise exception 'Offerte heeft geen regels' using errcode = 'check_violation';
  end if;

  update public.quotes set
    number      = coalesce(number, 'O' || v_year || '-' || lpad(app.next_number(p_tenant, 'quote', v_year)::text, 4, '0')),
    status      = 'verzonden',
    valid_until = coalesce(valid_until, current_date + p_valid_days)
  where tenant_id = p_tenant and id = p_quote
  returning * into v_quote;

  insert into public.events (tenant_id, actor_user_id, entity, entity_id, type, payload)
  values (p_tenant, (select auth.uid()), 'quote', p_quote, 'quote.sent', jsonb_build_object('number', v_quote.number));
  return v_quote;
end;
$$;

create function public.reopen_quote(p_tenant uuid, p_quote uuid)
returns public.quotes
language plpgsql set search_path = '' as $$
declare
  v_quote public.quotes;
begin
  select * into v_quote from public.quotes where tenant_id = p_tenant and id = p_quote for update;
  if not found then
    raise exception 'Offerte niet gevonden' using errcode = 'no_data_found';
  end if;
  if v_quote.status <> 'verzonden' then
    raise exception 'Alleen een verstuurde offerte die nog niet is geaccepteerd of afgewezen kan worden aangepast'
      using errcode = 'check_violation';
  end if;

  update public.quotes set status = 'concept' where tenant_id = p_tenant and id = p_quote
  returning * into v_quote;
  perform app.log_event(p_tenant, 'quote', p_quote, 'quote.reopened', jsonb_build_object('number', v_quote.number));
  return v_quote;
end;
$$;

revoke execute on function public.reopen_quote(uuid, uuid) from public, anon;
grant execute on function public.reopen_quote(uuid, uuid) to authenticated, service_role;
