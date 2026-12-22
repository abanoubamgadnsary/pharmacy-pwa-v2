const LICENSE_KEY = 'medisol_license_v1';
const INSTALL_KEY = 'medisol_install_id';
const OFFLINE_GRACE_MS = 48 * 60 * 60 * 1000;
// In production, the Cloudflare Pages Functions share the app's origin.
// An explicit URL remains available for local or separate API deployments.
const API_URL = ((import.meta.env.VITE_LICENSE_API_URL as string | undefined) || '').replace(/\/$/, '');

export type LicenseCache = {
  licenseId: string;
  kind: 'trial' | 'paid';
  expiresAt: string;
  lastServerTime: string;
  lastCheckAt: number;
};
export type LicenseResult = { status: 'active' | 'unlicensed' | 'expired' | 'offline' | 'unavailable'; license?: LicenseCache };

function installId(): string {
  let id = localStorage.getItem(INSTALL_KEY);
  if (!id) { id = crypto.randomUUID(); localStorage.setItem(INSTALL_KEY, id); }
  return id;
}
function readLicense(): LicenseCache | null {
  try {
    const item = JSON.parse(localStorage.getItem(LICENSE_KEY) || 'null') as LicenseCache | null;
    return item && typeof item.licenseId === 'string' && typeof item.expiresAt === 'string' ? item : null;
  } catch { return null; }
}
function saveLicense(license: Omit<LicenseCache, 'lastCheckAt'> & { lastCheckAt?: number }): LicenseCache {
  const value: LicenseCache = { ...license, lastCheckAt: license.lastCheckAt ?? Date.now() };
  localStorage.setItem(LICENSE_KEY, JSON.stringify(value));
  return value;
}
async function post(path: string, payload: unknown) {
  const response = await fetch(`${API_URL}${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
    signal: AbortSignal.timeout(8000),
  });
  const result = await response.json() as Record<string, unknown>;
  if (!response.ok) throw Object.assign(new Error(String(result.error || 'License request failed')), { status: response.status });
  return result;
}

export async function checkLicense(): Promise<LicenseResult> {
  const current = readLicense();
  if (!API_URL) return import.meta.env.DEV ? { status: 'active' } : { status: 'unavailable' };
  if (!current) return { status: 'unlicensed' };
  try {
    const result = await post('/v1/check', { licenseId: current.licenseId, installId: installId() });
    if (result.active !== true) return { status: 'expired', license: current };
    const refreshed = saveLicense({ ...current, kind: result.kind === 'paid' ? 'paid' : current.kind,
      expiresAt: String(result.expiresAt), lastServerTime: String(result.serverTime) });
    return { status: 'active', license: refreshed };
  } catch {
    const now = Date.now();
    const lastServer = Date.parse(current.lastServerTime);
    const expiry = Date.parse(current.expiresAt);
    const clockMovedBack = Number.isFinite(current.lastCheckAt) && now < current.lastCheckAt - 5 * 60_000;
    const offlineLimit = Math.min(expiry + OFFLINE_GRACE_MS, lastServer + OFFLINE_GRACE_MS);
    if (!clockMovedBack && Number.isFinite(lastServer) && now <= offlineLimit) return { status: 'offline', license: current };
    return { status: 'unavailable', license: current };
  }
}

export async function activateLicense(code: string): Promise<LicenseCache> {
  const result = await post('/v1/activate', { code: code.trim().toUpperCase(), installId: installId() });
  const license = saveLicense({ licenseId: String(result.licenseId), kind: result.kind === 'paid' ? 'paid' : 'trial',
    expiresAt: String(result.expiresAt), lastServerTime: String(result.serverTime) });
  return license;
}
