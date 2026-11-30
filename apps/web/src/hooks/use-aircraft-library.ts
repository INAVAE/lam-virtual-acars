import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Tables } from '@lam/shared-types';
import { useAirlineSettings } from '@/hooks/use-airline-admin';
import { useAirlinePermissions } from '@/lib/permissions';
import { getSupabase } from '@/lib/supabase';

/** Un tipo de la base de SimBrief (aircraft_type_library). */
export type LibraryType = Tables<'aircraft_type_library'>;

const KEY = ['aircraft-library'] as const;

/** La base de tipos de SimBrief (unos 230), ordenada por popularidad. */
export function useAircraftLibrary(enabled = true) {
  return useQuery({
    queryKey: KEY,
    enabled,
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const { data, error } = await getSupabase().from('aircraft_type_library').select('*').order('popularity', { ascending: false });
      if (error) throw error;
      return data;
    },
  });
}

/** Agrega al catálogo un tipo de la base (o devuelve el que ya existe con ese ICAO). */
export function useAddTypeFromLibrary() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (libraryId: string): Promise<number> => {
      const { data, error } = await getSupabase().rpc('add_aircraft_type_from_library', { p_library_id: libraryId });
      if (error) throw error;
      return data as number;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['aircraft-types'] }),
  });
}

export interface LibraryImportResult {
  sourceRows: number;
  written: number;
  removed: number;
  skipped: string[];
}

/** Descarga la lista de SimBrief y actualiza la base (solo el superadministrador). */
export function useImportAircraftLibrary() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (): Promise<LibraryImportResult> => {
      const { data, error } = await getSupabase().functions.invoke<LibraryImportResult>('import-aircraft-library', { body: {} });
      if (error) {
        const context = (error as { context?: Response }).context;
        if (context && typeof context.json === 'function') {
          const body = (await context.json().catch(() => null)) as {
            error?: string;
          } | null;
          if (body?.error) throw new Error(body.error);
        }
        throw error;
      }
      if (!data) throw new Error('La actualización no devolvió resultados');
      return data;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
}

/**
 * Puede dar de alta aeronaves en la flota: el administrador siempre; un piloto,
 * si la aerolínea tiene activada «Los pilotos registran aeronaves». La base de
 * datos aplica la regla real.
 */
export function useCanRegisterAircraft(airlineId: string | null | undefined): boolean {
  const { canManage, hasMembership } = useAirlinePermissions(airlineId);
  const settings = useAirlineSettings(airlineId ?? undefined);
  return canManage || (hasMembership && (settings.data?.pilots_register_aircraft ?? false));
}
