import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/lib/auth';
import { getSupabase } from '@/lib/supabase';

export type AircraftRequestStatus = 'pending' | 'created' | 'rejected' | 'cancelled';

export interface AircraftRequest {
  id: string;
  airline_id: string;
  status: AircraftRequestStatus;
  created_at: string;
  /** Tipo del catálogo; si es null, el piloto pidió un tipo nuevo (type_icao y type_name). */
  aircraft_type: { id: number; icao_code: string; manufacturer: string; model: string } | null;
  type_icao: string | null;
  type_name: string | null;
  registration: string | null;
  sim_aircraft: string | null;
  notes: string | null;
  resolution_comment: string | null;
  resolved_at: string | null;
  resolved_by: { user_id: string; display_name: string } | null;
  aircraft: { id: string; registration: string } | null;
  pilot: { user_id: string; display_name: string; pilot_number: number | null; avatar_url: string | null };
}

export interface AircraftRequestInput {
  aircraft_type_id?: number | null;
  type_icao?: string | null;
  type_name?: string | null;
  registration?: string | null;
  sim_aircraft?: string | null;
  notes?: string | null;
}

const KEY = ['aircraft-requests'] as const;

export function useAircraftRequests(airlineId: string | null | undefined) {
  return useQuery({
    queryKey: [...KEY, 'list', airlineId],
    enabled: Boolean(airlineId),
    refetchInterval: 2 * 60_000,
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc('get_aircraft_requests', { p_airline_id: airlineId! });
      if (error) throw error;
      return data as unknown as { can_resolve: boolean; can_request: boolean; requests: AircraftRequest[] };
    },
  });
}

/** Solicitudes pendientes de las aerolíneas que administra quien usa la web (aviso del menú). */
export function usePendingAircraftRequestsCount(enabled: boolean) {
  const { user } = useAuth();
  return useQuery({
    queryKey: [...KEY, 'pending-count', user?.id ?? ''],
    enabled: enabled && Boolean(user),
    refetchInterval: 2 * 60_000,
    refetchIntervalInBackground: false,
    queryFn: async (): Promise<number> => {
      const { data, error } = await getSupabase().rpc('count_pending_aircraft_requests');
      if (error) throw error;
      return (data as unknown as number) ?? 0;
    },
  });
}

function useRequestMutation<T>(fn: (input: T) => Promise<unknown>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
}

export function useRequestAircraft() {
  return useRequestMutation(async ({ airlineId, input }: { airlineId: string; input: AircraftRequestInput }) => {
    const { data, error } = await getSupabase().rpc('request_aircraft', { p_airline_id: airlineId, p_request: input as never });
    if (error) throw error;
    return data as unknown as string;
  });
}

export function useCancelAircraftRequest() {
  return useRequestMutation(async (requestId: string) => {
    const { error } = await getSupabase().rpc('cancel_aircraft_request', { p_request_id: requestId });
    if (error) throw error;
  });
}

export function useResolveAircraftRequest() {
  return useRequestMutation(
    async ({ id, action, aircraftId, comment }: { id: string; action: 'created' | 'rejected'; aircraftId?: string | null; comment?: string | null }) => {
      const { error } = await getSupabase().rpc('resolve_aircraft_request', {
        p_request_id: id,
        p_action: action,
        p_aircraft_id: aircraftId ?? undefined,
        p_comment: comment ?? undefined,
      });
      if (error) throw error;
    },
  );
}
