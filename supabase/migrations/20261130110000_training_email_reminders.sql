-- =============================================================================
-- LAM Virtual ACARS — Entrenamientos: recordatorio y avisos para instructores
--
-- - Recordatorio a cada piloto confirmado 3 horas antes de empezar (menos a
--   quien confirmaron dentro de esas 3 horas: ya tiene el correo reciente),
--   con el horario, el canal de Discord y el botón para entrar.
-- - Avisos para instructores (pilotos de LAM nombrados instructores) y para
--   quien programó el entrenamiento: cada inscripción nueva por confirmar,
--   con la nota del piloto y cómo va el cupo; y a los instructores, un
--   recordatorio 3 horas antes con la lista de confirmados y lo pendiente.
-- - Preferencia nueva «Si impartes entrenamientos» (email_preferences.instructor);
--   Settings la muestra a quien puede programar o es instructor.
-- - pg_cron «training-reminders» cada 10 minutos deja los recordatorios en la
--   cola; send-emails los manda al minuto siguiente.
-- =============================================================================

alter table public.email_preferences add column instructor boolean not null default true;
comment on column public.email_preferences.instructor is 'Avisos para quien imparte u organiza entrenamientos.';

alter table private.email_outbox drop constraint email_outbox_kind_check;
alter table private.email_outbox add constraint email_outbox_kind_check check (kind in (
  'pirep_filed', 'pirep_reviewed', 'pirep_comment', 'membership', 'tour_enrollment',
  'event_registration', 'event_cancelled', 'support_ticket', 'aircraft_request', 'test',
  'training_registration', 'training_rescheduled', 'training_cancelled', 'training_reminder', 'training_instructor'));
alter table private.email_outbox drop constraint email_outbox_category_check;
alter table private.email_outbox add constraint email_outbox_category_check
  check (category in ('pireps', 'requests', 'staff_replies', 'instructor', 'system'));

