import { db } from '../db';
import { exportData } from '../utils/dbOperations';
import { markBackupDone } from '../utils/backupReminder';

interface WritableFile {
  write(data: Blob): Promise<void>;
  close(): Promise<void>;
}

interface FileHandle {
  createWritable(): Promise<WritableFile>;
}

interface DirectoryHandle {
  queryPermission(options: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission(options: { mode: 'readwrite' }): Promise<PermissionState>;
  getFileHandle(name: string, options: { create: boolean }): Promise<FileHandle>;
}

type DirectoryPicker = { showDirectoryPicker?: () => Promise<DirectoryHandle> };
const TARGET_ID = 'automatic' as const;
const FILE_NAME = 'MEDISOL-auto-backup.json';

export function automaticBackupSupported(): boolean {
  return typeof window !== 'undefined' && typeof (window as unknown as DirectoryPicker).showDirectoryPicker === 'function';
}

export async function automaticBackupConnected(): Promise<boolean> {
  const target = await db.backupTargets.get(TARGET_ID);
  if (!target) return false;
  try { return await (target.handle as DirectoryHandle).queryPermission({ mode: 'readwrite' }) === 'granted'; }
  catch { return false; }
}

export async function connectAutomaticBackupFolder(): Promise<boolean> {
  const picker = (window as unknown as DirectoryPicker).showDirectoryPicker;
  if (!picker) return false;
  const handle = await picker();
  const permission = await handle.requestPermission({ mode: 'readwrite' });
  if (permission !== 'granted') return false;
  await db.backupTargets.put({ id: TARGET_ID, handle });
  return true;
}

export async function writeAutomaticBackup(): Promise<boolean> {
  const target = await db.backupTargets.get(TARGET_ID);
  if (!target) return false;
  const handle = target.handle as DirectoryHandle;
  let permission = await handle.queryPermission({ mode: 'readwrite' });
  if (permission !== 'granted') permission = await handle.requestPermission({ mode: 'readwrite' });
  if (permission !== 'granted') return false;
  const file = await handle.getFileHandle(FILE_NAME, { create: true });
  const writable = await file.createWritable();
  await writable.write(new Blob([await exportData()], { type: 'application/json' }));
  await writable.close();
  markBackupDone();
  return true;
}
