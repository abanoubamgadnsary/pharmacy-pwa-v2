import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db';
import { authenticateUser, checkRecoveryKey, createRecoveryKey, createUser } from '../services/userService';
import { hashPin, isLegacyPinHash, verifyPin } from './pin';
import {
  BASE_LOCK_MS, FREE_ATTEMPTS, MAX_LOCK_MS, clearFailures, getLockRemainingMs, recordFailure,
  type ThrottleStore,
} from './loginThrottle';
import { BACKUP_REMINDER_DAYS, daysSinceBackup, markBackupDone, shouldRemindBackup } from './backupReminder';

const memStore = (): ThrottleStore & { data: Record<string, string> } => {
  const data: Record<string, string> = {};
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => { data[k] = v; } };
};

describe('PIN hashing', () => {
  it('creates salted PBKDF2 hashes that verify', async () => {
    const a = await hashPin('u1', '1234');
    const b = await hashPin('u1', '1234');
    expect(a.startsWith('pbkdf2$')).toBe(true);
    expect(a).not.toBe(b); // random salt
    expect(await verifyPin('u1', '1234', a)).toBe(true);
    expect(await verifyPin('u1', '1235', a)).toBe(false);
    expect(await verifyPin('u2', '1234', a)).toBe(false);
  });

  it('still verifies hashes written by older versions', async () => {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('u1:4321'));
    const legacy = Array.from(new Uint8Array(digest)).map((x) => x.toString(16).padStart(2, '0')).join('');
    expect(isLegacyPinHash(legacy)).toBe(true);
    expect(await verifyPin('u1', '4321', legacy)).toBe(true);
    expect(await verifyPin('u1', '0000', legacy)).toBe(false);
  });

  it('rejects malformed hashes instead of throwing', async () => {
    expect(await verifyPin('u1', '1234', 'pbkdf2$abc')).toBe(false);
  });
});

describe('login lockout', () => {
  it('allows a few mistakes, then locks with growing delays, and unlocks with time', () => {
    const store = memStore();
    const t0 = 1_000_000;
    for (let i = 1; i < FREE_ATTEMPTS; i += 1) expect(recordFailure('u', t0, store)).toBe(0);
    expect(getLockRemainingMs('u', t0, store)).toBe(0);

    expect(recordFailure('u', t0, store)).toBe(BASE_LOCK_MS); // 5th failure
    expect(getLockRemainingMs('u', t0 + 1000, store)).toBe(BASE_LOCK_MS - 1000);
    expect(getLockRemainingMs('u', t0 + BASE_LOCK_MS, store)).toBe(0);

    expect(recordFailure('u', t0 + BASE_LOCK_MS, store)).toBe(BASE_LOCK_MS * 2);
    for (let i = 0; i < 20; i += 1) recordFailure('u', t0 + BASE_LOCK_MS, store);
    expect(recordFailure('u', t0 + BASE_LOCK_MS, store)).toBe(MAX_LOCK_MS); // capped
  });

  it('is tracked per user and cleared on success', () => {
    const store = memStore();
    for (let i = 0; i < FREE_ATTEMPTS; i += 1) recordFailure('a', 0, store);
    expect(getLockRemainingMs('a', 0, store)).toBeGreaterThan(0);
    expect(getLockRemainingMs('b', 0, store)).toBe(0);
    clearFailures('a', store);
    expect(getLockRemainingMs('a', 0, store)).toBe(0);
  });

  it('survives corrupted storage', () => {
    const store = memStore();
    store.data['login_throttle_v1'] = '{not json';
    expect(getLockRemainingMs('a', 0, store)).toBe(0);
    expect(recordFailure('a', 0, store)).toBe(0);
  });
});

describe('authenticateUser', () => {
  beforeEach(async () => {
    await db.users.clear();
    await db.settings.clear();
    for (const id of ['legacy', 'recovery']) clearFailures(id);
  });

  it('locks after repeated wrong PINs, even for the right PIN, and checks do not leak', async () => {
    const user = await createUser('Sara', 'cashier', '1234');
    for (let i = 0; i < FREE_ATTEMPTS; i += 1) expect(await authenticateUser(user.id, '9999')).toBeNull();
    expect(await authenticateUser(user.id, '1234')).toBeNull(); // locked
    clearFailures(user.id);
    expect((await authenticateUser(user.id, '1234'))?.name).toBe('Sara');
  });

  it('upgrades a legacy SHA-256 hash to PBKDF2 on a successful sign-in', async () => {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('legacy:1234'));
    const legacy = Array.from(new Uint8Array(digest)).map((x) => x.toString(16).padStart(2, '0')).join('');
    await db.users.add({ id: 'legacy', name: 'Old', role: 'manager', pinHash: legacy, active: true, createdAt: new Date() });

    expect(await authenticateUser('legacy', '1234')).not.toBeNull();
    const stored = await db.users.get('legacy');
    expect(isLegacyPinHash(stored!.pinHash)).toBe(false);
    expect(await authenticateUser('legacy', '1234')).not.toBeNull(); // still works after upgrade
  });

  it('throttles recovery-key guessing too', async () => {
    const key = await createRecoveryKey();
    for (let i = 0; i < FREE_ATTEMPTS; i += 1) expect(await checkRecoveryKey('WRONG-WRONG-WRONG')).toBe(false);
    expect(await checkRecoveryKey(key)).toBe(false); // locked
    clearFailures('recovery');
    expect(await checkRecoveryKey(key)).toBe(true);
  });
});

describe('backup reminder', () => {
  it('reminds when there is data and no recent backup', () => {
    const store = memStore();
    const now = new Date('2026-12-03T10:00:00Z');
    expect(shouldRemindBackup(false, now, store)).toBe(false); // nothing to back up
    expect(shouldRemindBackup(true, now, store)).toBe(true); // never backed up
    expect(daysSinceBackup(now, store)).toBeNull();

    markBackupDone(new Date('2026-12-01T10:00:00Z'), store);
    expect(daysSinceBackup(now, store)).toBe(2);
    expect(shouldRemindBackup(true, now, store)).toBe(false);

    const later = new Date(now.getTime() + (BACKUP_REMINDER_DAYS - 2) * 86_400_000);
    expect(shouldRemindBackup(true, later, store)).toBe(true);
  });
});
