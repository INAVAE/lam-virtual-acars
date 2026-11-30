import { useState } from 'react';
import { useSearchParams } from 'react-router';

/**
 * Estado local que arranca del parámetro `name` de la URL (?view=pending) y lo
 * vuelve a tomar cuando un enlace lo cambia (p. ej. desde el buzón estando ya en
 * la pantalla). Cambiarlo desde la pantalla no toca la URL.
 */
export function useParamState<T extends string>(name: string, allowed: readonly T[], fallback: T): [T, (value: T) => void] {
  const [params] = useSearchParams();
  const raw = params.get(name);
  const requested = raw !== null && (allowed as readonly string[]).includes(raw) ? (raw as T) : null;
  const [value, setValue] = useState<T>(requested ?? fallback);
  const [lastRequested, setLastRequested] = useState(requested);
  if (requested !== lastRequested) {
    setLastRequested(requested);
    if (requested) setValue(requested);
  }
  return [value, setValue];
}
