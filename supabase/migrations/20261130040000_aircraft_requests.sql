-- =============================================================================
-- LAM Virtual ACARS — Flota: tipos por el staff y solicitudes de aeronave
--
-- - Cualquier administrador o jefe de operaciones de una aerolínea (y el
--   superadministrador) agrega tipos al catálogo compartido. Editarlos o
--   borrarlos sigue siendo del superadministrador.
-- - Un piloto solicita el alta de una aeronave en su aerolínea: un tipo del
--   catálogo o uno nuevo (ICAO y nombre), matrícula sugerida, el avión que usa
--   en el simulador y una nota. El administrador de la aerolínea (o el
--   superadministrador) la atiende: crea la aeronave y la solicitud queda
--   «Creada» con la matrícula, o la rechaza con un motivo. El piloto puede
--   cancelarla mientras esté pendiente.
-- - Todo pasa por funciones: la tabla no se lee ni se escribe directo.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Tipos de aeronave: también los agregan administradores y jefes de operaciones
-- -----------------------------------------------------------------------------
create function private.can_add_aircraft_type()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_org_admin() or exists (
    select 1 from public.airline_memberships m
      join public.profiles p on p.id = m.user_id
     where m.user_id = (select auth.uid()) and m.status = 'active' and p.account_status = 'active'
       and m.roles && '{airline_admin,ops_chief}'::public.airline_role[]
  );
$$;
revoke all on function private.can_add_aircraft_type() from public;
grant execute on function private.can_add_aircraft_type() to authenticated;

drop policy aircraft_types_insert on public.aircraft_types;
create policy aircraft_types_insert on public.aircraft_types for insert to authenticated
  with check ((select private.can_add_aircraft_type()));

-- -----------------------------------------------------------------------------
-- Solicitudes de aeronave
-- -----------------------------------------------------------------------------
create table public.aircraft_requests (
  id                 uuid primary key default gen_random_uuid(),
  airline_id         uuid not null references public.airlines (id) on delete cascade,
  requested_by       uuid not null references public.profiles (id) on delete cascade,
  aircraft_type_id   bigint references public.aircraft_types (id) on delete set null,
  type_icao          text check (type_icao ~ '^[A-Z][A-Z0-9]{1,3}$'),
  type_name          text check (char_length(btrim(type_name)) between 3 and 80),
  registration       text check (registration ~ '^[A-Z0-9][A-Z0-9-]{1,9}$'),
  sim_aircraft       text check (char_length(sim_aircraft) <= 120),
  notes              text check (char_length(notes) <= 500),
  status             text not null default 'pending' check (status in ('pending', 'created', 'rejected', 'cancelled')),
  aircraft_id        uuid references public.aircraft (id) on delete set null,
  resolution_comment text check (char_length(resolution_comment) <= 500),
  resolved_by        uuid references public.profiles (id) on delete set null,
  resolved_at        timestamptz,
  created_at         timestamptz not null default now(),
  check (aircraft_type_id is not null or (type_icao is not null and type_name is not null))
);
comment on table public.aircraft_requests is 'Solicitudes de los pilotos para dar de alta una aeronave en la flota de su aerolínea.';
create index aircraft_requests_airline_idx on public.aircraft_requests (airline_id, status);
create index aircraft_requests_requested_by_idx on public.aircraft_requests (requested_by);
create index aircraft_requests_type_idx on public.aircraft_requests (aircraft_type_id);
create index aircraft_requests_aircraft_idx on public.aircraft_requests (aircraft_id);
create index aircraft_requests_resolved_by_idx on public.aircraft_requests (resolved_by);

alter table public.aircraft_requests enable row level security;
revoke all on public.aircraft_requests from anon, authenticated;

-- Una solicitud para las listas.
create function private.aircraft_request_json(r public.aircraft_requests)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', r.id, 'airline_id', r.airline_id, 'status', r.status, 'created_at', r.created_at,
    'aircraft_type', (select jsonb_build_object('id', t.id, 'icao_code', t.icao_code, 'manufacturer', t.manufacturer, 'model', t.model)
                        from public.aircraft_types t where t.id = r.aircraft_type_id),
    'type_icao', r.type_icao, 'type_name', r.type_name, 'registration', r.registration,
    'sim_aircraft', r.sim_aircraft, 'notes', r.notes,
    'resolution_comment', r.resolution_comment, 'resolved_at', r.resolved_at,
    'resolved_by', (select jsonb_build_object('user_id', p.id, 'display_name', p.display_name) from public.profiles p where p.id = r.resolved_by),
    'aircraft', (select jsonb_build_object('id', a.id, 'registration', a.registration) from public.aircraft a where a.id = r.aircraft_id),
    'pilot', (select jsonb_build_object('user_id', p.id, 'display_name', p.display_name, 'pilot_number', p.pilot_number, 'avatar_url', p.avatar_url)
                from public.profiles p where p.id = r.requested_by)
  );
