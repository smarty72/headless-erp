-- Instellingen per organisatie: alleen beheerders wijzigen, de Mollie-sleutel blijft afgeschermd.
begin;
create extension if not exists pgtap with schema extensions;
select plan(11);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'anna@schilder.test'),
  ('00000000-0000-0000-0000-00000000000b', 'bram@timmer.test'),
  ('00000000-0000-0000-0000-00000000000c', 'chris@schilder.test');
insert into public.tenants (id, name, industry) values
  ('10000000-0000-0000-0000-00000000000a', 'Schildersbedrijf Anna', 'schilder'),
  ('10000000-0000-0000-0000-00000000000b', 'Timmerwerk Bram', 'timmer');
insert into public.memberships (user_id, tenant_id, role) values
  ('00000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-00000000000a', 'owner'),
  ('00000000-0000-0000-0000-00000000000b', '10000000-0000-0000-0000-00000000000b', 'owner'),
  ('00000000-0000-0000-0000-00000000000c', '10000000-0000-0000-0000-00000000000a', 'medewerker');

set local role authenticated;
set local request.jwt.claims = '{"sub": "00000000-0000-0000-0000-00000000000a", "role": "authenticated"}';

insert into public.tenant_settings (tenant_id, type, options)
  values ('10000000-0000-0000-0000-00000000000a', 'verkoop', '{"time_tracking": false}');
select is((select options ->> 'time_tracking' from public.tenant_settings where type = 'verkoop'), 'false',
  'beheerder slaat een instelling op');

select throws_ok($$ insert into public.tenant_settings (tenant_id, type) values ('10000000-0000-0000-0000-00000000000a', 'onbekend') $$,
  '23514', null, 'onbekend type wordt geweigerd');

select throws_ok($$ select public.save_invoicing_settings('10000000-0000-0000-0000-00000000000a', true, true, null) $$,
  '23514', null, 'Mollie aanzetten zonder sleutel mag niet');
select throws_ok($$ select public.save_invoicing_settings('10000000-0000-0000-0000-00000000000a', true, true, 'geheim') $$,
  '23514', null, 'een sleutel zonder test_ of live_ wordt geweigerd');

select is((select public.save_invoicing_settings('10000000-0000-0000-0000-00000000000a', true, true, 'test_abcdefgh1234') ->> 'mollie_key_hint'),
  'test_…1234', 'sleutel opgeslagen; alleen een hint komt terug');
select is(public.mollie_api_key('10000000-0000-0000-0000-00000000000a'), 'test_abcdefgh1234', 'koppeling krijgt de sleutel');
select throws_ok($$ select value from public.tenant_secrets $$, '42501', null, 'de sleutel is niet rechtstreeks te lezen');

-- Een leeg veld laat de bestaande sleutel staan; Mollie uitzetten geeft geen sleutel meer vrij.
select public.save_invoicing_settings('10000000-0000-0000-0000-00000000000a', true, false, '');
select is(public.mollie_api_key('10000000-0000-0000-0000-00000000000a'), null, 'Mollie uit: geen sleutel');

-- Medewerker leest instellingen mee, maar wijzigt ze niet.
set local request.jwt.claims = '{"sub": "00000000-0000-0000-0000-00000000000c", "role": "authenticated"}';
select is((select count(*) from public.tenant_settings), 2::bigint, 'medewerker leest de instellingen');
select throws_ok($$ select public.save_invoicing_settings('10000000-0000-0000-0000-00000000000a', true, false, null) $$,
  '42501', null, 'medewerker mag facturatie niet wijzigen');

-- Een andere organisatie ziet niets.
set local request.jwt.claims = '{"sub": "00000000-0000-0000-0000-00000000000b", "role": "authenticated"}';
select is((select count(*) from public.tenant_settings), 0::bigint, 'andere organisatie ziet geen instellingen');

select * from finish();
rollback;
