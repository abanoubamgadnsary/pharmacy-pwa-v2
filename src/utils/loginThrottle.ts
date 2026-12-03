/**
 * Temporary lockout after repeated wrong PINs / recovery keys.
 * 5 free attempts, then 30s, 60s, 120s ... up to 15 minutes. State survives a page reload.
 * It stops guessing through the UI; it cannot stop someone editing browser storage directly.
 */
export type ThrottleStore = Pick<Storage, 'getItem' | 'setItem'>;

const STORAGE_KEY = 'login_throttle_v1';
export const FREE_ATTEMPTS = 5;
export const BASE_LOCK_MS = 30_000;
export const MAX_LOCK_MS = 15 * 60_000;

type Entry = { fails: number; lockedUntil: number };
type State = Record<string, Entry>;

const memory: Record<string, string> = {};
const fallbackStore: ThrottleStore = {
  getItem: (k) => memory[k] ?? null,
  setItem: (k, v) => { memory[k] = v; },
};

function defaultStore(): ThrottleStore {
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch { /* storage blocked */ }
  return fallbackStore;
}

function load(store: ThrottleStore): State {
  try {
    const parsed = JSON.parse(store.getItem(STORAGE_KEY) ?? '{}');
    return parsed && typeof parsed === 'object' ? (parsed as State) : {};
  } catch {
    return {};
  }
}

const save = (store: ThrottleStore, state: State) => {
  try { store.setItem(STORAGE_KEY, JSON.stringify(state)); } catch { /* ignore */ }
};

/** Milliseconds left on the lockout for `id` (a user id, or "recovery"). 0 = not locked. */
export function getLockRemainingMs(id: string, now = Date.now(), store = defaultStore()): number {
  const entry = load(store)[id];
  return entry ? Math.max(0, entry.lockedUntil - now) : 0;
}

/** Records a failed attempt and returns the lockout (ms) that now applies. */
export function recordFailure(id: string, now = Date.now(), store = defaultStore()): number {
  const state = load(store);
  const fails = (state[id]?.fails ?? 0) + 1;
  const lock =
    fails >= FREE_ATTEMPTS
      ? Math.min(BASE_LOCK_MS * 2 ** (fails - FREE_ATTEMPTS), MAX_LOCK_MS)
      : 0;
  state[id] = { fails, lockedUntil: lock ? now + lock : 0 };
  save(store, state);
  return lock;
}

export function clearFailures(id: string, store = defaultStore()): void {
  const state = load(store);
  if (!(id in state)) return;
  delete state[id];
  save(store, state);
}
