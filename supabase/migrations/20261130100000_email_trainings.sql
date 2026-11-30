-- =============================================================================
-- LAM Virtual ACARS — Avisos por correo de los entrenamientos
--
-- - Al inscribirte (pendiente), cuando te confirman o no, si cambia el horario
--   y si se cancela, te llega un correo con fecha y hora (UTC y local), tema,
--   nivel, instructores, canal de Discord y material.
-- - Los de confirmación y cambio de horario llevan la invitación .ics para el
--   calendario y botones para entrar a Discord y agregarlo a Google Calendar;
--   el de cancelación lleva el .ics que lo quita del calendario.
-- - Entran en la categoría «Mis solicitudes e inscripciones».
-- =============================================================================

alter table private.email_outbox drop constraint email_outbox_kind_check;
alter table private.email_outbox add constraint email_outbox_kind_check check (kind in (
  'pirep_filed', 'pirep_reviewed', 'pirep_comment', 'membership', 'tour_enrollment',
  'event_registration', 'event_cancelled', 'support_ticket', 'aircraft_request', 'test',
  'training_registration', 'training_rescheduled', 'training_cancelled'));

-- Inscripción: pendiente al inscribirse (o volver a inscribirse) y confirmada o no al revisarla.
create function private.email_on_training_registration()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'pending' and (tg_op = 'INSERT' or old.status is distinct from 'pending') then
    perform private.enqueue_email(new.user_id, 'training_registration', 'requests', new.id, 'pending',
      'training_registration:' || new.id || ':pending:' || floor(extract(epoch from new.created_at))::bigint);
  elsif tg_op = 'UPDATE' and new.status in ('approved', 'rejected') and old.status is distinct from new.status then
    perform private.enqueue_email(new.user_id, 'training_registration', 'requests', new.id, new.status,
      'training_registration:' || new.id || ':' || new.status || ':' || floor(extract(epoch from coalesce(new.reviewed_at, now())))::bigint);
  end if;
  return null;
end;
$$;
revoke all on function private.email_on_training_registration() from public;
create trigger training_registrations_email after insert or update of status on public.training_registrations
  for each row execute function private.email_on_training_registration();

-- Entrenamiento cancelado o con otro horario: aviso a cada inscrito pendiente o confirmado.
create function private.email_on_training_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
begin
  if new.status = 'cancelled' and old.status is distinct from 'cancelled' then
    for r in
      select reg.id, reg.user_id from public.training_registrations reg
       where reg.training_id = new.id and reg.status in ('pending', 'approved')
    loop
      perform private.enqueue_email(r.user_id, 'training_cancelled', 'requests', r.id, 'cancelled', 'training_cancelled:' || r.id);
    end loop;
  elsif new.status = 'scheduled' and new.ends_at > now()
        and (new.starts_at is distinct from old.starts_at or new.ends_at is distinct from old.ends_at) then
    for r in
      select reg.id, reg.user_id, reg.status from public.training_registrations reg
       where reg.training_id = new.id and reg.status in ('pending', 'approved')
    loop
      perform private.enqueue_email(r.user_id, 'training_rescheduled', 'requests', r.id, r.status,
        'training_rescheduled:' || r.id || ':' || floor(extract(epoch from new.starts_at))::bigint
          || ':' || floor(extract(epoch from new.ends_at))::bigint);
    end loop;
  end if;
  return null;
end;
$$;
revoke all on function private.email_on_training_change() from public;
create trigger trainings_email after update of status, starts_at, ends_at on public.trainings
  for each row execute function private.email_on_training_change();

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

  when 'training_registration', 'training_rescheduled', 'training_cancelled' then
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
             'current_status', r.status,
             'notes', r.notes,
             'comment', r.review_comment,
             'by', (select pr.display_name from public.profiles pr where pr.id = r.reviewed_by),
             'updated_at', t.updated_at
           ) into v
      from public.training_registrations r
      join public.trainings t on t.id = r.training_id
     where r.id = p_ref;

  when 'test' then
    v := jsonb_build_object('path', 'settings');

  else
    v := null;
  end case;
  return v;
end;
$$;
revoke all on function private.email_payload(text, uuid, text) from public;
