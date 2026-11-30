-- Flota: tipos por administradores y jefes de operaciones; solicitudes de aeronave de los pilotos.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(26);

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000ac11', 'admin@acr.test', '{"display_name":"Admin Flota"}'),
  ('00000000-0000-0000-0000-00000000ac12', 'ops@acr.test', '{"display_name":"Jefe Ops"}'),
  ('00000000-0000-0000-0000-00000000ac13', 'p1@acr.test', '{"display_name":"Piloto Uno"}'),
  ('00000000-0000-0000-0000-00000000ac14', 'p2@acr.test', '{"display_name":"Piloto Otra"}');
insert into airlines (organization_id, slug, name, icao_code, is_active)
select id, x.slug, x.name, x.icao, true from organizations, (values ('acr-uno', 'Solicitudes Uno', 'QRA'), ('acr-dos', 'Solicitudes Dos', 'QRB')) x(slug, name, icao)
 where organizations.slug = 'lam';
create temp table t on commit drop as
select (select id from airlines where slug = 'acr-uno') a1, (select id from airlines where slug = 'acr-dos') a2;
grant select on t to authenticated;
insert into airline_memberships (airline_id, user_id, roles, status)
select a1, u::uuid, r::airline_role[], 'active'::membership_status from t,
  (values ('00000000-0000-0000-0000-00000000ac11', '{pilot,airline_admin}'), ('00000000-0000-0000-0000-00000000ac12', '{pilot,ops_chief}'),
          ('00000000-0000-0000-0000-00000000ac13', '{pilot}')) m(u, r)
union all select a2, '00000000-0000-0000-0000-00000000ac14', '{pilot}', 'active' from t;
insert into aircraft_types (icao_code, manufacturer, model, wake_category, engine_type) values ('ZQ1', 'Prueba', 'Tipo Uno', 'M', 'jet');

create temp table ids (k text primary key, v uuid) on commit drop;
grant all on ids to authenticated;

set local role authenticated;

-- Tipos: el jefe de operaciones y el administrador agregan; el piloto no; editar sigue siendo del superadministrador
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000ac13"}';
select throws_ok($$insert into aircraft_types (icao_code, manufacturer, model, wake_category, engine_type) values ('ZQ2', 'Prueba', 'Dos', 'M', 'jet')$$,
  '42501', null, 'Un piloto no agrega tipos');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000ac12"}';
select lives_ok($$insert into aircraft_types (icao_code, manufacturer, model, wake_category, engine_type) values ('ZQ2', 'Prueba', 'Dos', 'M', 'jet')$$,
  'Un jefe de operaciones agrega un tipo');
select results_eq($$with u as (update aircraft_types set model = 'Cambiado' where icao_code = 'ZQ2' returning 1) select count(*)::int from u$$,
  $$values (0)$$, 'El jefe de operaciones no edita tipos');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000ac11"}';
select lives_ok($$insert into aircraft_types (icao_code, manufacturer, model, wake_category, engine_type) values ('ZQ3', 'Prueba', 'Tres', 'H', 'jet')$$,
  'Un administrador de aerolínea agrega un tipo');

-- El piloto solicita
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000ac13"}';
select lives_ok($$insert into ids select 'r1', request_aircraft((select a1 from t), jsonb_build_object(
  'aircraft_type_id', (select id from aircraft_types where icao_code = 'ZQ1'), 'registration', 'xa-zqa', 'sim_aircraft', 'Fenix', 'notes', 'Para el tour'))$$,
  'Un piloto solicita una aeronave de un tipo del catálogo');
select lives_ok($$insert into ids select 'r2', request_aircraft((select a1 from t), jsonb_build_object('type_icao', 'zq9', 'type_name', 'Prueba Nuevo 900'))$$,
  'Solicita una aeronave de un tipo que no está en el catálogo');
select lives_ok($$insert into ids select 'r3', request_aircraft((select a1 from t), jsonb_build_object('type_icao', 'ZQ2', 'type_name', 'x'))$$,
  'Un ICAO que ya está en el catálogo usa ese tipo');
