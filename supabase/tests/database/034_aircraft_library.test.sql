-- Base de tipos de SimBrief y aeronaves registradas por pilotos.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(16);

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000ad11', 'admin@lib.test', '{"display_name":"Admin Biblioteca"}'),
  ('00000000-0000-0000-0000-00000000ad12', 'p1@lib.test', '{"display_name":"Piloto Biblioteca"}'),
  ('00000000-0000-0000-0000-00000000ad13', 'sin@lib.test', '{"display_name":"Sin Aerolinea"}');
insert into airlines (organization_id, slug, name, icao_code, is_active)
select id, 'lib-uno', 'Biblioteca Uno', 'QLB', true from organizations where organizations.slug = 'lam';
create temp table t on commit drop as select (select id from airlines where slug = 'lib-uno') a1;
grant select on t to authenticated;
insert into airline_memberships (airline_id, user_id, roles, status)
select a1, u::uuid, r::airline_role[], 'active'::membership_status from t,
  (values ('00000000-0000-0000-0000-00000000ad11', '{pilot,airline_admin}'), ('00000000-0000-0000-0000-00000000ad12', '{pilot}')) m(u, r);
insert into aircraft_type_library (id, icao_code, name, manufacturer, model, engines, wake_category, engine_type, max_passengers, cruise_speed_kts) values
  ('ZQ7', 'ZQ7', 'Prueba 7-800', 'Prueba', '7-800', 'Motor X', 'M', 'jet', 180, 447),
  ('ZQ7B', 'ZQ7', 'Prueba 7 BBJ', 'Prueba', '7 BBJ', 'Motor X', 'M', 'jet', 63, 447),
  ('ZQ8', 'ZQ8', 'Prueba 8', 'Prueba', '8', null, 'L', 'piston', 3, 120);

create temp table ids (k text primary key, v bigint) on commit drop;
grant all on ids to authenticated;

set local role authenticated;

-- Cualquiera con sesión lee la base; solo el superadministrador la escribe
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000ad12"}';
select is((select count(*)::int from aircraft_type_library where icao_code in ('ZQ7', 'ZQ8')), 3, 'Un piloto lee la base de SimBrief');
select throws_ok($$insert into aircraft_type_library (id, icao_code, name, manufacturer, model, wake_category, engine_type) values ('ZQ9', 'ZQ9', 'X9', 'X', '9', 'M', 'jet')$$,
  '42501', null, 'Un piloto no escribe en la base');
select results_eq($$with u as (update aircraft_type_library set name = 'Cambio' where id = 'ZQ7' returning 1) select count(*)::int from u$$, $$values (0)$$,
  'Un piloto no edita la base');

-- Agregar al catálogo desde la base
select lives_ok($$insert into ids select 'zq7', add_aircraft_type_from_library('ZQ7B')$$, 'Un piloto agrega al catálogo un tipo de la base');
select is((select model from aircraft_types where icao_code = 'ZQ7'), '7-800', 'Una variante usa los datos del tipo base');
select is((select map_category is not null from aircraft_types where icao_code = 'ZQ7'), true, 'El tipo nuevo recibe su figura del mapa');
select is(add_aircraft_type_from_library('ZQ7'), (select v from ids where k = 'zq7'), 'Si ya está en el catálogo, devuelve el existente');
select throws_ok($$select add_aircraft_type_from_library('NOPE')$$, 'P0002', null, 'Un tipo que no está en la base no se agrega');

-- El piloto registra una aeronave en su aerolínea
select lives_ok($$insert into aircraft (airline_id, aircraft_type_id, registration) select a1, (select v from ids where k = 'zq7'), 'XA-ZQL' from t$$,
  'Un piloto registra una aeronave');
select is((select created_by from aircraft where registration = 'XA-ZQL'), '00000000-0000-0000-0000-00000000ad12'::uuid, 'Queda quién la registró');
select results_eq($$with u as (update aircraft set fleet_number = '99' where registration = 'XA-ZQL' returning 1) select count(*)::int from u$$, $$values (0)$$,
  'El piloto no edita aeronaves');

-- Sin aerolínea no agrega tipos ni aeronaves
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000ad13"}';
select throws_ok($$select add_aircraft_type_from_library('ZQ8')$$, '42501', null, 'Sin aerolínea no agrega tipos de la base');

-- Con la política apagada, el piloto ya no registra
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000ad11"}';
select lives_ok($$update airline_settings set pilots_register_aircraft = false where airline_id = (select a1 from t)$$, 'El administrador apaga la política');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000ad12"}';
select throws_ok($$insert into aircraft (airline_id, aircraft_type_id, registration) select a1, (select v from ids where k = 'zq7'), 'XA-ZQM' from t$$,
  '42501', null, 'Con la política apagada el piloto no registra aeronaves');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000ad11"}';
select lives_ok($$insert into aircraft (airline_id, aircraft_type_id, registration) select a1, (select v from ids where k = 'zq7'), 'XA-ZQM' from t$$,
  'El administrador sigue registrando');
select is((select created_by from aircraft where registration = 'XA-ZQM'), '00000000-0000-0000-0000-00000000ad11'::uuid, 'Quedó el administrador como quien la registró');
reset role;

select * from finish();
rollback;
