-- =============================================================================
-- LAM Virtual ACARS — Base de tipos de SimBrief y aviones registrados por pilotos
--
-- - aircraft_type_library: los tipos que publica SimBrief (inputs.airframes.json,
--   unos 230), con fabricante, modelo, motores, estela, pasajeros, carga, MTOW,
--   velocidad de crucero y techo. La llena la función import-aircraft-library
--   (solo el superadministrador); todos los usuarios la leen para buscar.
--   No guarda los perfiles personales (airframes) de los usuarios de SimBrief.
-- - add_aircraft_type_from_library: cualquier miembro activo de una aerolínea
--   agrega al catálogo un tipo de esa base (si ya está, devuelve el existente).
-- - Los pilotos registran aeronaves en la flota de su aerolínea si la política
--   «Los pilotos registran aeronaves» está activada (lo está por omisión).
--   Editarlas o borrarlas sigue siendo del administrador.
-- =============================================================================

create table public.aircraft_type_library (
  id                text primary key check (char_length(id) between 2 and 20),
  icao_code         text not null check (icao_code ~ '^[A-Z][A-Z0-9]{1,3}$'),
  name              text not null check (char_length(name) between 2 and 80),
  manufacturer      text not null check (char_length(manufacturer) between 2 and 60),
  model             text not null check (char_length(model) between 1 and 80),
  engines           text check (char_length(engines) <= 80),
  wake_category     text not null check (wake_category in ('L', 'M', 'H', 'J')),
  engine_type       text not null check (engine_type in ('jet', 'turboprop', 'piston')),
  max_passengers    smallint check (max_passengers between 0 and 900),
  max_cargo_kg      integer check (max_cargo_kg between 0 and 300000),
  mtow_kg           integer check (mtow_kg between 0 and 700000),
  cruise_speed_kts  smallint check (cruise_speed_kts between 60 and 700),
  speed_text        text check (char_length(speed_text) <= 40),
  ceiling_ft        integer check (ceiling_ft between 0 and 70000),
  is_cargo          boolean not null default false,
  popularity        real not null default 0,
  source            text not null default 'simbrief' check (source in ('simbrief')),
  source_updated_at timestamptz,
  imported_at       timestamptz not null default now()
);
comment on table public.aircraft_type_library is 'Tipos de aeronave publicados por SimBrief para buscar y agregar al catálogo. La actualiza la función import-aircraft-library.';
create index aircraft_type_library_icao_idx on public.aircraft_type_library (icao_code);

alter table public.aircraft_type_library enable row level security;
revoke all on public.aircraft_type_library from anon, authenticated;
grant select, insert, update, delete on public.aircraft_type_library to authenticated;
create policy aircraft_type_library_select on public.aircraft_type_library for select to authenticated using (true);
create policy aircraft_type_library_insert on public.aircraft_type_library for insert to authenticated with check ((select private.is_org_admin()));
create policy aircraft_type_library_update on public.aircraft_type_library for update to authenticated
  using ((select private.is_org_admin())) with check ((select private.is_org_admin()));
create policy aircraft_type_library_delete on public.aircraft_type_library for delete to authenticated using ((select private.is_org_admin()));

-- -----------------------------------------------------------------------------
-- Agregar al catálogo un tipo de la base de SimBrief
-- -----------------------------------------------------------------------------
create function public.add_aircraft_type_from_library(p_library_id text)
returns bigint
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  l public.aircraft_type_library;
  v_id bigint;
begin
  if not (private.is_org_admin() or exists (
            select 1 from public.airline_memberships m join public.profiles p on p.id = m.user_id
             where m.user_id = (select auth.uid()) and m.status = 'active' and p.account_status = 'active')) then
    raise exception 'Solo los miembros activos de una aerolínea agregan tipos de la base de SimBrief' using errcode = '42501';
  end if;
  select * into l from public.aircraft_type_library where id = p_library_id;
  if not found then
    raise exception 'Ese tipo no está en la base de SimBrief' using errcode = 'P0002';
  end if;
  -- El catálogo tiene un tipo por ICAO: una variante (737 BBJ2, 747-400F) usa los datos del tipo base si SimBrief lo publica.
  if l.id <> l.icao_code then
    select * into l from public.aircraft_type_library b where b.id = l.icao_code
     union all select * from public.aircraft_type_library v where v.id = p_library_id
     limit 1;
  end if;
  select t.id into v_id from public.aircraft_types t where t.icao_code = l.icao_code;
  if v_id is not null then
    return v_id;
  end if;
  insert into public.aircraft_types (icao_code, manufacturer, model, wake_category, engine_type, max_passengers, max_cargo_kg, cruise_speed_kts)
  values (l.icao_code, l.manufacturer, l.model, l.wake_category, l.engine_type, l.max_passengers, nullif(l.max_cargo_kg, 0), l.cruise_speed_kts)
  on conflict (icao_code) do nothing
  returning id into v_id;
  if v_id is null then
    select t.id into v_id from public.aircraft_types t where t.icao_code = l.icao_code;
  end if;
  return v_id;
end;
$$;
revoke all on function public.add_aircraft_type_from_library(text) from public, anon;
grant execute on function public.add_aircraft_type_from_library(text) to authenticated;

-- -----------------------------------------------------------------------------
-- Aeronaves registradas por pilotos
-- -----------------------------------------------------------------------------
alter table public.airline_settings
  add column pilots_register_aircraft boolean not null default true;
comment on column public.airline_settings.pilots_register_aircraft is
  'Los pilotos dan de alta aeronaves en la flota de la aerolínea (tipo del catálogo o de la base de SimBrief). Editarlas o borrarlas es del administrador.';
grant update (pilots_register_aircraft) on public.airline_settings to authenticated;

alter table public.aircraft
  add column created_by uuid references public.profiles (id) on delete set null;
comment on column public.aircraft.created_by is 'Quién dio de alta la aeronave.';
create index aircraft_created_by_idx on public.aircraft (created_by);

create function private.aircraft_set_created_by()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.created_by := coalesce((select auth.uid()), new.created_by);
  return new;
end;
$$;
create trigger aircraft_set_created_by before insert on public.aircraft
  for each row execute function private.aircraft_set_created_by();

create function private.can_register_aircraft(p_airline_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.can_manage_airline(p_airline_id)
      or (private.is_airline_member(p_airline_id)
          and coalesce((select s.pilots_register_aircraft from public.airline_settings s where s.airline_id = p_airline_id), true));
$$;
revoke all on function private.can_register_aircraft(uuid) from public;
grant execute on function private.can_register_aircraft(uuid) to authenticated;

drop policy aircraft_insert on public.aircraft;
create policy aircraft_insert on public.aircraft for insert to authenticated
  with check (private.can_register_aircraft(airline_id));