select is((select (get_aircraft_requests((select a1 from t)) -> 'requests') @> jsonb_build_array(jsonb_build_object('id', (select v from ids where k = 'r3'),
  'type_icao', null, 'aircraft_type', jsonb_build_object('icao_code', 'ZQ2')))), true, 'La solicitud queda con el tipo del catálogo');
select is((select jsonb_array_length(get_aircraft_requests((select a1 from t)) -> 'requests')), 3, 'El piloto ve sus tres solicitudes');
select throws_ok($$select request_aircraft((select a1 from t), jsonb_build_object('aircraft_type_id', (select id from aircraft_types where icao_code = 'ZQ1'),
  'registration', 'XA-ZQA'))$$, 'P0001', null, 'No repite una solicitud pendiente igual');
select throws_ok($$select request_aircraft((select a1 from t), jsonb_build_object('type_icao', 'ZQ8'))$$, '22023', null, 'Un tipo nuevo necesita nombre');
select throws_ok($$select request_aircraft((select a2 from t), jsonb_build_object('aircraft_type_id', (select id from aircraft_types where icao_code = 'ZQ1')))$$,
  '42501', null, 'No solicita en una aerolínea donde no es miembro');
select throws_ok($$select resolve_aircraft_request((select v from ids where k = 'r1'), 'rejected', null, 'No')$$, '42501', null, 'El piloto no atiende solicitudes');
select is(count_pending_aircraft_requests(), 0, 'El piloto no recibe el aviso de pendientes');
select throws_ok($$select * from aircraft_requests$$, '42501', null, 'La tabla no se lee directo');

-- Otro piloto de la misma aerolínea no ve solicitudes ajenas
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000ac14"}';
select throws_ok($$select get_aircraft_requests((select a1 from t))$$, '42501', null, 'Un piloto de otra aerolínea no ve las solicitudes');

-- El jefe de operaciones no atiende (no da de alta aeronaves)
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000ac12"}';
select is((select (get_aircraft_requests((select a1 from t)) ->> 'can_resolve')::boolean), false, 'El jefe de operaciones no atiende solicitudes');
select is((select jsonb_array_length(get_aircraft_requests((select a1 from t)) -> 'requests')), 0, 'El jefe de operaciones solo ve las suyas');

-- El administrador atiende
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000ac11"}';
select is(count_pending_aircraft_requests(), 3, 'El administrador ve el aviso de 3 pendientes');
select is((select jsonb_array_length(get_aircraft_requests((select a1 from t)) -> 'requests')), 3, 'El administrador ve todas las solicitudes');
select lives_ok($$with a as (insert into aircraft (airline_id, aircraft_type_id, registration)
  select a1, (select id from aircraft_types where icao_code = 'ZQ1'), 'XA-ZQA' from t returning id)
  insert into ids select 'ac', id from a$$, 'El administrador da de alta la aeronave');
select lives_ok($$select resolve_aircraft_request((select v from ids where k = 'r1'), 'created', (select v from ids where k = 'ac'), 'Lista')$$,
  'La solicitud queda creada con la aeronave');
select throws_ok($$select resolve_aircraft_request((select v from ids where k = 'r2'), 'rejected', null, '')$$, '22023', null, 'Rechazar pide un motivo');
select lives_ok($$select resolve_aircraft_request((select v from ids where k = 'r2'), 'rejected', null, 'Ese tipo no lo opera la aerolínea')$$,
  'El administrador rechaza con motivo');

-- El piloto ve el resultado y cancela la que sigue pendiente
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000ac13"}';
select lives_ok($$select cancel_aircraft_request((select v from ids where k = 'r3'))$$, 'El piloto cancela su solicitud pendiente');
select is((select r ->> 'status' || ' ' || (r -> 'aircraft' ->> 'registration') from jsonb_array_elements(get_aircraft_requests((select a1 from t)) -> 'requests') r
            where r ->> 'id' = (select v from ids where k = 'r1')::text), 'created XA-ZQA', 'El piloto ve su solicitud creada con la matrícula');
reset role;

select * from finish();
rollback;
