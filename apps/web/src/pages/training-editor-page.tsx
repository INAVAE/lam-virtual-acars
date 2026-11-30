import { ArrowLeft, ChevronDown, Plus, Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import { Avatar } from '@/components/avatar';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input, Select } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { useAircraftTypes } from '@/hooks/use-fleet';
import { useAirlines, useMyMemberships } from '@/hooks/use-lam-data';
import { useInstructorCandidates, useSaveTraining, useTraining, useTrainings, type TrainingPerson } from '@/hooks/use-trainings';
import { useAirlineScope } from '@/lib/airline-scope';
import { cn } from '@/lib/cn';
import { describeError } from '@/lib/errors';
import { formatPilotNumber } from '@/lib/format';
import { formatMinutes } from '@/lib/pirep';
import { useTimePrefs } from '@/lib/time-context';
import { dualTime } from '@/lib/time';
import {
  isDiscordUrl,
  isoToZonedInput,
  trainingCategories,
  trainingLevels,
  zonedInputToIso,
  type TrainingCategory,
  type TrainingLevel,
} from '@/lib/training';

type InstructorMode = 'lam' | 'external';
type InstructorDraft = { key: string; kind: 'lam'; person: TrainingPerson } | { key: string; kind: 'external'; name: string };

const MAX_INSTRUCTORS = 6;
let draftKey = 0;
const nextKey = () => `i${++draftKey}`;

/** Sin acentos ni mayúsculas, para buscar «jose» y encontrar «José». */
function fold(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function InstructorPicker({ exclude, onPick }: { exclude: Set<string>; onPick: (p: TrainingPerson) => void }) {
  const candidates = useInstructorCandidates();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);

  const options = useMemo(() => {
    const q = fold(query.trim());
    return (candidates.data ?? []).filter((p) => {
      if (!q) return true;
      const number = p.pilot_number ? formatPilotNumber(p.pilot_number) : '';
      return fold(`${p.display_name ?? ''} ${number} ${p.pilot_number ?? ''} ${p.airlines ?? ''}`).includes(q);
    });
  }, [candidates.data, query]);
  const selectable = (p: TrainingPerson) => Boolean(p.user_id) && !exclude.has(p.user_id!);

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  function pick(p: TrainingPerson) {
    if (!selectable(p)) return;
    onPick(p);
    setQuery('');
    setActive(0);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) return setOpen(true);
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((i) => Math.min(Math.max(i + step, 0), Math.max(options.length - 1, 0)));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (open && options[active]) pick(options[active]);
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  }

  return (
    <div className="relative">
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
        <Input
          id="trn-instructor"
          role="combobox"
          aria-expanded={open}
          aria-controls="trn-instructor-list"
          aria-autocomplete="list"
          aria-activedescendant={open && options[active] ? `trn-instructor-opt-${active}` : undefined}
          className="pl-8 pr-9"
          placeholder="Elige de la lista o escribe nombre, número LAM o aerolínea"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={onKeyDown}
          autoComplete="off"
        />
        <button
          type="button"
          tabIndex={-1}
          className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-1 text-muted hover:text-ink"
          aria-label={open ? 'Cerrar la lista de pilotos' : 'Abrir la lista de pilotos'}
          onMouseDown={(e) => {
            e.preventDefault();
            setOpen((o) => !o);
            document.getElementById('trn-instructor')?.focus();
          }}
        >
          <ChevronDown className={cn('size-4 transition-transform', open && 'rotate-180')} aria-hidden />
        </button>
      </div>
      {open ? (
        <ul
          id="trn-instructor-list"
          ref={listRef}
          role="listbox"
          aria-label="Pilotos de LAM"
          className="absolute z-20 mt-1 max-h-72 w-full overflow-y-auto rounded-md border border-line bg-surface shadow-lg"
        >
          {candidates.isPending ? (
            <li className="px-3 py-2 text-sm text-muted">Cargando pilotos…</li>
          ) : candidates.isError ? (
            <li className="px-3 py-2 text-sm text-danger-ink">{describeError(candidates.error)}</li>
          ) : options.length === 0 ? (
            <li className="px-3 py-2 text-sm text-muted">Sin resultados</li>
          ) : (
            options.map((p, n) => {
              const added = !selectable(p);
              return (
                <li
                  key={p.user_id}
                  id={`trn-instructor-opt-${n}`}
                  data-index={n}
                  role="option"
                  aria-selected={n === active}
                  aria-disabled={added || undefined}
                  className={cn(
                    'flex items-center gap-2 px-3 py-2 text-sm',
                    added ? 'cursor-default opacity-50' : 'cursor-pointer',
                    n === active && !added && 'bg-surface-2',
                  )}
                  onMouseEnter={() => setActive(n)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    pick(p);
                  }}
                >
                  <Avatar name={p.display_name} url={p.avatar_url} size="xs" />
                  <span className="truncate">{p.display_name}</span>
                  <span className="font-mono text-xs text-muted">{p.pilot_number ? formatPilotNumber(p.pilot_number) : ''}</span>
                  <span className="ml-auto shrink-0 text-xs text-muted">{added ? 'Agregado' : (p.airlines ?? '')}</span>
                </li>
              );
            })
          )}
        </ul>
      ) : null}
      {candidates.data ? (
        <p className="mt-1 text-xs text-muted">
          {query.trim() ? `${options.length} de ${candidates.data.length} pilotos` : `${candidates.data.length} pilotos activos`}
        </p>
      ) : null}
    </div>
  );
}

