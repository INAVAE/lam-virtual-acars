import { Badge } from '@/components/ui/badge';
import type { RouteAircraftOption } from '@lam/shared-types';
import { MapPin } from 'lucide-react';
import { blockReasonLabel } from '@/lib/booking';
import { cn } from '@/lib/cn';
import { aircraftStatusLabels } from '@/lib/format';

// Aeronave elegible al reservar (ruta, vuelo directo o leg de tour), con el
// motivo por el que no se puede usar cuando aplica.
export function AircraftOption({
  option,
  checked,
  controlled,
  onSelect,
  name = 'aircraft',
  typeNotAllowedLabel,
}: {
  option: RouteAircraftOption;
  checked: boolean;
  /** La aerolínea controla la disponibilidad: se muestran ubicación y estado. */
  controlled: boolean;
  onSelect: () => void;
  name?: string;
  /** Texto para «tipo no permitido» (por omisión, en la ruta). */
  typeNotAllowedLabel?: string;
}) {
  const reason = option.block_reason === 'type_not_allowed' && typeNotAllowedLabel ? typeNotAllowedLabel : blockReasonLabel(option.block_reason);
  const blocked = Boolean(reason);
  const id = `ac-${option.aircraft_id}`;
  return (
    <label
      htmlFor={id}
      className={cn(
        'flex items-center gap-3 rounded-md border px-3 py-2.5',
        blocked ? 'cursor-not-allowed border-line opacity-60' : 'cursor-pointer border-line hover:border-muted',
        checked && 'border-accent bg-accent/5',
      )}
    >
      <input
        id={id}
        type="radio"
        name={name}
        className="size-4 shrink-0 accent-[var(--accent)]"
        checked={checked}
        disabled={blocked}
        onChange={onSelect}
      />
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-mono font-medium">{option.registration}</span>
          <span className="font-mono text-sm text-muted">{option.type_icao}</span>
          <span className="text-sm text-muted">{option.type_model}</span>
          {option.fleet_number ? <span className="text-xs text-muted">#{option.fleet_number}</span> : null}
        </span>
        {controlled ? (
          <span className="mt-0.5 flex items-center gap-1 text-xs text-muted">
            <MapPin className="size-3" aria-hidden />
            {option.location_icao ? <span className="font-mono">{option.location_icao}</span> : 'Ubicación sin registrar'}
            <span aria-hidden>·</span>
            {aircraftStatusLabels[option.status]}
          </span>
        ) : null}
      </span>
      {reason ? <Badge tone="warn">{reason}</Badge> : controlled ? <Badge tone="ok">Disponible</Badge> : null}
    </label>
  );
}

/** Filtra las aeronaves por matrícula, tipo, modelo o número de flota. */
export function filterAircraftOptions(options: RouteAircraftOption[], query: string): RouteAircraftOption[] {
  const q = query.trim().toUpperCase();
  if (!q) return options;
  const compact = q.replace(/[\s-]/g, '');
  return options.filter((o) => {
    const text = `${o.registration} ${o.type_icao} ${o.type_model ?? ''} ${o.fleet_number ?? ''}`.toUpperCase();
    return text.includes(q) || text.replace(/[\s-]/g, '').includes(compact);
  });
}
