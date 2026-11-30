// Plantillas de los avisos por correo (HTML con estilos en línea y texto plano).
// Mismo estilo que las plantillas de Supabase Auth (docs/deployment/correos/).
// Sin dependencias: se prueba con Node y se usa desde la Edge Function.

export type Airport = { icao: string | null; name: string | null; city: string | null } | null;
export type Airline = { name: string | null; icao: string | null; color: string | null } | null;
export type Finding = {
  label: string | null;
  value: number | string | null;
  unit: string | null;
  threshold: number | string | null;
  penalty: number | null;
  critical: boolean;
  waived: boolean;
  waived_reason: string | null;
};

export type EmailJob = {
  id: number;
  kind: string;
  status: string | null;
  to: string;
  name: string | null;
  pilot_number: number | null;
  time_zone: string | null;
  data: Record<string, unknown>;
};

export type Attachment = { filename: string; content: string; contentType: string };
export type RenderedEmail = { subject: string; html: string; text: string; attachments?: Attachment[] };

const INK = '#0f1a2a';
const MUTED = '#5b6778';
const LINE = '#dde3ea';
const ACCENT = '#08775a';
const DANGER = '#b42318';
const WARN = '#a15c07';

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : null;
}

function num(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

function validZone(zone: string | null): string | null {
  if (!zone) return null;
  try {
    new Intl.DateTimeFormat('es-MX', { timeZone: zone });
    return zone;
  } catch {
    return null;
  }
}

/** «24 nov 2026, 02:39 UTC (20:39 hora local)». */
export function formatWhen(value: unknown, zone: string | null): string | null {
  const s = str(value);
  if (!s) return null;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  const utc = new Intl.DateTimeFormat('es-MX', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(d);
  const z = validZone(zone);
  if (!z) return `${utc} UTC`;
  const sameDay =
    new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', dateStyle: 'short' }).format(d) ===
    new Intl.DateTimeFormat('en-CA', { timeZone: z, dateStyle: 'short' }).format(d);
  const local = new Intl.DateTimeFormat('es-MX', {
    timeZone: z,
    ...(sameDay ? {} : { day: 'numeric', month: 'short' }),
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(d);
  return `${utc} UTC (${local} hora local)`;
}

/** Fecha sin hora (tours): «1 dic 2026». */
export function formatDate(value: unknown): string | null {
  const s = str(value);
  if (!s) return null;
  const d = new Date(`${s.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('es-MX', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }).format(d);
}

export function formatMinutes(v: unknown): string | null {
  const m = num(v);
  if (m === null) return null;
  const h = Math.floor(m / 60);
  return `${h}:${String(Math.round(m % 60)).padStart(2, '0')} h`;
}

function int(v: unknown, unit: string): string | null {
  const n = num(v);
  return n === null ? null : `${Math.round(n).toLocaleString('es-MX')} ${unit}`;
}

function airportShort(a: unknown): string {
  const ap = a as Airport;
  return ap?.icao ?? '?';
}

function airportLong(a: unknown): string | null {
  const ap = a as Airport;
  if (!ap?.icao) return null;
  const place = ap.city || ap.name;
  return place ? `${ap.icao} · ${place}` : ap.icao;
}

function airlineName(a: unknown): string | null {
  const al = a as Airline;
  if (!al?.name) return null;
  return al.icao ? `${al.name} (${al.icao})` : al.name;
}

function airlineColor(a: unknown): string {
  const c = (a as Airline)?.color;
  return c && /^#[0-9a-f]{6}$/i.test(c) ? c : ACCENT;
}

function findingValue(f: Finding): string {
  const value = num(f.value);
  const threshold = num(f.threshold);
  const unit = f.unit ?? '';
  const parts: string[] = [];
  if (value !== null) parts.push(`${value.toLocaleString('es-MX')}${unit === '°' ? '°' : unit ? ` ${unit}` : ''}`);
  if (threshold !== null) parts.push(`límite ${threshold.toLocaleString('es-MX')}${unit === '°' ? '°' : unit ? ` ${unit}` : ''}`);
  return parts.join(' · ');
}

// -----------------------------------------------------------------------------
// Bloques
// -----------------------------------------------------------------------------
type Row = [label: string, value: string | null | undefined];
type Tone = 'ok' | 'danger' | 'warn' | 'info';

type Content = {
  subject: string;
  heading: string;
  tone: Tone;
  intro: string[];
  rows?: Row[];
  quote?: { by: string | null; text: string | null };
  findings?: Finding[];
  cta: string;
  path: string;
  airline?: unknown;
  why: string;
  /** Botones extra antes del principal (Discord, calendario). */
  buttons?: { label: string; href: string; color: string }[];
  /** Nota corta debajo de los botones. */
  note?: string;
  attachments?: Attachment[];
};

const TONE_COLOR: Record<Tone, string> = { ok: ACCENT, danger: DANGER, warn: WARN, info: '#1d5fa8' };

function rowsHtml(rows: Row[]): string {
  const visible = rows.filter(([, v]) => v);
  if (visible.length === 0) return '';
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 16px 0;border-collapse:collapse;">${visible
    .map(
      ([label, value]) =>
        `<tr><td style="padding:6px 12px 6px 0;border-bottom:1px solid ${LINE};font-size:13px;color:${MUTED};vertical-align:top;white-space:nowrap;">${escapeHtml(label)}</td><td style="padding:6px 0;border-bottom:1px solid ${LINE};font-size:14px;color:${INK};vertical-align:top;">${escapeHtml(value)}</td></tr>`,
    )
    .join('')}</table>`;
}

function findingsHtml(findings: Finding[]): string {
  if (findings.length === 0) {
    return `<p style="margin:0 0 16px 0;font-size:14px;line-height:21px;color:${ACCENT};"><strong>Sin observaciones.</strong> El vuelo cumplió todas las reglas de la aerolínea.</p>`;
  }
  const items = findings
    .map((f) => {
      const tag = f.waived
        ? `<span style="color:${MUTED};">perdonada${f.waived_reason ? `: ${escapeHtml(f.waived_reason)}` : ''}</span>`
        : f.critical
          ? `<span style="color:${DANGER};font-weight:bold;">crítica</span>`
          : '';
      const penalty = num(f.penalty);
      const detail = findingValue(f);
      return `<li style="margin:0 0 6px 0;${f.waived ? 'text-decoration:none;color:' + MUTED + ';' : ''}">${escapeHtml(f.label ?? 'Observación')}${
        detail ? ` <span style="color:${MUTED};">(${escapeHtml(detail)})</span>` : ''
      }${penalty ? ` <span style="color:${f.waived ? MUTED : DANGER};">−${penalty}</span>` : ''}${tag ? ` · ${tag}` : ''}</li>`;
    })
    .join('');
  return `<p style="margin:0 0 6px 0;font-size:14px;font-weight:bold;color:${INK};">Observaciones</p><ul style="margin:0 0 16px 18px;padding:0;font-size:14px;line-height:20px;color:${INK};">${items}</ul>`;
}

function quoteHtml(q: { by: string | null; text: string | null }): string {
  if (!q.text) return '';
  const paragraphs = escapeHtml(q.text).split(/\n+/).join('<br>');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px 0;"><tr><td style="border-left:3px solid ${LINE};padding:4px 0 4px 12px;font-size:14px;line-height:21px;color:${INK};">${
    q.by ? `<div style="font-size:12px;color:${MUTED};margin-bottom:2px;">${escapeHtml(q.by)}</div>` : ''
  }${paragraphs}</td></tr></table>`;
}

function layout(c: Content, job: EmailJob, siteUrl: string): RenderedEmail {
  const base = siteUrl.endsWith('/') ? siteUrl : `${siteUrl}/`;
  const link = `${base}${c.path.replace(/^\//, '')}`;
  const settings = `${base}settings`;
  const color = airlineColor(c.airline);
  const brand = airlineName(c.airline);
  const greeting = job.name ? `Hola, ${job.name}:` : 'Hola:';
  const html = `<!doctype html>
<html lang="es">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(c.subject)}</title></head>
<body style="margin:0;padding:0;background:#f1f4f8;font-family:Arial,Helvetica,sans-serif;color:${INK};">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f4f8;padding:32px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid ${LINE};border-top:4px solid ${color};border-radius:8px;">
          <tr>
            <td style="padding:22px 28px 6px 28px;">
              <div style="font-size:18px;font-weight:bold;color:${INK};">LAM Virtual ACARS</div>
              <div style="font-size:13px;color:${MUTED};">${escapeHtml(brand ?? 'Líneas Aéreas Mexicanas · Microsoft Flight Simulator 2024')}</div>
            </td>
          </tr>
          <tr>
            <td style="padding:14px 28px 4px 28px;">
              <h1 style="margin:0 0 12px 0;font-size:21px;line-height:27px;color:${TONE_COLOR[c.tone]};">${escapeHtml(c.heading)}</h1>
              <p style="margin:0 0 12px 0;font-size:15px;line-height:22px;">${escapeHtml(greeting)}</p>
              ${c.intro.map((p) => `<p style="margin:0 0 14px 0;font-size:15px;line-height:22px;">${escapeHtml(p)}</p>`).join('')}
              ${c.quote ? quoteHtml(c.quote) : ''}
              ${c.rows ? rowsHtml(c.rows) : ''}
              ${c.findings ? findingsHtml(c.findings) : ''}
              <div style="margin:6px 0 ${c.note ? '8px' : '22px'} 0;">${[...(c.buttons ?? []), { label: c.cta, href: link, color: ACCENT }]
                .map(
                  (b) =>
                    `<a href="${escapeHtml(b.href)}" style="display:inline-block;margin:0 8px 8px 0;padding:12px 20px;border-radius:6px;background:${b.color};font-size:15px;font-weight:bold;color:#ffffff;text-decoration:none;">${escapeHtml(b.label)}</a>`,
                )
                .join('')}</div>
              ${c.note ? `<p style="margin:0 0 22px 0;font-size:13px;line-height:19px;color:${MUTED};">${escapeHtml(c.note)}</p>` : ''}
            </td>
          </tr>
          <tr>
            <td style="padding:14px 28px 22px 28px;border-top:1px solid ${LINE};font-size:12px;line-height:18px;color:${MUTED};">
              ${escapeHtml(c.why)} Elige qué avisos recibir en <a href="${escapeHtml(settings)}" style="color:${ACCENT};">Settings → Avisos por correo</a>.<br>
              Simulación para Microsoft Flight Simulator 2024; operaciones virtuales no oficiales.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const lines: string[] = [c.heading, '', greeting, ''];
  for (const p of c.intro) lines.push(p, '');
  if (c.quote?.text) lines.push(`${c.quote.by ? `${c.quote.by}: ` : ''}«${c.quote.text}»`, '');
  for (const [label, value] of c.rows ?? []) if (value) lines.push(`${label}: ${value}`);
  if (c.rows?.some(([, v]) => v)) lines.push('');
  if (c.findings) {
    if (c.findings.length === 0) lines.push('Sin observaciones.', '');
    else {
      lines.push('Observaciones:');
      for (const f of c.findings) {
        const d = findingValue(f);
        const penalty = num(f.penalty);
        lines.push(
          `- ${f.label ?? 'Observación'}${d ? ` (${d})` : ''}${penalty ? ` −${penalty}` : ''}${f.waived ? ` · perdonada${f.waived_reason ? `: ${f.waived_reason}` : ''}` : f.critical ? ' · crítica' : ''}`,
        );
      }
      lines.push('');
    }
  }
  for (const b of c.buttons ?? []) lines.push(`${b.label}: ${b.href}`);
  lines.push(`${c.cta}: ${link}`, '');
  if (c.note) lines.push(c.note, '');
  lines.push(`${c.why} Elige qué avisos recibir en Settings: ${settings}`);
  return { subject: c.subject, html, text: lines.join('\n'), ...(c.attachments?.length ? { attachments: c.attachments } : {}) };
}

// -----------------------------------------------------------------------------
// Cada aviso
// -----------------------------------------------------------------------------
const WHY_PIREP = 'Recibes este correo porque terminaste un vuelo con LAM ACARS.';
const WHY_REQUEST = 'Recibes este correo porque hiciste una solicitud en LAM Virtual ACARS.';
const WHY_STAFF = 'Recibes este correo porque el staff respondió algo tuyo en LAM Virtual ACARS.';

function pirepRows(d: Record<string, unknown>, zone: string | null): Row[] {
  const type = d.aircraft_type as { icao: string | null; name: string | null } | null;
  const reg = str(d.registration);
  const aircraft = [reg, type?.icao, type?.name && type.name !== type.icao ? type.name : null].filter(Boolean).join(' · ');
  const vs = num(d.landing_vs_fpm);
  const g = num(d.landing_g);
  const bounces = num(d.landing_bounces);
  const landing = [
    vs !== null ? `${Math.round(vs)} fpm` : null,
    g !== null ? `${g.toFixed(2)} G` : null,
    bounces ? `${bounces} ${bounces === 1 ? 'rebote' : 'rebotes'}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const route = `${airportLong(d.origin) ?? '?'} → ${airportLong(d.destination) ?? '?'}`;
  const arrival = d.diverted ? `Desviado a ${airportLong(d.arrival) ?? '?'}` : null;
  const flight = [str(d.callsign), str(d.flight_number) && str(d.flight_number) !== str(d.callsign) ? `vuelo ${d.flight_number}` : null]
    .filter(Boolean)
    .join(' · ');
  const score = num(d.score);
  return [
    ['Folio', str(d.folio)],
    ['Vuelo', flight || null],
    ['Aerolínea', airlineName(d.airline)],
    ['Ruta', route],
    ['Llegada', arrival],
    ['Aeronave', aircraft || null],
    ['Calzos fuera', formatWhen(d.block_off_at, zone)],
    ['Calzos dentro', formatWhen(d.block_on_at, zone)],
    ['Tiempo de bloque', formatMinutes(d.block_minutes)],
    ['Tiempo de vuelo', formatMinutes(d.flight_minutes)],
    ['Distancia', int(d.distance_nm, 'nm')],
    ['Combustible usado', int(d.fuel_used_kg, 'kg')],
    ['Altitud máxima', int(d.max_altitude_ft, 'ft')],
    ['Aterrizaje', landing || null],
    ['Calificación', score !== null ? `${score} / 100` : null],
  ];
}

function routeShort(d: Record<string, unknown>): string {
  return `${airportShort(d.origin)}–${airportShort(d.diverted ? d.arrival : d.destination)}`;
}

function pirepFiled(job: EmailJob): Content {
  const d = job.data;
  const status = str(d.status) ?? job.status ?? 'pending';
  const folio = str(d.folio) ?? 'PIREP';
  const route = routeShort(d);
  const dest = airportShort(d.diverted ? d.arrival : d.destination);
  const intro: string[] = [];
  let subject: string;
  let tone: Tone = 'info';
  if (status === 'accepted') {
    subject = `${folio} aceptado · ${route}`;
    tone = 'ok';
    intro.push('Tu PIREP cumplió las reglas de la aerolínea y se aceptó automáticamente. Ya cuenta en tus horas y estadísticas.');
  } else if (status === 'rejected') {
    subject = `${folio} rechazado · ${route}`;
    tone = 'danger';
    intro.push('Tu PIREP se rechazó al cerrarse el vuelo. Revisa las observaciones; si crees que hay un error, pide la reactivación desde el PIREP.');
  } else {
    subject = `${folio} recibido · ${route}`;
    intro.push('Tu PIREP quedó en revisión del staff de la aerolínea. Te avisaremos por correo cuando lo acepten o rechacen.');
  }
  if (d.has_critical && status === 'pending') intro.push('Tiene una observación crítica, por eso lo revisa una persona.');
  return {
    subject,
    heading: `${str(d.callsign) ?? 'Tu vuelo'} llegó a ${dest}`,
    tone,
    intro,
    rows: pirepRows(d, job.time_zone),
    findings: (d.findings as Finding[] | null) ?? [],
    quote: str(d.pilot_comment) ? { by: 'Tu comentario', text: str(d.pilot_comment) } : undefined,
    cta: 'Ver el PIREP completo',
    path: String(d.path ?? 'pireps'),
    airline: d.airline,
    why: WHY_PIREP,
  };
}

function pirepReviewed(job: EmailJob): Content {
  const d = job.data;
  const accepted = (job.status ?? str(d.status)) === 'accepted';
  const folio = str(d.folio) ?? 'Tu PIREP';
  const score = num(d.score);
  return {
    subject: `${folio} ${accepted ? 'aceptado' : 'rechazado'} · ${routeShort(d)}`,
    heading: accepted ? 'Tu PIREP fue aceptado' : 'Tu PIREP fue rechazado',
    tone: accepted ? 'ok' : 'danger',
    intro: [
      accepted
        ? 'El staff revisó tu vuelo y lo aceptó. Ya cuenta en tus horas y estadísticas.'
        : 'El staff revisó tu vuelo y lo rechazó. Si crees que hay un error, desde el PIREP puedes comentar o pedir la reactivación.',
    ],
    quote: str(d.review_comment) ? { by: str(d.reviewer), text: str(d.review_comment) } : undefined,
    rows: [
      ['Folio', str(d.folio)],
      ['Vuelo', str(d.callsign)],
      ['Ruta', `${airportLong(d.origin) ?? '?'} → ${airportLong(d.diverted ? d.arrival : d.destination) ?? '?'}`],
      ['Calificación', score !== null ? `${score} / 100` : null],
      ['Revisó', str(d.reviewer)],
      ['Fecha', formatWhen(d.reviewed_at, job.time_zone)],
    ],
    cta: 'Ver el PIREP',
    path: String(d.path ?? 'pireps'),
    airline: d.airline,
    why: WHY_PIREP,
  };
}

function pirepComment(job: EmailJob): Content {
  const d = job.data;
  const folio = str(d.folio) ?? 'tu PIREP';
  return {
    subject: `Comentario del staff en ${folio}`,
    heading: `Nuevo comentario en ${folio}`,
    tone: 'info',
    intro: [`${str(d.author) ?? 'El staff'} comentó tu vuelo ${str(d.callsign) ?? ''} ${airportShort(d.origin)}–${airportShort(d.destination)}.`.replace(/\s+/g, ' ')],
    quote: { by: str(d.author), text: str(d.body) },
    cta: 'Responder en el PIREP',
    path: String(d.path ?? 'pireps'),
    airline: d.airline,
    why: WHY_STAFF,
  };
}

function membership(job: EmailJob): Content {
  const d = job.data;
  const name = airlineName(d.airline) ?? 'la aerolínea';
  const status = job.status;
  if (status === 'pending') {
    return {
      subject: `Solicitud recibida: ${name}`,
      heading: 'Tu solicitud está pendiente de aprobación',
      tone: 'warn',
      intro: [`Recibimos tu solicitud para unirte a ${name}. El administrador de la aerolínea la revisará y te avisaremos por correo.`],
      cta: 'Ver la aerolínea',
      path: String(d.path ?? 'airlines'),
      airline: d.airline,
      why: WHY_REQUEST,
    };
  }
  if (status === 'active') {
    return {
      subject: `Bienvenido a ${name}`,
      heading: `Ya eres piloto de ${name}`,
      tone: 'ok',
      intro: [
        `${str(d.by) ? `${str(d.by)} aprobó` : 'Se aprobó'} tu ingreso a ${name}.`,
        'Ya puedes reservar vuelos con su flota en Flight Booking.',
      ],
      cta: 'Reservar un vuelo',
      path: 'booking',
      airline: d.airline,
      why: WHY_REQUEST,
    };
  }
  return {
    subject: `Solicitud rechazada: ${name}`,
    heading: 'Tu solicitud de ingreso fue rechazada',
    tone: 'danger',
    intro: [`El administrador de ${name} rechazó tu solicitud. Si tienes dudas, contacta al staff de la aerolínea.`],
    cta: 'Ver aerolíneas',
    path: 'airlines',
    airline: d.airline,
    why: WHY_REQUEST,
  };
}

function tourEnrollment(job: EmailJob): Content {
  const d = job.data;
  const label = `${str(d.code) ?? ''} · ${str(d.name) ?? 'tour'}`.replace(/^ · /, '');
  const legs = num(d.legs);
  const rows: Row[] = [
    ['Tour', label],
    ['Aerolínea', airlineName(d.airline)],
    ['Vigencia', [formatDate(d.starts_on), formatDate(d.ends_on)].filter(Boolean).join(' al ') || null],
    ['Legs', legs ? String(legs) : null],
  ];
  const base = { rows, path: String(d.path ?? 'tours'), airline: d.airline, why: WHY_REQUEST };
  if (job.status === 'pending') {
    return {
      ...base,
      subject: `Inscripción pendiente: ${label}`,
      heading: 'Tu inscripción al tour está pendiente',
      tone: 'warn',
      intro: ['Recibimos tu inscripción. Quien organiza el tour la revisará y te avisaremos por correo.'],
      cta: 'Ver el tour',
    };
  }
  if (job.status === 'approved') {
    return {
      ...base,
      subject: `Inscripción aprobada: ${label}`,
      heading: 'Ya estás inscrito en el tour',
      tone: 'ok',
      intro: ['Puedes reservar cada leg desde la página del tour, en la columna «Reservar».'],
      quote: str(d.comment) ? { by: str(d.by), text: str(d.comment) } : undefined,
      cta: 'Reservar el primer leg',
    };
  }
  return {
    ...base,
    subject: `Inscripción rechazada: ${label}`,
    heading: 'Tu inscripción al tour fue rechazada',
    tone: 'danger',
    intro: ['Quien organiza el tour rechazó tu inscripción.'],
    quote: str(d.comment) ? { by: str(d.by), text: str(d.comment) } : undefined,
    cta: 'Ver el tour',
  };
}

function eventRows(d: Record<string, unknown>, zone: string | null): Row[] {
  return [
    ['Evento', [str(d.folio), str(d.name)].filter(Boolean).join(' · ') || null],
    ['Aerolínea', airlineName(d.airline)],
    ['Inicio', formatWhen(d.starts_at, zone)],
    ['Fin', formatWhen(d.ends_at, zone)],
    ['Origen', airportLong(d.origin)],
    ['Destino', airportLong(d.destination)],
  ];
}

function eventRegistration(job: EmailJob): Content {
  const d = job.data;
  const name = str(d.name) ?? 'el evento';
  const base = { rows: eventRows(d, job.time_zone), path: String(d.path ?? 'events'), airline: d.airline, why: WHY_REQUEST };
  if (job.status === 'pending') {
    return {
      ...base,
      subject: `Registro pendiente: ${name}`,
      heading: 'Tu registro al evento está pendiente',
      tone: 'warn',
      intro: ['Recibimos tu registro. Quien organiza el evento lo revisará y te avisaremos por correo.'],
      cta: 'Ver el evento',
    };
  }
  if (job.status === 'approved') {
    return {
      ...base,
      subject: `Registro confirmado: ${name}`,
      heading: 'Tu lugar en el evento está confirmado',
      tone: 'ok',
      intro: ['Reserva tu vuelo antes del inicio para que cuente en el evento.'],
      quote: str(d.comment) ? { by: str(d.by), text: str(d.comment) } : undefined,
      cta: 'Ver el evento',
    };
  }
  return {
    ...base,
    subject: `Registro rechazado: ${name}`,
    heading: 'Tu registro al evento fue rechazado',
    tone: 'danger',
    intro: ['Quien organiza el evento rechazó tu registro.'],
    quote: str(d.comment) ? { by: str(d.by), text: str(d.comment) } : undefined,
    cta: 'Ver el evento',
  };
}

function eventCancelled(job: EmailJob): Content {
  const d = job.data;
  const name = str(d.name) ?? 'un evento';
  return {
    subject: `Evento cancelado: ${name}`,
    heading: 'Se canceló un evento en el que estás registrado',
    tone: 'danger',
    intro: ['El evento ya no se realizará. Si ya tenías un vuelo reservado para él, puedes cancelarlo o volarlo como vuelo normal.'],
    quote: str(d.comment) ? { by: 'Motivo', text: str(d.comment) } : undefined,
    rows: eventRows(d, job.time_zone),
    cta: 'Ver eventos',
    path: String(d.path ?? 'events'),
    airline: d.airline,
    why: WHY_REQUEST,
  };
}

function supportTicket(job: EmailJob): Content {
  const d = job.data;
  const folio = str(d.folio) ?? 'Tu reporte';
  const status = job.status ?? str(d.current_status);
  const heading =
    status === 'resolved' ? 'Tu reporte fue resuelto' : status === 'dismissed' ? 'Tu reporte fue descartado' : 'Tu reporte está en revisión';
  return {
    subject: `${folio}: ${status === 'resolved' ? 'resuelto' : status === 'dismissed' ? 'descartado' : 'en revisión'} · ${str(d.title) ?? ''}`.replace(/ · $/, ''),
    heading,
    tone: status === 'resolved' ? 'ok' : status === 'dismissed' ? 'danger' : 'info',
    intro: [
      status === 'in_review'
        ? 'El staff ya está revisando lo que reportaste.'
        : status === 'resolved'
          ? 'El staff atendió lo que reportaste. Gracias por ayudarnos a mejorar.'
          : 'El staff revisó tu reporte y lo cerró sin cambios.',
    ],
    quote: str(d.response) ? { by: str(d.by), text: str(d.response) } : undefined,
    rows: [
      ['Folio', str(d.folio)],
      ['Asunto', str(d.title)],
      ['Atendió', str(d.by)],
      ['Fecha', formatWhen(d.at, job.time_zone)],
    ],
    cta: 'Ver mis reportes',
    path: String(d.path ?? 'help?tab=report'),
    why: WHY_STAFF,
  };
}

function aircraftRequest(job: EmailJob): Content {
  const d = job.data;
  const created = job.status === 'created';
  const what = [str(d.registration), str(d.aircraft_type)].filter(Boolean).join(' · ') || 'la aeronave';
  return {
    subject: created ? `Aeronave dada de alta: ${what}` : `Solicitud de aeronave rechazada: ${what}`,
    heading: created ? 'Se dio de alta la aeronave que pediste' : 'Tu solicitud de aeronave fue rechazada',
    tone: created ? 'ok' : 'danger',
    intro: [created ? 'Ya aparece en la flota de la aerolínea y puedes reservarla.' : 'El administrador de la aerolínea no la dio de alta.'],
    quote: str(d.comment) ? { by: str(d.by), text: str(d.comment) } : undefined,
    rows: [
      ['Aeronave', what],
      ['Aerolínea', airlineName(d.airline)],
      ['Resolvió', str(d.by)],
    ],
    cta: 'Ver la flota',
    path: String(d.path ?? 'fleet?tab=requests'),
    airline: d.airline,
    why: WHY_STAFF,
  };
}

// -----------------------------------------------------------------------------
// Entrenamientos: datos, horario, Discord, calendario (.ics y Google Calendar)
// -----------------------------------------------------------------------------
const DISCORD = '#5865f2';
const GCAL = '#1a73e8';

const TRAINING_CATEGORIES: Record<string, string> = {
  flight_ops: 'Operaciones de vuelo',
  aircraft: 'Operación de aeronaves',
  procedures: 'Procedimientos y SOP',
  navigation: 'Navegación',
  atc: 'Comunicación y ATC',
  weather: 'Meteorología',
  theory: 'Teoría',
  safety: 'Seguridad y CRM',
  simulator: 'Simulador y conector',
  other: 'Otro tema',
};
const TRAINING_LEVELS: Record<string, string> = { basic: 'Básico', intermediate: 'Intermedio', advanced: 'Avanzado' };

function hm(d: Date, zone: string): string {
  return new Intl.DateTimeFormat('es-MX', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
}
function dayLabel(d: Date, zone: string, year = true): string {
  return new Intl.DateTimeFormat('es-MX', {
    timeZone: zone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    ...(year ? { year: 'numeric' } : {}),
  }).format(d);
}
function ymd(d: Date, zone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: zone, dateStyle: 'short' }).format(d);
}

/** «martes, 1 de diciembre de 2026 · 18:00–20:00 UTC (12:00–14:00 hora local)». */
export function formatRange(start: unknown, end: unknown, zone: string | null): string | null {
  const s = str(start);
  const e = str(end);
  if (!s || !e) return null;
  const a = new Date(s);
  const b = new Date(e);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return null;
  const endDay = (z: string) => (ymd(a, z) === ymd(b, z) ? '' : ` del ${dayLabel(b, z, false)}`);
  const utc = `${dayLabel(a, 'UTC')} · ${hm(a, 'UTC')}–${hm(b, 'UTC')}${endDay('UTC')} UTC`;
  const z = validZone(zone);
  if (!z) return utc;
  const localDay = ymd(a, z) === ymd(a, 'UTC') ? '' : `${dayLabel(a, z, false)}, `;
  return `${utc} (${localDay}${hm(a, z)}–${hm(b, z)}${endDay(z)} hora local)`;
}

function icsDate(iso: string): string {
  return new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}
function icsText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}
/** Las líneas de un ICS no deben pasar de 75 octetos; se continúan con un espacio. */
function fold(line: string): string {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const out: string[] = [];
  let current = '';
  let size = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (size + n > (out.length === 0 ? 75 : 74)) {
      out.push(current);
      current = '';
      size = 0;
    }
    current += ch;
    size += n;
  }
  out.push(current);
  return out.join('\r\n ');
}

function instructorNames(d: Record<string, unknown>): string[] {
  return Array.isArray(d.instructors) ? (d.instructors as unknown[]).map((n) => str(n)).filter((n): n is string => !!n) : [];
}

function trainingDetails(d: Record<string, unknown>, pageUrl: string): string {
  const names = instructorNames(d);
  return [
    str(d.description) ?? '',
    names.length ? `${names.length === 1 ? 'Instructor' : 'Instructores'}: ${names.join(', ')}` : '',
    str(d.discord_url) ? `Discord${str(d.discord_channel) ? ` (${str(d.discord_channel)})` : ''}: ${str(d.discord_url)}` : '',
    str(d.materials_url) ? `Material: ${str(d.materials_url)}` : '',
    `LAM Virtual ACARS: ${pageUrl}`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

/**
 * Invitación de calendario. Mismo UID que el botón «Agregar a mi calendario» del
 * sitio, así que actualizar o cancelar reemplaza el evento en vez de duplicarlo.
 * SEQUENCE sube con cada cambio del entrenamiento (minutos desde 2026).
 */
export function trainingIcs(d: Record<string, unknown>, pageUrl: string, cancel: boolean, now: Date = new Date()): string {
  const folio = str(d.folio) ?? 'TRN';
  const updated = new Date(str(d.updated_at) ?? now.toISOString()).getTime();
  const sequence = Math.max(1, Math.floor((updated - Date.UTC(2026, 0, 1)) / 60_000));
  const location = str(d.discord_url) ?? (str(d.discord_channel) ? `Discord ${str(d.discord_channel)}` : null);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//LAM Virtual ACARS//Training//ES',
    'CALSCALE:GREGORIAN',
    `METHOD:${cancel ? 'CANCEL' : 'PUBLISH'}`,
    'BEGIN:VEVENT',
    `UID:${folio.toLowerCase()}-${String(d.training_id ?? '')}@lam-virtual-acars`,
    `SEQUENCE:${sequence}`,
    `DTSTAMP:${icsDate(now.toISOString())}`,
    `DTSTART:${icsDate(String(d.starts_at))}`,
    `DTEND:${icsDate(String(d.ends_at))}`,
    `SUMMARY:${icsText(`${folio} · ${str(d.title) ?? 'Entrenamiento'}`)}`,
    `DESCRIPTION:${icsText(trainingDetails(d, pageUrl))}`,
    location ? `LOCATION:${icsText(location)}` : '',
    `URL:${pageUrl}`,
    `STATUS:${cancel ? 'CANCELLED' : 'CONFIRMED'}`,
    ...(cancel ? [] : ['BEGIN:VALARM', 'TRIGGER:-PT30M', 'ACTION:DISPLAY', `DESCRIPTION:${icsText(str(d.title) ?? folio)}`, 'END:VALARM']),
    'END:VEVENT',
    'END:VCALENDAR',
  ].filter(Boolean);
  return lines.map(fold).join('\r\n') + '\r\n';
}

export function googleCalendarUrl(d: Record<string, unknown>, pageUrl: string): string {
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: `${str(d.folio) ?? 'TRN'} · ${str(d.title) ?? 'Entrenamiento'}`,
    dates: `${icsDate(String(d.starts_at))}/${icsDate(String(d.ends_at))}`,
    details: trainingDetails(d, pageUrl),
  });
  const location = str(d.discord_url);
  if (location) params.set('location', location);
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

function trainingRows(d: Record<string, unknown>, zone: string | null): Row[] {
  const names = instructorNames(d);
  const minutes = (new Date(String(d.ends_at)).getTime() - new Date(String(d.starts_at)).getTime()) / 60_000;
  const type = d.aircraft_type as { icao: string | null; name: string | null } | null;
  const capacity = num(d.capacity);
  return [
    ['Entrenamiento', [str(d.folio), str(d.title)].filter(Boolean).join(' · ') || null],
    ['Fecha y hora', formatRange(d.starts_at, d.ends_at, zone)],
    ['Duración', Number.isFinite(minutes) && minutes > 0 ? formatMinutes(minutes) : null],
    [names.length === 1 ? 'Instructor' : 'Instructores', names.length ? names.join(', ') : null],
    ['Tema', TRAINING_CATEGORIES[String(d.category)] ?? null],
    ['Nivel', TRAINING_LEVELS[String(d.level)] ?? null],
    ['Aerolínea', airlineName(d.airline)],
    ['Aeronave', type ? [type.icao, type.name && type.name !== type.icao ? type.name : null].filter(Boolean).join(' · ') : null],
    ['Cupo', capacity ? `${capacity} participantes` : null],
    ['Canal de Discord', str(d.discord_channel) ?? (str(d.discord_url) ? 'Servidor de Discord (botón abajo)' : null)],
    ['Material', str(d.materials_url)],
  ];
}

function trainingContent(job: EmailJob, siteUrl: string): Content {
  const d = job.data;
  const base = siteUrl.endsWith('/') ? siteUrl : `${siteUrl}/`;
  const path = String(d.path ?? 'training');
  const pageUrl = `${base}${path}`;
  const folio = str(d.folio) ?? 'TRN';
  const title = str(d.title) ?? 'Entrenamiento';
  const label = `${folio} · ${title}`;
  const discordUrl = str(d.discord_url);
  const channel = str(d.discord_channel);
  const start = new Date(String(d.starts_at));
  const when = Number.isNaN(start.getTime()) ? '' : ` · ${new Intl.DateTimeFormat('es-MX', { timeZone: 'UTC', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(start)} UTC`;
  const discordButton = discordUrl ? [{ label: channel ? `Entrar a Discord (${channel})` : 'Entrar a Discord', href: discordUrl, color: DISCORD }] : [];
  const calendarButton = { label: 'Agregar a Google Calendar', href: googleCalendarUrl(d, pageUrl), color: GCAL };
  const invite = (cancel: boolean): Attachment[] => [
    { filename: `${folio}.ics`, content: trainingIcs(d, pageUrl, cancel), contentType: `text/calendar; charset=utf-8; method=${cancel ? 'CANCEL' : 'PUBLISH'}` },
  ];
  const quote = str(d.comment) ? { by: str(d.by), text: str(d.comment) } : undefined;
  const rows = trainingRows(d, job.time_zone);
  const common = { rows, path, airline: d.airline, why: WHY_REQUEST };
  const discordHint = discordUrl
    ? 'Conéctate al canal de Discord unos minutos antes de la hora de inicio.'
    : channel
      ? `La sesión es en Discord, canal ${channel}.`
      : null;

  if (job.kind === 'training_reminder') {
    return {
      ...common,
      subject: `Recordatorio: ${label} · ${startLabel(d.starts_at, job.time_zone)}`,
      heading: 'Tu entrenamiento empieza en unas horas',
      tone: 'info',
      intro: [`Empieza ${startSentence(d.starts_at, job.time_zone)}.`, ...(discordHint ? [discordHint] : [])],
      buttons: discordButton,
      cta: 'Ver el entrenamiento',
    };
  }

  if (job.kind === 'training_cancelled') {
    const wasConfirmed = str(d.current_status) === 'approved';
    return {
      ...common,
      subject: `Entrenamiento cancelado: ${label}`,
      heading: 'Se canceló un entrenamiento en el que estás inscrito',
      tone: 'danger',
      intro: ['El entrenamiento ya no se realizará en este horario. Si se reprograma, tendrás que inscribirte de nuevo.'],
      quote: str(d.cancel_reason) ? { by: 'Motivo', text: str(d.cancel_reason) } : undefined,
      cta: 'Ver entrenamientos',
      path: 'training',
      note: wasConfirmed ? `Adjuntamos ${folio}.ics: ábrelo para quitarlo de tu calendario.` : undefined,
      attachments: wasConfirmed ? invite(true) : undefined,
    };
  }

  if (job.kind === 'training_rescheduled') {
    const confirmed = (job.status ?? str(d.current_status)) === 'approved';
    return {
      ...common,
      subject: `Cambio de horario: ${label}${when}`,
      heading: 'Cambió el horario del entrenamiento',
      tone: 'warn',
      intro: [
        `El entrenamiento ahora es el ${formatRange(d.starts_at, d.ends_at, job.time_zone) ?? 'nuevo horario que ves abajo'}.`,
        confirmed
          ? 'Tu lugar sigue confirmado. Adjuntamos la invitación actualizada para tu calendario.'
          : 'Tu inscripción sigue pendiente de confirmación.',
        ...(confirmed && discordHint ? [discordHint] : []),
      ],
      buttons: confirmed ? [...discordButton, calendarButton] : [],
      cta: 'Ver el entrenamiento',
      note: confirmed ? `Adjuntamos ${folio}.ics: ábrelo para actualizarlo en Outlook, Apple Calendar o Google Calendar.` : undefined,
      attachments: confirmed ? invite(false) : undefined,
    };
  }

  // training_registration
  const status = job.status ?? str(d.current_status);
  if (status === 'approved') {
    return {
      ...common,
      subject: `Confirmado: ${label}${when}`,
      heading: 'Tu lugar en el entrenamiento está confirmado',
      tone: 'ok',
      intro: [
        `Te esperamos el ${formatRange(d.starts_at, d.ends_at, job.time_zone) ?? 'día y hora que ves abajo'}.`,
        ...(discordHint ? [discordHint] : []),
      ],
      quote,
      buttons: [...discordButton, calendarButton],
      cta: 'Ver el entrenamiento',
      note: `Adjuntamos ${folio}.ics con la invitación: ábrelo para agregarlo a Outlook, Apple Calendar o Google Calendar. Si cambia el horario te mandaremos otra.`,
      attachments: invite(false),
    };
  }
  if (status === 'rejected') {
    return {
      ...common,
      subject: `Inscripción no aprobada: ${label}`,
      heading: 'Tu inscripción al entrenamiento no fue aprobada',
      tone: 'danger',
      intro: ['Quien imparte el entrenamiento no aprobó tu inscripción esta vez. Revisa los próximos entrenamientos en Training.'],
      quote,
      cta: 'Ver otros entrenamientos',
      path: 'training',
    };
  }
  return {
    ...common,
    subject: `Inscripción recibida: ${label}`,
    heading: 'Tu inscripción al entrenamiento está pendiente',
    tone: 'warn',
    intro: [
      'Recibimos tu inscripción. El instructor o quien organiza la confirmará y te avisaremos por correo.',
      'Cuando quede confirmada te mandaremos la invitación para tu calendario y el acceso a Discord.',
    ],
    quote: str(d.notes) ? { by: 'Tu nota', text: str(d.notes) } : undefined,
    cta: 'Ver el entrenamiento',
  };
}

/** «19:00 hora local» (o «01:00 UTC» si no hay zona). */
function startLabel(value: unknown, zone: string | null): string {
  const d = new Date(String(value));
  if (Number.isNaN(d.getTime())) return '';
  const z = validZone(zone);
  return z ? `${hm(d, z)} hora local` : `${hm(d, 'UTC')} UTC`;
}

/** «hoy a las 19:00 hora local (01:00 UTC)», o «mañana…» / «el jueves 3 de diciembre…». */
function startSentence(value: unknown, zone: string | null, now: Date = new Date()): string {
  const d = new Date(String(value));
  if (Number.isNaN(d.getTime())) return 'pronto';
  const z = validZone(zone) ?? 'UTC';
  const today = ymd(now, z);
  const tomorrow = ymd(new Date(now.getTime() + 86_400_000), z);
  const day = ymd(d, z) === today ? 'hoy' : ymd(d, z) === tomorrow ? 'mañana' : `el ${dayLabel(d, z, false)}`;
  return z === 'UTC' ? `${day} a las ${hm(d, 'UTC')} UTC` : `${day} a las ${hm(d, z)} hora local (${hm(d, 'UTC')} UTC)`;
}

const WHY_INSTRUCTOR = 'Recibes este correo porque impartes u organizas este entrenamiento en LAM Virtual ACARS.';

function pilotCode(v: unknown): string | null {
  const n = num(v);
  return n === null ? null : `LAM${String(Math.round(n)).padStart(4, '0')}`;
}

function instructorContent(job: EmailJob): Content {
  const d = job.data;
  const folio = str(d.folio) ?? 'TRN';
  const label = `${folio} · ${str(d.title) ?? 'Entrenamiento'}`;
  const approved = num(d.approved_count) ?? 0;
  const pending = num(d.pending_count) ?? 0;
  const capacity = num(d.capacity);
  const seats = capacity ? `${approved} de ${capacity}` : String(approved);
  const discordUrl = str(d.discord_url);
  const channel = str(d.discord_channel);
  const basics: Row[] = [
    ['Entrenamiento', label],
    ['Fecha y hora', formatRange(d.starts_at, d.ends_at, job.time_zone)],
    ['Canal de Discord', channel],
  ];
  const common = { path: String(d.path ?? 'training'), airline: d.airline, why: WHY_INSTRUCTOR };

  if (job.status === 'reminder') {
    const names = Array.isArray(d.participants) ? (d.participants as unknown[]).map((n) => str(n)).filter(Boolean).join(', ') : '';
    return {
      ...common,
      subject: `Recordatorio: impartes ${label} · ${startLabel(d.starts_at, job.time_zone)}`,
      heading: 'Tu entrenamiento empieza en unas horas',
      tone: 'info',
      intro: [
        `Empieza ${startSentence(d.starts_at, job.time_zone)}. ${approved === 1 ? 'Hay 1 piloto confirmado.' : `Hay ${approved} pilotos confirmados.`}`,
        ...(pending > 0 ? [pending === 1 ? 'Queda 1 inscripción sin revisar.' : `Quedan ${pending} inscripciones sin revisar.`] : []),
      ],
      rows: [...basics, ['Confirmados', names || null], ['Cupo', capacity ? seats : null], ['Sin revisar', pending ? String(pending) : null]],
      buttons: discordUrl ? [{ label: channel ? `Entrar a Discord (${channel})` : 'Entrar a Discord', href: discordUrl, color: DISCORD }] : [],
      cta: 'Abrir el entrenamiento',
      note: 'Al terminar, marca en el entrenamiento quién completó y quién no asistió: completar aparece en el perfil del piloto.',
    };
  }

  const pilot = str(d.pilot) ?? 'Un piloto';
  const code = pilotCode(d.pilot_number);
  return {
    ...common,
    subject: `Inscripción por confirmar: ${label}`,
    heading: `${pilot} se inscribió a tu entrenamiento`,
    tone: 'warn',
    intro: ['Confírmala o recházala desde el entrenamiento. Al confirmarla le llega su invitación para el calendario con el acceso a Discord.'],
    quote: str(d.notes) ? { by: `Nota de ${pilot}`, text: str(d.notes) } : undefined,
    rows: [
      ['Piloto', code ? `${pilot} (${code})` : pilot],
      ...basics,
      ['Confirmados', seats],
      ['Sin revisar', String(pending)],
    ],
    cta: 'Revisar inscripciones',
  };
}

function testEmail(): Content {
  return {
    subject: 'Correo de prueba de LAM Virtual ACARS',
    heading: 'El envío de avisos funciona',
    tone: 'ok',
    intro: ['Si lees esto, los avisos por correo están bien configurados: los pilotos recibirán sus PIREP, solicitudes y respuestas del staff.'],
    cta: 'Abrir Settings',
    path: 'settings',
    why: 'Recibes este correo porque lo pediste desde Settings.',
  };
}

export function renderEmail(job: EmailJob, siteUrl: string): RenderedEmail {
  let content: Content;
  switch (job.kind) {
    case 'pirep_filed':
      content = pirepFiled(job);
      break;
    case 'pirep_reviewed':
      content = pirepReviewed(job);
      break;
    case 'pirep_comment':
      content = pirepComment(job);
      break;
    case 'membership':
      content = membership(job);
      break;
    case 'tour_enrollment':
      content = tourEnrollment(job);
      break;
    case 'event_registration':
      content = eventRegistration(job);
      break;
    case 'event_cancelled':
      content = eventCancelled(job);
      break;
    case 'support_ticket':
      content = supportTicket(job);
      break;
    case 'aircraft_request':
      content = aircraftRequest(job);
      break;
    case 'training_registration':
    case 'training_rescheduled':
    case 'training_cancelled':
    case 'training_reminder':
      content = trainingContent(job, siteUrl);
      break;
    case 'training_instructor':
      content = instructorContent(job);
      break;
    case 'test':
      content = testEmail();
      break;
    default:
      throw new Error(`Tipo de aviso desconocido: ${job.kind}`);
  }
  return layout(content, job, siteUrl);
}
