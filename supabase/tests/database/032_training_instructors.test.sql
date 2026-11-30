-- Training: varios instructores (de LAM y externos) por entrenamiento.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(18);

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000fe11', 'admin@tri.test', '{"display_name":"Admin Instructores"}'),
  ('00000000-0000-0000-0000-00000000fe12', 'uno@tri.test', '{"display_name":"Instructora Uno"}'),
  ('00000000-0000-0000-0000-00000000fe13', 'dos@tri.test', '{"display_name":"Instructor Dos"}'),
  ('00000000-0000-0000-0000-00000000fe14', 'p1@tri.test', '{"display_name":"Participante Uno"}');
insert into airlines (organization_id, slug, name, icao_code, is_active)
select id, 'tri-uno', 'Instructores Uno', 'QTI', true from organizations where organizations.slug = 'lam';
insert into airline_memberships (airline_id, user_id, roles, status)
select (select id from airlines where slug = 'tri-uno'), u::uuid, r::airline_role[], 'active'::membership_status
  from (values ('00000000-0000-0000-0000-00000000fe11', '{pilot,airline_admin}'), ('00000000-0000-0000-0000-00000000fe12', '{pilot}'),
               ('00000000-0000-0000-0000-00000000fe13', '{pilot}'), ('00000000-0000-0000-0000-00000000fe14', '{pilot}')) m(u, r);

create temp table ids (k text primary key, v uuid) on commit drop;
grant all on ids to authenticated;
create function pg_temp.trn(p jsonb) returns jsonb language sql as $$
  select jsonb_build_object('title', 'Aproximaciones RNP', 'category', 'navigation', 'starts_at', now() + interval '3 days',
                            'ends_at', now() + interval '3 days 2 hours') || p $$;
grant execute on function pg_temp.trn(jsonb) to authenticated;

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000fe11"}';

select lives_ok($$insert into ids select 'trn', save_training(null, pg_temp.trn(jsonb_build_object('instructors', jsonb_build_array(
  jsonb_build_object('user_id', '00000000-0000-0000-0000-00000000fe12'),
  jsonb_build_object('name', 'Cap. Externo'),
  jsonb_build_object('user_id', '00000000-0000-0000-0000-00000000fe13')))))$$, 'Se programa con tres instructores');
select is((select jsonb_array_length(get_training((select v from ids where k = 'trn')) -> 'instructors')), 3, 'Guarda los tres instructores');
select is((select get_training((select v from ids where k = 'trn')) -> 'instructors' -> 1 ->> 'display_name'), 'Cap. Externo', 'Respeta el orden');
select is((select get_training((select v from ids where k = 'trn')) -> 'instructors' -> 2 ->> 'display_name'), 'Instructor Dos',
  'Un instructor de LAM muestra su nombre de piloto');

select throws_ok($$select save_training(null, pg_temp.trn(jsonb_build_object('instructors', '[]'::jsonb)))$$, '22023', null, 'Sin instructores no se programa');
select throws_ok($$select save_training(null, pg_temp.trn(jsonb_build_object('instructors', jsonb_build_array(
  jsonb_build_object('user_id', '00000000-0000-0000-0000-00000000fe12'), jsonb_build_object('user_id', '00000000-0000-0000-0000-00000000fe12')))))$$,
  '22023', null, 'El mismo piloto no se repite');
select throws_ok($$select save_training(null, pg_temp.trn(jsonb_build_object('instructors', jsonb_build_array(
  jsonb_build_object('name', 'Ana Pérez'), jsonb_build_object('name', ' ana pérez ')))))$$, '22023', null, 'El mismo nombre externo no se repite');
select throws_ok($$select save_training(null, pg_temp.trn(jsonb_build_object('instructors', jsonb_build_array(
  jsonb_build_object('name', 'A1'), jsonb_build_object('name', 'A2'), jsonb_build_object('name', 'A3'), jsonb_build_object('name', 'A4'),
  jsonb_build_object('name', 'A5'), jsonb_build_object('name', 'A6'), jsonb_build_object('name', 'A7')))))$$,
  '22023', null, 'Máximo seis instructores');
select throws_ok($$select * from training_instructors$$, '42501', null, 'La tabla no se lee directo');

-- Los dos instructores de LAM administran y no se inscriben
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000fe13"}';
select ok((select (get_training((select v from ids where k = 'trn')) ->> 'can_manage')::boolean), 'El segundo instructor de LAM también administra');
select throws_ok($$select register_training((select v from ids where k = 'trn'))$$, 'P0001', null, 'Un instructor no se inscribe');
select lives_ok($$select search_training_instructors('Instru')$$, 'Un instructor busca pilotos para sumar instructores');
select ok((select jsonb_array_length(search_training_instructors('')) >= 4), 'Sin texto devuelve la lista completa de pilotos activos');

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000fe14"}';
select lives_ok($$insert into ids select 'r1', register_training((select v from ids where k = 'trn'))$$, 'Un piloto se inscribe');
select throws_ok($$select search_training_instructors('Instru')$$, '42501', null, 'Un piloto sin entrenamientos a su cargo no busca instructores');

-- Quien ya está inscrito no se nombra instructor
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000fe12"}';
select throws_ok($$select save_training((select v from ids where k = 'trn'), pg_temp.trn(jsonb_build_object('instructors', jsonb_build_array(
  jsonb_build_object('user_id', '00000000-0000-0000-0000-00000000fe12'), jsonb_build_object('user_id', '00000000-0000-0000-0000-00000000fe14')))))$$,
  'P0001', null, 'Un participante inscrito no se nombra instructor');
select lives_ok($$select save_training((select v from ids where k = 'trn'), pg_temp.trn(jsonb_build_object('instructors', jsonb_build_array(
  jsonb_build_object('user_id', '00000000-0000-0000-0000-00000000fe12')))))$$, 'Un instructor edita la lista');

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000fe13"}';
select ok(not (select (get_training((select v from ids where k = 'trn')) ->> 'can_manage')::boolean), 'Quien sale de la lista deja de administrar');
reset role;

select * from finish();
rollback;
