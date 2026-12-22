import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const storePath = resolve(process.env.LICENSE_STORE_PATH || resolve(root, 'licenses.json'));
const port = Number(process.env.PORT || 8787);
const adminKey = process.env.LICENSE_ADMIN_KEY;
const corsOrigin = process.env.CORS_ORIGIN || '*';
const attempts = new Map();

async function readStore() {
  try { return JSON.parse(await readFile(storePath, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return { codes: {}, licenses: {} }; throw error; }
}
async function writeStore(store) {
  await mkdir(dirname(storePath), { recursive: true });
  const temp = `${storePath}.${process.pid}.tmp`;
  await writeFile(temp, JSON.stringify(store, null, 2), { mode: 0o600 });
  await rename(temp, storePath);
}
function send(res, status, data) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': corsOrigin,
    'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'content-type, x-admin-key', 'cache-control': 'no-store' });
  res.end(JSON.stringify(data));
}
async function body(req) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 8192) throw new Error('Request too large');
  }
  return JSON.parse(raw || '{}');
}
function rateAllowed(req) {
  const ip = req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const recent = (attempts.get(ip) || []).filter((time) => now - time < 60_000);
  if (recent.length >= 12) { attempts.set(ip, recent); return false; }
  recent.push(now); attempts.set(ip, recent); return true;
}
function hash(value) { return createHash('sha256').update(value).digest('hex'); }
function makeCode() { return randomBytes(16).toString('hex').toUpperCase(); }

const server = createServer(async (req, res) => {
  if (req.method === 'OPTIONS') { send(res, 204, {}); return; }
  if (req.method !== 'POST') { send(res, 404, { error: 'Not found' }); return; }
  let input;
  try { input = await body(req); } catch { send(res, 400, { error: 'Invalid request body' }); return; }

  try {
    if (req.url === '/v1/admin/codes') {
      if (!adminKey || req.headers['x-admin-key'] !== adminKey) { send(res, 401, { error: 'Unauthorized' }); return; }
      const kind = input.kind === 'paid' ? 'paid' : 'trial';
      const days = Number(input.days ?? (kind === 'trial' ? 7 : 365));
      if (!Number.isInteger(days) || days < 1 || days > (kind === 'trial' ? 14 : 3650)) { send(res, 400, { error: 'Invalid license duration' }); return; }
      const code = makeCode();
      const store = await readStore();
      store.codes[hash(code)] = { days, kind, createdAt: new Date().toISOString(), claimedBy: null };
      await writeStore(store);
      send(res, 201, { code, days, kind }); return;
    }

    if (!rateAllowed(req)) { send(res, 429, { error: 'Too many attempts. Try again later.' }); return; }
    if (req.url === '/v1/activate') {
      const code = String(input.code || '').trim().toUpperCase();
      const installId = String(input.installId || '');
      if (!/^[A-F0-9]{32}$/.test(code) || !/^[0-9a-f-]{36}$/i.test(installId)) { send(res, 400, { error: 'Invalid activation code' }); return; }
      const store = await readStore();
      const record = store.codes[hash(code)];
      if (!record) { send(res, 403, { error: 'Invalid activation code' }); return; }
      if (record.claimedBy) {
        const previous = store.licenses[record.claimedBy];
        if (!previous || previous.installId !== installId) { send(res, 409, { error: 'This code was already used' }); return; }
        send(res, 200, { licenseId: previous.id, kind: previous.kind, expiresAt: previous.expiresAt, serverTime: new Date().toISOString() }); return;
      }
      const now = new Date();
      const license = { id: randomUUID(), installId, kind: record.kind, startedAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + record.days * 86_400_000).toISOString() };
      store.licenses[license.id] = license;
      record.claimedBy = license.id;
      await writeStore(store);
      send(res, 200, { licenseId: license.id, kind: license.kind, expiresAt: license.expiresAt, serverTime: now.toISOString() }); return;
    }
    if (req.url === '/v1/check') {
      const licenseId = String(input.licenseId || '');
      const installId = String(input.installId || '');
      const license = (await readStore()).licenses[licenseId];
      if (!license || license.installId !== installId) { send(res, 200, { active: false, serverTime: new Date().toISOString() }); return; }
      send(res, 200, { active: Date.now() < Date.parse(license.expiresAt), licenseId, kind: license.kind,
        expiresAt: license.expiresAt, serverTime: new Date().toISOString() }); return;
    }
    send(res, 404, { error: 'Not found' });
  } catch (error) {
    console.error('[license-server]', error);
    send(res, 500, { error: 'License service error' });
  }
});

server.listen(port, () => console.log(`MEDISOL license server listening on :${port}`));
