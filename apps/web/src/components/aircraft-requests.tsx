import { Plus, Send } from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Avatar } from '@/components/avatar';
import { ConfirmButton } from '@/components/confirm-button';
import { type TypeChoice, AircraftTypePicker } from '@/components/aircraft-type-picker';
import { AircraftDialog } from '@/components/fleet-dialogs';
import { RejectDialog } from '@/components/reject-dialog';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyRow, Table, Td, Th } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import {
  useAircraftRequests,
  useCancelAircraftRequest,
  useRequestAircraft,
  useResolveAircraftRequest,
  type AircraftRequest,
  type AircraftRequestStatus,
} from '@/hooks/use-aircraft-requests';
import { useAircraftLibrary } from '@/hooks/use-aircraft-library';
import { useAirlineSettings } from '@/hooks/use-airline-admin';
import { useAircraftTypes, type AircraftType } from '@/hooks/use-fleet';
import type { Airline } from '@/hooks/use-lam-data';
import { describeError } from '@/lib/errors';
import { formatLocalDateTime, formatPilotNumber } from '@/lib/format';
import { useCanAddAircraftType } from '@/lib/permissions';

const statusLabels: Record<AircraftRequestStatus, string> = {
  pending: 'Pendiente',
  created: 'Creada',
  rejected: 'Rechazada',
  cancelled: 'Cancelada',
};
const statusTone: Record<AircraftRequestStatus, 'warn' | 'ok' | 'danger' | 'neutral'> = {
  pending: 'warn',
  created: 'ok',
  rejected: 'danger',
  cancelled: 'neutral',
};

/** «Airbus A330-900» → fabricante «Airbus», modelo «A330-900», para abrir «Nuevo tipo» con lo que pidió el piloto. */
function splitTypeName(icao: string | null, name: string | null) {
  const text = (name ?? '').trim();
  const space = text.indexOf(' ');
  return {
    icao_code: icao ?? '',
    manufacturer: space > 0 ? text.slice(0, space) : '',
    model: space > 0 ? text.slice(space + 1) : text,
  };
}