function ExternalAdder({ taken, onAdd }: { taken: Set<string>; onAdd: (name: string) => void }) {
  const [name, setName] = useState('');
  const clean = name.trim();
  const duplicate = clean.length > 0 && taken.has(clean.toLowerCase());
  const add = () => {
    if (clean.length < 2 || duplicate) return;
    onAdd(clean);
    setName('');
  };
  return (
    <div className="space-y-1.5">
      <div className="flex gap-2">
        <Input
          id="trn-external"
          maxLength={80}
          placeholder="Nombre del instructor externo"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            }
          }}
        />
        <Button type="button" variant="secondary" onClick={add} disabled={clean.length < 2 || duplicate}>
          <Plus className="size-4" aria-hidden />
          Agregar
        </Button>
      </div>
      {duplicate ? <p className="text-xs text-danger-ink">Ya está en la lista.</p> : null}
    </div>
  );
}

export function TrainingEditorPage() {
  const { id } = useParams();
  const editing = Boolean(id);
  const navigate = useNavigate();
  const existing = useTraining(id);
  const list = useTrainings();
  const save = useSaveTraining();
  const types = useAircraftTypes();
  const airlines = useAirlines();
  const memberships = useMyMemberships();
  const { isOrgAdmin, selected } = useAirlineScope();
  const { timeZone, localLabel, primary } = useTimePrefs();

  const [zone, setZone] = useState<'UTC' | 'local'>(primary === 'local' ? 'local' : 'UTC');
  const inputZone = zone === 'UTC' ? 'UTC' : timeZone;
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<TrainingCategory>('flight_ops');
  const [level, setLevel] = useState<TrainingLevel>('basic');
  const [description, setDescription] = useState('');
  const [airlineId, setAirlineId] = useState(selected?.id ?? '');
  const [typeId, setTypeId] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [capacity, setCapacity] = useState('');
  const [mode, setMode] = useState<InstructorMode>('lam');
  const [instructors, setInstructors] = useState<InstructorDraft[]>([]);
  const [discordUrl, setDiscordUrl] = useState('');
  const [discordChannel, setDiscordChannel] = useState('');
  const [materials, setMaterials] = useState('');
  const [tried, setTried] = useState(false);
  const [loaded, setLoaded] = useState(!editing);

  const t = existing.data;
  useEffect(() => {
    if (!editing || !t || loaded) return;
    setTitle(t.title);
    setCategory(t.category);
    setLevel(t.level);
    setDescription(t.description ?? '');
    setAirlineId(t.airline_id ?? '');
    setTypeId(t.aircraft_type_id ? String(t.aircraft_type_id) : '');
    setStart(isoToZonedInput(t.starts_at, inputZone));
    setEnd(isoToZonedInput(t.ends_at, inputZone));
    setCapacity(t.capacity ? String(t.capacity) : '');
    setInstructors(
      t.instructors.map((i): InstructorDraft =>
        i.user_id ? { key: nextKey(), kind: 'lam', person: i } : { key: nextKey(), kind: 'external', name: i.display_name ?? '' },
      ),
    );
    setDiscordUrl(t.discord_url ?? '');
    setDiscordChannel(t.discord_channel ?? '');
    setMaterials(t.materials_url ?? '');
    setLoaded(true);
  }, [editing, t, loaded, inputZone]);

  function changeZone(next: 'UTC' | 'local') {
    const nextZone = next === 'UTC' ? 'UTC' : timeZone;
    // Conserva el mismo instante al cambiar la zona en la que se captura.
    const s = zonedInputToIso(start, inputZone);
    const e = zonedInputToIso(end, inputZone);
    if (s) setStart(isoToZonedInput(s, nextZone));
    if (e) setEnd(isoToZonedInput(e, nextZone));
    setZone(next);
  }

  const myAirlines = useMemo(() => {
    const active = new Set((memberships.data ?? []).filter((m) => m.status === 'active').map((m) => m.airline_id));
    return (airlines.data ?? []).filter((a) => isOrgAdmin || active.has(a.id));
  }, [airlines.data, memberships.data, isOrgAdmin]);

  const startsIso = zonedInputToIso(start, inputZone);
  const endsIso = zonedInputToIso(end, inputZone);
  const errors = {
    title: title.trim().length < 3 ? 'Escribe el tema (al menos 3 caracteres)' : undefined,
    start: !startsIso ? 'Elige fecha y hora de inicio' : !editing && Date.parse(startsIso) < Date.now() ? 'Elige una fecha futura' : undefined,
    end: !endsIso
      ? 'Elige fecha y hora de fin'
      : startsIso && Date.parse(endsIso) <= Date.parse(startsIso)
        ? 'Debe ser posterior al inicio'
        : startsIso && Date.parse(endsIso) - Date.parse(startsIso) > 24 * 3_600_000
          ? 'Dura como máximo 24 horas'
          : undefined,
    instructor:
      instructors.length === 0
        ? 'Agrega al menos un instructor'
        : instructors.some((i) => i.kind === 'external' && i.name.trim().length < 2)
          ? 'Escribe el nombre de cada instructor externo'
          : new Set(instructors.filter((i) => i.kind === 'external').map((i) => (i.kind === 'external' ? i.name.trim().toLowerCase() : ''))).size <
              instructors.filter((i) => i.kind === 'external').length
            ? 'Hay un instructor externo repetido'
            : undefined,
    capacity: capacity && !(Number(capacity) >= 1 && Number(capacity) <= 500) ? 'De 1 a 500' : undefined,
    discord: discordUrl.trim() && !isDiscordUrl(discordUrl) ? 'Pega el enlace de invitación (https://discord.gg/…) o del canal (https://discord.com/channels/…)' : undefined,
    materials: materials.trim() && !/^https:\/\/\S+$/.test(materials.trim()) ? 'Un enlace https://' : undefined,
  };
  const show = (e: string | undefined) => (tried ? e : undefined);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (Object.values(errors).some(Boolean) || !startsIso || !endsIso) return;
    try {
      const savedId = await save.mutateAsync({
        id: id ?? null,
        input: {
          title: title.trim(),
          category,
          level,
          description: description.trim() || null,
          aircraft_type_id: typeId ? Number(typeId) : null,
          airline_id: airlineId || null,
          starts_at: startsIso,
          ends_at: endsIso,
          capacity: capacity ? Number(capacity) : null,
          instructors: instructors.map((i) => (i.kind === 'lam' ? { user_id: i.person.user_id! } : { name: i.name.trim() })),
          discord_url: discordUrl.trim() || null,
          discord_channel: discordChannel.trim() || null,
          materials_url: materials.trim() || null,
        },
      });
      toast.success(editing ? 'Entrenamiento actualizado' : 'Entrenamiento programado');
      navigate(`/training/${savedId}`, { replace: true });
    } catch (error) {
      toast.error(describeError(error));
    }
  }

  const preview = (iso: string | null) => {
    if (!iso) return null;
    const d = dualTime(iso, timeZone, 'utc', { withDate: true });
    return d.secondary ? `${d.primary} · ${d.secondary}` : d.primary;
  };

  if (editing && existing.isPending) return <Skeleton className="h-96" />;
  if (editing && existing.isError) return <Alert tone="danger">{describeError(existing.error)}</Alert>;
  if (editing && t && !t.can_manage) return <Alert tone="danger">Solo quien programó el entrenamiento o sus instructores lo modifican.</Alert>;
  if (!editing && list.data && !list.data.can_create) {
    return <Alert tone="danger">Solo los administradores y jefes de operaciones de una aerolínea programan entrenamientos.</Alert>;
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      <Link to={editing ? `/training/${id}` : '/training'} className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden />
        {editing ? 'Regresar al entrenamiento' : 'Training'}
      </Link>
      <PageHeader
        title={editing ? `Editar ${t?.folio ?? ''}` : 'Programar entrenamiento'}
        description="Cualquier piloto de cualquier aerolínea podrá solicitar su lugar; tú (o los instructores de LAM) confirman cada participación."
      />

      <Panel title="Tema">
        <div className="grid gap-4 md:grid-cols-2">
          <Field id="trn-title" label="Título" error={show(errors.title)}>
            <Input id="trn-title" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Ej. SOP del A320: del arranque al despegue" />
          </Field>
          <div className="grid grid-cols-2 gap-4">
            <Field id="trn-category" label="Categoría">
              <Select id="trn-category" value={category} onChange={(e) => setCategory(e.target.value as TrainingCategory)}>
                {Object.entries(trainingCategories).map(([k, c]) => (
                  <option key={k} value={k}>
                    {c.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="trn-level" label="Nivel">
              <Select id="trn-level" value={level} onChange={(e) => setLevel(e.target.value as TrainingLevel)}>
                {Object.entries(trainingLevels).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Field id="trn-description" label="Descripción" hint="Qué se verá, requisitos previos y qué tener listo (simulador, aeronave, cartas).">
            <Textarea id="trn-description" rows={5} maxLength={4000} value={description} onChange={(e) => setDescription(e.target.value)} />
          </Field>
          <div className="grid content-start gap-4">
            <Field id="trn-type" label="Aeronave (opcional)">
              <Select id="trn-type" value={typeId} onChange={(e) => setTypeId(e.target.value)}>
                <option value="">Ninguna en particular</option>
                {(types.data ?? []).map((at) => (
                  <option key={at.id} value={at.id}>
                    {at.icao_code} · {at.manufacturer} {at.model}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="trn-airline" label="Organiza (opcional)" hint="Se muestra como organizadora; la inscripción sigue abierta a todas las aerolíneas.">
              <Select id="trn-airline" value={airlineId} onChange={(e) => setAirlineId(e.target.value)}>
                <option value="">LAM (todas las aerolíneas)</option>
                {myAirlines.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        </div>
      </Panel>

      <Panel title="Fecha y hora" description="Se guarda en UTC. Los pilotos la ven en Zulu y en su hora local.">
        <div className="space-y-4">
          <div className="inline-flex rounded-md border border-line p-0.5" role="group" aria-label="Zona en la que capturas">
            {(['UTC', 'local'] as const).map((z) => (
              <button
                key={z}
                type="button"
                aria-pressed={zone === z}
                onClick={() => changeZone(z)}
                className={zone === z ? 'h-8 rounded bg-accent px-3 text-sm text-accent-ink' : 'h-8 rounded px-3 text-sm text-muted hover:text-ink'}
              >
                {z === 'UTC' ? 'Capturar en Zulu (UTC)' : `Capturar en mi hora local (${localLabel})`}
              </button>
            ))}
          </div>
          <div className="grid gap-4 md:grid-cols-3">
            <Field id="trn-start" label={`Inicio (${zone === 'UTC' ? 'UTC' : localLabel})`} error={show(errors.start)} hint={preview(startsIso) ?? undefined}>
              <Input id="trn-start" type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
            </Field>
            <Field id="trn-end" label={`Fin (${zone === 'UTC' ? 'UTC' : localLabel})`} error={show(errors.end)} hint={preview(endsIso) ?? undefined}>
              <Input id="trn-end" type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} />
            </Field>
            <Field id="trn-capacity" label="Cupo (opcional)" error={show(errors.capacity)} hint="Sin cupo, cabe quien confirmes.">
              <Input id="trn-capacity" type="number" min={1} max={500} inputMode="numeric" value={capacity} onChange={(e) => setCapacity(e.target.value)} />
            </Field>
          </div>
          {startsIso && endsIso && Date.parse(endsIso) > Date.parse(startsIso) ? (
            <p className="text-sm text-muted">Duración: {formatMinutes(Math.round((Date.parse(endsIso) - Date.parse(startsIso)) / 60_000))}</p>
          ) : null}
        </div>
      </Panel>

      <Panel
        title="Instructores"
        description="De 1 a 6. Cada piloto de LAM que agregues también confirma inscripciones, pasa lista y edita el entrenamiento; los externos solo se muestran con su nombre."
      >
        <div className="space-y-4">
          {instructors.length > 0 ? (
            <ul className="max-w-xl space-y-2" aria-label="Instructores del entrenamiento">
              {instructors.map((i) => (
                <li key={i.key} className="flex items-center gap-2 rounded-md border border-line px-3 py-2">
                  {i.kind === 'lam' ? (
                    <>
                      <Avatar name={i.person.display_name} url={i.person.avatar_url} size="xs" />
                      <span className="text-sm">
                        {i.person.display_name}
                        {i.person.pilot_number ? <span className="ml-1.5 font-mono text-xs text-muted">{formatPilotNumber(i.person.pilot_number)}</span> : null}
                      </span>
                      <Badge tone="info" className="ml-1">
                        LAM
                      </Badge>
                    </>
                  ) : (
                    <>
                      <Avatar name={i.name} url={null} size="xs" />
                      <Input
                        aria-label="Nombre del instructor externo"
                        className="h-8"
                        maxLength={80}
                        value={i.name}
                        onChange={(e) => setInstructors((list) => list.map((x) => (x.key === i.key ? { ...x, name: e.target.value } : x)))}
                      />
                      <Badge tone="neutral">Externo</Badge>
                    </>
                  )}
                  <button
                    type="button"
                    className="ml-auto rounded p-1 text-muted hover:text-ink"
                    onClick={() => setInstructors((list) => list.filter((x) => x.key !== i.key))}
                    aria-label={`Quitar a ${i.kind === 'lam' ? i.person.display_name : i.name || 'este instructor'}`}
                  >
                    <X className="size-4" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {instructors.length < MAX_INSTRUCTORS ? (
            <div className="max-w-xl space-y-3">
              <div className="inline-flex rounded-md border border-line p-0.5" role="group" aria-label="Tipo de instructor que agregas">
                {(['lam', 'external'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={mode === m}
                    onClick={() => setMode(m)}
                    className={mode === m ? 'h-8 rounded bg-accent px-3 text-sm text-accent-ink' : 'h-8 rounded px-3 text-sm text-muted hover:text-ink'}
                  >
                    {m === 'lam' ? 'Piloto de LAM' : 'Externo'}
                  </button>
                ))}
              </div>
              <Field
                id={mode === 'lam' ? 'trn-instructor' : 'trn-external'}
                label={instructors.length === 0 ? 'Agregar instructor' : 'Agregar otro instructor'}
                error={show(errors.instructor)}
              >
                {mode === 'lam' ? (
                  <InstructorPicker
                    exclude={new Set(instructors.flatMap((i) => (i.kind === 'lam' && i.person.user_id ? [i.person.user_id] : [])))}
                    onPick={(p) => setInstructors((list) => [...list, { key: nextKey(), kind: 'lam', person: p }])}
                  />
                ) : (
                  <ExternalAdder
                    taken={new Set(instructors.flatMap((i) => (i.kind === 'external' ? [i.name.trim().toLowerCase()] : [])))}
                    onAdd={(name) => setInstructors((list) => [...list, { key: nextKey(), kind: 'external', name }])}
                  />
                )}
              </Field>
            </div>
          ) : (
            <>
              <p className="text-sm text-muted">Llegaste al máximo de 6 instructores.</p>
              {show(errors.instructor) ? <p className="text-sm text-danger-ink">{errors.instructor}</p> : null}
            </>
          )}
        </div>
      </Panel>

      <Panel title="Dónde se da" description="El canal de Discord donde será el entrenamiento y, si hay, el material de apoyo.">
        <div className="grid gap-4 md:grid-cols-3">
          <Field id="trn-discord" label="Enlace de Discord" error={show(errors.discord)}>
            <Input id="trn-discord" type="url" placeholder="https://discord.gg/…" value={discordUrl} onChange={(e) => setDiscordUrl(e.target.value)} />
          </Field>
          <Field id="trn-channel" label="Canal (opcional)">
            <Input id="trn-channel" maxLength={80} placeholder="#training-a320" value={discordChannel} onChange={(e) => setDiscordChannel(e.target.value)} />
          </Field>
          <Field id="trn-materials" label="Material (opcional)" error={show(errors.materials)}>
            <Input id="trn-materials" type="url" placeholder="https://…" value={materials} onChange={(e) => setMaterials(e.target.value)} />
          </Field>
        </div>
      </Panel>

      {tried && Object.values(errors).some(Boolean) ? <Alert tone="danger">Revisa los campos marcados.</Alert> : null}
      <div className="flex justify-end gap-2">
        <Link to={editing ? `/training/${id}` : '/training'} className="inline-flex h-10 items-center rounded-md border border-line px-4 text-sm hover:bg-surface-2">
          Cancelar
        </Link>
        <Button type="submit" loading={save.isPending}>
          {editing ? 'Guardar cambios' : 'Programar'}
        </Button>
      </div>
    </form>
  );
}
