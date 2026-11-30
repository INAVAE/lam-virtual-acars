import { ArrowLeft, Check, Pencil, PlaneTakeoff, Plus, Search, Send, X } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import { AircraftOption, filterAircraftOptions } from '@/components/aircraft-option';
import { AirlineLogo } from '@/components/airline-logo';
import { ConfirmButton } from '@/components/confirm-button';
import { AircraftDialog } from '@/components/fleet-dialogs';
import { RejectDialog } from '@/components/reject-dialog';
import { InviteLinkButton } from '@/components/invite-link';
import { TourBadge } from '@/components/tour-badge';
import { TourMap } from '@/components/tour-map';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button, buttonClasses } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input, Select } from '@/components/ui/input';
import { Panel } from '@/components/ui/panel';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, Td, Th } from '@/components/ui/table';
import { useCanRegisterAircraft } from '@/hooks/use-aircraft-library';
import { useAirlineSettings } from '@/hooks/use-airline-admin';
import { useAircraftTypes } from '@/hooks/use-fleet';
import { useAirlines, useMyMemberships } from '@/hooks/use-lam-data';
import {
  useBookTourLeg,
  useCloseTour,
  useEnrollTour,
  useReviewEnrollment,
  useReviewTour,
  useSubmitTour,
  useTour,
  useTourLegAircraftOptions,
  useWithdrawEnrollment,
} from '@/hooks/use-tours';
import { normalizeCallsign, CALLSIGN_PATTERN } from '@/lib/booking';
import { cn } from '@/lib/cn';
import { describeError } from '@/lib/errors';
import { formatNumber, formatPilotNumber } from '@/lib/format';
import { useCanAddAircraftType } from '@/lib/permissions';
import { useTheme } from '@/lib/theme';
import {
  enrollmentStatusLabels,
  enrollmentStatusTone,
  FLIGHT_NUMBER_PATTERN,
  legBlock,
  legBlockLabels,
  legStateLabels,
  legStateTone,
  tourProgress,
  tourStatusLabels,
  tourStatusTone,
  tourWindow,
  type LegState,
  type TourDetail,
  type TourLeg,
} from '@/lib/tours';

function Rule({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-[10px] uppercase tracking-wide text-muted">{label}</dt>
      <dd className="text-sm">{children}</dd>
    </div>
  );
}

function ProgressBar({ value, total, color }: { value: number; total: number; color: string }) {
  const pct = total > 0 ? Math.round((value / total) * 100) : 0;
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Avance del tour">
      <div className="h-full rounded-full" style={{ width: `${pct}%`, background: color }} />
    </div>
  );
}

