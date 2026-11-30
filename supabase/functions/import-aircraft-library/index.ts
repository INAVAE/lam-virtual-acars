// Importa la base de tipos de aeronave de SimBrief (inputs.airframes.json) a
// aircraft_type_library, para buscarlos y agregarlos al catálogo de LAM.
//
// - Solo un superadministrador puede ejecutarla.
// - Usa el token de quien llama: las políticas RLS de aircraft_type_library
//   deciden qué se puede escribir. No usa la clave secreta del proyecto.
// - Solo guarda datos del tipo (nombre, motores, pasajeros, pesos, velocidad,
//   techo y estela). No guarda los perfiles personales de los usuarios de SimBrief.

import { createClient } from 'npm:@supabase/supabase-js@2.57.4';
import { toLibraryRow, type LibraryRow, type SimbriefAircraft } from './map.ts';

const SOURCE_URL = 'https://www.simbrief.com/api/inputs.airframes.json';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function publishableKey(): string {
  try {
    const keys = JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') ?? '{}') as Record<string, string>;
    if (keys.default) return keys.default;
  } catch {
    // Formato anterior de claves.
  }
  return Deno.env.get('SUPABASE_ANON_KEY') ?? '';
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Usa POST' }, 405);

  const authorization = req.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ')) return json({ error: 'Inicia sesión para actualizar la base de SimBrief' }, 401);

  const supabase = createClient(Deno.env.get('SUPABASE_URL') ?? '', publishableKey(), {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userData, error: userError } = await supabase.auth.getUser(authorization.slice('Bearer '.length));
  if (userError || !userData.user) return json({ error: 'La sesión no es válida' }, 401);

  const { data: superadmin, error: roleError } = await supabase
    .from('organization_members')
    .select('role')
    .eq('user_id', userData.user.id)
    .eq('role', 'superadmin')
    .maybeSingle();
  if (roleError) return json({ error: roleError.message }, 500);
  if (!superadmin) return json({ error: 'Solo un superadministrador actualiza la base de SimBrief' }, 403);

  const response = await fetch(SOURCE_URL, { headers: { 'User-Agent': 'LAM Virtual ACARS (catálogo de tipos)' } });
  if (!response.ok) return json({ error: `SimBrief respondió ${response.status}` }, 502);
  let source: Record<string, SimbriefAircraft>;
  try {
    source = (await response.json()) as Record<string, SimbriefAircraft>;
  } catch {
    return json({ error: 'SimBrief devolvió un formato que no se reconoce' }, 502);
  }

  const now = new Date().toISOString();
  // Una fila por id: un mismo lote no puede actualizar dos veces la misma fila.
  const byId = new Map<string, LibraryRow & { imported_at: string }>();
  const skipped: string[] = [];
  for (const [key, aircraft] of Object.entries(source)) {
    const row = toLibraryRow(key, aircraft);
    if (row) byId.set(row.id, { ...row, imported_at: now });
    else skipped.push(key);
  }
  const rows = [...byId.values()];
  if (rows.length === 0) return json({ error: 'SimBrief no devolvió tipos de aeronave' }, 502);

  const { error, count } = await supabase.from('aircraft_type_library').upsert(rows, { onConflict: 'id', count: 'exact' });
  if (error) return json({ error: error.message }, 500);

  // Los tipos que SimBrief ya no publica salen de la base (el catálogo de LAM no se toca).
  const { error: cleanError, count: removed } = await supabase
    .from('aircraft_type_library')
    .delete({ count: 'exact' })
    .lt('imported_at', now);
  if (cleanError) return json({ error: cleanError.message }, 500);

  return json({ source: SOURCE_URL, sourceRows: Object.keys(source).length, written: count ?? rows.length, removed: removed ?? 0, skipped });
});
