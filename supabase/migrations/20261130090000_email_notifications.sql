-- =============================================================================
-- LAM Virtual ACARS — Avisos por correo
--
-- Cada piloto recibe un correo cuando:
-- - termina un vuelo (su PIREP, con calificación y observaciones) y cuando el
--   staff lo acepta o rechaza;
-- - pide entrar a una aerolínea, se inscribe a un tour o se registra a un
--   evento (pendiente de aprobación o aprobado) y cuando se lo resuelven;
-- - se cancela un evento en el que estaba registrado;
-- - el staff comenta su PIREP, responde su reporte de incidencia o resuelve su
--   solicitud de aeronave.
--
-- Cómo funciona:
-- - Disparadores en cada tabla dejan una fila en private.email_outbox (una por
--   aviso; dedupe_key evita duplicados). Respetan las preferencias del piloto
--   (email_preferences: PIREP, solicitudes, respuestas del staff).
-- - pg_cron llama cada minuto a la Edge Function send-emails si hay pendientes.
--   La función toma un lote con claim_email_batch (arma los datos del correo
--   al momento), lo manda por SMTP y lo cierra con finish_email.
-- - Reintenta hasta 5 veces; lo que lleva más de 2 días sin salir caduca
--   (no se mandan avisos viejos de golpe).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Preferencias de cada piloto (sin fila = todo activado)
-- -----------------------------------------------------------------------------
create table public.email_preferences (
  user_id        uuid primary key references public.profiles (id) on delete cascade,
  pireps         boolean not null default true,
  requests       boolean not null default true,
  staff_replies  boolean not null default true,
  updated_at     timestamptz not null default now()
);
comment on table public.email_preferences is
  'Qué avisos por correo quiere cada piloto: PIREP, solicitudes (aerolínea, tours, eventos, aeronaves) y respuestas del staff.';

alter table public.email_preferences enable row level security;
revoke all on public.email_preferences from anon, authenticated;
grant select on public.email_preferences to authenticated;
create policy email_preferences_select on public.email_preferences for select to authenticated
  using (user_id = (select auth.uid()));

-- -----------------------------------------------------------------------------
-- Cola de correos
-- -----------------------------------------------------------------------------
create table private.email_outbox (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  kind        text not null check (kind in (
                'pirep_filed', 'pirep_reviewed', 'pirep_comment', 'membership', 'tour_enrollment',
                'event_registration', 'event_cancelled', 'support_ticket', 'aircraft_request', 'test')),
  category    text not null check (category in ('pireps', 'requests', 'staff_replies', 'system')),
  ref_id      uuid,
  status      text,
  dedupe_key  text not null unique,
  state       text not null default 'pending'
                check (state in ('pending', 'sending', 'sent', 'failed', 'skipped', 'expired')),
  attempts    smallint not null default 0,
  locked_at   timestamptz,
  sent_at     timestamptz,
  last_error  text,
  created_at  timestamptz not null default now()
);
comment on table private.email_outbox is 'Avisos por correo por mandar y su resultado (send-emails los envía).';
create index email_outbox_open_idx on private.email_outbox (id) where state in ('pending', 'sending');
create index email_outbox_user_idx on private.email_outbox (user_id);
create index email_outbox_created_idx on private.email_outbox (created_at desc);

-- -----------------------------------------------------------------------------
-- enqueue_email: deja un aviso en la cola si el piloto lo quiere y tiene correo
-- -----------------------------------------------------------------------------
create function private.enqueue_email(p_user uuid, p_kind text, p_category text, p_ref uuid, p_status text, p_key text)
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
revoke all on function private.enqueue_email(uuid, text, text, uuid, text, text) from public;

-- -----------------------------------------------------------------------------
-- Disparadores
-- -----------------------------------------------------------------------------

-- PIREP: al terminar el vuelo y cuando el staff lo acepta o rechaza.
create function private.email_on_pirep()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform private.enqueue_email(new.user_id, 'pirep_filed', 'pireps', new.id, new.status::text, 'pirep_filed:' || new.id);
  elsif old.status = 'pending' and new.status in ('accepted', 'rejected')
        and new.reviewed_by is not null and new.reviewed_by <> new.user_id then
    perform private.enqueue_email(new.user_id, 'pirep_reviewed', 'pireps', new.id, new.status::text,
      'pirep_reviewed:' || new.id || ':' || new.status || ':' || coalesce(new.reviewed_at::text, now()::text));
  end if;
  return null;
end;
$$;
revoke all on function private.email_on_pirep() from public;
create trigger pireps_email after insert or update of status on public.pireps
  for each row execute function private.email_on_pirep();

