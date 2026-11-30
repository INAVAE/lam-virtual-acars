import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/lib/auth';
import { getSupabase } from '@/lib/supabase';

export type EmailPreferences = {
  email: string | null;
  pireps: boolean;
  requests: boolean;
  staff_replies: boolean;
  /** Avisos para quien imparte u organiza entrenamientos. */
  instructor: boolean;
  /** Puede programar entrenamientos o es instructor de alguno: se le muestra «instructor». */
  can_instruct: boolean;
};

export type EmailStatus = {
  sent_7d: number;
  pending: number;
  failed_7d: number;
  oldest_pending_at: string | null;
  last_sent_at: string | null;
  last_error: string | null;
};

const PREFS_KEY = ['email-preferences'] as const;
const STATUS_KEY = ['email-status'] as const;

/** Tu correo y qué avisos por correo tienes activados (sin elegir, todos). */
export function useEmailPreferences() {
  const { user } = useAuth();
  return useQuery({
    queryKey: [...PREFS_KEY, user?.id ?? ''],
    enabled: Boolean(user),
    queryFn: async (): Promise<EmailPreferences> => {
      const { data, error } = await getSupabase().rpc('get_email_preferences');
      if (error) throw error;
      const p = (data ?? {}) as Partial<EmailPreferences>;
      return {
        email: p.email ?? null,
        pireps: p.pireps ?? true,
        requests: p.requests ?? true,
        staff_replies: p.staff_replies ?? true,
        instructor: p.instructor ?? true,
        can_instruct: p.can_instruct ?? false,
      };
    },
  });
}

export function useSetEmailPreferences() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (prefs: Omit<EmailPreferences, 'email' | 'can_instruct'>) => {
      const { data, error } = await getSupabase().rpc('set_email_preferences', {
        p_pireps: prefs.pireps,
        p_requests: prefs.requests,
        p_staff_replies: prefs.staff_replies,
        p_instructor: prefs.instructor,
      });
      if (error) throw error;
      return data as unknown as EmailPreferences;
    },
    onSuccess: (data) => queryClient.setQueryData([...PREFS_KEY, user?.id ?? ''], data),
  });
}

/** Superadministrador: enviados, pendientes y último error. Se refresca cada 30 s. */
export function useEmailStatus(enabled: boolean) {
  return useQuery({
    queryKey: STATUS_KEY,
    enabled,
    refetchInterval: 30_000,
    queryFn: async (): Promise<EmailStatus> => {
      const { data, error } = await getSupabase().rpc('get_email_status');
      if (error) throw error;
      return data as unknown as EmailStatus;
    },
  });
}

export function useSendTestEmail() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const { error } = await getSupabase().rpc('send_test_email');
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: STATUS_KEY }),
  });
}