$$;
revoke all on function private.aircraft_request_json(public.aircraft_requests) from public;
grant execute on function private.aircraft_request_json(public.aircraft_requests) to authenticated;

-- Quien administra la aerolínea ve todas; cada piloto, las suyas.
create function public.get_aircraft_requests(p_airline_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_manage boolean := private.can_manage_airline(p_airline_id);
begin
  if v_uid is null or not (v_manage or private.is_airline_member(p_airline_id)) then
    raise exception 'Solo los miembros de la aerolínea ven sus solicitudes de aeronave' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'can_resolve', v_manage,
    'can_request', private.is_airline_member(p_airline_id),
    'requests', coalesce((
      select jsonb_agg(private.aircraft_request_json(r)
                       order by case r.status when 'pending' then 0 else 1 end, coalesce(r.resolved_at, r.created_at) desc)
        from (select * from public.aircraft_requests r
               where r.airline_id = p_airline_id and (v_manage or r.requested_by = v_uid)
               order by case r.status when 'pending' then 0 else 1 end, coalesce(r.resolved_at, r.created_at) desc
               limit 200) r
    ), '[]'::jsonb)
  );
end;
$$;

-- Solicitudes pendientes de las aerolíneas que administra quien consulta (para el aviso del menú).
create function public.count_pending_aircraft_requests()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer
    from public.aircraft_requests r
   where r.status = 'pending' and private.can_manage_airline(r.airline_id);
$$;

create function public.request_aircraft(p_airline_id uuid, p_request jsonb)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_type bigint := nullif(p_request ->> 'aircraft_type_id', '')::bigint;
  v_icao text := nullif(upper(btrim(coalesce(p_request ->> 'type_icao', ''))), '');
  v_name text := nullif(btrim(coalesce(p_request ->> 'type_name', '')), '');
  v_reg text := nullif(upper(btrim(coalesce(p_request ->> 'registration', ''))), '');
  v_sim text := nullif(btrim(coalesce(p_request ->> 'sim_aircraft', '')), '');
  v_notes text := nullif(btrim(coalesce(p_request ->> 'notes', '')), '');
  v_id uuid;
begin
  if not private.is_airline_member(p_airline_id) then
    raise exception 'Solo los miembros activos de la aerolínea solicitan aeronaves' using errcode = '42501';
  end if;
  if v_type is not null then
    if not exists (select 1 from public.aircraft_types t where t.id = v_type) then
      raise exception 'El tipo elegido no existe' using errcode = '22023', hint = 'invalid_type';
    end if;
    v_icao := null;
    v_name := null;
  else
    if v_icao is null or v_icao !~ '^[A-Z][A-Z0-9]{1,3}$' then
      raise exception 'Elige un tipo del catálogo o escribe su designador ICAO (por ejemplo A339)' using errcode = '22023', hint = 'invalid_icao';
    end if;
    -- Si el ICAO ya está en el catálogo, se usa ese tipo.
    select t.id into v_type from public.aircraft_types t where t.icao_code = v_icao;
    if v_type is not null then
      v_icao := null;
      v_name := null;
    elsif v_name is null or char_length(v_name) not between 3 and 80 then
      raise exception 'Escribe el fabricante y el modelo del tipo nuevo (por ejemplo Airbus A330-900)' using errcode = '22023', hint = 'invalid_type_name';
    end if;
  end if;
  if v_reg is not null then
    if v_reg !~ '^[A-Z0-9][A-Z0-9-]{1,9}$' then
      raise exception 'La matrícula lleva de 2 a 10 letras, números o guiones (por ejemplo XA-LAM)' using errcode = '22023', hint = 'invalid_registration';
    end if;
    if exists (select 1 from public.aircraft a where a.registration = v_reg) then
      raise exception 'La matrícula % ya está registrada en LAM', v_reg using errcode = 'P0001', hint = 'registration_taken';
    end if;
  end if;
  if char_length(coalesce(v_sim, '')) > 120 then
    raise exception 'El avión del simulador lleva como máximo 120 caracteres' using errcode = '22023';
  end if;
  if char_length(coalesce(v_notes, '')) > 500 then
    raise exception 'La nota lleva como máximo 500 caracteres' using errcode = '22023';
  end if;
  if (select count(*) from public.aircraft_requests r where r.requested_by = v_uid and r.airline_id = p_airline_id and r.status = 'pending') >= 5 then
    raise exception 'Ya tienes 5 solicitudes pendientes en esta aerolínea; espera a que las atiendan' using errcode = 'P0001', hint = 'too_many';
  end if;
  if exists (select 1 from public.aircraft_requests r
              where r.requested_by = v_uid and r.airline_id = p_airline_id and r.status = 'pending'
                and coalesce(r.aircraft_type_id::text, r.type_icao) = coalesce(v_type::text, v_icao)
                and coalesce(r.registration, '') = coalesce(v_reg, '')) then
    raise exception 'Ya tienes una solicitud pendiente igual' using errcode = 'P0001', hint = 'duplicate';
  end if;

  insert into public.aircraft_requests (airline_id, requested_by, aircraft_type_id, type_icao, type_name, registration, sim_aircraft, notes)
  values (p_airline_id, v_uid, v_type, v_icao, v_name, v_reg, v_sim, v_notes)
  returning id into v_id;
  return v_id;