/** Formulario del piloto para pedir el alta de una aeronave. */
export function RequestAircraftDialog({ airline, types, onClose }: { airline: Airline; types: AircraftType[]; onClose: () => void }) {
  const request = useRequestAircraft();
  const library = useAircraftLibrary();
  const [choice, setChoice] = useState<TypeChoice | null>(null);
  const [manual, setManual] = useState(false);
  const [icao, setIcao] = useState('');
  const [typeName, setTypeName] = useState('');
  const [registration, setRegistration] = useState('');
  const [sim, setSim] = useState('');
  const [notes, setNotes] = useState('');
  const [tried, setTried] = useState(false);

  const isNew = manual;
  const errors = {
    type: !choice && !manual ? 'Elige el tipo de aeronave' : undefined,
    icao: isNew && !/^[A-Z][A-Z0-9]{1,3}$/.test(icao.trim().toUpperCase()) ? 'ICAO de 2 a 4 caracteres (A339)' : undefined,
    typeName: isNew && typeName.trim().length < 3 ? 'Escribe fabricante y modelo (por ejemplo Airbus A330-900)' : undefined,
    registration:
      registration.trim() && !/^[A-Z0-9][A-Z0-9-]{1,9}$/.test(registration.trim().toUpperCase())
        ? 'De 2 a 10 letras, números o guiones (por ejemplo XA-LAM)'
        : undefined,
  };
  const show = (e: string | undefined) => (tried ? e : undefined);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (Object.values(errors).some(Boolean)) return;
    try {
      await request.mutateAsync({
        airlineId: airline.id,
        input: {
          aircraft_type_id: !isNew && choice?.kind === 'catalog' ? choice.type.id : null,
          type_icao: isNew ? icao.trim().toUpperCase() : choice?.kind === 'library' ? choice.entry.icao_code : null,
          type_name: isNew ? typeName.trim() : choice?.kind === 'library' ? `${choice.entry.manufacturer} ${choice.entry.model}`.slice(0, 80) : null,
          registration: registration.trim().toUpperCase() || null,
          sim_aircraft: sim.trim() || null,
          notes: notes.trim() || null,
        },
      });
      toast.success('Solicitud enviada al administrador de la aerolínea');
      onClose();
    } catch (error) {
      toast.error(describeError(error));
    }
  }

  return (
    <Dialog
      open
      size="lg"
      onClose={onClose}
      title="Solicitar aeronave"
      description={`El administrador de ${airline.name} recibe tu solicitud, da de alta la aeronave en la flota y aquí verás la respuesta.`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" form="aircraft-request-form" loading={request.isPending}>
            <Send className="size-4" aria-hidden />
            Enviar solicitud
          </Button>
        </>
      }
    >
      <form id="aircraft-request-form" onSubmit={submit} noValidate className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Field id="ar-type" label="Tipo de aeronave" error={show(errors.type)} hint="Busca en el catálogo de LAM o en la base de SimBrief.">
            {manual ? (
              <p className="flex items-center justify-between gap-2 rounded-md border border-dashed border-line px-3 py-2 text-sm text-muted">
                Tipo que no está en ninguna lista: escribe su ICAO y nombre abajo.
                <Button size="sm" variant="ghost" onClick={() => setManual(false)}>
                  Buscar en la lista
                </Button>
              </p>
            ) : (
              <AircraftTypePicker id="ar-type" types={types} library={library.data} value={choice} onChange={setChoice} invalid={Boolean(show(errors.type))} />
            )}
          </Field>
          {!manual ? (
            <button
              type="button"
              className="mt-1 text-xs text-cyan underline-offset-2 hover:underline"
              onClick={() => {
                setManual(true);
                setChoice(null);
              }}
            >
              No está en ninguna lista
            </button>
          ) : null}
        </div>
        {isNew ? (
          <div className="grid grid-cols-[7rem_1fr] gap-3">
            <Field id="ar-icao" label="ICAO" error={show(errors.icao)}>
              <Input id="ar-icao" className="font-mono uppercase" maxLength={4} placeholder="A339" value={icao} onChange={(e) => setIcao(e.target.value)} />
            </Field>
            <Field id="ar-type-name" label="Fabricante y modelo" error={show(errors.typeName)}>
              <Input id="ar-type-name" maxLength={80} placeholder="Airbus A330-900" value={typeName} onChange={(e) => setTypeName(e.target.value)} />
            </Field>
          </div>
        ) : null}
        <Field id="ar-registration" label="Matrícula sugerida (opcional)" error={show(errors.registration)} hint="La que usa tu librea, si la sabes.">
          <Input
            id="ar-registration"
            className="font-mono uppercase"
            maxLength={10}
            autoComplete="off"
            placeholder="XA-LAM"
            value={registration}
            onChange={(e) => setRegistration(e.target.value)}
          />
        </Field>
        <Field id="ar-sim" label="Avión en el simulador (opcional)" hint="Desarrollador o addon y librea, por ejemplo «Fenix A320, librea LAM».">
          <Input id="ar-sim" maxLength={120} value={sim} onChange={(e) => setSim(e.target.value)} />
        </Field>
        <div className="sm:col-span-2">
          <Field id="ar-notes" label="Para qué la necesitas (opcional)" hint="Por ejemplo, el tour, evento o ruta que quieres volar.">
            <Textarea id="ar-notes" rows={3} maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
        </div>
      </form>
    </Dialog>
  );
}

function TypeCell({ r }: { r: AircraftRequest }) {
  if (r.aircraft_type) {
    return (
      <>
        <p className="font-mono">{r.aircraft_type.icao_code}</p>
        <p className="text-xs text-muted">
          {r.aircraft_type.manufacturer} {r.aircraft_type.model}
        </p>
      </>
    );
  }
  return (
    <>
      <p className="flex items-center gap-1.5">
        <span className="font-mono">{r.type_icao}</span>
        <Badge tone="info">Tipo nuevo</Badge>
      </p>
      <p className="text-xs text-muted">{r.type_name}</p>
    </>
  );
}

