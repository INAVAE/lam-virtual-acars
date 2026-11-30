import {
  CalendarClock,
  FileText,
  Flag,
  GraduationCap,
  Inbox as InboxIcon,
  LifeBuoy,
  MessageSquare,
  Plane,
  UserPlus,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useInbox, useMarkInboxSeen } from '@/hooks/use-inbox';
import { useNow } from '@/hooks/use-now';
import { useAirlineScope } from '@/lib/airline-scope';
import { cn } from '@/lib/cn';
import { describeError } from '@/lib/errors';
import {
  describeTask,
  describeUpdate,
  inboxAge,
  inboxBadgeCount,
  type InboxEntry,
  type InboxTaskKind,
  type InboxUpdate,
  type InboxUpdateKind,
} from '@/lib/inbox';

const TASK_ICONS: Record<InboxTaskKind, LucideIcon> = {
  pirep_review: FileText,
  pirep_reactivation: FileText,
  membership: Users,
  account_request: UserPlus,
  aircraft_request: Plane,
  tour_approval: Flag,
  tour_enrollment: Flag,
  event_approval: CalendarClock,
  event_registration: CalendarClock,
  training_registration: GraduationCap,
  support_ticket: LifeBuoy,
};

const UPDATE_ICONS: Record<InboxUpdateKind, LucideIcon> = {
  pirep_reviewed: FileText,
  pirep_comment: MessageSquare,
  membership: Users,
  aircraft_request: Plane,
  tour_review: Flag,
  tour_enrollment: Flag,
  event_review: CalendarClock,
  event_registration: CalendarClock,
  event_cancelled: CalendarClock,
  training_registration: GraduationCap,
  training_result: GraduationCap,
  training_cancelled: GraduationCap,
  support_ticket: LifeBuoy,
};

const TONE_ICON: Record<InboxEntry['tone'], string> = {
  warn: 'bg-warn/15 text-warn-ink',
  ok: 'bg-ok/15 text-ok-ink',
  danger: 'bg-danger/15 text-danger-ink',
  info: 'bg-cyan/15 text-cyan',
};

function Row({
  icon: Icon,
  entry,
  who,
  when,
  detail,
  count,
  unread,
  onOpen,
}: {
  icon: LucideIcon;
  entry: InboxEntry;
  who?: string | null;
  when: string;
  detail?: string | null;
  count?: number;
  unread?: boolean;
  onOpen: (entry: InboxEntry) => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(entry)}
        className={cn('flex w-full items-start gap-3 rounded px-2.5 py-2 text-left hover:bg-surface-2', unread && 'bg-accent/5')}
      >
        <span className={cn('mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-full', TONE_ICON[entry.tone])}>
          <Icon className="size-3.5" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className={cn('block text-sm leading-snug', unread && 'font-semibold')}>{entry.label}</span>
          {entry.context ? <span className="block truncate text-xs text-muted">{entry.context}</span> : null}
          {detail ? <span className="mt-0.5 line-clamp-2 block text-xs italic text-ink/80">{`«${detail}»`}</span> : null}
          <span className="mt-0.5 block text-xs text-muted">
            {who ? <span className="text-ink/80">{who}</span> : null}
            {who ? <span aria-hidden> · </span> : null}
            <span>{when}</span>
          </span>
        </span>
        {count && count > 1 ? (
          <span className="mt-0.5 inline-flex min-w-5 items-center justify-center rounded-full bg-warn/20 px-1.5 text-[11px] font-semibold leading-5 text-warn-ink">
            {count > 99 ? '99+' : count}
          </span>
        ) : null}
        {unread ? <span className="mt-2 size-2 shrink-0 rounded-full bg-accent" aria-label="Sin leer" /> : null}
      </button>
    </li>
  );
}

