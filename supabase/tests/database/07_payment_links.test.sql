-- Betaallinks: een betaalde link boekt precies één keer een betaling op de factuur.
begin;
create extension if not exists pgtap with schema extensions;
select plan(7);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'anna@schilder.test'),
  ('00000000-0000-0000-0000-00000000000b', 'bram@timmer.test');
insert into public.tenants (id, name, industry) values
  ('10000000-0000-0000-0000-00000000000a', 'Schildersbedrijf Anna', 'schilder'),
  ('10000000-0000-0000-0000-00000000000b', 'Timmerwerk Bram', 'timmer');
insert into public.memberships (user_id, tenant_id, role) values
  ('00000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-00000000000a', 'owner'),
  ('00000000-0000-0000-0000-00000000000b', '10000000-0000-0000-0000-00000000000b', 'owner');
insert into public.customers (id, tenant_id, name) values
  ('20000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-00000000000a', 'Fam. De Vries');
insert into public.quotes (id, tenant_id, customer_id, status, title) values
  ('40000000-0000-0000-0000-00000000000b', '10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-00000000000a', 'geaccepteerd', 'Order voor betaallinktest');

set local role authenticated;
set local request.jwt.claims = '{"sub": "00000000-0000-0000-0000-00000000000a", "role": "authenticated"}';

insert into public.invoices (id, tenant_id, customer_id, order_id) values
  ('90000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-00000000000a', '40000000-0000-0000-0000-00000000000b');
insert into public.invoice_lines (tenant_id, invoice_id, description, quantity, unit, unit_price, vat_rate) values
  ('10000000-0000-0000-0000-00000000000a', '90000000-0000-0000-0000-000000000001', 'Schilderwerk', 2, 'uur', 50, 21);
select public.finalize_invoice('10000000-0000-0000-0000-00000000000a', '90000000-0000-0000-0000-000000000001');

insert into public.payment_links (id, tenant_id, invoice_id, provider_id, checkout_url, amount) values
  ('91000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-00000000000a',
   '90000000-0000-0000-0000-000000000001', 'pl_test123', 'https://paymentlink.mollie.com/payment/test123/', 121);

select is((select status from public.payment_links where provider_id = 'pl_test123'), 'open', 'Een nieuwe betaallink staat open');

select is((select status from public.settle_payment_link('10000000-0000-0000-0000-00000000000a', '91000000-0000-0000-0000-000000000001')),
  'betaald', 'Een betaalde link zet de factuur op betaald');
select is((select count(*)::int from public.payments where invoice_id = '90000000-0000-0000-0000-000000000001'),
  1, 'Er is één betaling geboekt');
select is((select amount from public.payments where invoice_id = '90000000-0000-0000-0000-000000000001'),
  121.00, 'De betaling is het bedrag van de link');

select lives_ok(
  $$select public.settle_payment_link('10000000-0000-0000-0000-00000000000a', '91000000-0000-0000-0000-000000000001')$$,
  'Dezelfde link twee keer melden geeft geen fout');
select is((select count(*)::int from public.payments where invoice_id = '90000000-0000-0000-0000-000000000001'),
  1, 'Dubbel melden boekt niet dubbel');

-- Bram ziet niets van Anna's betaallinks.
set local request.jwt.claims = '{"sub": "00000000-0000-0000-0000-00000000000b", "role": "authenticated"}';
select is_empty('select 1 from public.payment_links', 'Een ander bedrijf ziet geen betaallinks');

select * from finish();
rollback;