/** Reserva de un leg con la flota de la aerolínea con la que el piloto se inscribió. */
function BookLegDialog({ tour, leg, enrollmentId, airlineId, onClose }: { tour: TourDetail; leg: TourLeg; enrollmentId: string; airlineId: string; onClose: () => void }) {
  const options = useTourLegAircraftOptions(enrollmentId, leg.id);
  const book = useBookTourLeg();
  const settings = useAirlineSettings(airlineId);
  const airlines = useAirlines();
  const types = useAircraftTypes();
  const canRegister = useCanRegisterAircraft(airlineId);
  const canAddType = useCanAddAircraftType();
  const airline = airlines.data?.find((a) => a.id === airlineId) ?? null;
  // Con la flota libre no importan ubicación ni estado.
  const controlled = settings.data?.control_fleet_availability ?? true;
  const [chosenId, setChosenId] = useState('');
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  const [callsign, setCallsign] = useState('');
  const [flightNumber, setFlightNumber] = useState('');
  const [tried, setTried] = useState(false);

  const all = useMemo(() => options.data ?? [], [options.data]);
  const available = all.filter((o) => !o.block_reason);
  const shown = useMemo(() => filterAircraftOptions(all, search), [all, search]);
  const aircraftId = chosenId && available.some((o) => o.aircraft_id === chosenId) ? chosenId : '';
  const cs = normalizeCallsign(callsign);
  const fn = flightNumber.trim().toUpperCase();
  const callsignError = tried && !CALLSIGN_PATTERN.test(cs) ? 'De 3 a 10 letras o números, sin espacios' : undefined;
  const numberError = tried && !FLIGHT_NUMBER_PATTERN.test(fn) ? 'De 1 a 4 dígitos y, opcional, una letra' : undefined;

  async function submit() {
    setTried(true);
    if (!aircraftId || !CALLSIGN_PATTERN.test(cs) || !FLIGHT_NUMBER_PATTERN.test(fn)) return;
    try {
      await book.mutateAsync({ enrollmentId, legId: leg.id, aircraftId, callsign: cs, flightNumber: fn });
      toast.success(`Leg ${leg.leg_number} reservado. Lo encuentras en My Flights para despachar e iniciar con LAM ACARS.`);
      onClose();
    } catch (error) {
      toast.error(describeError(error));
    }
  }

  return (
    <>
      <Dialog
        open
        size="lg"
        onClose={onClose}
        title={`Reservar leg ${leg.leg_number}: ${leg.origin.icao} → ${leg.destination.icao}`}
        description={`${formatNumber(leg.distance_nm)} NM. Vuelo de tour: este vuelo, y solo este, cuenta para el leg ${leg.leg_number} de ${tour.code}. Su PIREP también suma como vuelo de tu aerolínea.`}
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>
              Cancelar
            </Button>
            <Button loading={book.isPending} onClick={() => void submit()}>
              Reservar leg
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <fieldset className="min-w-0">
            <legend className="mb-2 flex w-full flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-medium">
                Aeronave
                {all.length > 0 ? (
                  <span className="ml-2 font-normal text-muted">{`${all.length} en la flota · ${available.length} disponibles`}</span>
                ) : null}
              </span>
              {canRegister && airline && types.data ? (
                <Button size="sm" variant="secondary" onClick={() => setAdding(true)}>
                  <Plus className="size-4" aria-hidden />
                  Agregar avión a la flota
                </Button>
              ) : null}
            </legend>
            {tour.aircraft_types.length > 0 ? <p className="mb-2 text-xs text-muted">{`Tipos del tour: ${tour.aircraft_types.join(', ')}`}</p> : null}
            {options.isError ? <Alert tone="danger">{describeError(options.error)}</Alert> : null}
            {all.length > 6 ? (
              <div className="relative mb-2">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
                <Input
                  className="pl-8"
                  type="search"
                  autoComplete="off"
                  aria-label="Buscar aeronave"
                  placeholder="Busca por matrícula, tipo o modelo (A320, XA-LAM…)"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
            ) : null}
            {options.isPending ? (
              <Skeleton className="h-32" />
            ) : all.length === 0 ? (
              <Alert>La aerolínea con la que te inscribiste no tiene aeronaves registradas.</Alert>
            ) : shown.length === 0 ? (
              <p className="rounded-md border border-dashed border-line px-3 py-4 text-center text-sm text-muted">{`Ninguna aeronave coincide con «${search.trim()}».`}</p>
            ) : (
              <div className="space-y-1.5">
                {shown.map((o) => (
                  <AircraftOption
                    key={o.aircraft_id}
                    name="leg-aircraft"
                    option={o}
                    checked={aircraftId === o.aircraft_id}
                    controlled={controlled}
                    typeNotAllowedLabel="Tipo no permitido en el tour"
                    onSelect={() => setChosenId(o.aircraft_id)}
                  />
                ))}
              </div>
            )}
            {tried && !aircraftId && all.length > 0 ? <p className="mt-1 text-sm text-danger-ink">Elige una aeronave disponible</p> : null}
            {!canRegister && all.length > 0 ? (
              <p className="mt-2 text-xs text-muted">
                ¿No está el avión que vas a volar?{' '}
                <Link to="/fleet?tab=requests&new=1" className="text-cyan underline-offset-2 hover:underline">
                  Solicita su alta
                </Link>{' '}
                al administrador de la aerolínea.
              </p>
            ) : null}
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="leg-callsign" label="Callsign" error={callsignError}>
              <Input id="leg-callsign" className="font-mono uppercase" value={callsign} onChange={(e) => setCallsign(e.target.value)} autoComplete="off" />
            </Field>
            <Field id="leg-number" label="Número de vuelo" error={numberError}>
              <Input id="leg-number" className="font-mono uppercase" inputMode="numeric" value={flightNumber} onChange={(e) => setFlightNumber(e.target.value)} autoComplete="off" />
            </Field>
          </div>
        </div>
      </Dialog>
      {adding && airline && types.data ? (
        <AircraftDialog
          airline={airline}
          aircraft={null}
          types={types.data}
          controlled={controlled}
          canAddType={canAddType}
          // Queda en el origen del leg para poder reservarla enseguida.
          initial={{ base_airport_id: leg.origin.id, current_airport_id: leg.origin.id }}
          onClose={() => setAdding(false)}
          onSaved={(id) => {
            setSearch('');
            setChosenId(id);
          }}
        />
      ) : null}
    </>
  );
}

