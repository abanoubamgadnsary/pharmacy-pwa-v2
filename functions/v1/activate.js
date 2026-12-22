import { hash, json, validInstallId } from '../_shared/license.js';

export async function onRequestPost({ request, env }) {
  let input;
  try { input = await request.json(); } catch { return json({ error: 'Invalid request body' }, 400); }
  const code = String(input.code || '').trim().toUpperCase();
  const installId = String(input.installId || '');
  if (!/^[A-F0-9]{32}$/.test(code) || !validInstallId(installId)) {
    return json({ error: 'Invalid activation code' }, 400);
  }

  const codeHash = await hash(code);
  const record = await env.LICENSE_DB.prepare(
    'SELECT kind, days, claimed_install_id, claimed_license_id FROM activation_codes WHERE code_hash = ?'
  ).bind(codeHash).first();
  if (!record) return json({ error: 'Invalid activation code' }, 403);
  if (record.claimed_license_id) {
    if (record.claimed_install_id !== installId) return json({ error: 'This code was already used' }, 409);
    const existing = await env.LICENSE_DB.prepare(
      'SELECT id, kind, expires_at FROM licenses WHERE id = ? AND install_id = ?'
    ).bind(record.claimed_license_id, installId).first();
    if (!existing) return json({ error: 'License record unavailable' }, 500);
    return json({ licenseId: existing.id, kind: existing.kind, expiresAt: existing.expires_at, serverTime: new Date().toISOString() });
  }

  const licenseId = crypto.randomUUID();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + Number(record.days) * 86_400_000).toISOString();
  const results = await env.LICENSE_DB.batch([
    env.LICENSE_DB.prepare(
      'UPDATE activation_codes SET claimed_install_id = ?, claimed_license_id = ? WHERE code_hash = ? AND claimed_license_id IS NULL'
    ).bind(installId, licenseId, codeHash),
    env.LICENSE_DB.prepare(
      'INSERT INTO licenses (id, install_id, kind, started_at, expires_at) SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM activation_codes WHERE code_hash = ? AND claimed_install_id = ? AND claimed_license_id = ?)'
    ).bind(licenseId, installId, record.kind, now.toISOString(), expiresAt, codeHash, installId, licenseId),
  ]);
  if ((results[0]?.meta?.changes || 0) !== 1) return json({ error: 'This code was already used' }, 409);
  return json({ licenseId, kind: record.kind, expiresAt, serverTime: now.toISOString() });
}
