-- =============================================================================
-- LAM Virtual ACARS — Training: varios instructores por entrenamiento
--
-- - Un entrenamiento lleva de 1 a 6 instructores, en orden: pilotos de LAM
--   (cuenta activa) o externos (solo el nombre), mezclados como se quiera.
-- - Cada instructor de LAM administra el entrenamiento igual que su creador:
--   lo edita, lo cancela, confirma inscripciones y pasa lista.
-- - Un instructor no se inscribe como participante, y a quien ya tiene una
--   inscripción pendiente o aprobada no se le nombra instructor.
-- - Los datos de trainings.instructor_id / instructor_name pasan a la tabla
--   nueva y esas columnas se eliminan.
-- =============================================================================

create table public.training_instructors (
  id          uuid primary key default gen_random_uuid(),
  training_id uuid not null references public.trainings (id) on delete cascade,
  position    smallint not null check (position between 1 and 6),
  user_id     uuid references public.profiles (id) on delete cascade,
  name        text check (char_length(btrim(name)) between 2 and 80),
  created_at  timestamptz not null default now(),
  unique (training_id, position),
  check ((user_id is null) <> (name is null))
);
comment on table public.training_instructors is 'Instructores de cada entrenamiento (1 a 6): piloto de LAM (user_id) o externo (name).';
create unique index training_instructors_user_uidx on public.training_instructors (training_id, user_id) where user_id is not null;
create unique index training_instructors_name_uidx on public.training_instructors (training_id, lower(btrim(name))) where name is not null;
create index training_instructors_user_idx on public.training_instructors (user_id);

alter table public.training_instructors enable row level security;
revoke all on public.training_instructors from anon, authenticated;

insert into public.training_instructors (training_id, position, user_id, name)
select t.id, 1, t.instructor_id, case when t.instructor_id is null then btrim(t.instructor_name) end
  from public.trainings t
 where t.instructor_id is not null or t.instructor_name is not null;

alter table public.trainings drop column instructor_id, drop column instructor_name;
comment on table public.trainings is 'Entrenamientos (folio TRN-AAAA-NNNN): tema, horario UTC, cupo y canal de Discord. Instructores en training_instructors.';

-- -----------------------------------------------------------------------------
-- Permisos
-- -----------------------------------------------------------------------------
create or replace function private.can_manage_training(p_training_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_org_admin() or exists (
    select 1 from public.trainings t
      join public.profiles p on p.id = (select auth.uid())
     where t.id = p_training_id and p.account_status = 'active'
       and (t.created_by = p.id
            or exists (select 1 from public.training_instructors ti where ti.training_id = t.id and ti.user_id = p.id))
  );
$$;

-- Instructores de un entrenamiento, en orden.
create function private.training_instructors_json(p_training_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'user_id', ti.user_id,
           'display_name', coalesce(p.display_name, ti.name),
           'pilot_number', p.pilot_number,
           'avatar_url', p.avatar_url)
         order by ti.position), '[]'::jsonb)
    from public.training_instructors ti
    left join public.profiles p on p.id = ti.user_id
   where ti.training_id = p_training_id;
$$;
revoke all on function private.training_instructors_json(uuid) from public;
grant execute on function private.training_instructors_json(uuid) to authenticated;

create or replace function private.training_json(t public.trainings)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', t.id, 'folio', t.folio, 'title', t.title, 'category', t.category, 'level', t.level,
    'description', t.description, 'starts_at', t.starts_at, 'ends_at', t.ends_at, 'capacity', t.capacity,
    'status', t.status, 'cancel_reason', t.cancel_reason,
    'discord_url', t.discord_url, 'discord_channel', t.discord_channel, 'materials_url', t.materials_url,
    'aircraft_type', (select jsonb_build_object('id', at.id, 'icao_code', at.icao_code, 'model', at.model) from public.aircraft_types at where at.id = t.aircraft_type_id),
    'airline', (select jsonb_build_object('id', a.id, 'name', a.name, 'icao_code', a.icao_code, 'logo_path', a.logo_path, 'brand_primary_color', a.brand_primary_color)
                  from public.airlines a where a.id = t.airline_id),
    'instructors', private.training_instructors_json(t.id),
    'created_by', (select jsonb_build_object('user_id', p.id, 'display_name', p.display_name, 'pilot_number', p.pilot_number)
                     from public.profiles p where p.id = t.created_by),
    'approved', (select count(*) from public.training_registrations r where r.training_id = t.id and r.status = 'approved'),
    'pending', (select count(*) from public.training_registrations r where r.training_id = t.id and r.status = 'pending'),
    'completed', (select count(*) from public.training_registrations r where r.training_id = t.id and r.result = 'completed'),
    'my_registration', (select jsonb_build_object('id', r.id, 'status', r.status, 'result', r.result, 'review_comment', r.review_comment,
                                                  'notes', r.notes, 'created_at', r.created_at)
                          from public.training_registrations r where r.training_id = t.id and r.user_id = (select auth.uid())),
    'can_manage', private.can_manage_training(t.id)
  );
