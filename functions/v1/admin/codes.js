import { hash, json } from '../../_shared/license.js';

export async function onRequestPost({ request, env }) {
  if (!env.LICENSE_ADMIN_KEY || request.headers.get('x-admin-key') !== env.LICENSE_ADMIN_KEY) {
    return json({ error: 'Unauthorized' }, 401);
  }
  let input;
  try { input = await request.json(); } catch { return json({ error: 'Invalid request body' }, 400); }
  const kind = input.kind === 'paid' ? 'paid' : 'trial';
  const days = Number(input.days ?? (kind === 'trial' ? 7 : 365));
  if (!Number.isInteger(days) || days < 1 || days > (kind === 'trial' ? 14 : 3650)) {
    return json({ error: 'Invalid license duration' }, 400);
  }
  const code = [...crypto.getRandomValues(new Uint8Array(16))]
    .map((byte) => byte.toString(16).padStart(2, '0')).join('').toUpperCase();
  await env.LICENSE_DB.prepare(
    'INSERT INTO activation_codes (code_hash, kind, days, created_at) VALUES (?, ?, ?, ?)'
  ).bind(await hash(code), kind, days, new Date().toISOString()).run();
  return json({ code, kind, days }, 201);
}
