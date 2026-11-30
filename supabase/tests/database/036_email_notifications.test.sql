-- Avisos por correo: qué deja cada acción en la cola, preferencias del piloto,
-- toma y cierre de lotes por la Edge Function y permisos.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(39);

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000e601', 'admin@mail.test', '{"display_name":"Admin Correo"}'),
  ('00000000-0000-0000-0000-00000000e602', 'piloto@mail.test', '{"display_name":"Piloto Correo"}'),
  ('00000000-0000-0000-0000-00000000e603', 'aspirante@mail.test', '{"display_name":"Aspirante Correo"}');
insert into airlines (organization_id, slug, name, icao_code, is_active)
select id, 'correo-uno', 'Correo Uno', 'QCA', true from organizations where slug = 'lam';
insert into airports (icao_code, iata_code, name, city, country_code, latitude, longitude, elevation_ft, airport_type) values
  ('MMMX', 'MEX', 'Aeropuerto Internacional de la Ciudad de México', 'Ciudad de México', 'MX', 19.4363, -99.0721, 7316, 'large_airport'),
  ('MMGL', 'GDL', 'Aeropuerto Internacional de Guadalajara', 'Guadalajara', 'MX', 20.5218, -103.3112, 5016, 'large_airport')
on conflict (icao_code) do nothing;

create temp table t (a1 uuid, b738 bigint, mmmx bigint, mmgl bigint, pirep uuid, request uuid, membership uuid, ticket uuid,
                     tour uuid, enrollment uuid, event uuid, registration uuid) on commit drop;
insert into t (a1, b738, mmmx, mmgl)
select (select id from airlines where slug = 'correo-uno'), (select id from aircraft_types where icao_code = 'B738'),
       (select id from airports where icao_code = 'MMMX'), (select id from airports where icao_code = 'MMGL');
grant select, update on t to authenticated, service_role;
insert into airline_memberships (airline_id, user_id, roles, status)
select t.a1, m.uid, m.roles::airline_role[], 'active'::membership_status
  from t, (values ('00000000-0000-0000-0000-00000000e601'::uuid, '{pilot,airline_admin}'),
                  ('00000000-0000-0000-0000-00000000e602'::uuid, '{pilot}')) as m(uid, roles);
insert into aircraft (airline_id, aircraft_type_id, registration, base_airport_id, current_airport_id)
select a1, b738, 'XA-ML1', mmmx, mmmx from t;

create function pg_temp.queued(p_user uuid) returns text language sql security definer as $$
  select coalesce(string_agg(o.kind || ':' || coalesce(o.status, ''), ',' order by o.id), '')
    from private.email_outbox o where o.user_id = p_user
$$;
create function pg_temp.states(p_keys text[]) returns text language sql security definer as $$
  select string_agg(o.state, ',' order by o.id) from private.email_outbox o where o.dedupe_key = any (p_keys)
$$;
create function pg_temp.attempts(p_key text) returns int language sql security definer as $$
  select o.attempts::int from private.email_outbox o where o.dedupe_key = p_key
$$;
create function pg_temp.outbox_count() returns int language sql security definer as $$
  select count(*)::int from private.email_outbox
$$;
delete from private.email_outbox;

-- 1. Termina un vuelo: su PIREP por correo
with b as (
  insert into flight_bookings (airline_id, user_id, route_id, aircraft_id, expires_at)
  select a1, '00000000-0000-0000-0000-00000000e602', null, (select id from aircraft where registration = 'XA-ML1'), now() + interval '1 day' from t
  returning id, airline_id, aircraft_id
)
insert into flights (booking_id, airline_id, user_id, aircraft_id, aircraft_type_id, aircraft_registration, airline_icao, flight_number, callsign,
                     origin_airport_id, destination_airport_id, planned_distance_nm, planned_minutes, scheduled_departure_at, operation_type, network)
