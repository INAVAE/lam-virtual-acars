/**
 * Buzón de la barra superior: pendientes por atender según el rol y avisos de
 * lo que otros resolvieron sobre lo tuyo (get_inbox). Aquí se arman los textos
 * y los enlaces de cada elemento.
 */

export type InboxTaskKind =
  | 'pirep_review'
  | 'pirep_reactivation'
  | 'membership'
  | 'account_request'
  | 'aircraft_request'
  | 'tour_approval'
  | 'tour_enrollment'
  | 'event_approval'
  | 'event_registration'
  | 'training_registration'
  | 'support_ticket';

export type InboxUpdateKind =
  | 'pirep_reviewed'
  | 'pirep_comment'
  | 'membership'
  | 'aircraft_request'
  | 'tour_review'
  | 'tour_enrollment'
  | 'event_review'
  | 'event_registration'
  | 'event_cancelled'
  | 'training_registration'
  | 'training_result'
  | 'training_cancelled'
  | 'support_ticket';

export interface InboxTask {
  kind: InboxTaskKind;
  airline_id: string | null;
  airline_code: string | null;
  ref_id: string | null;
  ref_title: string | null;
  count: number;
  oldest_at: string;
  /** Solo cuando hay un pendiente: lleva directo a él. */
  first_id: string | null;
}

export interface InboxUpdate {
  kind: InboxUpdateKind;
  id: string;
  ref_id: string | null;
  title: string | null;
  detail: string | null;
  status: string | null;
  actor: string | null;
  at: string;
  unread: boolean;
}

export interface Inbox {
  seen_at: string | null;
  tasks: InboxTask[];
  updates: InboxUpdate[];
}

export interface InboxEntry {
  label: string;
  /** Línea secundaria: aerolínea, nombre del tour o evento, folio… */
  context: string | null;
  to: string;
  /** Aerolínea que conviene seleccionar antes de abrir la pantalla (listas que siguen al selector). */
  scopeAirline: string | null;
  tone: 'ok' | 'danger' | 'info' | 'warn';
}

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : `${n} ${many}`;
}

export function describeTask(task: InboxTask): InboxEntry {
  const n = task.count;
  const one = n === 1 ? task.first_id : null;
  const context = [task.ref_title, task.airline_code].filter(Boolean).join(' · ') || null;
  const base = { context, scopeAirline: null as string | null, tone: 'warn' as const };
  switch (task.kind) {
    case 'pirep_review':
      return { ...base, label: `${n} PIREP por revisar`, to: one ? `/pireps/${one}` : '/pireps?view=review', scopeAirline: task.airline_id };
    case 'pirep_reactivation':
      return {
        ...base,
        label: plural(n, 'Una solicitud de reactivación de PIREP', 'solicitudes de reactivación de PIREP'),
        to: one ? `/pireps/${one}` : '/pireps?view=airline&status=rejected',
        scopeAirline: task.airline_id,
      };
    case 'membership':
      return {
        ...base,
        label: plural(n, 'Un piloto pide entrar a la aerolínea', 'pilotos piden entrar a la aerolínea'),
        to: '/pilots?view=pending',
        scopeAirline: task.airline_id,
      };
    case 'account_request':
      return { ...base, label: plural(n, 'Una solicitud de cuenta de piloto', 'solicitudes de cuenta de piloto'), to: '/administration' };
    case 'aircraft_request':
      return {
        ...base,
        label: plural(n, 'Una solicitud de aeronave', 'solicitudes de aeronave'),
        to: '/fleet?tab=requests',
        scopeAirline: task.airline_id,
      };
    case 'tour_approval':
      return { ...base, label: plural(n, 'Un tour por aprobar', 'tours por aprobar'), to: one ? `/tours/${one}` : '/tours?view=manage' };
    case 'tour_enrollment':
      return {
        ...base,
        label: plural(n, 'Una inscripción por revisar en un tour', 'inscripciones por revisar en un tour'),
        to: task.ref_id ? `/tours/${task.ref_id}` : '/tours?view=manage',
      };
    case 'event_approval':
      return { ...base, label: plural(n, 'Un evento por aprobar', 'eventos por aprobar'), to: one ? `/events/${one}` : '/events?view=manage' };
    case 'event_registration':
      return {
        ...base,
        label: plural(n, 'Un registro por revisar en un evento', 'registros por revisar en un evento'),
        to: task.ref_id ? `/events/${task.ref_id}` : '/events?view=manage',
      };
    case 'training_registration':
      return {
        ...base,
        label: plural(n, 'Una inscripción por revisar en un entrenamiento', 'inscripciones por revisar en un entrenamiento'),
        to: task.ref_id ? `/training/${task.ref_id}` : '/training?vista=lista',
      };
    case 'support_ticket':
      return { ...base, label: plural(n, 'Un reporte de incidencia nuevo', 'reportes de incidencia nuevos'), to: '/help?tab=inbox' };
  }
}