function EnrollPanel({ tour }: { tour: TourDetail }) {
  const memberships = useMyMemberships();
  const airlines = useAirlines();
  const enroll = useEnrollTour();
  const withdraw = useWithdrawEnrollment();
  const mine = tour.my_enrollment;
  const active = (memberships.data ?? []).filter((m) => m.status === 'active');
  const [airlineId, setAirlineId] = useState('');
  const chosen = airlineId || active.find((m) => m.airline_id === tour.airline.id)?.airline_id || active[0]?.airline_id || '';
  const timing = tourWindow(tour);
  const airlineName = (id: string) => airlines.data?.find((a) => a.id === id)?.name ?? '';

  if (mine && ['pending', 'approved', 'completed'].includes(mine.status)) {
    const legs = tour.my_legs ?? [];
    const progress = tourProgress(legs);
    return (
      <Panel
        title="Mi participación"
        description={`Vuelas con la flota de ${airlineName(mine.airline_id) || 'tu aerolínea'}.`}
        actions={
          mine.status !== 'completed' ? (
            <ConfirmButton
              size="sm"
              variant="secondary"
              title="Retirarte del tour"
              message="Tu avance se conserva en tus PIREP, pero dejas de participar. Puedes volver a inscribirte después."
              confirmLabel="Retirarme"
              onConfirm={async () => {
                try {
                  await withdraw.mutateAsync(mine.id);
                  toast.success('Te retiraste del tour');
                } catch (error) {
                  toast.error(describeError(error));
                }
              }}
            >
              Retirarme
            </ConfirmButton>
          ) : null
        }
      >
        <div className="space-y-3">
          <p className="flex flex-wrap items-center gap-2">
            <Badge tone={enrollmentStatusTone[mine.status]}>{enrollmentStatusLabels[mine.status]}</Badge>
            {mine.status === 'pending' ? <span className="text-sm text-muted">El creador del tour revisa tu inscripción.</span> : null}
          </p>
          {mine.status !== 'pending' ? (
            <>
              <ProgressBar value={progress.flown} total={progress.total} color={tour.color} />
              <p className="text-sm text-muted">
                {progress.flown} de {progress.total} legs volados · {progress.accepted} aceptados. Un leg cuenta con su PIREP aceptado o en revisión; si se
                rechaza, se repite.
              </p>
            </>
          ) : null}
          {mine.status === 'completed' ? (
            <p className="flex items-center gap-3 rounded-md border border-line bg-bg p-3">
              <TourBadge code={tour.code} color={tour.color} badgePath={tour.badge_path} />
              <span>
                <strong>¡Tour terminado!</strong>
                <span className="block text-sm text-muted">La insignia ya aparece en tu perfil.</span>
              </span>
            </p>
          ) : null}
        </div>
      </Panel>
    );
  }

  if (tour.status !== 'published') return null;
  return (
    <Panel title="Inscripción" description="Cualquier piloto de cualquier aerolínea puede participar; vuelas con la flota de la aerolínea que elijas.">
      {timing === 'ended' ? (
        <p className="text-sm text-muted">El tour ya terminó.</p>
      ) : active.length === 0 ? (
        <p className="text-sm text-muted">Necesitas una membresía activa en alguna aerolínea para inscribirte.</p>
      ) : (
        <div className="flex flex-wrap items-end gap-3">
          <Field id="enroll-airline" label="Volar con">
            <Select id="enroll-airline" value={chosen} onChange={(e) => setAirlineId(e.target.value)}>
              {active.map((m) => (
                <option key={m.airline_id} value={m.airline_id}>
                  {airlineName(m.airline_id) || m.airline_id}
                </option>
              ))}
            </Select>
          </Field>
          <Button
            loading={enroll.isPending}
            onClick={async () => {
              try {
                const r = await enroll.mutateAsync({ tourId: tour.id, airlineId: chosen });
                toast.success(r.status === 'approved' ? 'Inscripción aprobada: ya puedes reservar el primer leg' : 'Inscripción enviada: el creador del tour la revisa');
              } catch (error) {
                toast.error(describeError(error));
              }
            }}
          >
            Inscribirme
          </Button>
          {tour.auto_approve_same_airline ? (
            <p className="w-full text-xs text-muted">Los pilotos de {tour.airline.name} quedan aprobados al inscribirse.</p>
          ) : null}
        </div>
      )}
    </Panel>
  );
}

