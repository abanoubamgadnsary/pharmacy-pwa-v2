/**
 * PIN hashing.
 *
 * New hashes use PBKDF2-SHA256 with a random salt: "pbkdf2$<iterations>$<salt>$<hash>".
 * Hashes created by older versions (a bare SHA-256 hex string) still verify, and are
 * upgraded to PBKDF2 automatically the next time that user signs in.
 *
 * A 4-6 digit PIN only has 10^4-10^6 possibilities, so hashing slows an attacker down
 * but cannot make a PIN strong; the sign-in lockout (loginThrottle) covers the UI.
 */
const ITERATIONS = 150_000;
const PREFIX = 'pbkdf2';

const enc = (s: string) => new TextEncoder().encode(s);
const toHex = (bytes: Uint8Array) =>
  Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (hex: string) =>
  new Uint8Array((hex.match(/.{2}/g) ?? []).map((h) => parseInt(h, 16)));

async function pbkdf2(userId: string, pin: string, salt: Uint8Array, iterations: number) {
  const key = await crypto.subtle.importKey('raw', enc(`${userId}:${pin}`), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations },
    key,
    256,
  );
  return toHex(new Uint8Array(bits));
}

async function legacySha256(userId: string, pin: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', enc(`${userId}:${pin}`));
  return toHex(new Uint8Array(hash));
}

export async function hashPin(userId: string, pin: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `${PREFIX}$${ITERATIONS}$${toHex(salt)}$${await pbkdf2(userId, pin, salt, ITERATIONS)}`;
}

/** True for hashes written by older versions; callers should re-hash after a successful check. */
export const isLegacyPinHash = (pinHash: string) => !pinHash.startsWith(`${PREFIX}$`);

export async function verifyPin(
  userId: string,
  pin: string,
  pinHash: string,
): Promise<boolean> {
  let computed: string;
  let expected: string;
  if (isLegacyPinHash(pinHash)) {
    computed = await legacySha256(userId, pin);
    expected = pinHash;
  } else {
    const [, iterations, salt, hash] = pinHash.split('$');
    const n = Number(iterations);
    if (!Number.isInteger(n) || n < 1 || !salt || !hash) return false;
    computed = await pbkdf2(userId, pin, fromHex(salt), n);
    expected = hash;
  }
  if (computed.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < computed.length; i += 1) diff |= computed.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}
