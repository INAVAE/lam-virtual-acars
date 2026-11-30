import { Mail, Send } from 'lucide-react';
import { toast } from 'sonner';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Skeleton } from '@/components/ui/skeleton';
import {
  useEmailPreferences,
  useEmailStatus,
  useSendTestEmail,
  useSetEmailPreferences,
  type EmailPreferences,
} from '@/hooks/use-email-notifications';
import { useNow } from '@/hooks/use-now';
import { useAirlineScope } from '@/lib/airline-scope';
import { describeError } from '@/lib/errors';
import { formatLocalDateTime } from '@/lib/format';
import { inboxAge } from '@/lib/inbox';

type Category = Exclude<keyof EmailPreferences, 'email' | 'can_instruct'>;

const OPTIONS: { key: Category; label: string; hint: string }[] = [
  {
    key: 'pireps',
    label: 'Mis PIREP',
    hint: 'Al terminar cada vuelo, tu PIREP con calificación y observaciones. Y cuando el staff lo acepta o rechaza.',
  },
  {
    key: 'requests',
    label: 'Mis solicitudes e inscripciones',
    hint: 'Ingreso a aerolíneas, tours, eventos, entrenamientos y aeronaves: cuando quedan pendientes, aprobadas o rechazadas, si un evento o entrenamiento se cancela o cambia de horario, y el recordatorio 3 horas antes de tu entrenamiento.',
  },
  {
    key: 'staff_replies',
    label: 'Respuestas del staff',
    hint: 'Comentarios del staff en tus PIREP y respuestas a tus reportes de incidencia.',
  },
  {
    key: 'instructor',
    label: 'Si impartes entrenamientos',
    hint: 'Cada inscripción nueva por confirmar y un recordatorio 3 horas antes con la lista de confirmados.',
  },
];

/** Superadministrador: cómo va el envío y correo de prueba para revisar la configuración SMTP. */
function DeliveryStatus() {
  const status = useEmailStatus(true);
  const sendTest = useSendTestEmail();
  const now = useNow(30_000);
  const s = status.data;
  const stuck = s?.oldest_pending_at ? now - new Date(s.oldest_pending_at).getTime() > 5 * 60_000 : false;

  async function test() {
    try {
      await sendTest.mutateAsync();
      toast.success('Correo de prueba en camino. Llega en uno o dos minutos.');
    } catch (error) {
      toast.error(describeError(error));
    }
  }

  return (
    <div className="mt-5 border-t border-line pt-4">
      <p className="text-sm font-medium">Envío de correos (superadministrador)</p>
      {status.isPending ? (
        <Skeleton className="mt-2 h-16" />
      ) : status.isError ? (
        <Alert tone="danger" className="mt-2">
          {describeError(status.error)}
        </Alert>
      ) : s ? (
        <>
          <dl className="mt-2 grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-4">
            <div>
              <dt className="text-muted">Enviados (7 días)</dt>
              <dd className="font-mono">{s.sent_7d}</dd>
            </div>
            <div>
              <dt className="text-muted">En cola</dt>
              <dd className="font-mono">{s.pending}</dd>
            </div>
            <div>
              <dt className="text-muted">No enviados (7 días)</dt>
              <dd className="font-mono">{s.failed_7d}</dd>
            </div>
            <div>
              <dt className="text-muted">Último envío</dt>
              <dd>{s.last_sent_at ? formatLocalDateTime(s.last_sent_at) : '—'}</dd>
            </div>
          </dl>
          {stuck ? (
            <Alert tone="danger" className="mt-3">
              {`Hay correos esperando desde ${inboxAge(s.oldest_pending_at!, now)}.${s.last_error ? ` Último error: ${s.last_error}` : ' Revisa que los secretos SMTP_USER y SMTP_PASS estén en Supabase → Edge Functions → Secrets.'}`}
            </Alert>
          ) : s.last_error && s.pending > 0 ? (
            <p className="mt-2 text-sm text-warn-ink">{`Último error: ${s.last_error}`}</p>
          ) : null}
        </>
      ) : null}
      <Button variant="secondary" className="mt-3" onClick={test} loading={sendTest.isPending}>
        <Send className="size-4" aria-hidden />
        Mandarme un correo de prueba
      </Button>
    </div>
  );
}

export function EmailNotificationsPanel() {
  const prefs = useEmailPreferences();
  const save = useSetEmailPreferences();
  const { isOrgAdmin } = useAirlineScope();

  async function toggle(key: Category, value: boolean) {
    if (!prefs.data) return;
    const next = {
      pireps: prefs.data.pireps,
      requests: prefs.data.requests,
      staff_replies: prefs.data.staff_replies,
      instructor: prefs.data.instructor,
      [key]: value,
    };
    try {
      await save.mutateAsync(next);
      const label = OPTIONS.find((o) => o.key === key)?.label ?? '';
      toast.success(value ? `Avisos activados: ${label}` : `Avisos desactivados: ${label}`);
    } catch (error) {
      toast.error(describeError(error));
    }
  }

  if (prefs.isPending) return <Skeleton className="h-40" />;
  if (prefs.isError) return <Alert tone="danger">{describeError(prefs.error)}</Alert>;
  const p = prefs.data;

  return (
    <div>
      <p className="flex flex-wrap items-center gap-1.5 text-sm text-muted">
        <Mail className="size-4" aria-hidden />
        <span>{`Se envían a ${p.email ?? 'tu correo'}. Para cambiar tu correo, escribe al superadministrador.`}</span>
      </p>
      <div className="mt-4 space-y-3">
        {OPTIONS.filter((o) => o.key !== 'instructor' || p.can_instruct).map((o) => (
          <Checkbox
            key={o.key}
            id={`email-${o.key}`}
            label={o.label}
            hint={o.hint}
            checked={p[o.key]}
            disabled={save.isPending}
            onChange={(e) => toggle(o.key, e.target.checked)}
          />
        ))}
      </div>
      {isOrgAdmin ? <DeliveryStatus /> : null}
    </div>
  );
}
