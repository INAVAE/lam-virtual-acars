import { ChevronDown, Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import type { LibraryType } from '@/hooks/use-aircraft-library';
import type { AircraftType } from '@/hooks/use-fleet';
import { cn } from '@/lib/cn';
import { engineTypeLabel } from '@/lib/format';

/** Lo que se eligió: un tipo del catálogo de LAM o uno de la base de SimBrief (se agrega al catálogo al guardar). */
export type TypeChoice = { kind: 'catalog'; type: AircraftType } | { kind: 'library'; entry: LibraryType };

/** Sin acentos ni mayúsculas, para buscar «cessna» y encontrar «Cessna». */
function fold(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

type Option = {
  key: string;
  choice: TypeChoice;
  icao: string;
  title: string;
  detail: string;
};

export function choiceLabel(choice: TypeChoice): string {
  return choice.kind === 'catalog'
    ? `${choice.type.icao_code} · ${choice.type.manufacturer} ${choice.type.model}`
    : `${choice.entry.icao_code} · ${choice.entry.manufacturer} ${choice.entry.model}`;
}

/**
 * Tipo de aeronave con búsqueda: primero el catálogo de LAM y, si `library` trae
 * la base de SimBrief, sus tipos que todavía no están en el catálogo.
 */
export function AircraftTypePicker({
  id,
  types,
  library,
  value,
  onChange,
  libraryOnly = false,
  placeholder = 'Busca por ICAO, fabricante o modelo (A320, 737, Cessna…)',
  invalid = false,
}: {
  id: string;
  types: AircraftType[];
  library?: LibraryType[];
  value: TypeChoice | null;
  onChange: (choice: TypeChoice | null) => void;
  /** Solo la base de SimBrief (por ejemplo, para llenar un tipo nuevo). */
  libraryOnly?: boolean;
  placeholder?: string;
  invalid?: boolean;
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const options = useMemo(() => {
    const q = fold(query.trim());
    const match = (text: string) => !q || fold(text).includes(q);
    const inCatalog = new Set(types.map((t) => t.icao_code));
    const catalog: Option[] = libraryOnly
      ? []
      : types
          .filter((t) => match(`${t.icao_code} ${t.manufacturer} ${t.model}`))
          .map((t) => ({
            key: `c-${t.id}`,
            choice: { kind: 'catalog', type: t },
            icao: t.icao_code,
            title: `${t.manufacturer} ${t.model}`,
            detail: [engineTypeLabel(t.engine_type), t.max_passengers ? `${t.max_passengers} pax` : null].filter(Boolean).join(' · '),
          }));
    const fromLibrary: Option[] = (library ?? [])
      .filter((l) => (libraryOnly || !inCatalog.has(l.icao_code)) && match(`${l.icao_code} ${l.id} ${l.manufacturer} ${l.model} ${l.name} ${l.engines ?? ''}`))
      .slice(0, q ? 80 : 40)
      .map((l) => ({
        key: `l-${l.id}`,
        choice: { kind: 'library', entry: l },
        icao: l.icao_code,
        title: `${l.manufacturer} ${l.model}`,
        detail: [engineTypeLabel(l.engine_type), l.max_passengers ? `${l.max_passengers} pax` : null, l.engines].filter(Boolean).join(' · '),
      }));
    return { catalog, fromLibrary, all: [...catalog, ...fromLibrary] };
  }, [types, library, query, libraryOnly]);

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  function pick(option: Option) {
    onChange(option.choice);
    setQuery('');
    setOpen(false);
    setActive(0);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) return setOpen(true);
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((i) => Math.min(Math.max(i + step, 0), Math.max(options.all.length - 1, 0)));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (open && options.all[active]) pick(options.all[active]);
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  }

  if (value) {
    return (
      <div className="flex min-h-10 items-center gap-2 rounded-md border border-line px-3 py-1.5">
        <span className="font-mono text-sm font-medium">{value.kind === 'catalog' ? value.type.icao_code : value.entry.icao_code}</span>
        <span className="min-w-0 flex-1 truncate text-sm">
          {value.kind === 'catalog' ? `${value.type.manufacturer} ${value.type.model}` : `${value.entry.manufacturer} ${value.entry.model}`}
        </span>
        {value.kind === 'library' && !libraryOnly ? <Badge tone="info">SimBrief · se agrega al catálogo</Badge> : null}
        <button
          type="button"
          className="rounded p-1 text-muted hover:text-ink"
          onClick={() => {
            onChange(null);
            setTimeout(() => inputRef.current?.focus(), 0);
          }}
          aria-label="Cambiar el tipo"
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>
    );
  }

  let index = -1;
  const renderOption = (o: Option) => {
    index += 1;
    const n = index;
    return (
      <li
        key={o.key}
        id={`${id}-opt-${n}`}
        data-index={n}
        role="option"
        aria-selected={n === active}
        className={cn('flex cursor-pointer items-center gap-2 px-3 py-2 text-sm', n === active && 'bg-surface-2')}
        onMouseEnter={() => setActive(n)}
        onMouseDown={(e) => {
          e.preventDefault();
          pick(o);
        }}
      >
        <span className="w-12 shrink-0 font-mono font-medium">{o.icao}</span>
        <span className="min-w-0 flex-1 truncate">{o.title}</span>
        <span className="hidden shrink-0 truncate text-xs text-muted sm:block sm:max-w-[45%]">{o.detail}</span>
      </li>
    );
  };

  return (
    <div className="relative">
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
        <Input
          ref={inputRef}
          id={id}
          role="combobox"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-invalid={invalid || undefined}
          aria-activedescendant={open && options.all[active] ? `${id}-opt-${active}` : undefined}
          className="pl-8 pr-9"
          placeholder={placeholder}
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
          aria-label={open ? 'Cerrar la lista de tipos' : 'Abrir la lista de tipos'}
          onMouseDown={(e) => {
            e.preventDefault();
            setOpen((o) => !o);
            inputRef.current?.focus();
          }}
        >
          <ChevronDown className={cn('size-4 transition-transform', open && 'rotate-180')} aria-hidden />
        </button>
      </div>
      {open ? (
        <ul
          id={`${id}-list`}
          ref={listRef}
          role="listbox"
          aria-label="Tipos de aeronave"
          className="absolute z-30 mt-1 max-h-80 w-full overflow-y-auto rounded-md border border-line bg-surface shadow-lg"
        >
          {options.all.length === 0 ? (
            <li className="px-3 py-2 text-sm text-muted">Sin resultados</li>
          ) : (
            <>
              {options.catalog.length > 0 ? (
                <li role="presentation" className="sticky top-0 bg-surface px-3 pb-1 pt-2 text-xs font-medium text-muted">
                  Catálogo de LAM
                </li>
              ) : null}
              {options.catalog.map(renderOption)}
              {options.fromLibrary.length > 0 ? (
                <li role="presentation" className="sticky top-0 bg-surface px-3 pb-1 pt-2 text-xs font-medium text-muted">
                  {libraryOnly ? 'Base de SimBrief' : 'Base de SimBrief · se agrega al catálogo'}
                </li>
              ) : null}
              {options.fromLibrary.map(renderOption)}
            </>
          )}
        </ul>
      ) : null}
    </div>
  );
}
