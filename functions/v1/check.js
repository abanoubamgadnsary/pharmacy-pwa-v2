import { json, validInstallId } from '../_shared/license.js';

export async function onRequestPost({ request, env }) {
  let input;
  try { input = await request.json(); } catch { return json({ error: 'Invalid request body' }, 400); }
  const licenseId = String(input.licenseId || '');
  const installId = String(input.installId || '');
  if (!licenseId || !validInstallId(installId)) return json({ active: false, serverTime: new Date().toISOString() });
  const license = await env.LICENSE_DB.prepare(
    'SELECT id, kind, expires_at FROM licenses WHERE id = ? AND install_id = ?'
  ).bind(licenseId, installId).first();
  const serverTime = new Date().toISOString();
  if (!license) return json({ active: false, serverTime });
  return json({ active: Date.now() < Date.parse(license.expires_at), licenseId: license.id,
    kind: license.kind, expiresAt: license.expires_at, serverTime });
}