end;
$$;

create function public.cancel_aircraft_request(p_request_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  update public.aircraft_requests
     set status = 'cancelled', resolved_at = now(), resolved_by = (select auth.uid())
   where id = p_request_id and requested_by = (select auth.uid()) and status = 'pending';
  if not found then
    raise exception 'Solo cancelas tus solicitudes pendientes' using errcode = 'P0001', hint = 'not_cancellable';
  end if;
end;
$$;

-- p_action: 'created' (con la aeronave ya dada de alta) o 'rejected' (con motivo).
create function public.resolve_aircraft_request(p_request_id uuid, p_action text, p_aircraft_id uuid default null, p_comment text default null)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  r public.aircraft_requests;
  v_comment text := nullif(left(btrim(coalesce(p_comment, '')), 500), '');
  v_type bigint;
begin
  select * into r from public.aircraft_requests where id = p_request_id for update;
  if not found then
    raise exception 'La solicitud no existe' using errcode = 'P0002';
  end if;
  if not private.can_manage_airline(r.airline_id) then
    raise exception 'Solo el administrador de la aerolínea o el superadministrador atienden las solicitudes de aeronave' using errcode = '42501';
  end if;
  if r.status <> 'pending' then
    raise exception 'La solicitud ya fue atendida' using errcode = 'P0001', hint = 'not_pending';
  end if;
  if p_action = 'created' then
    select a.aircraft_type_id into v_type from public.aircraft a where a.id = p_aircraft_id and a.airline_id = r.airline_id;
    if not found then
      raise exception 'Elige una aeronave de la flota de esta aerolínea' using errcode = '22023', hint = 'invalid_aircraft';
    end if;
    update public.aircraft_requests
       set status = 'created', aircraft_id = p_aircraft_id, aircraft_type_id = coalesce(aircraft_type_id, v_type),
           resolution_comment = v_comment, resolved_by = (select auth.uid()), resolved_at = now()
     where id = r.id;
  elsif p_action = 'rejected' then
    if v_comment is null or char_length(v_comment) < 3 then
      raise exception 'Explica al piloto por qué se rechaza' using errcode = '22023', hint = 'comment_required';
    end if;
    update public.aircraft_requests
       set status = 'rejected', resolution_comment = v_comment, resolved_by = (select auth.uid()), resolved_at = now()
     where id = r.id;
  else
    raise exception 'Acción inválida' using errcode = '22023';
  end if;
end;
$$;

revoke all on function public.get_aircraft_requests(uuid) from public, anon;
revoke all on function public.count_pending_aircraft_requests() from public, anon;
revoke all on function public.request_aircraft(uuid, jsonb) from public, anon;
revoke all on function public.cancel_aircraft_request(uuid) from public, anon;
revoke all on function public.resolve_aircraft_request(uuid, text, uuid, text) from public, anon;
grant execute on function public.get_aircraft_requests(uuid) to authenticated;
grant execute on function public.count_pending_aircraft_requests() to authenticated;
grant execute on function public.request_aircraft(uuid, jsonb) to authenticated;
grant execute on function public.cancel_aircraft_request(uuid) to authenticated;
grant execute on function public.resolve_aircraft_request(uuid, text, uuid, text) to authenticated;