select b.id, b.airline_id, '00000000-0000-0000-0000-00000000e602', b.aircraft_id, (select b738 from t), 'XA-ML1', 'QCA', '610', 'QCA610',
       (select mmmx from t), (select mmgl from t), 250, 70, now(), 'passenger', 'IVAO'
  from b;
update flights set status = 'completed', started_at = now() - interval '1 hour', completed_at = now() where callsign = 'QCA610';
insert into flight_sessions (flight_id, user_id, airline_id, status, phase, ended_at)
select id, user_id, airline_id, 'completed', 'taxi_in', now() from flights where callsign = 'QCA610';
insert into pireps (flight_id, session_id, airline_id, user_id, aircraft_id, aircraft_type_id, aircraft_registration, callsign, flight_number,
                    origin_airport_id, destination_airport_id, arrival_airport_id, block_on_at, landing_at, block_minutes, distance_nm, score, status,
                    findings)
select f.id, s.id, f.airline_id, f.user_id, f.aircraft_id, f.aircraft_type_id, f.aircraft_registration, f.callsign, f.flight_number,
       f.origin_airport_id, f.destination_airport_id, f.destination_airport_id, now(), now(), 60, 250, 80, 'pending',
       '[{"code":"hard_landing","label":"Aterrizaje duro","value":-650,"unit":"fpm","threshold":-600,"penalty":10,"critical":false}]'
  from flights f join flight_sessions s on s.flight_id = f.id where f.callsign = 'QCA610';
update t set pirep = (select id from pireps where callsign = 'QCA610');
select is(pg_temp.queued('00000000-0000-0000-0000-00000000e602'), 'pirep_filed:pending', 'Al terminar el vuelo se encola su PIREP');

set local role authenticated;

-- 2. El piloto pide entrar a otra aerolínea, una aeronave y reporta una incidencia
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000e603"}';
select lives_ok($$insert into airline_memberships (airline_id, user_id, roles, status)
  select a1, '00000000-0000-0000-0000-00000000e603', '{pilot}', 'pending' from t$$, 'El aspirante pide entrar');
select is(pg_temp.queued('00000000-0000-0000-0000-00000000e603'), 'membership:pending', 'Recibe el aviso de solicitud pendiente');

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000e602"}';
select lives_ok($$update t set request = request_aircraft(a1, jsonb_build_object('aircraft_type_id', b738, 'registration', 'XA-ML2'))$$,
  'El piloto solicita una aeronave');
select lives_ok($$insert into support_tickets (airline_id, kind, module, title, details)
  select a1, 'error', 'Flight Booking', 'No puedo reservar', 'Aparece un error al reservar.' from t$$, 'El piloto reporta una incidencia');
reset role;
update t set ticket = (select id from support_tickets where title = 'No puedo reservar' and user_id = '00000000-0000-0000-0000-00000000e602');
set local role authenticated;
select is(pg_temp.queued('00000000-0000-0000-0000-00000000e602'), 'pirep_filed:pending', 'Pedir algo al staff no manda correo por sí solo');

-- 3. El staff responde
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000e601"}';
select lives_ok($$select review_pirep((select pirep from t), 'accepted', 'Buen vuelo')$$, 'El administrador acepta el PIREP');
select lives_ok($$select add_pirep_comment((select pirep from t), 'Cuida la razón de descenso')$$, 'El administrador comenta el PIREP');
select lives_ok($$select resolve_aircraft_request((select request from t), 'rejected', null, 'Ya hay suficientes 737')$$, 'Rechaza la solicitud de aeronave');
select lives_ok($$update airline_memberships set status = 'active' where id = (select id from airline_memberships where user_id = '00000000-0000-0000-0000-00000000e603')$$,
  'Aprueba al aspirante');
reset role;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000e601"}';
update support_tickets set status = 'resolved', response = 'Ya quedó, intenta de nuevo' where id = (select ticket from t);
set local role authenticated;
select is(pg_temp.queued('00000000-0000-0000-0000-00000000e602'),
  'pirep_filed:pending,pirep_reviewed:accepted,pirep_comment:staff,aircraft_request:rejected,support_ticket:resolved',
  'El piloto recibe la revisión, el comentario, la aeronave y la respuesta a su reporte');
