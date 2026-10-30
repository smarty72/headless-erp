-- Online betalen van facturen via een betaallink (Mollie), te tonen als QR-code.
--
--   * Per factuur één betaallink voor het openstaande bedrag; de link verloopt niet,
--     dus de QR-code kan ook op de afgedrukte factuur.
--   * Betaald? De API vraagt dat bij Mollie op en meldt het hier met settle_payment_link,
--     dat precies één keer een betaling op de factuur boekt.

create table public.payment_links (
  id            uuid not null default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants on delete cascade,
  invoice_id    uuid not null,
  provider      text not null default 'mollie',
  provider_id   text not null,                                 -- Mollie: pl_...
  checkout_url  text not null,
  amount        numeric(12,2) not null check (amount > 0),
  status        text not null default 'open' check (status in ('open', 'paid')),
  paid_at       timestamptz,
  created_by    uuid default auth.uid(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  primary key (tenant_id, id),
  unique (provider, provider_id),
  foreign key (tenant_id, invoice_id) references public.invoices (tenant_id, id)
);
create index payment_links_invoice_idx on public.payment_links (tenant_id, invoice_id, created_at desc);

create trigger touch_updated_at before update on public.payment_links
  for each row execute function app.touch_updated_at();

alter table public.payment_links enable row level security;
create policy payment_links_select on public.payment_links for select to authenticated
  using (app.is_member(tenant_id));
create policy payment_links_insert on public.payment_links for insert to authenticated
  with check (app.can_write(tenant_id));
create policy payment_links_update on public.payment_links for update to authenticated
  using (app.can_write(tenant_id)) with check (app.can_write(tenant_id));
revoke delete, truncate on public.payment_links from authenticated, anon;

-- Betaald bij de provider: boek de betaling op de factuur, precies één keer.
-- Is de factuur intussen al anders afgehandeld (bijv. contant betaald), dan wordt alleen de link
-- als betaald gemarkeerd; de gebruiker ziet dan zelf dat er dubbel is betaald.
create function public.settle_payment_link(p_tenant uuid, p_link uuid)
returns public.invoices
language plpgsql set search_path = '' as $$
declare
  v_link    public.payment_links;
  v_invoice public.invoices;
begin
  select * into v_link from public.payment_links where tenant_id = p_tenant and id = p_link for update;
  if not found then
    raise exception 'Betaallink niet gevonden' using errcode = 'no_data_found';
  end if;
  select * into v_invoice from public.invoices where tenant_id = p_tenant and id = v_link.invoice_id;

  if v_link.status = 'paid' then
    return v_invoice;
  end if;

  update public.payment_links set status = 'paid', paid_at = now()
   where tenant_id = p_tenant and id = p_link;

  if v_invoice.status in ('definitief', 'vervallen') then
    v_invoice := public.register_payment(p_tenant, v_link.invoice_id, v_link.amount, current_date, 'ideal (Mollie)');
  end if;
  return v_invoice;
end;
$$;

revoke execute on function public.settle_payment_link(uuid, uuid) from public, anon;
grant execute on function public.settle_payment_link(uuid, uuid) to authenticated, service_role;
