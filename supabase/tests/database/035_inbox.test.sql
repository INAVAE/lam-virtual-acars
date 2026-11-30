-- Buzón: pendientes según el rol de cada quien y avisos de lo que otros
-- resolvieron sobre lo suyo, con leído / no leído.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(24);

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000b501', 'admin@inbox.test', '{"display_name":"Admin Buzón"}'),
  ('00000000-0000-0000-0000-00000000b502', 'ops@inbox.test', '{"display_name":"Jefe Buzón"}'),
  ('00000000-0000-0000-0000-00000000b503', 'p1@inbox.test', '{"display_name":"Piloto Buzón"}'),
  ('00000000-0000-0000-0000-00000000b504', 'p2@inbox.test', '{"display_name":"Aspirante Buzón"}'),
  ('00000000-0000-0000-0000-00000000b505', 'otro@inbox.test', '{"display_name":"Otro Buzón"}');
insert into airlines (organization_id, slug, name, icao_code, is_active)
select id, x.slug, x.name, x.icao, true from organizations, (values ('inbox-uno', 'Buzón Uno', 'QBA'), ('inbox-dos', 'Buzón Dos', 'QBB')) x(slug, name, icao)
 where organizations.slug = 'lam';
insert into airports (icao_code, iata_code, name, city, country_code, latitude, longitude, elevation_ft, airport_type) values
  ('MMMX', 'MEX', 'Aeropuerto Internacional de la Ciudad de México', 'Ciudad de México', 'MX', 19.4363, -99.0721, 7316, 'large_airport'),
  ('MMGL', 'GDL', 'Aeropuerto Internacional de Guadalajara', 'Guadalajara', 'MX', 20.5218, -103.3112, 5016, 'large_airport')
on conflict (icao_code) do nothing;

create temp table t (a1 uuid, a2 uuid, b738 bigint, mmmx bigint, mmgl bigint, pirep uuid, request uuid, membership uuid) on commit drop;
insert into t (a1, a2, b738, mmmx, mmgl)
select (select id from airlines where slug = 'inbox-uno'), (select id from airlines where slug = 'inbox-dos'),
       (select id from aircraft_types where icao_code = 'B738'),
       (select id from airports where icao_code = 'MMMX'), (select id from airports where icao_code = 'MMGL');
grant select, update on t to authenticated;
insert into airline_memberships (airline_id, user_id, roles, status)
select t.a1, m.uid, m.roles::airline_role[], 'active'::membership_status
  from t, (values ('00000000-0000-0000-0000-00000000b501'::uuid, '{pilot,airline_admin}'), ('00000000-0000-0000-0000-00000000b502'::uuid, '{pilot,ops_chief}'),
                  ('00000000-0000-0000-0000-00000000b503'::uuid, '{pilot}')) as m(uid, roles)
union all select a2, '00000000-0000-0000-0000-00000000b505', '{pilot,airline_admin}', 'active' from t
union all select a1, '00000000-0000-0000-0000-00000000b504', '{pilot}', 'pending' from t;
update t set membership = (select id from airline_memberships where user_id = '00000000-0000-0000-0000-00000000b504');
insert into aircraft (airline_id, aircraft_type_id, registration, base_airport_id, current_airport_id)
select a1, b738, 'XA-BZ1', mmmx, mmmx from t;

-- Un PIREP pendiente del piloto.
with b as (
  insert into flight_bookings (airline_id, user_id, route_id, aircraft_id, expires_at)
  select a1, '00000000-0000-0000-0000-00000000b503', null, (select id from aircraft where registration = 'XA-BZ1'), now() + interval '1 day' from t
  returning id, airline_id, aircraft_id
)
insert into flights (booking_id, airline_id, user_id, aircraft_id, aircraft_type_id, aircraft_registration, airline_icao, flight_number, callsign,
                     origin_airport_id, destination_airport_id, planned_distance_nm, planned_minutes, scheduled_departure_at, operation_type, network)
select b.id, b.airline_id, '00000000-0000-0000-0000-00000000b503', b.aircraft_id, (select b738 from t), 'XA-BZ1', 'QBA', '510', 'QBA510',
       (select mmmx from t), (select mmgl from t), 250, 70, now(), 'passenger', 'IVAO'
  from b;
update flights set status = 'completed', started_at = now() - interval '1 hour', completed_at = now() where callsign = 'QBA510';
insert into flight_sessions (flight_id, user_id, airline_id, status, phase, ended_at)
select id, user_id, airline_id, 'completed', 'taxi_in', now() from flights where callsign = 'QBA510';
insert into pireps (flight_id, session_id, airline_id, user_id, aircraft_id, aircraft_type_id, aircraft_registration, callsign, flight_number,
                    origin_airport_id, destination_airport_id, arrival_airport_id, block_on_at, landing_at, block_minutes, distance_nm, score, status)
select f.id, s.id, f.airline_id, f.user_id, f.aircraft_id, f.aircraft_type_id, f.aircraft_registration, f.callsign, f.flight_number,
       f.origin_airport_id, f.destination_airport_id, f.destination_airport_id, now(), now(), 60, 250, 80, 'pending'
  from flights f join flight_sessions s on s.flight_id = f.id where f.callsign = 'QBA510';