/** Buzón: lo que tienes por atender según tu rol y los avisos de lo que otros resolvieron sobre lo tuyo. */
export function InboxButton() {
  const inbox = useInbox();
  const markSeen = useMarkInboxSeen();
  const { options, selected, isOrgAdmin, select } = useAirlineScope();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  // Los avisos que estaban sin leer al abrir siguen marcados mientras el buzón está abierto.
  const [unreadOnOpen, setUnreadOnOpen] = useState<Set<string>>(new Set());
  const ref = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const now = useNow(60_000);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const data = inbox.data;
  const tasks = data?.tasks ?? [];
  const updates = data?.updates ?? [];
  const total = inboxBadgeCount(data);
  const pendingTasks = tasks.reduce((sum, t) => sum + t.count, 0);
  const unreadCount = updates.filter((u) => u.unread).length;

  function toggle() {
    if (open) {
      setOpen(false);
      return;
    }
    const unread = updates.filter((u) => u.unread);
    setUnreadOnOpen(new Set(unread.map((u) => u.id)));
    setOpen(true);
    void inbox.refetch();
    if (unread.length > 0) markSeen.mutate(unread[0].at);
  }

  function openEntry(entry: InboxEntry) {
    const target = entry.scopeAirline;
    // Las listas siguen al selector de aerolínea: se elige la del pendiente (el superadministrador en «todas» ya la ve).
    if (target && selected?.id !== target && !(isOrgAdmin && !selected) && options.some((a) => a.id === target)) select(target);
    setOpen(false);
    navigate(entry.to);
  }

  const label =
    total === 0
      ? 'Buzón: sin pendientes ni avisos nuevos'
      : `Buzón: ${pendingTasks} pendientes por atender y ${unreadCount} avisos sin leer`;

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={toggle}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={label}
        title={label}
        className={cn(
          'relative inline-flex size-9 items-center justify-center rounded-md hover:bg-surface-2 hover:text-ink',
          open ? 'bg-surface-2 text-ink' : 'text-muted',
        )}
      >
        <InboxIcon className="size-[18px]" aria-hidden />
        {total > 0 ? (
          <span className="absolute -right-0.5 -top-0.5 inline-flex min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-semibold leading-4 text-white">
            {total > 99 ? '99+' : total}
          </span>
        ) : null}
      </button>
      {open ? (
        <div
          id={panelId}
          role="dialog"
          aria-label="Buzón"
          className="fixed inset-x-3 top-14 z-40 flex max-h-[min(36rem,calc(100vh-5rem))] flex-col rounded-md border border-line bg-surface shadow-lg shadow-black/20 sm:absolute sm:inset-x-auto sm:right-0 sm:top-auto sm:mt-1 sm:w-[26rem]"
        >
          <div className="border-b border-line px-3.5 py-2.5">
            <p className="font-medium">Buzón</p>
            <p className="text-xs text-muted">Lo que tienes por atender y los avisos de los últimos 30 días.</p>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-1">
            {inbox.isPending ? (
              <div className="space-y-2 p-2" aria-hidden>
                <div className="h-12 animate-pulse rounded bg-surface-2" />
                <div className="h-12 animate-pulse rounded bg-surface-2" />
              </div>
            ) : inbox.isError ? (
              <p className="px-2.5 py-3 text-sm text-danger-ink">{describeError(inbox.error)}</p>
            ) : tasks.length === 0 && updates.length === 0 ? (
              <p className="px-2.5 py-6 text-center text-sm text-muted">
                Todo al día. Aquí verás lo que tengas por atender y las respuestas a tus PIREP, solicitudes e inscripciones.
              </p>
            ) : (
              <>
                {tasks.length > 0 ? (
                  <section aria-label="Por atender">
                    <p className="px-2.5 pb-1 pt-2 text-xs font-medium uppercase tracking-wide text-muted">Por atender</p>
                    <ul>
                      {tasks.map((t) => (
                        <Row
                          key={`${t.kind}-${t.airline_id ?? ''}-${t.ref_id ?? ''}`}
                          icon={TASK_ICONS[t.kind] ?? InboxIcon}
                          entry={describeTask(t)}
                          when={`Esperando desde ${inboxAge(t.oldest_at, now)}`}
                          count={t.count}
                          onOpen={openEntry}
                        />
                      ))}
                    </ul>
                  </section>
                ) : null}
                {updates.length > 0 ? (
                  <section aria-label="Avisos" className={cn(tasks.length > 0 && 'mt-1 border-t border-line')}>
                    <p className="px-2.5 pb-1 pt-2 text-xs font-medium uppercase tracking-wide text-muted">Avisos</p>
                    <ul>
                      {updates.map((u: InboxUpdate) => (
                        <Row
                          key={`${u.kind}-${u.id}`}
                          icon={UPDATE_ICONS[u.kind] ?? InboxIcon}
                          entry={describeUpdate(u)}
                          detail={u.detail}
                          who={u.actor}
                          when={inboxAge(u.at, now)}
                          unread={u.unread || unreadOnOpen.has(u.id)}
                          onOpen={openEntry}
                        />
                      ))}
                    </ul>
                  </section>
                ) : null}
              </>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