create or replace function private.enqueue_email(p_user uuid, p_kind text, p_category text, p_ref uuid, p_status text, p_key text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_user is null then
    return;
  end if;
  if not exists (
    select 1 from public.profiles pr
     where pr.id = p_user and pr.account_status = 'active' and coalesce(btrim(pr.email), '') <> ''
  ) then
    return;
  end if;
  if p_category <> 'system' and exists (
    select 1 from public.email_preferences ep
     where ep.user_id = p_user
       and not case p_category
                 when 'pireps' then ep.pireps
                 when 'requests' then ep.requests
                 when 'instructor' then ep.instructor
                 else ep.staff_replies
               end
  ) then
    return;
  end if;
  insert into private.email_outbox (user_id, kind, category, ref_id, status, dedupe_key)
  values (p_user, p_kind, p_category, p_ref, p_status, p_key)
  on conflict (dedupe_key) do nothing;
exception when others then
  -- Un aviso por correo nunca debe impedir guardar el PIREP, la inscripción o la respuesta.
  raise warning 'enqueue_email(%): %', p_kind, sqlerrm;
end;
$$;

-- Datos de un entrenamiento para las plantillas.
create function private.email_training(p_training uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
           'path', 'training/' || t.id,
           'training_id', t.id,
           'folio', t.folio,
           'title', t.title,
           'category', t.category,
           'level', t.level,
           'description', left(t.description, 1200),
           'starts_at', t.starts_at,
           'ends_at', t.ends_at,
           'capacity', t.capacity,
           'training_status', t.status,
           'cancel_reason', t.cancel_reason,
           'discord_url', t.discord_url,
           'discord_channel', t.discord_channel,
           'materials_url', t.materials_url,
           'airline', private.email_airline(t.airline_id),
           'aircraft_type', (select jsonb_build_object('icao', at.icao_code, 'name', at.manufacturer || ' ' || at.model)
                               from public.aircraft_types at where at.id = t.aircraft_type_id),
           'instructors', (select coalesce(jsonb_agg(coalesce(p.display_name, ti.name) order by ti.position), '[]'::jsonb)
                             from public.training_instructors ti
                             left join public.profiles p on p.id = ti.user_id
                            where ti.training_id = t.id),
           'updated_at', t.updated_at)
    from public.trainings t where t.id = p_training;
$$;
revoke all on function private.email_training(uuid) from public;

-- Cupo e inscritos (para los avisos a instructores).
create function private.email_training_roster(p_training uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
           'approved_count', count(*) filter (where r.status = 'approved'),
           'pending_count', count(*) filter (where r.status = 'pending'),
           'participants', coalesce((
             select jsonb_agg(p.display_name order by p.display_name)
               from (select pr.display_name from public.training_registrations x
                       join public.profiles pr on pr.id = x.user_id
                      where x.training_id = p_training and x.status = 'approved'
                      order by pr.display_name limit 40) p), '[]'::jsonb))
    from public.training_registrations r where r.training_id = p_training;
$$;
revoke all on function private.email_training_roster(uuid) from public;

-- Inscripción: al piloto (pendiente / confirmada / no aprobada) y, si queda
-- pendiente, a los instructores de LAM y a quien lo programó.
create or replace function private.email_on_training_registration()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_manager uuid;
begin
  if new.status = 'pending' and (tg_op = 'INSERT' or old.status is distinct from 'pending') then
    perform private.enqueue_email(new.user_id, 'training_registration', 'requests', new.id, 'pending',
      'training_registration:' || new.id || ':pending:' || floor(extract(epoch from new.created_at))::bigint);
    for v_manager in
      select ti.user_id from public.training_instructors ti where ti.training_id = new.training_id and ti.user_id is not null
      union
      select t.created_by from public.trainings t where t.id = new.training_id and t.created_by is not null
    loop
      if v_manager is distinct from new.user_id then
        perform private.enqueue_email(v_manager, 'training_instructor', 'instructor', new.id, 'new_registration',
          'training_instructor:new:' || new.id || ':' || v_manager || ':' || floor(extract(epoch from new.created_at))::bigint);
      end if;
    end loop;
  elsif tg_op = 'UPDATE' and new.status in ('approved', 'rejected') and old.status is distinct from new.status then
    perform private.enqueue_email(new.user_id, 'training_registration', 'requests', new.id, new.status,
      'training_registration:' || new.id || ':' || new.status || ':' || floor(extract(epoch from coalesce(new.reviewed_at, now())))::bigint);
  end if;
  return null;
end;
$$;

-- Recordatorios 3 horas antes (pg_cron cada 10 minutos).
create function private.enqueue_training_reminders()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_count integer := 0;
begin
  for r in
    select reg.id, reg.user_id, t.starts_at
      from public.trainings t
      join public.training_registrations reg on reg.training_id = t.id
     where t.status = 'scheduled'
       and t.starts_at > now() + interval '5 minutes' and t.starts_at <= now() + interval '3 hours'
       and reg.status = 'approved'
       and (reg.reviewed_at is null or reg.reviewed_at < t.starts_at - interval '3 hours')
  loop
    perform private.enqueue_email(r.user_id, 'training_reminder', 'requests', r.id, 'approved',
      'training_reminder:' || r.id || ':' || floor(extract(epoch from r.starts_at))::bigint);
    v_count := v_count + 1;
  end loop;
  for r in
    select t.id, ti.user_id, t.starts_at
      from public.trainings t
      join public.training_instructors ti on ti.training_id = t.id and ti.user_id is not null
     where t.status = 'scheduled'
       and t.starts_at > now() + interval '5 minutes' and t.starts_at <= now() + interval '3 hours'
  loop
    perform private.enqueue_email(r.user_id, 'training_instructor', 'instructor', r.id, 'reminder',
      'training_instructor:reminder:' || r.id || ':' || r.user_id || ':' || floor(extract(epoch from r.starts_at))::bigint);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
revoke all on function private.enqueue_training_reminders() from public;

create or replace function private.email_payload(p_kind text, p_ref uuid, p_status text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v jsonb;
begin
  case p_kind
  when 'pirep_filed', 'pirep_reviewed' then
    select jsonb_build_object(
             'path', 'pireps/' || p.id,
             'folio', p.folio,
             'callsign', p.callsign,
             'flight_number', p.flight_number,
             'airline', private.email_airline(p.airline_id),
             'origin', private.email_airport(p.origin_airport_id),
             'destination', private.email_airport(p.destination_airport_id),
             'arrival', private.email_airport(coalesce(p.arrival_airport_id, p.destination_airport_id)),
             'diverted', p.diverted,
             'registration', p.aircraft_registration,
             'aircraft_type', (select jsonb_build_object('icao', t.icao_code, 'name', t.manufacturer || ' ' || t.model)
                                 from public.aircraft_types t where t.id = p.aircraft_type_id),
             'block_off_at', p.block_off_at,
             'takeoff_at', p.takeoff_at,
             'landing_at', p.landing_at,
             'block_on_at', p.block_on_at,
             'block_minutes', p.block_minutes,
             'flight_minutes', p.flight_minutes,
             'distance_nm', p.distance_nm,
             'fuel_used_kg', p.fuel_used_kg,
             'max_altitude_ft', p.max_altitude_ft,
             'landing_vs_fpm', p.landing_vs_fpm,
             'landing_g', p.landing_g,
             'landing_bounces', p.landing_bounces,
             'score', p.score,
             'status', p.status,
             'auto_approved', p.auto_approved,
             'has_critical', p.has_critical,
             'findings', coalesce((
               select jsonb_agg(jsonb_build_object(
                        'label', f->>'label', 'value', f->'value', 'unit', f->>'unit', 'threshold', f->'threshold',
                        'penalty', f->'penalty', 'critical', coalesce((f->>'critical')::boolean, false),
                        'waived', coalesce((f->>'waived')::boolean, false), 'waived_reason', f->>'waived_reason'))
                 from jsonb_array_elements(case when jsonb_typeof(p.findings) = 'array' then p.findings else '[]'::jsonb end) f
             ), '[]'::jsonb),
             'pilot_comment', p.pilot_comment,
             'review_comment', p.review_comment,
             'reviewer', (select pr.display_name from public.profiles pr where pr.id = p.reviewed_by),
             'reviewed_at', p.reviewed_at
           ) into v
      from public.pireps p where p.id = p_ref;

  when 'pirep_comment' then
    select jsonb_build_object(
             'path', 'pireps/' || p.id,
             'folio', p.folio,
             'callsign', p.callsign,
             'airline', private.email_airline(p.airline_id),
             'origin', private.email_airport(p.origin_airport_id),
             'destination', private.email_airport(coalesce(p.arrival_airport_id, p.destination_airport_id)),
             'author', c.author_name,
             'body', c.body,
             'at', c.created_at
           ) into v
      from public.pirep_comments c
      join public.pireps p on p.id = c.pirep_id
     where c.id = p_ref;

  when 'membership' then
    select jsonb_build_object(
             'path', 'airlines/' || a.slug,
             'airline', private.email_airline(m.airline_id),
             'current_status', m.status,
             'by', (select pr.display_name from public.profiles pr where pr.id = m.decided_by),
             'at', coalesce(m.decided_at, m.requested_at)
           ) into v
      from public.airline_memberships m
      join public.airlines a on a.id = m.airline_id
     where m.id = p_ref;

  when 'tour_enrollment' then
    select jsonb_build_object(
             'path', 'tours/' || t.id,
             'code', t.code,
             'name', t.name,
             'airline', private.email_airline(coalesce(e.airline_id, t.airline_id)),
             'starts_on', t.starts_on,
             'ends_on', t.ends_on,
             'legs', (select count(*) from public.tour_legs l where l.tour_id = t.id),
             'current_status', e.status,
             'comment', e.review_comment,
             'by', (select pr.display_name from public.profiles pr where pr.id = e.reviewed_by)
           ) into v
      from public.tour_enrollments e
      join public.tours t on t.id = e.tour_id
     where e.id = p_ref;

  when 'event_registration', 'event_cancelled' then
    select jsonb_build_object(
             'path', 'events/' || ev.id,
             'folio', ev.folio,
             'name', ev.name,
             'airline', private.email_airline(coalesce(r.airline_id, ev.airline_id)),
             'starts_at', ev.starts_at,
             'ends_at', ev.ends_at,
             'origin', private.email_airport(ev.origin_airport_id),
             'destination', private.email_airport(ev.destination_airport_id),
             'current_status', r.status,
             'comment', case when p_kind = 'event_cancelled' then ev.review_comment else r.review_comment end,
             'by', (select pr.display_name from public.profiles pr where pr.id = r.reviewed_by)
           ) into v
      from public.event_registrations r
      join public.events ev on ev.id = r.event_id
     where r.id = p_ref;

  when 'support_ticket' then
    select jsonb_build_object(
             'path', 'help?tab=report',
             'folio', st.folio,
             'title', st.title,
             'current_status', st.status,
             'response', st.response,
             'by', st.handler_name,
             'at', st.handled_at
           ) into v
      from public.support_tickets st where st.id = p_ref;

  when 'aircraft_request' then
    select jsonb_build_object(
             'path', 'fleet?tab=requests',
             'registration', r.registration,
             'aircraft_type', coalesce(t.icao_code, r.type_icao) || coalesce(' · ' || coalesce(t.manufacturer || ' ' || t.model, r.type_name), ''),
             'airline', private.email_airline(r.airline_id),
             'current_status', r.status,
             'comment', r.resolution_comment,
             'by', (select pr.display_name from public.profiles pr where pr.id = r.resolved_by)
           ) into v
      from public.aircraft_requests r
      left join public.aircraft_types t on t.id = r.aircraft_type_id
     where r.id = p_ref;

  when 'training_registration', 'training_rescheduled', 'training_cancelled', 'training_reminder' then
    select private.email_training(r.training_id) || jsonb_build_object(
             'current_status', r.status,
             'notes', r.notes,
             'comment', r.review_comment,
             'by', (select pr.display_name from public.profiles pr where pr.id = r.reviewed_by)
           ) into v
      from public.training_registrations r
     where r.id = p_ref;

  when 'training_instructor' then
    if p_status = 'reminder' then
      select private.email_training(t.id) || private.email_training_roster(t.id) into v
        from public.trainings t where t.id = p_ref and t.status = 'scheduled';
    else
      select private.email_training(r.training_id) || private.email_training_roster(r.training_id) || jsonb_build_object(
               'pilot', pr.display_name,
               'pilot_number', pr.pilot_number,
               'current_status', r.status,
               'notes', r.notes,
               'registered_at', r.created_at
             ) into v
        from public.training_registrations r
        join public.profiles pr on pr.id = r.user_id
       where r.id = p_ref;
    end if;

  when 'test' then
    v := jsonb_build_object('path', 'settings');

  else
    v := null;
  end case;
  return v;
end;
$$;
revoke all on function private.email_payload(text, uuid, text) from public;

create or replace function public.get_email_preferences()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v jsonb;
begin
  if v_uid is null then
    raise exception 'Se requiere iniciar sesión' using errcode = '28000';
  end if;
  select jsonb_build_object(
           'email', pr.email,
           'pireps', coalesce(ep.pireps, true),
           'requests', coalesce(ep.requests, true),
           'staff_replies', coalesce(ep.staff_replies, true),
           'instructor', coalesce(ep.instructor, true),
           'can_instruct', private.can_create_training()
                           or exists (select 1 from public.training_instructors ti where ti.user_id = v_uid))
    into v
    from public.profiles pr
    left join public.email_preferences ep on ep.user_id = pr.id
   where pr.id = v_uid;
  return v;
end;
$$;

drop function public.set_email_preferences(boolean, boolean, boolean);
create function public.set_email_preferences(p_pireps boolean, p_requests boolean, p_staff_replies boolean, p_instructor boolean default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'Se requiere iniciar sesión' using errcode = '28000';
  end if;
  if p_pireps is null or p_requests is null or p_staff_replies is null then
    raise exception 'Indica cada preferencia' using errcode = '22004';
  end if;
  insert into public.email_preferences as ep (user_id, pireps, requests, staff_replies, instructor, updated_at)
  values (v_uid, p_pireps, p_requests, p_staff_replies, coalesce(p_instructor, true), now())
  on conflict (user_id) do update
    set pireps = excluded.pireps, requests = excluded.requests, staff_replies = excluded.staff_replies,
        instructor = coalesce(p_instructor, ep.instructor), updated_at = now();
  return public.get_email_preferences();
end;
$$;
revoke all on function public.set_email_preferences(boolean, boolean, boolean, boolean) from public, anon;
grant execute on function public.set_email_preferences(boolean, boolean, boolean, boolean) to authenticated;
comment on function public.set_email_preferences(boolean, boolean, boolean, boolean) is
  'Activa o apaga tus avisos por correo por categoría (p_instructor null = sin cambio).';

do $do$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('training-reminders', '*/10 * * * *', 'select private.enqueue_training_reminders()');
  end if;
end;
$do$;
