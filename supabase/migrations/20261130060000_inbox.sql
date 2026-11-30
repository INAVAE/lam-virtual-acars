-- =============================================================================
-- LAM Virtual ACARS — Buzón de notificaciones
--
-- Un solo lugar (el icono de buzón de la barra superior) con:
-- - Pendientes por atender según el rol de cada quien: PIREP por revisar,
--   solicitudes de reactivación, de ingreso a la aerolínea, de cuenta y de
--   aeronave, tours y eventos por aprobar, inscripciones por revisar y reportes
--   de incidencia nuevos. Se calculan en vivo: desaparecen al resolverse.
-- - Avisos para el usuario de lo que otros resolvieron sobre lo suyo en los
--   últimos 30 días: su PIREP revisado o comentado, su solicitud de ingreso o
--   de aeronave resuelta, su tour o evento aprobado, su inscripción revisada,
--   su entrenamiento cancelado o calificado, su reporte respondido.
-- - Leído / no leído: inbox_state guarda hasta cuándo vio cada quien sus avisos.
-- No crea copias de los datos: lee las tablas de cada módulo.
-- =============================================================================

create table public.inbox_state (
  user_id    uuid primary key references public.profiles (id) on delete cascade,
  seen_at    timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.inbox_state is 'Hasta cuándo vio cada usuario los avisos de su buzón (lo más nuevo cuenta como no leído).';

alter table public.inbox_state enable row level security;
revoke all on public.inbox_state from anon, authenticated;
grant select on public.inbox_state to authenticated;
create policy inbox_state_select on public.inbox_state for select to authenticated
  using (user_id = (select auth.uid()));

-- Índices para los avisos (consultas por usuario y fecha).
create index if not exists pireps_user_reviewed_idx on public.pireps (user_id, reviewed_at) where reviewed_at is not null;
create index if not exists tours_created_by_idx on public.tours (created_by);
create index if not exists events_created_by_idx on public.events (created_by);
create index if not exists support_tickets_user_handled_idx on public.support_tickets (user_id, handled_at) where handled_at is not null;

-- -----------------------------------------------------------------------------
-- get_inbox: pendientes y avisos de quien llama
-- -----------------------------------------------------------------------------
create function public.get_inbox()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_admin boolean;
  v_seen timestamptz;
  v_since timestamptz := now() - interval '30 days';
  v_staff uuid[];
  v_manage uuid[];
  v_tasks jsonb;
  v_updates jsonb;
begin
  if v_uid is null then
    raise exception 'Se requiere iniciar sesión' using errcode = '28000';
  end if;
  if not exists (select 1 from public.profiles where id = v_uid and account_status = 'active') then
    return jsonb_build_object('seen_at', null, 'tasks', '[]'::jsonb, 'updates', '[]'::jsonb);
  end if;

  v_admin := private.is_org_admin();
  -- La primera vez, solo lo de la última semana cuenta como nuevo.
  select s.seen_at into v_seen from public.inbox_state s where s.user_id = v_uid;
  v_seen := coalesce(v_seen, now() - interval '7 days');

  -- Aerolíneas que supervisa (admin o jefe de operaciones) y que administra.
  select coalesce(array_agg(a.id), '{}') into v_staff
    from public.airlines a
   where v_admin or exists (
     select 1 from public.airline_memberships m
      where m.airline_id = a.id and m.user_id = v_uid and m.status = 'active'
        and m.roles && '{airline_admin,ops_chief}'::public.airline_role[]);
  select coalesce(array_agg(a.id), '{}') into v_manage
    from public.airlines a
   where v_admin or exists (
     select 1 from public.airline_memberships m
      where m.airline_id = a.id and m.user_id = v_uid and m.status = 'active'
        and m.roles && '{airline_admin}'::public.airline_role[]);

  with t as (
    -- PIREP por revisar (jefe de operaciones o administrador; no los propios).
    select 'pirep_review'::text as kind, p.airline_id, null::uuid as ref_id, null::text as ref_title,
           count(*) as n, min(p.created_at) as oldest, (array_agg(p.id order by p.created_at))[1] as first_id
      from public.pireps p
     where p.status = 'pending' and p.airline_id = any (v_staff) and (p.user_id <> v_uid or v_admin)
     group by p.airline_id
    union all
    -- Solicitudes de reactivación de PIREP rechazados (administrador).
    select 'pirep_reactivation', p.airline_id, null, null,
           count(*), min(p.reactivation_requested_at), (array_agg(p.id order by p.reactivation_requested_at))[1]
      from public.pireps p
     where p.status = 'rejected' and p.reactivation_requested_at is not null
       and p.airline_id = any (v_manage) and (p.user_id <> v_uid or v_admin)
     group by p.airline_id
    union all
    -- Pilotos que piden entrar a la aerolínea (administrador).
    select 'membership', m.airline_id, null, null,
           count(*), min(m.requested_at), (array_agg(m.id order by m.requested_at))[1]
      from public.airline_memberships m
     where m.status = 'pending' and m.airline_id = any (v_manage) and (m.user_id <> v_uid or v_admin)
     group by m.airline_id
    union all
    -- Solicitudes de cuenta de piloto (superadministrador).
    select 'account_request', null, null, null,
           count(*), min(r.created_at), (array_agg(r.id order by r.created_at))[1]
      from public.account_requests r
     where v_admin and r.status = 'pending'
    having count(*) > 0
    union all
    -- Solicitudes de alta de aeronave (administrador).
    select 'aircraft_request', r.airline_id, null, null,
           count(*), min(r.created_at), (array_agg(r.id order by r.created_at))[1]
      from public.aircraft_requests r
     where r.status = 'pending' and r.airline_id = any (v_manage)
     group by r.airline_id
    union all
    -- Tours enviados a aprobación (administrador de la aerolínea del tour).
    select 'tour_approval', tr.airline_id, null, null,
           count(*), min(tr.submitted_at), (array_agg(tr.id order by tr.submitted_at))[1]
      from public.tours tr
     where tr.status = 'submitted' and tr.airline_id = any (v_manage)
     group by tr.airline_id
    union all
    -- Inscripciones pendientes a un tour (quien lo creó o el administrador).
    select 'tour_enrollment', tr.airline_id, tr.id, tr.name,
           count(*), min(e.created_at), null
      from public.tour_enrollments e
      join public.tours tr on tr.id = e.tour_id
     where e.status = 'pending' and tr.status = 'published'
       and (tr.created_by = v_uid or tr.airline_id = any (v_manage))
     group by tr.airline_id, tr.id, tr.name
    union all
    -- Eventos enviados a aprobación (administrador de la aerolínea del evento).
    select 'event_approval', ev.airline_id, null, null,
           count(*), min(ev.submitted_at), (array_agg(ev.id order by ev.submitted_at))[1]
      from public.events ev
     where ev.status = 'submitted' and ev.airline_id = any (v_manage)
     group by ev.airline_id
    union all
    -- Registros pendientes a un evento (quien lo creó o el administrador).
    select 'event_registration', ev.airline_id, ev.id, ev.name,
           count(*), min(r.created_at), null
      from public.event_registrations r
      join public.events ev on ev.id = r.event_id
     where r.status = 'pending' and ev.status = 'published' and ev.ends_at > now()
       and (ev.created_by = v_uid or ev.airline_id = any (v_manage))
     group by ev.airline_id, ev.id, ev.name
    union all
    -- Inscripciones pendientes a un entrenamiento (quien lo creó, sus instructores o el superadministrador).
    select 'training_registration', tg.airline_id, tg.id, tg.title,
           count(*), min(r.created_at), null
      from public.training_registrations r
      join public.trainings tg on tg.id = r.training_id
     where r.status = 'pending' and tg.status = 'scheduled' and tg.ends_at > now()
       and (v_admin or tg.created_by = v_uid
            or exists (select 1 from public.training_instructors ti where ti.training_id = tg.id and ti.user_id = v_uid))
     group by tg.airline_id, tg.id, tg.title
    union all
    -- Reportes de incidencia nuevos (staff de la aerolínea o superadministrador; no los propios).
    select 'support_ticket', st.airline_id, null, null,
           count(*), min(st.created_at), (array_agg(st.id order by st.created_at))[1]
      from public.support_tickets st
     where st.status = 'new' and st.user_id <> v_uid
       and (v_admin or (st.airline_id is not null and st.airline_id = any (v_staff)))
     group by st.airline_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'kind', t.kind,
           'airline_id', t.airline_id,
           'airline_code', coalesce(a.icao_code, a.name),
           'ref_id', t.ref_id,
           'ref_title', t.ref_title,
           'count', t.n,
           'oldest_at', t.oldest,
           'first_id', case when t.n = 1 then t.first_id end
         ) order by t.oldest), '[]'::jsonb)
    into v_tasks
    from t
    left join public.airlines a on a.id = t.airline_id;

  with u as (
    -- Su PIREP fue aceptado o rechazado por alguien más.
    select 'pirep_reviewed'::text as kind, p.id, p.id as ref_id,
           coalesce(p.folio, p.callsign, p.flight_number) || ' · ' || coalesce(o.icao_code, '?') || '–' || coalesce(d.icao_code, '?') as title,
           p.review_comment as detail, p.status::text as status, p.reviewed_by as actor_id, p.reviewed_at as at
      from public.pireps p
      left join public.airports o on o.id = p.origin_airport_id
      left join public.airports d on d.id = coalesce(p.arrival_airport_id, p.destination_airport_id)
     where p.user_id = v_uid and p.status in ('accepted', 'rejected') and not p.auto_approved
       and p.reviewed_at >= v_since and p.reviewed_by is not null and p.reviewed_by <> v_uid
    union all
    -- Comentarios nuevos en un PIREP suyo o en una conversación en la que participó.
    select 'pirep_comment', c.id, p.id,
           coalesce(p.folio, p.callsign, p.flight_number),
           left(c.body, 240), c.author_role, c.author_id, c.created_at
      from public.pirep_comments c
      join public.pireps p on p.id = c.pirep_id
     where c.created_at >= v_since and c.author_id is distinct from v_uid
       and (p.user_id = v_uid
            or p.reviewed_by = v_uid
            or exists (select 1 from public.pirep_comments mine
                        where mine.pirep_id = p.id and mine.author_id = v_uid and mine.created_at < c.created_at))
    union all
    -- Su solicitud de ingreso a una aerolínea se resolvió (o lo suspendieron).
    select 'membership', m.id, m.airline_id, a.name, null, m.status::text, m.decided_by, m.decided_at
      from public.airline_memberships m
      join public.airlines a on a.id = m.airline_id
     where m.user_id = v_uid and m.status in ('active', 'rejected', 'suspended')
       and m.decided_at >= v_since and m.decided_by is not null and m.decided_by <> v_uid
    union all
    -- Su solicitud de aeronave se resolvió.
    select 'aircraft_request', r.id, r.airline_id,
           coalesce(r.registration, coalesce(ty.icao_code, r.type_icao)) || coalesce(' · ' || coalesce(ty.manufacturer || ' ' || ty.model, r.type_name), ''),
           r.resolution_comment, r.status, r.resolved_by, r.resolved_at
      from public.aircraft_requests r
      left join public.aircraft_types ty on ty.id = r.aircraft_type_id
     where r.requested_by = v_uid and r.status in ('created', 'rejected')
       and r.resolved_at >= v_since and r.resolved_by is not null and r.resolved_by <> v_uid
    union all
    -- Su tour fue aprobado o rechazado.
    select 'tour_review', tr.id, tr.id, tr.name, tr.review_comment, tr.status::text, tr.reviewed_by, tr.reviewed_at
      from public.tours tr
     where tr.created_by = v_uid and tr.status in ('published', 'rejected')
       and tr.reviewed_at >= v_since and tr.reviewed_by is not null and tr.reviewed_by <> v_uid
    union all
    -- Su inscripción a un tour fue revisada.
    select 'tour_enrollment', e.id, tr.id, tr.name, e.review_comment, e.status::text, e.reviewed_by, e.reviewed_at
      from public.tour_enrollments e
      join public.tours tr on tr.id = e.tour_id
     where e.user_id = v_uid and e.status in ('approved', 'rejected') and not e.auto_approved
       and e.reviewed_at >= v_since and e.reviewed_by is not null and e.reviewed_by <> v_uid
    union all
    -- Su evento fue aprobado o rechazado.
    select 'event_review', ev.id, ev.id, ev.name, ev.review_comment, ev.status::text, ev.reviewed_by, ev.reviewed_at
      from public.events ev
     where ev.created_by = v_uid and ev.status in ('published', 'rejected')
       and ev.reviewed_at >= v_since and ev.reviewed_by is not null and ev.reviewed_by <> v_uid
    union all
    -- Su registro a un evento fue revisado.
    select 'event_registration', r.id, ev.id, ev.name, r.review_comment, r.status::text, r.reviewed_by, r.reviewed_at
      from public.event_registrations r
      join public.events ev on ev.id = r.event_id
     where r.user_id = v_uid and r.status in ('approved', 'rejected')
       and r.reviewed_at >= v_since and r.reviewed_by is not null and r.reviewed_by <> v_uid
    union all
    -- Un evento en el que estaba registrado se canceló.
    select 'event_cancelled', r.id, ev.id, ev.name, ev.review_comment, 'cancelled', ev.created_by, ev.cancelled_at
      from public.event_registrations r
      join public.events ev on ev.id = r.event_id
     where r.user_id = v_uid and r.status in ('pending', 'approved') and ev.status = 'cancelled'
       and ev.cancelled_at >= v_since and ev.created_by is distinct from v_uid
    union all
    -- Su inscripción a un entrenamiento fue revisada.
    select 'training_registration', r.id, tg.id, tg.title, r.review_comment, r.status, r.reviewed_by, r.reviewed_at
      from public.training_registrations r
      join public.trainings tg on tg.id = r.training_id
     where r.user_id = v_uid and r.status in ('approved', 'rejected')
       and r.reviewed_at >= v_since and r.reviewed_by is not null and r.reviewed_by <> v_uid
    union all
    -- Su resultado en un entrenamiento (completado o ausente).
    select 'training_result', r.id, tg.id, tg.title, null, r.result, r.result_by, r.result_at
      from public.training_registrations r
      join public.trainings tg on tg.id = r.training_id
     where r.user_id = v_uid and r.result is not null
       and r.result_at >= v_since and r.result_by is not null and r.result_by <> v_uid
    union all
    -- Un entrenamiento en el que estaba inscrito se canceló.
    select 'training_cancelled', r.id, tg.id, tg.title, tg.cancel_reason, 'cancelled', tg.created_by, tg.updated_at
      from public.training_registrations r
      join public.trainings tg on tg.id = r.training_id
     where r.user_id = v_uid and r.status in ('pending', 'approved') and tg.status = 'cancelled'
       and tg.updated_at >= v_since and tg.created_by is distinct from v_uid
    union all
    -- Su reporte de incidencia fue atendido.
    select 'support_ticket', st.id, st.id, coalesce(st.folio || ' · ', '') || st.title, left(st.response, 240), st.status,
           st.handled_by, st.handled_at
      from public.support_tickets st
     where st.user_id = v_uid and st.status in ('in_review', 'resolved', 'dismissed')
       and st.handled_at >= v_since and st.handled_by is not null and st.handled_by <> v_uid
  ),
  latest as (
    select * from u order by u.at desc limit 50
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'kind', l.kind,
           'id', l.id,
           'ref_id', l.ref_id,
           'title', l.title,
           'detail', l.detail,
           'status', l.status,
           'actor', pr.display_name,
           'at', l.at,
           'unread', l.at > v_seen
         ) order by l.at desc), '[]'::jsonb)
    into v_updates
    from latest l
    left join public.profiles pr on pr.id = l.actor_id;

  return jsonb_build_object('seen_at', v_seen, 'tasks', v_tasks, 'updates', v_updates);