$$;

-- -----------------------------------------------------------------------------
-- Consultar
-- -----------------------------------------------------------------------------
create or replace function public.get_training(p_training_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  t public.trainings;
  v_manage boolean;
begin
  if v_uid is null or not exists (select 1 from public.profiles p where p.id = v_uid and p.account_status = 'active') then
    raise exception 'Se requiere iniciar sesión' using errcode = '28000';
  end if;
  select * into t from public.trainings where id = p_training_id;
  if not found then
    raise exception 'El entrenamiento no existe' using errcode = 'P0002';
  end if;
  v_manage := private.can_manage_training(t.id);
  return private.training_json(t) || jsonb_build_object(
    'can_join', private.can_join_trainings(),
    'aircraft_type_id', t.aircraft_type_id,
    'airline_id', t.airline_id,
    -- Quien administra ve todas las inscripciones; los demás, solo los participantes aprobados.
    'registrations', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', r.id, 'status', r.status, 'result', r.result,
               'notes', case when v_manage or r.user_id = v_uid then r.notes end,
               'review_comment', case when v_manage or r.user_id = v_uid then r.review_comment end,
               'created_at', r.created_at, 'reviewed_at', r.reviewed_at, 'result_at', r.result_at,
               'pilot', jsonb_build_object('user_id', p.id, 'display_name', p.display_name, 'pilot_number', p.pilot_number,
                                           'avatar_url', p.avatar_url,
                                           'discord_username', case when v_manage then p.discord_username end,
                                           'airlines', (select string_agg(a.icao_code, ', ' order by a.icao_code)
                                                          from public.airline_memberships m join public.airlines a on a.id = m.airline_id
                                                         where m.user_id = p.id and m.status = 'active')))
             order by case r.status when 'pending' then 0 when 'approved' then 1 when 'rejected' then 2 else 3 end, r.created_at)
        from public.training_registrations r join public.profiles p on p.id = r.user_id
       where r.training_id = t.id and (v_manage or r.status = 'approved' or r.user_id = v_uid)
    ), '[]'::jsonb)
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- Programar y editar: p_training.instructors = [{user_id} | {name}, …] (1 a 6)
-- -----------------------------------------------------------------------------
create or replace function public.save_training(p_training_id uuid, p_training jsonb)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_id uuid := p_training_id;
  v_starts timestamptz;
  v_ends timestamptz;
  v_list jsonb := p_training -> 'instructors';
  v_item jsonb;
  v_user uuid;
  v_name text;
  v_users uuid[] := '{}';
  v_names text[] := '{}';
  v_taken text;
  v_airline uuid := nullif(p_training ->> 'airline_id', '')::uuid;
  v_type bigint := nullif(p_training ->> 'aircraft_type_id', '')::bigint;
  v_capacity smallint := nullif(p_training ->> 'capacity', '')::smallint;
  v_approved integer;
  t public.trainings;