-- Comentario del staff en un PIREP: aviso al piloto.
create function private.email_on_pirep_comment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
begin
  if new.author_role <> 'staff' then
    return null;
  end if;
  select p.user_id into v_owner from public.pireps p where p.id = new.pirep_id;
  if v_owner is null or v_owner = new.author_id then
    return null;
  end if;
  perform private.enqueue_email(v_owner, 'pirep_comment', 'staff_replies', new.id, 'staff', 'pirep_comment:' || new.id);
  return null;
end;
$$;
revoke all on function private.email_on_pirep_comment() from public;
create trigger pirep_comments_email after insert on public.pirep_comments
  for each row execute function private.email_on_pirep_comment();

-- Aerolínea: solicitud recibida (pendiente), aprobada o rechazada; o alta directa por el staff.
create function private.email_on_membership()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.status = 'pending' then
      perform private.enqueue_email(new.user_id, 'membership', 'requests', new.id, 'pending', 'membership:' || new.id || ':pending');
    elsif new.status = 'active' and (select auth.uid()) is distinct from new.user_id then
      perform private.enqueue_email(new.user_id, 'membership', 'requests', new.id, 'active', 'membership:' || new.id || ':active');
    end if;
  elsif old.status is distinct from new.status and new.status in ('active', 'rejected')
        and (select auth.uid()) is distinct from new.user_id then
    perform private.enqueue_email(new.user_id, 'membership', 'requests', new.id, new.status::text,
      'membership:' || new.id || ':' || new.status || ':' || coalesce(new.decided_at::text, now()::text));
  end if;
  return null;
end;
$$;
revoke all on function private.email_on_membership() from public;
create trigger airline_memberships_email after insert or update of status on public.airline_memberships
  for each row execute function private.email_on_membership();

-- Tour: inscripción recibida (pendiente o aprobada al momento) y revisada.
create function private.email_on_tour_enrollment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.status in ('pending', 'approved') then
      perform private.enqueue_email(new.user_id, 'tour_enrollment', 'requests', new.id, new.status::text,
        'tour_enrollment:' || new.id || ':' || new.status);
    end if;
  elsif old.status = 'pending' and new.status in ('approved', 'rejected') then
    perform private.enqueue_email(new.user_id, 'tour_enrollment', 'requests', new.id, new.status::text,
      'tour_enrollment:' || new.id || ':' || new.status);
  end if;
  return null;
end;
$$;
revoke all on function private.email_on_tour_enrollment() from public;
create trigger tour_enrollments_email after insert or update of status on public.tour_enrollments
  for each row execute function private.email_on_tour_enrollment();

-- Evento: registro recibido (pendiente o aprobado al momento) y revisado.
create function private.email_on_event_registration()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.status in ('pending', 'approved') then
      perform private.enqueue_email(new.user_id, 'event_registration', 'requests', new.id, new.status::text,
        'event_registration:' || new.id || ':' || new.status);
    end if;
  elsif old.status = 'pending' and new.status in ('approved', 'rejected') then
    perform private.enqueue_email(new.user_id, 'event_registration', 'requests', new.id, new.status::text,
      'event_registration:' || new.id || ':' || new.status);
  end if;
  return null;
end;
$$;
revoke all on function private.email_on_event_registration() from public;
create trigger event_registrations_email after insert or update of status on public.event_registrations
  for each row execute function private.email_on_event_registration();

-- Evento cancelado: aviso a cada registrado (menos a quien lo organizó).
create function private.email_on_event_cancelled()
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
      select reg.id, reg.user_id from public.event_registrations reg
       where reg.event_id = new.id and reg.status in ('pending', 'approved')
         and reg.user_id is distinct from new.created_by
    loop
      perform private.enqueue_email(r.user_id, 'event_cancelled', 'requests', r.id, 'cancelled', 'event_cancelled:' || r.id);
    end loop;
  end if;
  return null;
end;
$$;
revoke all on function private.email_on_event_cancelled() from public;
create trigger events_email after update of status on public.events
  for each row execute function private.email_on_event_cancelled();

-- Reporte de incidencia atendido por el staff.
create function private.email_on_support_ticket()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status in ('in_review', 'resolved', 'dismissed')
     and new.handled_at is distinct from old.handled_at
     and new.handled_by is not null and new.handled_by <> new.user_id
     and (new.status is distinct from old.status or new.response is distinct from old.response) then
    perform private.enqueue_email(new.user_id, 'support_ticket', 'staff_replies', new.id, new.status,
      'support_ticket:' || new.id || ':' || new.status || ':' || new.handled_at::text);
  end if;
  return null;
