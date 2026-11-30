-- Avisos por correo de los entrenamientos: inscripción, confirmación, cambio de
-- horario y cancelación; datos que recibe la plantilla y preferencias.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(16);

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000e701', 'jefe@trn.test', '{"display_name":"Jefe Training"}'),
  ('00000000-0000-0000-0000-00000000e702', 'alumna@trn.test', '{"display_name":"Alumna Training"}'),
  ('00000000-0000-0000-0000-00000000e703', 'alumno@trn.test', '{"display_name":"Alumno Training"}');
insert into airlines (organization_id, slug, name, icao_code, is_active)
select id, 'trn-correo', 'Training Correo', 'QTC', true from organizations where slug = 'lam';
insert into airline_memberships (airline_id, user_id, roles, status)
select a.id, m.uid, m.roles::airline_role[], 'active'::membership_status
  from airlines a, (values ('00000000-0000-0000-0000-00000000e701'::uuid, '{pilot,airline_admin}'),
                           ('00000000-0000-0000-0000-00000000e702'::uuid, '{pilot}'),
                           ('00000000-0000-0000-0000-00000000e703'::uuid, '{pilot}')) as m(uid, roles)
 where a.slug = 'trn-correo';

create temp table t (trn uuid, reg_a uuid, reg_b uuid) on commit drop;
insert into t default values;
grant select, update on t to authenticated, service_role;

create function pg_temp.queued(p_user uuid) returns text language sql security definer as $$
  select coalesce(string_agg(o.kind || ':' || coalesce(o.status, ''), ',' order by o.id), '')
    from private.email_outbox o where o.user_id = p_user
$$;
create function pg_temp.payload(p_reg uuid) returns jsonb language sql security definer as $$
  select private.email_payload('training_registration', p_reg, 'approved')
$$;
delete from private.email_outbox;

set local role authenticated;

-- 1. Se programa y los pilotos se inscriben
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000e701"}';
select lives_ok($$update t set trn = save_training(null, jsonb_build_object(
  'title', 'Aproximaciones RNP', 'category', 'navigation', 'level', 'intermediate',
  'description', 'Briefing y práctica de aproximaciones RNP.',
  'starts_at', date_trunc('hour', now()) + interval '3 days', 'ends_at', date_trunc('hour', now()) + interval '3 days 2 hours',
  'capacity', 10, 'airline_id', (select id from airlines where slug = 'trn-correo'),
  'instructors', jsonb_build_array(jsonb_build_object('user_id', '00000000-0000-0000-0000-00000000e701'),
                                   jsonb_build_object('name', 'Cap. Externa')),
  'discord_url', 'https://discord.gg/lamvirtual', 'discord_channel', '#training-rnp',
  'materials_url', 'https://example.com/rnp.pdf'))$$, 'El jefe programa el entrenamiento');
select is(pg_temp.queued('00000000-0000-0000-0000-00000000e701'), '', 'Programarlo no le manda correo al instructor');

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000e702"}';
select lives_ok($$update t set reg_a = register_training(trn, 'Primera vez con RNP')$$, 'La alumna se inscribe');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000e703"}';
select lives_ok($$update t set reg_b = register_training(trn)$$, 'El alumno se inscribe');
select is(pg_temp.queued('00000000-0000-0000-0000-00000000e702'), 'training_registration:pending', 'La alumna recibe «inscripción pendiente»');

-- 2. Confirmación con todos los datos
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000e701"}';
select lives_ok($$select review_training_registration((select reg_a from t), true, 'Trae tus cartas RNP')$$, 'El instructor confirma a la alumna');
select lives_ok($$select review_training_registration((select reg_b from t), false, 'Cupo reservado para tripulaciones')$$, 'Y no aprueba al alumno');
select is(pg_temp.queued('00000000-0000-0000-0000-00000000e702'), 'training_registration:pending,training_registration:approved',
  'La alumna recibe la confirmación');
select is(pg_temp.queued('00000000-0000-0000-0000-00000000e703'), 'training_registration:pending,training_registration:rejected',
  'El alumno recibe el rechazo');
reset role;
select is((select jsonb_build_object('folio_ok', p ->> 'folio' ~ '^TRN-', 'instructors', p -> 'instructors', 'discord', p ->> 'discord_channel',
                                     'comment', p ->> 'comment', 'by', p ->> 'by', 'level', p ->> 'level', 'status', p ->> 'current_status',
                                     'path_ok', p ->> 'path' = 'training/' || (select trn from t))
             from pg_temp.payload((select reg_a from t)) p),
  jsonb_build_object('folio_ok', true, 'instructors', jsonb_build_array('Jefe Training', 'Cap. Externa'), 'discord', '#training-rnp',
                     'comment', 'Trae tus cartas RNP', 'by', 'Jefe Training', 'level', 'intermediate', 'status', 'approved', 'path_ok', true),
  'La plantilla recibe folio, instructores, Discord, comentario y estado');
set local role authenticated;

-- 3. Cambia el horario: avisa a los inscritos vigentes (no al rechazado); editar otra cosa no avisa
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000e701"}';
select lives_ok($$select save_training(trn, jsonb_build_object(
  'title', 'Aproximaciones RNP (AR)', 'category', 'navigation', 'level', 'intermediate',
  'starts_at', date_trunc('hour', now()) + interval '3 days', 'ends_at', date_trunc('hour', now()) + interval '3 days 2 hours',
  'capacity', 10, 'airline_id', (select id from airlines where slug = 'trn-correo'),
  'instructors', jsonb_build_array(jsonb_build_object('user_id', '00000000-0000-0000-0000-00000000e701'), jsonb_build_object('name', 'Cap. Externa')),
  'discord_url', 'https://discord.gg/lamvirtual', 'discord_channel', '#training-rnp')) from t$$, 'Cambiar el título');
select is(pg_temp.queued('00000000-0000-0000-0000-00000000e702'), 'training_registration:pending,training_registration:approved',
  'Cambiar el título no manda correo');
select lives_ok($$select save_training(trn, jsonb_build_object(
  'title', 'Aproximaciones RNP (AR)', 'category', 'navigation', 'level', 'intermediate',
  'starts_at', date_trunc('hour', now()) + interval '4 days', 'ends_at', date_trunc('hour', now()) + interval '4 days 2 hours',
  'capacity', 10, 'airline_id', (select id from airlines where slug = 'trn-correo'),
  'instructors', jsonb_build_array(jsonb_build_object('user_id', '00000000-0000-0000-0000-00000000e701'), jsonb_build_object('name', 'Cap. Externa')),
  'discord_url', 'https://discord.gg/lamvirtual', 'discord_channel', '#training-rnp')) from t$$, 'Moverlo un día');
select is((select pg_temp.queued('00000000-0000-0000-0000-00000000e702') || ' | ' || pg_temp.queued('00000000-0000-0000-0000-00000000e703')),
  'training_registration:pending,training_registration:approved,training_rescheduled:approved | training_registration:pending,training_registration:rejected',
  'Solo la alumna confirmada recibe el cambio de horario');

-- 4. Cancelación, respetando a quien apagó sus avisos
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000e702"}';
select set_email_preferences(true, false, true);
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000e701"}';
select lives_ok($$select cancel_training((select trn from t), 'El instructor no está disponible')$$, 'Se cancela el entrenamiento');
select is(pg_temp.queued('00000000-0000-0000-0000-00000000e702'),
  'training_registration:pending,training_registration:approved,training_rescheduled:approved',
  'Con «Mis solicitudes e inscripciones» apagado no llega la cancelación');

select * from finish();
rollback;