begin
  if v_id is null then
    if not private.can_create_training() then
      raise exception 'Solo los administradores y jefes de operaciones programan entrenamientos' using errcode = '42501';
    end if;
  else
    select * into t from public.trainings where id = v_id for update;
    if not found then
      raise exception 'El entrenamiento no existe' using errcode = 'P0002';
    end if;
    if not private.can_manage_training(v_id) then
      raise exception 'Solo quien lo creó o sus instructores lo modifican' using errcode = '42501';
    end if;
    if t.status = 'cancelled' then
      raise exception 'Está cancelado; ya no se modifica' using errcode = 'P0001', hint = 'cancelled';
    end if;
  end if;

  begin
    v_starts := (p_training ->> 'starts_at')::timestamptz;
    v_ends := (p_training ->> 'ends_at')::timestamptz;
  exception when others then
    raise exception 'Revisa la fecha y la hora' using errcode = '22023', hint = 'invalid_time';
  end;
  if v_starts is null or v_ends is null or v_ends <= v_starts then
    raise exception 'La hora de fin debe ser posterior a la de inicio' using errcode = '22023', hint = 'invalid_time';
  end if;
  if v_ends > v_starts + interval '24 hours' then
    raise exception 'Un entrenamiento dura como máximo 24 horas' using errcode = '22023', hint = 'too_long';
  end if;
  if v_id is null and v_starts < now() - interval '5 minutes' then
    raise exception 'Programa el entrenamiento en una fecha futura' using errcode = '22023', hint = 'past';
  end if;

  -- Instructores
  if v_list is null or jsonb_typeof(v_list) <> 'array' or jsonb_array_length(v_list) = 0 then
    raise exception 'Agrega al menos un instructor: un piloto de LAM o un nombre' using errcode = '22023', hint = 'instructor_required';
  end if;
  if jsonb_array_length(v_list) > 6 then
    raise exception 'Un entrenamiento lleva como máximo 6 instructores' using errcode = '22023', hint = 'too_many_instructors';
  end if;
  for v_item in select value from jsonb_array_elements(v_list) loop
    if jsonb_typeof(v_item) <> 'object' then
      raise exception 'Revisa la lista de instructores' using errcode = '22023', hint = 'invalid_instructor';
    end if;
    begin
      v_user := nullif(v_item ->> 'user_id', '')::uuid;
    exception when invalid_text_representation then
      raise exception 'Revisa la lista de instructores' using errcode = '22023', hint = 'invalid_instructor';
    end;
    v_name := nullif(btrim(coalesce(v_item ->> 'name', '')), '');
    if v_user is not null then
      if not exists (select 1 from public.profiles p where p.id = v_user and p.account_status = 'active') then
        raise exception 'Un instructor elegido no tiene una cuenta activa' using errcode = '22023', hint = 'invalid_instructor';
      end if;
      if v_user = any (v_users) then
        raise exception 'Un piloto aparece dos veces como instructor' using errcode = '22023', hint = 'duplicate_instructor';
      end if;
      v_users := v_users || v_user;
    elsif v_name is null then
      raise exception 'Elige un piloto de LAM o escribe el nombre de cada instructor' using errcode = '22023', hint = 'instructor_required';
    elsif char_length(v_name) not between 2 and 80 then
      raise exception 'El nombre de un instructor externo lleva de 2 a 80 caracteres' using errcode = '22023', hint = 'invalid_instructor';
    elsif lower(v_name) = any (v_names) then
      raise exception 'El instructor «%» aparece dos veces', v_name using errcode = '22023', hint = 'duplicate_instructor';
    else
      v_names := v_names || lower(v_name);
    end if;
  end loop;
  if v_id is not null then
    select p.display_name into v_taken
      from public.training_registrations r join public.profiles p on p.id = r.user_id
     where r.training_id = v_id and r.status in ('pending', 'approved') and r.user_id = any (v_users)
     limit 1;
    if v_taken is not null then
      raise exception '% está inscrito como participante; rechaza su inscripción antes de nombrarlo instructor', v_taken
        using errcode = 'P0001', hint = 'instructor_registered';
    end if;
  end if;

  if v_airline is not null and not (private.is_org_admin() or private.is_airline_member(v_airline)) then
    raise exception 'Solo organizas a nombre de una aerolínea donde eres miembro' using errcode = '42501';
  end if;
  if v_id is not null and v_capacity is not null then
    select count(*) into v_approved from public.training_registrations where training_id = v_id and status = 'approved';
    if v_capacity < v_approved then
      raise exception 'Ya hay % participantes aprobados; el cupo no puede ser menor', v_approved using errcode = 'P0001', hint = 'capacity';
    end if;
  end if;

  if v_id is null then
    insert into public.trainings (title, category, level, description, aircraft_type_id, airline_id, starts_at, ends_at, capacity,
                                  discord_url, discord_channel, materials_url, created_by)
    values (btrim(p_training ->> 'title'), p_training ->> 'category', coalesce(p_training ->> 'level', 'basic'),
            nullif(btrim(coalesce(p_training ->> 'description', '')), ''), v_type, v_airline, v_starts, v_ends, v_capacity,
            nullif(btrim(coalesce(p_training ->> 'discord_url', '')), ''),
            nullif(btrim(coalesce(p_training ->> 'discord_channel', '')), ''), nullif(btrim(coalesce(p_training ->> 'materials_url', '')), ''), v_uid)
    returning id into v_id;
  else
    update public.trainings
       set title = btrim(p_training ->> 'title'), category = p_training ->> 'category', level = coalesce(p_training ->> 'level', 'basic'),
           description = nullif(btrim(coalesce(p_training ->> 'description', '')), ''), aircraft_type_id = v_type, airline_id = v_airline,
           starts_at = v_starts, ends_at = v_ends, capacity = v_capacity,
           discord_url = nullif(btrim(coalesce(p_training ->> 'discord_url', '')), ''),
           discord_channel = nullif(btrim(coalesce(p_training ->> 'discord_channel', '')), ''),
           materials_url = nullif(btrim(coalesce(p_training ->> 'materials_url', '')), '')
     where id = v_id;
    delete from public.training_instructors where training_id = v_id;
  end if;

  insert into public.training_instructors (training_id, position, user_id, name)
  select v_id, e.ord, nullif(e.value ->> 'user_id', '')::uuid,
         case when nullif(e.value ->> 'user_id', '') is null then btrim(e.value ->> 'name') end
    from jsonb_array_elements(v_list) with ordinality as e(value, ord);
  return v_id;
