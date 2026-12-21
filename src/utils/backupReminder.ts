/** Tracks when the last backup file was exported, so the app can nag when it is overdue. */
export type BackupStore = Pick<Storage, 'getItem' | 'setItem'>;

const KEY = 'last_backup_at';
export const BACKUP_REMINDER_DAYS = 7;
export const BACKUP_UPDATED_EVENT = 'medisol-backup-updated';

function defaultStore(): BackupStore | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function markBackupDone(now = new Date(), store: BackupStore | null = defaultStore()): void {
  try {
    store?.setItem(KEY, now.toISOString());
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(BACKUP_UPDATED_EVENT));
  } catch { /* ignore */ }
}

export function lastBackupAt(store: BackupStore | null = defaultStore()): Date | null {
  const raw = store?.getItem(KEY);
  const value = raw ? new Date(raw) : null;
  return value && !Number.isNaN(value.getTime()) ? value : null;
}

/** Whole days since the last export, or null if there never was one. */
export function daysSinceBackup(now = new Date(), store: BackupStore | null = defaultStore()): number | null {
  const raw = store?.getItem(KEY);
  const last = raw ? new Date(raw) : null;
  if (!last || Number.isNaN(last.getTime())) return null;
  return Math.max(0, Math.floor((now.getTime() - last.getTime()) / 86_400_000));
}

/** Remind only when there is something worth backing up. */
export function shouldRemindBackup(
  hasData: boolean,
  now = new Date(),
  store: BackupStore | null = defaultStore(),
): boolean {
  if (!hasData) return false;
  const days = daysSinceBackup(now, store);
  return days === null || days >= BACKUP_REMINDER_DAYS;
}
