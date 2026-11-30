import { describe, expect, it } from 'vitest';
import { describeTask, describeUpdate, inboxAge, inboxBadgeCount, type Inbox, type InboxTask, type InboxUpdate } from './inbox';

const task = (over: Partial<InboxTask>): InboxTask => ({
  kind: 'pirep_review',
  airline_id: 'a1',
  airline_code: 'MXL',
  ref_id: null,
  ref_title: null,
  count: 2,
  oldest_at: '2026-11-29T10:00:00Z',
  first_id: null,
  ...over,
});

const update = (over: Partial<InboxUpdate>): InboxUpdate => ({
  kind: 'pirep_reviewed',
  id: 'u1',
  ref_id: 'p1',
  title: 'PIREP-2026-00030 · LEMD–SKBO',
  detail: null,
  status: 'accepted',
  actor: 'Ivan Nava',
  at: '2026-11-29T10:00:00Z',
  unread: true,
  ...over,
});

describe('describeTask', () => {
  it('lleva a la lista o directo al pendiente cuando hay uno', () => {
    expect(describeTask(task({}))).toMatchObject({ label: '2 PIREP por revisar', to: '/pireps?view=review', scopeAirline: 'a1', context: 'MXL' });
    expect(describeTask(task({ count: 1, first_id: 'p9' })).to).toBe('/pireps/p9');
  });

  it('usa singular y plural', () => {
    expect(describeTask(task({ kind: 'membership', count: 1 })).label).toBe('Un piloto pide entrar a la aerolínea');
    expect(describeTask(task({ kind: 'membership', count: 3 })).label).toBe('3 pilotos piden entrar a la aerolínea');
  });

  it('las inscripciones llevan al tour, evento o entrenamiento y lo nombran', () => {
    const t = describeTask(task({ kind: 'tour_enrollment', ref_id: 't1', ref_title: 'Ruta Maya', airline_id: null, airline_code: null }));
    expect(t).toMatchObject({ to: '/tours/t1', context: 'Ruta Maya', scopeAirline: null });
    expect(describeTask(task({ kind: 'training_registration', ref_id: 'tr1' })).to).toBe('/training/tr1');
  });
});

describe('describeUpdate', () => {
  it('describe el resultado con su tono', () => {
    expect(describeUpdate(update({}))).toMatchObject({ label: 'Tu PIREP fue aceptado', tone: 'ok', to: '/pireps/p1' });
    expect(describeUpdate(update({ status: 'rejected' })).tone).toBe('danger');
    expect(describeUpdate(update({ kind: 'pirep_comment', status: 'staff' }))).toMatchObject({ label: 'El staff comentó un PIREP', tone: 'info' });
  });

  it('la aeronave solicitada abre las solicitudes de esa aerolínea', () => {
    expect(describeUpdate(update({ kind: 'aircraft_request', status: 'created', ref_id: 'a1' }))).toMatchObject({ to: '/fleet?tab=requests', scopeAirline: 'a1' });
  });
});

describe('inboxBadgeCount', () => {
  it('suma pendientes y avisos sin leer', () => {
    const inbox: Inbox = { seen_at: null, tasks: [task({ count: 2 }), task({ count: 1 })], updates: [update({}), update({ unread: false })] };
    expect(inboxBadgeCount(inbox)).toBe(4);
    expect(inboxBadgeCount(undefined)).toBe(0);
  });
});

describe('inboxAge', () => {
  const now = Date.parse('2026-11-30T12:00:00Z');
  it('da minutos, horas o días', () => {
    expect(inboxAge('2026-11-30T11:59:40Z', now)).toBe('ahora');
    expect(inboxAge('2026-11-30T11:48:00Z', now)).toBe('hace 12 min');
    expect(inboxAge('2026-11-30T09:00:00Z', now)).toBe('hace 3 h');
    expect(inboxAge('2026-11-28T09:00:00Z', now)).toBe('hace 2 d');
  });
});