select is(pg_temp.queued('00000000-0000-0000-0000-00000000e603'), 'membership:pending,membership:active', 'El aspirante recibe la aprobación');

-- 4. El piloto contesta: al staff no le llega correo por eso
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000e602"}';
select lives_ok($$select add_pirep_comment((select pirep from t), 'Entendido')$$, 'El piloto contesta');
select is(pg_temp.queued('00000000-0000-0000-0000-00000000e601'), '', 'Los comentarios del piloto no generan correo');

-- 5. Tours y eventos: inscripción pendiente, aprobada, rechazada y evento cancelado
reset role;
insert into tours (airline_id, created_by, code, name, status, auto_approve_same_airline)
select a1, '00000000-0000-0000-0000-00000000e601', 'MAIL-TOUR', 'Tour del Correo', 'published', false from t;
insert into events (airline_id, created_by, name, scenario, starts_at, ends_at, origin_airport_id, destination_airport_id, status)
select a1, '00000000-0000-0000-0000-00000000e601', 'Evento del Correo', 'same_origin_same_destination', now() + interval '1 day', now() + interval '2 days',
       mmmx, mmgl, 'published' from t;
update t set tour = (select id from tours where code = 'MAIL-TOUR'), event = (select id from events where name = 'Evento del Correo');
delete from private.email_outbox;
insert into tour_enrollments (tour_id, user_id, airline_id, status)
select tour, '00000000-0000-0000-0000-00000000e602', a1, 'pending' from t;
update t set enrollment = (select id from tour_enrollments where tour_id = t.tour);
insert into event_registrations (event_id, user_id, airline_id, status)
select event, '00000000-0000-0000-0000-00000000e602', a1, 'pending' from t;
update t set registration = (select id from event_registrations where event_id = t.event);
select is(pg_temp.queued('00000000-0000-0000-0000-00000000e602'), 'tour_enrollment:pending,event_registration:pending',
  'Inscribirse a un tour o evento avisa que está pendiente');
update tour_enrollments set status = 'approved', reviewed_by = '00000000-0000-0000-0000-00000000e601', reviewed_at = now() where id = (select enrollment from t);
update event_registrations set status = 'rejected', reviewed_by = '00000000-0000-0000-0000-00000000e601', reviewed_at = now(),
       review_comment = 'Cupo lleno' where id = (select registration from t);
select is(pg_temp.queued('00000000-0000-0000-0000-00000000e602'),
  'tour_enrollment:pending,event_registration:pending,tour_enrollment:approved,event_registration:rejected',
  'Y avisa cuando se aprueba o rechaza');
update event_registrations set status = 'pending', reviewed_by = null, reviewed_at = null where id = (select registration from t);
delete from private.email_outbox;
update events set status = 'cancelled', cancelled_at = now() where id = (select event from t);
select is(pg_temp.queued('00000000-0000-0000-0000-00000000e602'), 'event_cancelled:cancelled', 'Cancelar el evento avisa a los registrados');
update tour_enrollments set status = 'approved' where id = (select enrollment from t);
select is(pg_temp.outbox_count(), 1, 'Repetir un cambio no duplica avisos');