function goToEnrollment() {
  document.getElementById('tour-inscripcion')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

/**
 * Qué muestra la columna «Reservar» de cada leg. Solo un leg reservado aquí
 * cuenta para el tour; un vuelo normal con la misma ruta no.
 */
function LegBookCell({ tour, leg, onBook }: { tour: TourDetail; leg: TourLeg; onBook: (leg: TourLeg) => void }) {
  const mine = tour.my_enrollment;
  const timing = tourWindow(tour);
  if (timing === 'upcoming') return <span className="text-xs text-muted">El tour aún no empieza</span>;
  if (timing === 'ended') return <span className="text-xs text-muted">El tour ya terminó</span>;
  if (!mine || mine.status === 'rejected' || mine.status === 'withdrawn') {
    return (
      <Button size="sm" variant="secondary" onClick={goToEnrollment} title="Solo los vuelos reservados desde el tour cuentan para el tour">
        Inscríbete para reservar
      </Button>
    );
  }
  if (mine.status === 'pending') return <span className="text-xs text-muted">Inscripción pendiente de aprobación</span>;
  if (mine.status === 'completed') return null;
  const block = legBlock(tour, tour.my_legs ?? [], leg.leg_number);
  if (block === null) {
    return (
      <Button size="sm" onClick={() => onBook(leg)}>
        <PlaneTakeoff className="size-4" aria-hidden />
        {`Reservar leg ${leg.leg_number}`}
      </Button>
    );
  }
  if (block === 'booked') {
    return (
      <Link to="/my-flights" className={buttonClasses('secondary', 'sm')}>
        Ver en My Flights
      </Link>
    );
  }
  if (block === 'done') return null;
  return <span className="text-xs text-muted">{legBlockLabels[block]}</span>;
}

function LegsTable({ tour, onBook }: { tour: TourDetail; onBook: (leg: TourLeg) => void }) {
  const mine = tour.my_enrollment;
  const myLegs = tour.my_legs ?? [];
  const showBook = tour.status === 'published';
  return (
    <Table minWidth="44rem">
      <thead>
        <tr>
          <Th>Leg</Th>
          <Th>Ruta</Th>
          <Th className="text-right">Distancia</Th>
          <Th>Notas</Th>
          {mine ? <Th>Mi avance</Th> : null}
          {showBook ? <Th className="text-right">Reservar</Th> : null}
        </tr>
      </thead>
      <tbody>
        {tour.legs.map((leg) => {
          const my = myLegs.find((l) => l.leg_id === leg.id);
          return (
            <tr key={leg.id}>
              <Td className="font-mono font-semibold">{leg.leg_number}</Td>
              <Td>
                <span className="font-mono font-medium">
                  {leg.origin.icao} → {leg.destination.icao}
                </span>
                <span className="block text-xs text-muted">
                  {leg.origin.city ?? leg.origin.name} → {leg.destination.city ?? leg.destination.name}
                </span>
              </Td>
              <Td className="text-right tabular-nums">{formatNumber(leg.distance_nm)} NM</Td>
              <Td className="max-w-[16rem] text-sm text-muted">{leg.notes ?? '—'}</Td>
              {mine ? (
                <Td>
                  {my ? (
                    <span className="flex flex-col gap-0.5">
                      <Badge tone={legStateTone[my.state]}>{legStateLabels[my.state]}</Badge>
                      {my.pirep_id ? (
                        <Link to={`/pireps/${my.pirep_id}`} className="text-xs text-cyan underline-offset-2 hover:underline">
                          Ver PIREP
                        </Link>
                      ) : null}
                    </span>
                  ) : (
                    '—'
                  )}
                </Td>
              ) : null}
              {showBook ? (
                <Td className="text-right">
                  <LegBookCell tour={tour} leg={leg} onBook={onBook} />
                </Td>
              ) : null}
            </tr>
          );
        })}
      </tbody>
    </Table>
  );
}

function ParticipantsPanel({ tour }: { tour: TourDetail }) {
  const review = useReviewEnrollment();
  const [rejecting, setRejecting] = useState<string | null>(null);
  const pending = tour.participants_list.filter((p) => p.status === 'pending');
  const flying = tour.participants_list.filter((p) => p.status !== 'pending');
  return (
    <Panel title="Participantes" description={`${tour.participants} inscritos · ${tour.finishers} terminaron con todos los legs aceptados.`}>
      <div className="space-y-4">
        {pending.length > 0 ? (
          <div className="space-y-2">
            <h3 className="text-sm font-semibold">Inscripciones por aprobar</h3>
            <ul className="divide-y divide-line rounded-md border border-line">
              {pending.map((p) => (
                <li key={p.enrollment_id} className="flex flex-wrap items-center gap-3 px-3 py-2">
                  <span className="min-w-0 flex-1">
                    <span className="font-medium">{p.name}</span> <span className="text-sm text-muted">({formatPilotNumber(p.number)})</span>
                    <span className="block text-xs text-muted">Vuela con {p.airline_name}</span>
                  </span>
                  <Button
                    size="sm"
                    loading={review.isPending && review.variables?.enrollmentId === p.enrollment_id && review.variables.approve}
                    onClick={async () => {
                      try {
                        await review.mutateAsync({ enrollmentId: p.enrollment_id, approve: true });
                        toast.success(`${p.name} quedó inscrito`);
                      } catch (error) {
                        toast.error(describeError(error));
                      }
                    }}
                  >
                    <Check className="size-4" aria-hidden />
                    Aprobar
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => setRejecting(p.enrollment_id)}>
                    <X className="size-4" aria-hidden />
                    Rechazar
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {flying.length === 0 ? (
          <p className="text-sm text-muted">Todavía no hay pilotos inscritos.</p>
        ) : (
          <Table minWidth="32rem">
            <thead>
              <tr>
                <Th>Piloto</Th>
                <Th>Aerolínea</Th>
                <Th>Avance</Th>
                <Th>Estado</Th>
              </tr>
            </thead>
            <tbody>
              {flying.map((p) => (
                <tr key={p.enrollment_id}>
                  <Td>
                    {p.name} <span className="text-xs text-muted">{formatPilotNumber(p.number)}</span>
                  </Td>
                  <Td className="font-mono text-sm">{p.airline_icao ?? p.airline_name}</Td>
                  <Td className="w-48">
                    <ProgressBar value={p.legs_flown} total={tour.legs_count} color={tour.color} />
                    <span className="text-xs text-muted">
                      {p.legs_flown}/{tour.legs_count} volados · {p.legs_accepted} aceptados
                    </span>
                  </Td>
                  <Td>
                    <Badge tone={enrollmentStatusTone[p.status]}>{enrollmentStatusLabels[p.status]}</Badge>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </div>
      {rejecting ? (
        <RejectDialog
          title="Rechazar inscripción"
          onClose={() => setRejecting(null)}
          onReject={async (comment) => {
            await review.mutateAsync({ enrollmentId: rejecting, approve: false, comment });
            toast.success('Inscripción rechazada');
          }}
        />
      ) : null}
    </Panel>
  );
}

function OwnerActions({ tour }: { tour: TourDetail }) {
  const submit = useSubmitTour();
  const review = useReviewTour();
  const close = useCloseTour();
  const [rejecting, setRejecting] = useState(false);
  // Superadministrador y administrador de la aerolínea: en cualquier estado. Quien lo propuso: en borrador o rechazado.
  const editable = tour.can_modify;
  return (
    <div className="flex flex-wrap gap-2">
      {editable ? (
        <Link to={`/tours/${tour.id}/edit`} className={buttonClasses('secondary', 'sm')}>
          <Pencil className="size-4" aria-hidden />
          Editar
        </Link>
      ) : null}
      {tour.can_edit && (tour.status === 'draft' || tour.status === 'rejected') ? (
        <Button
          size="sm"
          loading={submit.isPending}
          onClick={async () => {
            try {
              const status = await submit.mutateAsync(tour.id);
              toast.success(status === 'published' ? 'Tour publicado' : 'Tour enviado: el administrador de la aerolínea lo revisa');
            } catch (error) {
              toast.error(describeError(error));
            }
          }}
        >
          <Send className="size-4" aria-hidden />
          Enviar para publicar
        </Button>
      ) : null}
      {tour.can_approve ? (
        <>
          <Button
            size="sm"
            loading={review.isPending}
            onClick={async () => {
              try {
                await review.mutateAsync({ tourId: tour.id, approve: true });
                toast.success('Tour publicado');
              } catch (error) {
                toast.error(describeError(error));
              }
            }}
          >
            <Check className="size-4" aria-hidden />
            Aprobar y publicar
          </Button>
          <Button size="sm" variant="danger" onClick={() => setRejecting(true)}>
            Rechazar
          </Button>
        </>
      ) : null}
      {tour.can_modify && tour.status === 'published' ? (
        <ConfirmButton
          size="sm"
          variant="secondary"
          title="Cerrar el tour"
          message="Ya no admitirá inscripciones ni reservas nuevas. Lo volado y las insignias se conservan."
          confirmLabel="Cerrar tour"
          onConfirm={async () => {
            try {
              await close.mutateAsync(tour.id);
              toast.success('Tour cerrado');
            } catch (error) {
              toast.error(describeError(error));
            }
          }}
        >
          Cerrar tour
        </ConfirmButton>
      ) : null}
      {rejecting ? (
        <RejectDialog
          title="Rechazar la publicación"
          onClose={() => setRejecting(false)}
          onReject={async (comment) => {
            await review.mutateAsync({ tourId: tour.id, approve: false, comment });
            toast.success('Tour rechazado');
          }}
        />
      ) : null}
    </div>
  );
}

export function TourDetailPage() {
  const { id } = useParams();
  const tour = useTour(id);
  const { theme } = useTheme();
  const [booking, setBooking] = useState<TourLeg | null>(null);
  const states = useMemo(() => {
    const out: Record<string, LegState> = {};
    for (const l of tour.data?.my_legs ?? []) out[l.leg_id] = l.state;
    return out;
  }, [tour.data?.my_legs]);

  if (tour.isPending) return <Skeleton className="h-96" />;
  if (tour.isError) {
    return (
      <div className="space-y-4">
        <Link to="/tours" className={buttonClasses('ghost', 'sm')}>
          <ArrowLeft className="size-4" aria-hidden />
          Tours
        </Link>
        <Alert tone="danger">{describeError(tour.error)}</Alert>
      </div>
    );
  }
  const t = tour.data;
  const mine = t.my_enrollment;
  const range = t.starts_on || t.ends_on ? `${t.starts_on ?? 'sin inicio'} → ${t.ends_on ?? 'sin fin'}` : 'Sin fechas: siempre abierto';

  return (
    <div className="space-y-5">
      <Link to="/tours" className={buttonClasses('ghost', 'sm')}>
        <ArrowLeft className="size-4" aria-hidden />
        Tours
      </Link>
      <section className="overflow-hidden rounded-lg border border-line bg-surface" aria-label={`Tour ${t.code}`}>
        <div className="h-2" style={{ background: t.color }} aria-hidden />
        <div className="flex flex-wrap items-start gap-4 p-4">
          <TourBadge code={t.code} color={t.color} badgePath={t.badge_path} size="lg" muted={mine?.status !== 'completed'} />
          <div className="min-w-0 flex-1 space-y-1">
            <p className="font-mono text-sm font-semibold" style={{ color: t.color }}>
              {t.code}
            </p>
            <h1 className="font-display text-3xl font-semibold leading-tight">{t.name}</h1>
            <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
              <AirlineLogo airline={{ name: t.airline.name, icao_code: t.airline.icao, logo_path: t.airline.logo_path, brand_primary_color: t.airline.color }} size="sm" />
              {t.airline.name}
              {t.creator ? ` · creado por ${t.creator.name}` : ''}
              <Badge tone={tourStatusTone[t.status]}>{tourStatusLabels[t.status]}</Badge>
            </p>
            {t.description ? <p className="max-w-3xl whitespace-pre-line pt-1 text-[15px]">{t.description}</p> : null}
          </div>
          <div className="flex flex-col items-end gap-2">
            {t.status === 'published' ? <InviteLinkButton path={`/tours/${t.id}`} what="tour" /> : null}
            <OwnerActions tour={t} />
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-t border-line px-4 py-3 sm:grid-cols-3 lg:grid-cols-6">
          <Rule label="Legs">
            {t.legs_count} · {formatNumber(t.distance_nm)} NM
          </Rule>
          <Rule label="Orden">{t.ordered_legs ? 'En orden' : 'Cualquier orden'}</Rule>
          <Rule label="Sin revisión">
            {t.allow_unreviewed_progress ? `Hasta ${t.max_unreviewed_legs} legs en revisión` : 'Cada leg debe estar revisado'}
          </Rule>
          <Rule label="Aeronaves">{t.aircraft_types.length > 0 ? <span className="font-mono">{t.aircraft_types.join(' · ')}</span> : 'Cualquiera'}</Rule>
          <Rule label="Vigencia">{range}</Rule>
          <Rule label="Inscripción">{t.auto_approve_same_airline ? `Automática para ${t.airline.icao ?? t.airline.name}` : 'La aprueba el creador'}</Rule>
        </dl>
      </section>

      {t.status === 'rejected' && t.review_comment ? <Alert tone="danger">Publicación rechazada: {t.review_comment}</Alert> : null}
      {t.status === 'submitted' && !t.can_approve ? <Alert tone="info">El tour espera que un administrador de {t.airline.name} lo apruebe.</Alert> : null}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <TourMap legs={t.legs} color={t.color} states={mine ? states : undefined} theme={theme} height="clamp(300px, 46vh, 460px)" />
        <div id="tour-inscripcion" className="min-w-0">
          <EnrollPanel tour={t} />
        </div>
      </div>

      <Panel
        title="Legs"
        description={`${t.ordered_legs ? 'Se vuelan en el orden de la lista.' : 'Se pueden volar en cualquier orden.'} Solo cuenta para el tour el vuelo que reservas con «Reservar leg»; un vuelo normal con la misma ruta no.`}
      >
        <LegsTable tour={t} onBook={setBooking} />
      </Panel>

      {t.status !== 'draft' ? <ParticipantsPanel tour={t} /> : null}

      {booking && mine ? (
        <BookLegDialog tour={t} leg={booking} enrollmentId={mine.id} airlineId={mine.airline_id} onClose={() => setBooking(null)} />
      ) : null}
      <p className={cn('text-xs text-muted')}>
        El color del tour pinta la figura del avión en el mapa en vivo mientras vuelas un leg; tu trayectoria conserva los colores por fase.
      </p>
    </div>
  );
}
