-- Entrenamientos: avisos al instructor por cada inscripción, recordatorio 3 horas
-- antes (piloto e instructor) y la preferencia «Si impartes entrenamientos».
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(14);

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000e801', 'jefa@rem.test', '{"display_name":"Jefa Recordatorio"}'),
  ('00000000-0000-0000-0000-00000000e802', 'instructor@rem.test', '{"display_name":"Instructor Recordatorio"}'),
  ('00000000-0000-0000-0000-00000000e803', 'alumna@rem.test', '{"display_name":"Alumna Recordatorio"}'),
  ('00000000-0000-0000-0000-00000000e804', 'tardio@rem.test', '{"display_name":"Alumno Tardío"}');
insert into airlines (organization_id, slug, name, icao_code, is_active)
select id, 'rem-correo', 'Recordatorio Correo', 'QRC', true from organizations where slug = 'lam';
insert into airline_memberships (airline_id, user_id, roles, status)
select a.id, m.uid, m.roles::airline_role[], 'active'::membership_status
  from airlines a, (values ('00000000-0000-0000-0000-00000000e801'::uuid, '{pilot,airline_admin}'),
                           ('00000000-0000-0000-0000-00000000e802'::uuid, '{pilot}'),
                           ('00000000-0000-0000-0000-00000000e803'::uuid, '{pilot}'),
                           ('00000000-0000-0000-0000-00000000e804'::uuid, '{pilot}')) as m(uid, roles)
 where a.slug = 'rem-correo';

create temp table t (trn uuid, reg_a uuid, reg_b uuid) on commit drop;
insert into t default values;
grant select, update on t to authenticated, service_role;

create function pg_temp.queued(p_user uuid) returns text language sql security definer as $$
  select coalesce(string_agg(o.kind || ':' || coalesce(o.status, ''), ',' order by o.id), '')
    from private.email_outbox o where o.user_id = p_user
$$;
create function pg_temp.payload(p_kind text, p_ref uuid, p_status text) returns jsonb language sql security definer as $$
  select private.email_payload(p_kind, p_ref, p_status)
$$;
delete from private.email_outbox;

set local role authenticated;

-- 1. La jefa programa con un instructor de LAM y uno externo; la alumna se inscribe
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000e801"}';
select lives_ok($$update t set trn = save_training(null, jsonb_build_object(
  'title', 'CRM en cabina', 'category', 'safety', 'level', 'basic',
  'starts_at', now() + interval '1 day', 'ends_at', now() + interval '1 day 2 hours', 'capacity', 5,
  'instructors', jsonb_build_array(jsonb_build_object('user_id', '00000000-0000-0000-0000-00000000e802'),
                                   jsonb_build_object('name', 'Capitán Invitado')),
  'discord_url', 'https://discord.gg/lamvirtual', 'discord_channel', '#crm'))$$, 'La jefa programa el entrenamiento');

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000e803"}';
select lives_ok($$update t set reg_a = register_training(trn, 'Quiero repasar CRM')$$, 'La alumna se inscribe');
select is(pg_temp.queued('00000000-0000-0000-0000-00000000e802') || ' | ' || pg_temp.queued('00000000-0000-0000-0000-00000000e801'),
  'training_instructor:new_registration | training_instructor:new_registration',
  'El instructor de LAM y quien lo programó reciben «inscripción nueva»');
select is((select get_email_preferences() ->> 'can_instruct'), 'false', 'A la alumna no se le ofrece la preferencia de instructor');

-- 2. El instructor apaga sus avisos de instructor; la otra inscripción solo avisa a la jefa
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000e802"}';
select is((select get_email_preferences() ->> 'can_instruct'), 'true', 'Al instructor sí se le ofrece');
select is((select set_email_preferences(true, true, true, false) ->> 'instructor'), 'false', 'El instructor apaga «Si impartes entrenamientos»');
select is((select set_email_preferences(true, false, true) ->> 'instructor'), 'false', 'Guardar sin ese dato no la vuelve a encender');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000e804"}';
select lives_ok($$update t set reg_b = register_training(trn)$$, 'Otro piloto se inscribe');
select is(pg_temp.queued('00000000-0000-0000-0000-00000000e802') || ' | ' || pg_temp.queued('00000000-0000-0000-0000-00000000e801'),
  'training_instructor:new_registration | training_instructor:new_registration,training_instructor:new_registration',
  'Con la preferencia apagada el instructor ya no recibe el aviso');
reset role;
select is((select jsonb_build_object('pilot', p ->> 'pilot', 'notes', p ->> 'notes', 'pending', p -> 'pending_count', 'capacity', p -> 'capacity')
             from pg_temp.payload('training_instructor', (select reg_a from t), 'new_registration') p),
  jsonb_build_object('pilot', 'Alumna Recordatorio', 'notes', 'Quiero repasar CRM', 'pending', 2, 'capacity', 5),
  'El aviso al instructor trae al piloto, su nota y cómo va el cupo');

-- 3. Recordatorio 3 horas antes: a la alumna confirmada hace tiempo, no al confirmado tarde
update training_registrations set status = 'approved', reviewed_at = now() - interval '2 days' where id = (select reg_a from t);
update training_registrations set status = 'approved', reviewed_at = now() where id = (select reg_b from t);
update trainings set starts_at = now() + interval '2 hours', ends_at = now() + interval '4 hours' where id = (select trn from t);
delete from private.email_outbox;
update email_preferences set instructor = true where user_id = '00000000-0000-0000-0000-00000000e802';
select ok(private.enqueue_training_reminders() >= 2, 'Se encolan los recordatorios del entrenamiento que empieza en 2 horas');
select is(pg_temp.queued('00000000-0000-0000-0000-00000000e803') || ' | ' || pg_temp.queued('00000000-0000-0000-0000-00000000e804')
          || ' | ' || pg_temp.queued('00000000-0000-0000-0000-00000000e802'),
  'training_reminder:approved |  | training_instructor:reminder',
  'Recordatorio a la alumna y al instructor; quien se confirmó dentro de las 3 horas no lo recibe');
select private.enqueue_training_reminders();
select is((select count(*)::int from private.email_outbox where kind in ('training_reminder', 'training_instructor')), 2,
  'Correr el recordatorio otra vez no lo duplica');
select is((select jsonb_build_object('approved', p -> 'approved_count', 'participants', p -> 'participants')
             from pg_temp.payload('training_instructor', (select trn from t), 'reminder') p),
  jsonb_build_object('approved', 2, 'participants', jsonb_build_array('Alumna Recordatorio', 'Alumno Tardío')),
  'El recordatorio del instructor lleva la lista de confirmados');

select * from finish();
rollback;
