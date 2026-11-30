// Manda los avisos por correo que dejan los disparadores en private.email_outbox.
//
// - pg_cron la llama cada minuto mientras haya pendientes (sin cuerpo ni sesión:
//   no recibe datos de quien llama, solo procesa la cola).
// - Toma lotes con claim_email_batch (clave secreta), arma cada correo con
//   templates.ts y lo manda por SMTP; finish_email lo marca enviado o deja el
//   error para reintentar.
// - SMTP: secretos SMTP_USER y SMTP_PASS (en Gmail, una contraseña de
//   aplicación). Opcionales: SMTP_HOST (smtp.gmail.com), SMTP_PORT (465; los
//   puertos 25 y 587 están bloqueados en Edge Functions) y SMTP_FROM.
// - Si el servidor de correo rechaza la conexión o las credenciales, los avisos
//   vuelven a la cola sin gastar intentos y se deja de procesar hasta el
//   siguiente minuto.

import { createClient } from 'npm:@supabase/supabase-js@2.57.4';
import nodemailer from 'npm:nodemailer@6.9.16';
import { renderEmail, type EmailJob } from './templates.ts';

const SITE_URL = Deno.env.get('LAM_SITE_URL') ?? 'https://inavae.github.io/lam-virtual-acars/';
const BATCH = 20;
const TIME_BUDGET_MS = 90_000;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function key(name: 'SUPABASE_SECRET_KEYS', fallback: string): string {
  try {
    const keys = JSON.parse(Deno.env.get(name) ?? '{}') as Record<string, string>;
    if (keys.default) return keys.default;
  } catch {
    // Formato anterior de claves.
  }
  return Deno.env.get(fallback) ?? '';
}

/** Errores de configuración o de conexión: no son culpa del correo en sí. */
function isTransient(error: unknown): boolean {
  const e = error as { code?: string; responseCode?: number };
  if (e?.code && ['EAUTH', 'ECONNECTION', 'ESOCKET', 'ETIMEDOUT', 'EDNS', 'ECONNREFUSED', 'ECONNRESET'].includes(e.code)) return true;
  return typeof e?.responseCode === 'number' && (e.responseCode === 421 || e.responseCode === 454 || e.responseCode === 535 || e.responseCode >= 450 && e.responseCode < 460);
}

function describe(error: unknown): string {
  const e = error as { code?: string; responseCode?: number; message?: string };
  const prefix = [e?.code, e?.responseCode].filter(Boolean).join(' ');
  return `${prefix ? `${prefix}: ` : ''}${e?.message ?? String(error)}`.slice(0, 500);
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Usa POST' }, 405);

  // Limpia lo que suele colarse al pegar los secretos: espacios, saltos de línea y comillas.
  const clean = (v: string | undefined) => (v ?? '').trim().replace(/^["']|["']$/g, '').trim();
  const host = clean(Deno.env.get('SMTP_HOST')) || 'smtp.gmail.com';
  const user = clean(Deno.env.get('SMTP_USER'));
  // Google muestra la contraseña de aplicación en grupos ("abcd efgh ijkl mnop"); la real no lleva espacios.
  const rawPass = clean(Deno.env.get('SMTP_PASS'));
  const pass = /gmail\.com$|googlemail\.com$/i.test(host) ? rawPass.replace(/\s+/g, '') : rawPass;
  if (!user || !pass) return json({ ok: false, code: 'smtp_not_configured', error: 'Faltan los secretos SMTP_USER y SMTP_PASS' }, 503);
  const port = Number(clean(Deno.env.get('SMTP_PORT')) || '465');
  const from = clean(Deno.env.get('SMTP_FROM')) || `LAM Virtual ACARS <${user}>`;

  const admin = createClient(Deno.env.get('SUPABASE_URL') ?? '', key('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const transporter = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: { user, pass },
    pool: true,
    maxConnections: 1,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });

  const started = Date.now();
  let sent = 0;
  let failed = 0;
  let stopped: string | null = null;

  try {
    while (!stopped && Date.now() - started < TIME_BUDGET_MS) {
      const { data, error } = await admin.rpc('claim_email_batch', { p_limit: BATCH });
      if (error) return json({ ok: false, code: 'db', error: error.message, sent, failed }, 500);
      const jobs = (data ?? []) as EmailJob[];
      if (jobs.length === 0) break;

      for (const job of jobs) {
        if (stopped) {
          await admin.rpc('finish_email', { p_id: job.id, p_ok: false, p_error: stopped, p_transient: true });
          continue;
        }
        try {
          const email = renderEmail(job, SITE_URL);
          await transporter.sendMail({
            from,
            to: job.name ? { name: job.name, address: job.to } : job.to,
            subject: email.subject,
            text: email.text,
            html: email.html,
            headers: { 'X-LAM-Notice': job.kind },
            ...(email.attachments ? { attachments: email.attachments } : {}),
          });
          await admin.rpc('finish_email', { p_id: job.id, p_ok: true });
          sent++;
        } catch (err) {
          const transient = isTransient(err);
          const message = describe(err);
          await admin.rpc('finish_email', { p_id: job.id, p_ok: false, p_error: message, p_transient: transient });
          failed++;
          if (transient) stopped = message;
        }
      }
      if (jobs.length < BATCH) break;
    }
  } finally {
    transporter.close();
  }

  return json({ ok: !stopped, sent, failed, ...(stopped ? { error: stopped } : {}) }, stopped ? 502 : 200);
});