end;
$$;

create or replace function public.cancel_training(p_training_id uuid, p_reason text default null)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not private.can_manage_training(p_training_id) then
    raise exception 'Solo quien lo creó o sus instructores lo cancelan' using errcode = '42501';
  end if;
  update public.trainings
     set status = 'cancelled', cancel_reason = nullif(left(btrim(coalesce(p_reason, '')), 500), '')
   where id = p_training_id and status = 'scheduled' and ends_at > now();
  if not found then
    raise exception 'Solo se cancela un entrenamiento programado que no ha terminado' using errcode = 'P0001', hint = 'not_cancellable';
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Inscripción: ningún instructor se inscribe a su entrenamiento
-- -----------------------------------------------------------------------------
create or replace function public.register_training(p_training_id uuid, p_notes text default null)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  t public.trainings;
  v_id uuid;
begin
  if not private.can_join_trainings() then
    raise exception 'Para inscribirte necesitas ser miembro activo de alguna aerolínea' using errcode = '42501', hint = 'no_airline';
  end if;
  select * into t from public.trainings where id = p_training_id;
  if not found then
    raise exception 'El entrenamiento no existe' using errcode = 'P0002';
  end if;
  if t.status <> 'scheduled' or t.starts_at <= now() then
    raise exception 'Las inscripciones cierran al empezar el entrenamiento' using errcode = 'P0001', hint = 'closed';
  end if;
  if exists (select 1 from public.training_instructors ti where ti.training_id = t.id and ti.user_id = v_uid) then
    raise exception 'Eres instructor de este entrenamiento' using errcode = 'P0001', hint = 'instructor';
  end if;
  insert into public.training_registrations (training_id, user_id, notes)
  values (t.id, v_uid, nullif(left(btrim(coalesce(p_notes, '')), 500), ''))
  on conflict (training_id, user_id) do update
     set status = 'pending', notes = excluded.notes, withdrawn_at = null, review_comment = null, reviewed_by = null, reviewed_at = null,
         created_at = now()
   where public.training_registrations.status = 'withdrawn'
  returning id into v_id;
  if v_id is null then
    raise exception 'Ya tienes una inscripción en este entrenamiento' using errcode = 'P0001', hint = 'already_registered';
  end if;
  return v_id;
end;
$$;

create or replace function public.review_training_registration(p_registration_id uuid, p_approve boolean, p_comment text default null)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  r public.training_registrations;
  t public.trainings;
  v_approved integer;
