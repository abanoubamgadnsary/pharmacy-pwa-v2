import React, { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { DatabaseBackup, X } from 'lucide-react';
import { db } from '../db';
import { useLang } from '../contexts/LanguageContext';
import { BACKUP_UPDATED_EVENT, daysSinceBackup, shouldRemindBackup } from '../utils/backupReminder';

const DISMISS_KEY = 'backup_reminder_dismissed';

/** Amber banner shown to managers when no backup was exported for a week (or ever). */
export const BackupReminder: React.FC = () => {
  const { t } = useLang();
  const navigate = useNavigate();
  useLocation(); // re-evaluate after the user exports on the management page
  const hasData = useLiveQuery(
    async () => (await db.drugs.count()) + (await db.sales.count()) > 0,
    [],
    false,
  );
  const [dismissed, setDismissed] = useState(() => {
    try { return sessionStorage.getItem(DISMISS_KEY) === '1'; } catch { return false; }
  });
  const [, setBackupRevision] = useState(0);
  useEffect(() => {
    const update = () => setBackupRevision((value) => value + 1);
    window.addEventListener(BACKUP_UPDATED_EVENT, update);
    return () => window.removeEventListener(BACKUP_UPDATED_EVENT, update);
  }, []);

  if (dismissed || !shouldRemindBackup(!!hasData)) return null;

  const dismiss = () => {
    try { sessionStorage.setItem(DISMISS_KEY, '1'); } catch { /* ignore */ }
    setDismissed(true);
  };

  return (
    <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
      <DatabaseBackup className="h-5 w-5 shrink-0" />
      <span className="flex-1 font-medium">{t.backupReminder(daysSinceBackup())}</span>
      <button type="button" onClick={() => navigate('/management')} className="primary-btn px-3 py-1.5 text-xs">
        {t.backupNow}
      </button>
      <button type="button" onClick={dismiss} aria-label={t.backupDismiss} className="rounded p-1 hover:bg-amber-100">
        <X className="h-4 w-4" />
      </button>
    </div>
  );
};