const UPDATE_LABELS: Record<InboxUpdateKind, Record<string, string>> = {
  pirep_reviewed: { accepted: 'Tu PIREP fue aceptado', rejected: 'Tu PIREP fue rechazado' },
  pirep_comment: { pilot: 'El piloto comentó un PIREP', staff: 'El staff comentó un PIREP' },
  membership: { active: 'Te aprobaron en la aerolínea', rejected: 'Tu solicitud de ingreso fue rechazada', suspended: 'Te suspendieron en la aerolínea' },
  aircraft_request: { created: 'Se dio de alta la aeronave que pediste', rejected: 'Tu solicitud de aeronave fue rechazada' },
  tour_review: { published: 'Tu tour fue aprobado y publicado', rejected: 'Tu tour fue rechazado' },
  tour_enrollment: { approved: 'Te aprobaron la inscripción al tour', rejected: 'Tu inscripción al tour fue rechazada' },
  event_review: { published: 'Tu evento fue aprobado y publicado', rejected: 'Tu evento fue rechazado' },
  event_registration: { approved: 'Te aprobaron el registro al evento', rejected: 'Tu registro al evento fue rechazado' },
  event_cancelled: { cancelled: 'Se canceló un evento en el que estás registrado' },
  training_registration: { approved: 'Te aprobaron la inscripción al entrenamiento', rejected: 'Tu inscripción al entrenamiento fue rechazada' },
  training_result: { completed: 'Completaste el entrenamiento', absent: 'Quedaste como ausente en el entrenamiento' },
  training_cancelled: { cancelled: 'Se canceló un entrenamiento en el que estás inscrito' },
  support_ticket: { in_review: 'Tu reporte está en revisión', resolved: 'Tu reporte fue resuelto', dismissed: 'Tu reporte fue descartado' },
};

const NEGATIVE = new Set(['rejected', 'suspended', 'cancelled', 'absent', 'dismissed']);
const POSITIVE = new Set(['accepted', 'active', 'created', 'published', 'approved', 'completed', 'resolved']);

export function describeUpdate(update: InboxUpdate): InboxEntry {
  const status = update.status ?? '';
  const label = UPDATE_LABELS[update.kind]?.[status] ?? (update.kind === 'pirep_comment' ? 'Nuevo comentario en un PIREP' : 'Novedad');
  const tone = update.kind === 'pirep_comment' ? 'info' : NEGATIVE.has(status) ? 'danger' : POSITIVE.has(status) ? 'ok' : 'info';
  const ref = update.ref_id;
  let to = '/';
  let scopeAirline: string | null = null;
  switch (update.kind) {
    case 'pirep_reviewed':
    case 'pirep_comment':
      to = ref ? `/pireps/${ref}` : '/pireps';
      break;
    case 'membership':
      to = '/airlines';
      break;
    case 'aircraft_request':
      to = '/fleet?tab=requests';
      scopeAirline = ref;
      break;
    case 'tour_review':
    case 'tour_enrollment':
      to = ref ? `/tours/${ref}` : '/tours';
      break;
    case 'event_review':
    case 'event_registration':
    case 'event_cancelled':
      to = ref ? `/events/${ref}` : '/events';
      break;
    case 'training_registration':
    case 'training_result':
    case 'training_cancelled':
      to = ref ? `/training/${ref}` : '/training';
      break;
    case 'support_ticket':
      to = '/help?tab=report';
      break;
  }
  return { label, context: update.title, to, scopeAirline, tone };
}

/** Lo que cuenta el número del buzón: pendientes por atender más avisos sin leer. */
export function inboxBadgeCount(inbox: Inbox | undefined): number {
  if (!inbox) return 0;
  return inbox.tasks.reduce((sum, t) => sum + t.count, 0) + inbox.updates.filter((u) => u.unread).length;
}

/** "ahora", "hace 12 min", "hace 3 h", "hace 2 d". */
export function inboxAge(iso: string, now: number): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
  if (minutes < 1) return 'ahora';
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `hace ${hours} h`;
  return `hace ${Math.floor(hours / 24)} d`;
}
