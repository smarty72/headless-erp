-- Een hele opdracht in de planning verschuiven: de periode van de opdracht en al haar blokken schuiven evenveel dagen op.

create function public.shift_job_planning(p_tenant uuid, p_job uuid, p_days int) returns void
language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from public.jobs where tenant_id = p_tenant and id = p_job) then
    raise exception 'Opdracht niet gevonden' using errcode = 'no_data_found';
  end if;
  update public.planning_blocks
     set starts_on = starts_on + p_days, ends_on = ends_on + p_days
   where tenant_id = p_tenant and job_id = p_job;
  update public.jobs
     set starts_on = starts_on + p_days, ends_on = ends_on + p_days
   where tenant_id = p_tenant and id = p_job;
end;
$$;

revoke execute on function public.shift_job_planning(uuid, uuid, int) from public, anon;
grant execute on function public.shift_job_planning(uuid, uuid, int) to authenticated;
