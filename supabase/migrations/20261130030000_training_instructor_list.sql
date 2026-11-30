-- =============================================================================
-- LAM Virtual ACARS — Training: lista desplegable de pilotos para instructores
--
-- search_training_instructors('') devuelve a todos los pilotos activos (para la
-- lista desplegable del editor); con texto filtra por nombre o número LAM. Cada
-- piloto trae sus aerolíneas activas (ICAO) para distinguir homónimos.
-- =============================================================================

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
  return coalesce((
    select jsonb_agg(jsonb_build_object('user_id', p.id, 'display_name', p.display_name, 'pilot_number', p.pilot_number, 'avatar_url', p.avatar_url,
                                        'airlines', (select string_agg(a.icao_code, ', ' order by a.icao_code)
                                                       from public.airline_memberships m join public.airlines a on a.id = m.airline_id
                                                      where m.user_id = p.id and m.status = 'active'))
           order by p.display_name)
      from (select * from public.profiles p
             where p.account_status = 'active'
               and (v_q = '' or p.display_name ilike '%' || v_q || '%' or ('LAM' || p.pilot_number::text) ilike '%' || v_q || '%'
                    or p.pilot_number::text = v_q)
             order by p.display_name limit 500) p
  ), '[]'::jsonb);
end;
$$;
