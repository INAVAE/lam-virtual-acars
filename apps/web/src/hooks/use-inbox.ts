import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/lib/auth';
import type { Inbox } from '@/lib/inbox';
import { getSupabase } from '@/lib/supabase';

export const INBOX_KEY = ['inbox'] as const;

/** Pendientes y avisos de quien entra. Se actualiza cada minuto y al volver a la pestaña. */
export function useInbox() {
  const { user } = useAuth();
  return useQuery({
    queryKey: [...INBOX_KEY, user?.id ?? ''],
    enabled: Boolean(user),
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    queryFn: async (): Promise<Inbox> => {
      const { data, error } = await getSupabase().rpc('get_inbox');
      if (error) throw error;
      const inbox = data as unknown as Inbox | null;
      return { seen_at: inbox?.seen_at ?? null, tasks: inbox?.tasks ?? [], updates: inbox?.updates ?? [] };
    },
  });
}

/** Marca los avisos como leídos hasta esa fecha (la del aviso más nuevo que se mostró). */
export function useMarkInboxSeen() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (at: string | null) => {
      const { error } = await getSupabase().rpc('mark_inbox_seen', at ? { p_at: at } : {});
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: INBOX_KEY }),
  });
}