begin
  select * into r from public.training_registrations where id = p_registration_id for update;
  if not found then
    raise exception 'La inscripción no existe' using errcode = 'P0002';
  end if;
  if not private.can_manage_training(r.training_id) then
    raise exception 'Solo quien lo creó o sus instructores revisan las inscripciones' using errcode = '42501';
  end if;
  if r.status not in ('pending', 'approved', 'rejected') or r.result is not null then
    raise exception 'Esta inscripción ya no se puede revisar' using errcode = 'P0001', hint = 'not_reviewable';
  end if;
  select * into t from public.trainings where id = r.training_id for update;
  if t.status = 'cancelled' then
    raise exception 'El entrenamiento está cancelado' using errcode = 'P0001', hint = 'cancelled';
  end if;
  if p_approve and r.status <> 'approved' and t.capacity is not null then
    select count(*) into v_approved from public.training_registrations where training_id = t.id and status = 'approved';
    if v_approved >= t.capacity then
      raise exception 'El cupo de % participantes está lleno', t.capacity using errcode = 'P0001', hint = 'full';
    end if;
  end if;
  update public.training_registrations
     set status = case when p_approve then 'approved' else 'rejected' end,
         review_comment = nullif(left(btrim(coalesce(p_comment, '')), 500), ''),
         reviewed_by = (select auth.uid()), reviewed_at = now()
   where id = r.id;
end;
$$;

create or replace function public.set_training_result(p_registration_id uuid, p_result text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  r public.training_registrations;
  t public.trainings;
begin
  if p_result is not null and p_result not in ('completed', 'absent') then
    raise exception 'Resultado inválido' using errcode = '22023';
  end if;
  select * into r from public.training_registrations where id = p_registration_id for update;
  if not found then
    raise exception 'La inscripción no existe' using errcode = 'P0002';
  end if;
  if not private.can_manage_training(r.training_id) then
    raise exception 'Solo quien lo creó o sus instructores registran la asistencia' using errcode = '42501';
  end if;
  select * into t from public.trainings where id = r.training_id;
  if t.status = 'cancelled' then
    raise exception 'El entrenamiento está cancelado' using errcode = 'P0001', hint = 'cancelled';
  end if;
  if t.starts_at > now() then
    raise exception 'La asistencia se registra cuando el entrenamiento ya empezó' using errcode = 'P0001', hint = 'not_started';
  end if;
  if r.status <> 'approved' then
    raise exception 'Solo los participantes aprobados reciben resultado' using errcode = 'P0001', hint = 'not_approved';
  end if;
  update public.training_registrations
     set result = p_result,
         result_by = case when p_result is null then null else (select auth.uid()) end,
         result_at = case when p_result is null then null else now() end
   where id = r.id;
end;
$$;

-- Buscar pilotos para nombrarlos instructores: quien programa entrenamientos y
-- también un instructor de LAM que edita el suyo.
create or replace function public.search_training_instructors(p_query text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_q text := btrim(coalesce(p_query, ''));
begin
  if not (private.can_create_training() or exists (
            select 1 from public.training_instructors ti
              join public.trainings t on t.id = ti.training_id
              join public.profiles p on p.id = ti.user_id
             where ti.user_id = (select auth.uid()) and p.account_status = 'active' and t.status = 'scheduled')) then
    raise exception 'Solo quien programa entrenamientos o sus instructores buscan instructores' using errcode = '42501';
  end if;
  if char_length(v_q) < 2 then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('user_id', p.id, 'display_name', p.display_name, 'pilot_number', p.pilot_number, 'avatar_url', p.avatar_url)
           order by p.display_name)
      from (select * from public.profiles p
             where p.account_status = 'active'
               and (p.display_name ilike '%' || v_q || '%' or ('LAM' || p.pilot_number::text) ilike '%' || v_q || '%' or p.pilot_number::text = v_q)
             order by p.display_name limit 10) p
  ), '[]'::jsonb);
end;
$$;

-- Reconocimientos del perfil: los instructores, separados por coma.
create or replace function public.get_pilot_trainings(p_pilot_number integer)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'training_id', t.id, 'folio', t.folio, 'title', t.title, 'category', t.category, 'level', t.level,
           'starts_at', t.starts_at, 'completed_at', r.result_at,
           'instructor', (select string_agg(coalesce(p.display_name, ti.name), ', ' order by ti.position)
                            from public.training_instructors ti left join public.profiles p on p.id = ti.user_id
                           where ti.training_id = t.id))
         order by t.starts_at desc), '[]'::jsonb)
    from public.training_registrations r
    join public.trainings t on t.id = r.training_id
    join public.profiles me on me.id = (select auth.uid()) and me.account_status = 'active'
   where r.user_id = (select p.id from public.profiles p where p.pilot_number = p_pilot_number)
     and r.result = 'completed';
$$;