end;
$$;
revoke all on function public.get_inbox() from public, anon;
grant execute on function public.get_inbox() to authenticated;
comment on function public.get_inbox() is
  'Buzón de quien llama: pendientes por atender según su rol y avisos de los últimos 30 días sobre lo suyo.';

-- -----------------------------------------------------------------------------
-- mark_inbox_seen: marca como leídos los avisos hasta p_at (o hasta ahora)
-- -----------------------------------------------------------------------------
create function public.mark_inbox_seen(p_at timestamptz default null)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_at timestamptz := least(coalesce(p_at, now()), now());
  v_seen timestamptz;
begin
  if v_uid is null then
    raise exception 'Se requiere iniciar sesión' using errcode = '28000';
  end if;
  insert into public.inbox_state as s (user_id, seen_at, updated_at)
  values (v_uid, v_at, now())
  on conflict (user_id) do update
    set seen_at = greatest(s.seen_at, excluded.seen_at), updated_at = now()
  returning s.seen_at into v_seen;
  return v_seen;
end;
$$;
revoke all on function public.mark_inbox_seen(timestamptz) from public, anon;
grant execute on function public.mark_inbox_seen(timestamptz) to authenticated;
comment on function public.mark_inbox_seen(timestamptz) is 'Marca como leídos los avisos del buzón hasta esa fecha (nunca hacia atrás).';