end;
$$;
revoke all on function private.email_on_support_ticket() from public;
create trigger support_tickets_email after update on public.support_tickets
  for each row execute function private.email_on_support_ticket();

-- Solicitud de aeronave resuelta.
create function private.email_on_aircraft_request()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status = 'pending' and new.status in ('created', 'rejected')
     and new.resolved_by is not null and new.resolved_by <> new.requested_by then
    perform private.enqueue_email(new.requested_by, 'aircraft_request', 'requests', new.id, new.status,
      'aircraft_request:' || new.id || ':' || new.status);
  end if;
  return null;
end;
$$;
revoke all on function private.email_on_aircraft_request() from public;
create trigger aircraft_requests_email after update of status on public.aircraft_requests
  for each row execute function private.email_on_aircraft_request();

-- -----------------------------------------------------------------------------
-- email_payload: los datos del correo, leídos al momento de mandarlo
-- -----------------------------------------------------------------------------
create function private.email_airport(p_id bigint)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('icao', a.icao_code, 'name', a.name, 'city', a.city)
    from public.airports a where a.id = p_id;
$$;
revoke all on function private.email_airport(bigint) from public;

create function private.email_airline(p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('name', a.name, 'icao', a.icao_code, 'color', a.brand_primary_color)
    from public.airlines a where a.id = p_id;
$$;
revoke all on function private.email_airline(uuid) from public;

create function private.email_payload(p_kind text, p_ref uuid, p_status text)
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

  when 'test' then
    v := jsonb_build_object('path', 'settings');

  else
    v := null;
  end case;
  return v;
end;
$$;
revoke all on function private.email_payload(text, uuid, text) from public;

-- -----------------------------------------------------------------------------
-- claim_email_batch / finish_email: solo para la Edge Function (service_role)
-- -----------------------------------------------------------------------------
create function public.claim_email_batch(p_limit integer default 20)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_out jsonb := '[]'::jsonb;
  r record;
  v_payload jsonb;
begin
  -- Avisos viejos ya no se mandan.
  update private.email_outbox
     set state = 'expired', locked_at = null
   where state in ('pending', 'sending') and created_at < now() - interval '2 days';

  for r in
    with c as (
      select o.id from private.email_outbox o
       where (o.state = 'pending' or (o.state = 'sending' and o.locked_at < now() - interval '10 minutes'))
         and o.attempts < 5
       order by o.id
       limit least(greatest(coalesce(p_limit, 20), 1), 50)
       for update skip locked
    )
    update private.email_outbox o
       set state = 'sending', locked_at = now(), attempts = o.attempts + 1
      from c
     where o.id = c.id
    returning o.id, o.user_id, o.kind, o.ref_id, o.status, o.created_at
  loop
    v_payload := private.email_payload(r.kind, r.ref_id, r.status);
    if v_payload is null then
      update private.email_outbox set state = 'skipped', locked_at = null, last_error = 'El registro ya no existe'
       where id = r.id;
      continue;
    end if;
    select v_out || jsonb_build_array(jsonb_build_object(
             'id', r.id,
             'kind', r.kind,
             'status', r.status,
             'created_at', r.created_at,
             'to', pr.email,
             'name', pr.display_name,
             'pilot_number', pr.pilot_number,
             'time_zone', pr.time_zone,
             'data', v_payload))
      into v_out
      from public.profiles pr
     where pr.id = r.user_id and pr.account_status = 'active' and coalesce(btrim(pr.email), '') <> '';
    if not found then
      update private.email_outbox set state = 'skipped', locked_at = null, last_error = 'Cuenta sin correo o suspendida'
       where id = r.id;
    end if;
  end loop;
  return v_out;
end;
$$;
revoke all on function public.claim_email_batch(integer) from public, anon, authenticated;
grant execute on function public.claim_email_batch(integer) to service_role;
comment on function public.claim_email_batch(integer) is
  'Para send-emails: toma hasta p_limit avisos pendientes y entrega destinatario y datos para armar cada correo.';

create function public.finish_email(p_id bigint, p_ok boolean, p_error text default null, p_transient boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- p_transient: falló el servidor de correo (credenciales, conexión), no el aviso: no gasta intento.
  update private.email_outbox
     set state = case when p_ok then 'sent' when not p_transient and attempts >= 5 then 'failed' else 'pending' end,
         attempts = case when p_transient and not p_ok then greatest(attempts - 1, 0) else attempts end,
         sent_at = case when p_ok then now() end,
         locked_at = null,
         last_error = case when p_ok then null else left(p_error, 500) end
   where id = p_id and state = 'sending';
end;
$$;
revoke all on function public.finish_email(bigint, boolean, text, boolean) from public, anon, authenticated;
grant execute on function public.finish_email(bigint, boolean, text, boolean) to service_role;
comment on function public.finish_email(bigint, boolean, text, boolean) is 'Para send-emails: marca un aviso como enviado o deja el error para reintentar.';

-- -----------------------------------------------------------------------------
-- Preferencias, estado del envío y correo de prueba (web)
-- -----------------------------------------------------------------------------
create function public.get_email_preferences()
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
           'staff_replies', coalesce(ep.staff_replies, true))
    into v
    from public.profiles pr
    left join public.email_preferences ep on ep.user_id = pr.id
   where pr.id = v_uid;
  return v;
end;
$$;
revoke all on function public.get_email_preferences() from public, anon;
grant execute on function public.get_email_preferences() to authenticated;
comment on function public.get_email_preferences() is 'Tu correo y qué avisos por correo tienes activados.';

create function public.set_email_preferences(p_pireps boolean, p_requests boolean, p_staff_replies boolean)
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
  insert into public.email_preferences as ep (user_id, pireps, requests, staff_replies, updated_at)
  values (v_uid, p_pireps, p_requests, p_staff_replies, now())
  on conflict (user_id) do update
    set pireps = excluded.pireps, requests = excluded.requests, staff_replies = excluded.staff_replies, updated_at = now();
  return public.get_email_preferences();
end;
$$;
revoke all on function public.set_email_preferences(boolean, boolean, boolean) from public, anon;
grant execute on function public.set_email_preferences(boolean, boolean, boolean) to authenticated;
comment on function public.set_email_preferences(boolean, boolean, boolean) is 'Activa o apaga tus avisos por correo por categoría.';

-- Superadministrador: cómo va el envío (para saber si el SMTP está bien configurado).
create function public.get_email_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_org_admin() then
    raise exception 'Solo el superadministrador ve el estado del envío de correos' using errcode = '42501';
  end if;
  return (
    select jsonb_build_object(
      'sent_7d', count(*) filter (where o.state = 'sent' and o.sent_at >= now() - interval '7 days'),
      'pending', count(*) filter (where o.state in ('pending', 'sending')),
      'failed_7d', count(*) filter (where o.state in ('failed', 'expired') and o.created_at >= now() - interval '7 days'),
      'oldest_pending_at', min(o.created_at) filter (where o.state in ('pending', 'sending')),
      'last_sent_at', max(o.sent_at),
      'last_error', (select e.last_error from private.email_outbox e
                      where e.last_error is not null and e.state in ('pending', 'sending', 'failed', 'expired')
                      order by e.id desc limit 1))
      from private.email_outbox o
  );
end;
$$;
revoke all on function public.get_email_status() from public, anon;
grant execute on function public.get_email_status() to authenticated;
comment on function public.get_email_status() is 'Superadministrador: enviados, pendientes y último error del envío de correos.';

create function public.send_test_email()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if not private.is_org_admin() then
    raise exception 'Solo el superadministrador puede mandar el correo de prueba' using errcode = '42501';
  end if;
  if exists (select 1 from private.email_outbox o
              where o.user_id = v_uid and o.kind = 'test' and o.created_at > now() - interval '1 minute') then
    raise exception 'Ya hay un correo de prueba en camino. Espera un minuto.' using errcode = 'P0001';
  end if;
  insert into private.email_outbox (user_id, kind, category, status, dedupe_key)
  values (v_uid, 'test', 'system', 'test', 'test:' || v_uid || ':' || clock_timestamp()::text);
end;
$$;
revoke all on function public.send_test_email() from public, anon;
grant execute on function public.send_test_email() to authenticated;
comment on function public.send_test_email() is 'Superadministrador: te manda un correo de prueba para revisar la configuración.';

-- -----------------------------------------------------------------------------
-- Cada minuto, si hay pendientes, se despierta la Edge Function send-emails.
-- (Solo donde existen pg_cron y pg_net: en producción; no en las pruebas.)
-- -----------------------------------------------------------------------------
do $do$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron')
     and exists (select 1 from pg_extension where extname = 'pg_net') then
    perform cron.schedule(
      'send-emails',
      '* * * * *',
      $cmd$
        select net.http_post(
                 url := 'https://fnsfgjtmwfiizofsjajm.supabase.co/functions/v1/send-emails',
                 headers := '{"Content-Type": "application/json"}'::jsonb,
                 body := '{}'::jsonb,
                 timeout_milliseconds := 30000)
         where exists (select 1 from private.email_outbox
                        where state in ('pending', 'sending') and attempts < 5)
      $cmd$);
  end if;
end;
$do$;