-- 6. Preferencias: quien apaga una categoría no la recibe
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000e602"}';
select is(get_email_preferences() - 'email' - 'can_instruct', '{"pireps": true, "requests": true, "staff_replies": true, "instructor": true}'::jsonb, 'Sin elegir, todo activado');
select is((set_email_preferences(true, false, true) ->> 'requests')::boolean, false, 'El piloto apaga los avisos de solicitudes');
select throws_ok($$select set_email_preferences(true, null, true)$$, '22004', null, 'Cada preferencia es obligatoria');
select throws_ok($$update email_preferences set requests = true$$, '42501', null, 'Las preferencias no se cambian directo');
reset role;
delete from private.email_outbox;
insert into tour_enrollments (tour_id, user_id, airline_id, status)
select tour, '00000000-0000-0000-0000-00000000e602', a1, 'pending' from t
on conflict do nothing;
update tour_enrollments set status = 'withdrawn' where id = (select enrollment from t);
insert into tour_enrollments (tour_id, user_id, airline_id, status)
select tour, '00000000-0000-0000-0000-00000000e602', a1, 'pending' from t;
select is(pg_temp.queued('00000000-0000-0000-0000-00000000e602'), '', 'Con solicitudes apagadas no se encola la inscripción');

-- 7. La Edge Function toma el lote, lo manda y lo cierra
delete from private.email_outbox;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000e601"}';
select private.enqueue_email('00000000-0000-0000-0000-00000000e602', 'pirep_filed', 'pireps', (select pirep from t), 'pending', 'x:1');
select private.enqueue_email('00000000-0000-0000-0000-00000000e602', 'support_ticket', 'staff_replies', (select ticket from t), 'resolved', 'x:2');
select private.enqueue_email('00000000-0000-0000-0000-00000000e602', 'tour_enrollment', 'pireps', gen_random_uuid(), 'approved', 'x:3');
set local role service_role;
create temp table batch on commit drop as select claim_email_batch(10) as b;
select is(jsonb_array_length((select b from batch)), 2, 'Entrega los avisos cuyo registro existe');
select is((select b -> 0 ->> 'to' from batch), 'piloto@mail.test', 'Con el correo del piloto');
select is((select b -> 0 -> 'data' ->> 'folio' from batch), (select folio from pireps where id = (select pirep from t)), 'Con el folio del PIREP');
select is((select b -> 0 -> 'data' -> 'findings' -> 0 ->> 'label' from batch), 'Aterrizaje duro', 'Con sus observaciones');
select is((select b -> 1 -> 'data' ->> 'response' from batch), 'Ya quedó, intenta de nuevo', 'Con la respuesta del staff');
select is(pg_temp.states('{x:3}'), 'skipped', 'Lo que ya no existe se descarta');
select is(jsonb_array_length(claim_email_batch(10)), 0, 'Lo que está mandándose no se toma dos veces');
select finish_email(((select b -> 0 ->> 'id' from batch))::bigint, true);
select finish_email(((select b -> 1 ->> 'id' from batch))::bigint, false, 'SMTP 535 credenciales');
select is(pg_temp.states('{x:1,x:2}'), 'sent,pending',
  'El enviado queda enviado y el que falló vuelve a la cola');
select is(jsonb_array_length(claim_email_batch(10)), 1, 'El que falló se vuelve a tomar');
select finish_email(((select b -> 1 ->> 'id' from batch))::bigint, false, 'EAUTH', true);
select is(pg_temp.attempts('x:2'), 1, 'Un error del servidor de correo no gasta intentos');
reset role;
update private.email_outbox set created_at = now() - interval '3 days' where dedupe_key = 'x:2';
set local role service_role;
select is(jsonb_array_length(claim_email_batch(10)), 0, 'Lo de hace más de dos días caduca');

-- 8. Permisos
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000e602"}';
select throws_ok($$select claim_email_batch(10)$$, '42501', null, 'Un piloto no puede tomar correos de la cola');
select throws_ok($$select get_email_status()$$, '42501', null, 'Solo el superadministrador ve el estado del envío');
select throws_ok($$select send_test_email()$$, '42501', null, 'Ni manda correos de prueba');
reset role;
update profiles set account_status = 'active' where id = '00000000-0000-0000-0000-00000000e601';
select private.grant_superadmin('admin@mail.test');
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000e601"}';
select lives_ok($$select send_test_email()$$, 'El superadministrador se manda un correo de prueba');
select is((get_email_status() ->> 'pending')::int >= 1, true, 'Y ve que está pendiente');

select * from finish();
rollback;