update t set pirep = (select id from pireps where callsign = 'QBA510');

create function pg_temp.kinds(p jsonb, p_key text) returns text language sql as $$
  select coalesce(string_agg(x ->> 'kind', ',' order by x ->> 'kind'), '') from jsonb_array_elements(p -> p_key) x
$$;
create function pg_temp.task_count(p jsonb, p_kind text) returns int language sql as $$
  select coalesce(sum((x ->> 'count')::int), 0)::int from jsonb_array_elements(p -> 'tasks') x where x ->> 'kind' = p_kind
$$;

set local role authenticated;

-- El piloto pide una aeronave y reporta una incidencia
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000b503"}';
select lives_ok($$update t set request = request_aircraft(a1, jsonb_build_object('aircraft_type_id', b738, 'registration', 'XA-BZ2'))$$,
  'El piloto solicita una aeronave');
select lives_ok($$insert into support_tickets (airline_id, kind, module, title, details)
  select a1, 'error', 'Flight Booking', 'No puedo reservar', 'Aparece un error al reservar.' from t$$, 'El piloto reporta una incidencia');
select is(pg_temp.kinds(get_inbox(), 'tasks'), '', 'El piloto no tiene pendientes que atender');
select throws_ok($$select get_inbox() from (select set_config('request.jwt.claims', '{}', true)) x$$, '28000', null, 'Sin sesión no hay buzón');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000b503"}';

-- El jefe de operaciones: PIREP por revisar y reportes, no solicitudes de ingreso ni de aeronave
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000b502"}';
select is(pg_temp.kinds(get_inbox(), 'tasks'), 'pirep_review,support_ticket', 'El jefe de operaciones ve PIREP por revisar y reportes nuevos');
select is((get_inbox() -> 'tasks' -> 0 ->> 'airline_code'), 'QBA', 'El pendiente dice de qué aerolínea es');
select is((select x ->> 'first_id' from jsonb_array_elements(get_inbox() -> 'tasks') x where x ->> 'kind' = 'pirep_review'), (select pirep::text from t),
  'Con un solo pendiente, lleva directo a él');

-- El administrador: todo lo de su aerolínea
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000b501"}';
select is(pg_temp.kinds(get_inbox(), 'tasks'), 'aircraft_request,membership,pirep_review,support_ticket',
  'El administrador ve PIREP, ingreso, aeronave y reportes');

-- El administrador de otra aerolínea no ve nada de esta
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000b505"}';
select is(pg_temp.kinds(get_inbox(), 'tasks'), '', 'Otra aerolínea no ve los pendientes ajenos');

-- El administrador revisa, comenta y resuelve
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000b501"}';
select lives_ok($$select review_pirep((select pirep from t), 'accepted', 'Buen vuelo')$$, 'El administrador acepta el PIREP');
select is(pg_temp.task_count(get_inbox(), 'pirep_review'), 0, 'El PIREP revisado sale de sus pendientes');
select lives_ok($$select add_pirep_comment((select pirep from t), 'Revisa el combustible la próxima vez')$$, 'El administrador comenta el PIREP');
select lives_ok($$select resolve_aircraft_request((select request from t), 'rejected', null, 'Ya hay suficientes 737')$$, 'Rechaza la solicitud de aeronave');
select lives_ok($$update airline_memberships set status = 'active' where id = (select membership from t)$$, 'Aprueba al aspirante');
select is(pg_temp.kinds(get_inbox(), 'tasks'), 'support_ticket', 'Solo le queda el reporte');

-- El piloto recibe los avisos sin leer
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000b503"}';
select is(pg_temp.kinds(get_inbox(), 'updates'), 'aircraft_request,pirep_comment,pirep_reviewed', 'El piloto recibe la revisión, el comentario y la solicitud resuelta');
select is((select count(*)::int from jsonb_array_elements(get_inbox() -> 'updates') x where (x ->> 'unread')::boolean), 3, 'Los tres sin leer');
select is((select x ->> 'actor' from jsonb_array_elements(get_inbox() -> 'updates') x where x ->> 'kind' = 'pirep_reviewed'), 'Admin Buzón',
  'Dice quién lo revisó');
select lives_ok($$select mark_inbox_seen()$$, 'Marca sus avisos como leídos');
select is((select count(*)::int from jsonb_array_elements(get_inbox() -> 'updates') x where (x ->> 'unread')::boolean), 0, 'Ya no hay avisos sin leer');
select is(mark_inbox_seen(now() - interval '1 day') >= now(), true, 'Marcar una fecha anterior no regresa los avisos a no leídos');
select throws_ok($$update inbox_state set seen_at = now() - interval '9 days'$$, '42501', null, 'El estado del buzón no se cambia directo');

-- El piloto contesta: el administrador que revisó recibe el aviso
select lives_ok($$select add_pirep_comment((select pirep from t), 'Entendido, gracias')$$, 'El piloto contesta');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000b501"}';
select is(pg_temp.kinds(get_inbox(), 'updates'), 'pirep_comment', 'Quien revisó recibe la respuesta del piloto');

select * from finish();
rollback;