/** Solicitudes de aeronave de una aerolínea: el piloto pide y ve las suyas; el administrador las atiende. */
export function AircraftRequestsPanel({ airline, startOpen = false, onStarted }: { airline: Airline; startOpen?: boolean; onStarted?: () => void }) {
  const requests = useAircraftRequests(airline.id);
  const types = useAircraftTypes();
  const settings = useAirlineSettings(airline.id);
  const canAddType = useCanAddAircraftType();
  const resolve = useResolveAircraftRequest();
  const cancel = useCancelAircraftRequest();
  const [asking, setAsking] = useState(startOpen);
  const [creating, setCreating] = useState<AircraftRequest | null>(null);
  const [rejecting, setRejecting] = useState<AircraftRequest | null>(null);
  const [filter, setFilter] = useState<'open' | 'all'>('open');

  const data = requests.data;
  const canResolve = data?.can_resolve ?? false;
  const rows = useMemo(() => (data?.requests ?? []).filter((r) => filter === 'all' || r.status === 'pending'), [data, filter]);
  const pendingCount = (data?.requests ?? []).filter((r) => r.status === 'pending').length;
  const columns = canResolve ? 5 : 4;

  if (requests.isPending) return <Skeleton className="h-48" />;
  if (requests.isError) return <Alert tone="danger">{describeError(requests.error)}</Alert>;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-muted">
          {canResolve
            ? 'Los pilotos piden aquí las aeronaves que les faltan. «Crear aeronave» la da de alta con los datos de la solicitud (y el tipo, si es nuevo); el piloto ve la matrícula o el motivo del rechazo.'
            : `¿Te falta un avión en la flota de ${airline.name}? Solicítalo y el administrador de la aerolínea lo da de alta.`}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-md border border-line p-0.5" role="group" aria-label="Qué solicitudes ver">
            {(['open', 'all'] as const).map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={filter === f}
                onClick={() => setFilter(f)}
                className={filter === f ? 'h-8 rounded bg-accent px-3 text-sm text-accent-ink' : 'h-8 rounded px-3 text-sm text-muted hover:text-ink'}
              >
                {f === 'open' ? `Pendientes (${pendingCount})` : 'Todas'}
              </button>
            ))}
          </div>
          {data?.can_request ? (
            <Button onClick={() => setAsking(true)} disabled={!types.data}>
              <Plus className="size-4" aria-hidden />
              Solicitar aeronave
            </Button>
          ) : null}
        </div>
      </div>

      <Table minWidth={canResolve ? '60rem' : '48rem'}>
        <thead>
          <tr>
            <Th>Solicitud</Th>
            <Th>Aeronave</Th>
            <Th>Simulador y nota</Th>
            <Th>Estado</Th>
            {canResolve ? <Th className="text-right">Acciones</Th> : null}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <EmptyRow colSpan={columns}>
              {filter === 'open' ? (canResolve ? 'No hay solicitudes pendientes.' : 'No tienes solicitudes pendientes.') : 'Todavía no hay solicitudes.'}
            </EmptyRow>
          ) : (
            rows.map((r) => (
              <tr key={r.id}>
                <Td>
                  {canResolve ? (
                    <p className="flex items-center gap-2">
                      <Avatar name={r.pilot.display_name} url={r.pilot.avatar_url} size="xs" />
                      <span>
                        {r.pilot.display_name}
                        {r.pilot.pilot_number ? <span className="ml-1.5 font-mono text-xs text-muted">{formatPilotNumber(r.pilot.pilot_number)}</span> : null}
                      </span>
                    </p>
                  ) : null}
                  <p className="text-xs text-muted">{formatLocalDateTime(r.created_at)}</p>
                </Td>
                <Td>
                  <TypeCell r={r} />
                  {r.registration ? <p className="mt-0.5 font-mono text-xs">Matrícula sugerida: {r.registration}</p> : null}
                </Td>
                <Td className="max-w-xs">
                  {r.sim_aircraft ? <p>{r.sim_aircraft}</p> : null}
                  {r.notes ? <p className="text-xs text-muted">{r.notes}</p> : null}
                  {!r.sim_aircraft && !r.notes ? <span className="text-muted">—</span> : null}
                </Td>
                <Td>
                  <Badge tone={statusTone[r.status]}>{statusLabels[r.status]}</Badge>
                  {r.status === 'created' && r.aircraft ? <p className="mt-1 font-mono text-xs">{r.aircraft.registration}</p> : null}
                  {r.resolution_comment ? <p className="mt-1 max-w-xs text-xs text-muted">{r.resolution_comment}</p> : null}
                  {r.resolved_by && r.status !== 'cancelled' ? (
                    <p className="text-xs text-muted">
                      {r.resolved_by.display_name}
                      {r.resolved_at ? ` · ${formatLocalDateTime(r.resolved_at)}` : ''}
                    </p>
                  ) : null}
                  {!canResolve && r.status === 'pending' ? (
                    <div className="mt-1.5">
                      <ConfirmButton
                        size="sm"
                        variant="ghost"
                        title="Cancelar solicitud"
                        message="La solicitud se retira y el administrador ya no la verá como pendiente."
                        confirmLabel="Cancelar solicitud"
                        onConfirm={async () => {
                          try {
                            await cancel.mutateAsync(r.id);
                            toast.success('Solicitud cancelada');
                          } catch (error) {
                            toast.error(describeError(error));
                            throw error;
                          }
                        }}
                      >
                        Cancelar
                      </ConfirmButton>
                    </div>
                  ) : null}
                </Td>
                {canResolve ? (
                  <Td className="text-right">
                    {r.status === 'pending' ? (
                      <div className="flex justify-end gap-1.5">
                        <Button size="sm" onClick={() => setCreating(r)} disabled={!types.data}>
                          Crear aeronave
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setRejecting(r)}>
                          Rechazar
                        </Button>
                      </div>
                    ) : null}
                  </Td>
                ) : null}
              </tr>
            ))
          )}
        </tbody>
      </Table>

      {asking && types.data ? (
        <RequestAircraftDialog
          airline={airline}
          types={types.data}
          onClose={() => {
            setAsking(false);
            onStarted?.();
          }}
        />
      ) : null}
      {creating && types.data ? (
        <AircraftDialog
          airline={airline}
          aircraft={null}
          types={types.data}
          controlled={settings.data?.control_fleet_availability ?? true}
          canAddType={canAddType}
          initial={{
            aircraft_type_id: creating.aircraft_type?.id ?? 0,
            registration: creating.registration ?? '',
            notes: [creating.sim_aircraft, `Solicitada por ${creating.pilot.display_name}`].filter(Boolean).join(' · '),
          }}
          typeInitial={creating.aircraft_type ? undefined : splitTypeName(creating.type_icao, creating.type_name)}
          notice={
            creating.aircraft_type
              ? undefined
              : `${creating.pilot.display_name} pidió un tipo que no está en el catálogo: ${creating.type_icao} · ${creating.type_name}. Agrégalo con «Nuevo tipo» y después completa la aeronave.`
          }
          onClose={() => setCreating(null)}
          onSaved={(aircraftId) => {
            const r = creating;
            resolve.mutate(
              { id: r.id, action: 'created', aircraftId },
              {
                onSuccess: () => toast.success(`Solicitud de ${r.pilot.display_name} atendida`),
                onError: (error) => toast.error(describeError(error)),
              },
            );
          }}
        />
      ) : null}
      {rejecting ? (
        <RejectDialog
          title={`Rechazar la solicitud de ${rejecting.pilot.display_name}`}
          onClose={() => setRejecting(null)}
          onReject={(comment) => resolve.mutateAsync({ id: rejecting.id, action: 'rejected', comment }).then(() => void toast.success('Solicitud rechazada'))}
        />
      ) : null}
    </div>
  );
}
