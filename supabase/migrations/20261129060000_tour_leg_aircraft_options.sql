-- =============================================================================
-- LAM Virtual ACARS — aeronaves al reservar un leg de tour
--
-- 1. tour_leg_aircraft_options(): toda la flota de la aerolínea con la que el
--    piloto se inscribió, con el motivo por el que no puede usar cada aeronave
--    (las mismas reglas de book_tour_leg). Antes la web filtraba la flota por
--    su cuenta y ocultaba sin explicar las que no cumplían.
-- 2. Un tour con todos los tipos marcados ahora es «cualquier tipo» (lista
--    vacía): así entran también los tipos que se den de alta después. Se
--    corrigen los tours guardados con todos los tipos de su momento (el
--    AIFA-TOUR dejaba fuera el A321 dado de alta el 22 de noviembre).
-- =============================================================================

create function public.tour_leg_aircraft_options(p_enrollment_id uuid, p_leg_id uuid)
returns table (
  aircraft_id uuid,
  registration text,
  fleet_number text,
  aircraft_type_id bigint,
  type_icao text,
  type_model text,
  status public.aircraft_status,
  location_icao text,
  block_reason text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_enrollment public.tour_enrollments;
  v_types bigint[];
  v_origin bigint;
begin
  select * into v_enrollment from public.tour_enrollments where id = p_enrollment_id;
  if v_uid is null or not found or v_enrollment.user_id <> v_uid or not private.is_airline_member(v_enrollment.airline_id) then
    return;
  end if;
  select t.aircraft_type_ids into v_types from public.tours t where t.id = v_enrollment.tour_id;
  select l.origin_airport_id into v_origin from public.tour_legs l where l.id = p_leg_id and l.tour_id = v_enrollment.tour_id;
  if not found then
    return;
  end if;
  return query
  select o.* from (
    select a.id, a.registration, a.fleet_number, a.aircraft_type_id, t.icao_code, t.model, a.status, ap.icao_code,
           private.program_aircraft_block_reason(v_uid, v_enrollment.airline_id, a.id, v_types, v_origin)
      from public.aircraft a
      join public.aircraft_types t on t.id = a.aircraft_type_id
      left join public.airports ap on ap.id = coalesce(a.current_airport_id, a.base_airport_id)
     where a.airline_id = v_enrollment.airline_id
  ) o (aircraft_id, registration, fleet_number, aircraft_type_id, type_icao, type_model, status, location_icao, block_reason)
  order by (o.block_reason is not null), o.type_icao, o.registration;
end;
$$;
revoke all on function public.tour_leg_aircraft_options(uuid, uuid) from public, anon;
grant execute on function public.tour_leg_aircraft_options(uuid, uuid) to authenticated;
comment on function public.tour_leg_aircraft_options(uuid, uuid) is
  'Aeronaves para reservar un leg de tour (flota de la aerolínea de la inscripción), con el motivo por el que no se puede usar cada una (NULL si se puede).';

-- Tours guardados con todos los tipos que existían al guardarlos: cualquier tipo.
update public.tours t
   set aircraft_type_ids = '{}'
 where cardinality(t.aircraft_type_ids) > 0
   and not exists (
     select 1 from public.aircraft_types x
      where x.created_at <= t.updated_at and not (x.id = any (t.aircraft_type_ids))
   );
