-- Inkoop: leveranciers, inkooporders, deelontvangst en voorraadboeking.
begin;
create extension if not exists pgtap with schema extensions;
select plan(20);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'anna@schilder.test'),
  ('00000000-0000-0000-0000-00000000000b', 'bram@timmer.test');
insert into public.tenants (id, name, industry) values
  ('10000000-0000-0000-0000-00000000000a', 'Schildersbedrijf Anna', 'schilder'),
  ('10000000-0000-0000-0000-00000000000b', 'Timmerwerk Bram', 'timmer');
insert into public.memberships (user_id, tenant_id, role) values
  ('00000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-00000000000a', 'owner'),
  ('00000000-0000-0000-0000-00000000000b', '10000000-0000-0000-0000-00000000000b', 'owner');

set local role authenticated;
set local request.jwt.claims = '{"sub": "00000000-0000-0000-0000-00000000000a", "role": "authenticated"}';

insert into public.suppliers (id, tenant_id, name, payment_days) values
  ('70000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-00000000000a', 'Wijzonol Groothandel', 30);
insert into public.items (id, tenant_id, kind, name, unit, purchase_price, sale_price, track_stock, supplier_id) values
  ('50000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-00000000000a',
   'materiaal', 'Primer 2,5 l', 'stuk', 10.00, 18.95, true, '70000000-0000-0000-0000-000000000001'),
  ('50000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-00000000000a',
   'materiaal', 'Afplaktape', 'stuk', 2.00, 4.50, false, null);

select throws_ok(
  $$insert into public.suppliers (tenant_id, name) values ('10000000-0000-0000-0000-00000000000a', 'WIJZONOL groothandel')$$,
  '23505', null, 'Een leverancier met dezelfde naam kan niet dubbel');

-- Concept-order met twee regels.
insert into public.purchase_orders (id, tenant_id, supplier_id) values
  ('80000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-00000000000a', '70000000-0000-0000-0000-000000000001');
insert into public.purchase_order_lines (id, tenant_id, order_id, item_id, description, quantity, unit, unit_price, position) values
  ('81000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-00000000000a', '80000000-0000-0000-0000-000000000001',
   '50000000-0000-0000-0000-000000000001', 'Primer 2,5 l', 10, 'stuk', 11.50, 1),
  ('81000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-00000000000a', '80000000-0000-0000-0000-000000000001',
   '50000000-0000-0000-0000-000000000002', 'Afplaktape', 6, 'stuk', 2.20, 2);

select throws_ok(
  $$update public.purchase_orders set status = 'besteld' where id = '80000000-0000-0000-0000-000000000001'$$,
  '23514', null, 'De status zet je niet rechtstreeks om');

select throws_ok(
  $$select public.receive_purchase_order('10000000-0000-0000-0000-00000000000a', '80000000-0000-0000-0000-000000000001',
    '[{"line_id": "81000000-0000-0000-0000-000000000001", "quantity": 1}]')$$,
  '23514', null, 'Een concept kun je nog niet ontvangen');

select is((select number from public.place_purchase_order('10000000-0000-0000-0000-00000000000a', '80000000-0000-0000-0000-000000000001')),
  'IK' || extract(year from current_date)::int || '-0001', 'Bestellen geeft een doorlopend nummer');
select is((select status from public.purchase_orders where id = '80000000-0000-0000-0000-000000000001'),
  'besteld', 'De order is besteld');

select throws_ok(
  $$update public.purchase_order_lines set quantity = 99 where id = '81000000-0000-0000-0000-000000000001'$$,
  '23514', null, 'Regels liggen vast na bestellen');
select throws_ok(
  $$update public.purchase_order_lines set received_quantity = 10 where id = '81000000-0000-0000-0000-000000000001'$$,
  '23514', null, 'Ontvangen aantal is niet rechtstreeks aan te passen');
insert into public.suppliers (id, tenant_id, name) values
  ('70000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-00000000000a', 'Sikkens Direct');
select throws_ok(
  $$update public.purchase_orders set supplier_id = '70000000-0000-0000-0000-000000000002' where id = '80000000-0000-0000-0000-000000000001'$$,
  '23514', null, 'De leverancier ligt vast na bestellen');

-- Deelontvangst: 4 van 10 potten en alle tape.
select is((select status from public.receive_purchase_order('10000000-0000-0000-0000-00000000000a', '80000000-0000-0000-0000-000000000001',
  '[{"line_id": "81000000-0000-0000-0000-000000000001", "quantity": 4}]', current_date, 'Eerste levering')),
  'deels_ontvangen', 'Deelontvangst zet de order op deels ontvangen');
select is((select stock_quantity from public.items where id = '50000000-0000-0000-0000-000000000001'),
  4::numeric, 'Ontvangst verhoogt de voorraad van het artikel');
select is((select unit_cost from public.stock_movements where purchase_order_id = '80000000-0000-0000-0000-000000000001'),
  11.50, 'De voorraadmutatie krijgt de inkoopprijs van de order');
select is((select purchase_price from public.items where id = '50000000-0000-0000-0000-000000000001'),
  11.50, 'De laatst betaalde inkoopprijs komt op het artikel');

select throws_ok(
  $$select public.receive_purchase_order('10000000-0000-0000-0000-00000000000a', '80000000-0000-0000-0000-000000000001',
    '[{"line_id": "81000000-0000-0000-0000-000000000001", "quantity": 7}]')$$,
  '23514', null, 'Je kunt niet meer ontvangen dan besteld');

select throws_ok(
  $$select public.cancel_purchase_order('10000000-0000-0000-0000-00000000000a', '80000000-0000-0000-0000-000000000001')$$,
  '23514', null, 'Een deels ontvangen order annuleer je niet meer');

-- Tape heeft geen voorraadbeheer: wel ontvangen, geen mutatie.
select lives_ok(
  $$select public.receive_purchase_order('10000000-0000-0000-0000-00000000000a', '80000000-0000-0000-0000-000000000001',
    '[{"line_id": "81000000-0000-0000-0000-000000000002", "quantity": 6}]')$$,
  'Artikel zonder voorraadbeheer is gewoon te ontvangen');
select is((select count(*)::int from public.stock_movements where purchase_order_id = '80000000-0000-0000-0000-000000000001'),
  1, 'Alleen artikelen met voorraadbeheer krijgen een voorraadmutatie');

-- Rest van de potten komt niet meer: afsluiten.
select is((select status from public.close_purchase_order('10000000-0000-0000-0000-00000000000a', '80000000-0000-0000-0000-000000000001')),
  'ontvangen', 'Afsluiten zet een deels ontvangen order op ontvangen');
select throws_ok(
  $$update public.purchase_orders set notes = 'achteraf' where id = '80000000-0000-0000-0000-000000000001'$$,
  '23514', null, 'Een afgesloten order is onveranderlijk');

select throws_ok($$delete from public.purchase_receipts$$, '42501', null, 'Ontvangsten zijn niet te verwijderen');

-- Bram ziet niets van Anna's inkoop.
set local request.jwt.claims = '{"sub": "00000000-0000-0000-0000-00000000000b", "role": "authenticated"}';
select is_empty(
  'select 1 from public.suppliers union all select 1 from public.purchase_orders
   union all select 1 from public.purchase_order_lines union all select 1 from public.purchase_receipts',
  'Een ander bedrijf ziet geen leveranciers of inkooporders');

select * from finish();
rollback;
