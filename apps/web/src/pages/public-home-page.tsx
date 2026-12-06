import { Link } from 'react-router';
import { LanguageSwitcher } from '@/components/language-switcher';
import { AirlineLogo } from '@/components/airline-logo';
import { UtcClock } from '@/components/layout/utc-clock';
import { Skeleton } from '@/components/ui/skeleton';
import { MANUAL_FILE } from '@/content/help-content';
import { useAirlines } from '@/hooks/use-lam-data';
import { useAuth } from '@/lib/auth';
import { displayDomain, operationTypeLabel } from '@/lib/format';

const linkPrimary =
  'inline-flex h-11 items-center rounded-md bg-accent px-5 font-medium text-accent-ink transition-[filter] hover:brightness-110';
const linkSecondary =
  'inline-flex h-11 items-center rounded-md border border-line px-5 font-medium transition-colors hover:border-muted';

/** Página pública para visitantes: qué es LAM y qué aerolíneas operan. */
export function PublicHomePage() {
  const { user } = useAuth();
  const airlines = useAirlines();
  const active = (airlines.data ?? []).filter((a) => a.is_active);

  return (
    <div className="min-h-dvh">
      <header className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-5">
        <span className="flex items-center gap-2.5 font-display text-lg font-semibold">
          <img
            src={`${import.meta.env.BASE_URL}airlines/lineas-aereas-mexicanas.png`}
            alt=""
            className="size-9 rounded-lg bg-white object-contain"
          />
          LAM Virtual ACARS
        </span>
        <span className="flex items-center gap-3">
          <LanguageSwitcher />
          {user ? null : (
            <Link to="/entrar" className="text-sm font-medium underline-offset-4 hover:underline">
              Iniciar sesión
            </Link>
          )}
        </span>
      </header>

      <main className="mx-auto max-w-6xl px-5 pb-16">
        <section className="grid gap-10 border-b border-line py-12 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-end lg:py-20">
          <div>
            <h1 className="font-display text-5xl font-semibold leading-[1.02] tracking-tight sm:text-7xl">
              Líneas Aéreas
              <br />
              Mexicanas
            </h1>
            <p className="mt-6 max-w-xl text-lg text-muted">
              Reserva vuelos, vuela en Microsoft Flight Simulator 2020 o 2024 y deja que el ACARS registre tu operación y genere
              el PIREP. Una cuenta, varias aerolíneas virtuales.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              {user ? (
                <Link to="/" className={linkPrimary}>
                  Ir al dashboard
                </Link>
              ) : (
                <>
                  <Link to="/registro" className={linkPrimary}>
                    Solicitar cuenta de piloto
                  </Link>
                  <Link to="/entrar" className={linkSecondary}>
                    Iniciar sesión
                  </Link>
                </>
              )}
            </div>
          </div>
          <UtcClock size="lg" className="lg:items-end" />
        </section>

        <section aria-labelledby="aerolineas" className="py-10">
          <h2 id="aerolineas" className="font-display text-2xl font-semibold">
            Aerolíneas en operación
          </h2>
          {airlines.isPending ? (
            <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Skeleton className="h-24" />
              <Skeleton className="h-24" />
            </div>
          ) : airlines.isError ? (
            <p className="mt-3 text-danger-ink">No se pudo cargar la lista de aerolíneas.</p>
          ) : active.length === 0 ? (
            <p className="mt-3 max-w-prose text-muted">
              Las aerolíneas de LAM se están configurando. Crea tu cuenta ahora y podrás solicitar ingreso en cuanto
              abran.
            </p>
          ) : (
            <ul className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {active.map((a) => (
                <li
                  key={a.id}
                  className="flex gap-3 rounded-lg border border-line bg-surface p-4"
                  style={{ borderTopColor: a.brand_primary_color, borderTopWidth: 3 }}
                >
                  <AirlineLogo airline={a} size="md" />
                  <div className="min-w-0">
                    <p className="font-mono text-xl leading-tight">{a.icao_code}</p>
                    <p className="mt-0.5 font-medium">{a.name}</p>
                    <p className="text-sm text-muted">{operationTypeLabel(a.operation_type)}</p>
                    {a.website_url ? (
                      <a
                        href={a.website_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-1 block truncate text-sm text-ink underline underline-offset-4"
                      >
                        {displayDomain(a.website_url)}
                      </a>
                    ) : null}
                    {a.is_unofficial_brand ? <p className="mt-1 text-sm text-muted">Operación virtual no oficial</p> : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>

      <footer className="border-t border-line">
        <p className="mx-auto max-w-6xl px-5 py-6 text-sm text-muted">
          LAM Virtual ACARS es un proyecto de simulación. Las aerolíneas basadas en marcas reales son operaciones virtuales
          no oficiales y no tienen relación con esas compañías.{' '}
          <a className="underline underline-offset-4 hover:text-ink" href={`${import.meta.env.BASE_URL}${MANUAL_FILE}`} target="_blank" rel="noopener">
            Manual de uso (PDF)
          </a>
        </p>
      </footer>
    </div>
  );
}
