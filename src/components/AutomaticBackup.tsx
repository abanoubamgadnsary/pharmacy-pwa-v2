import { useEffect } from 'react';
import { writeAutomaticBackup } from '../services/automaticBackup';

const DATA_CHANGED_EVENT = 'medisol-data-changed';

/** Keeps the selected backup folder current while the app is open. */
export function AutomaticBackup() {
  useEffect(() => {
    let debounce: ReturnType<typeof setTimeout> | undefined;
    let running = false;
    const run = async () => {
      if (running) return;
      running = true;
      try { await writeAutomaticBackup(); }
      catch (error) { console.warn('[Backup] Automatic export failed:', error); }
      finally { running = false; }
    };
    const changed = () => {
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(() => { void run(); }, 2500);
    };
    const interval = setInterval(() => { void run(); }, 30 * 60 * 1000);
    const initial = setTimeout(() => { void run(); }, 10_000);
    window.addEventListener(DATA_CHANGED_EVENT, changed);
    return () => {
      window.removeEventListener(DATA_CHANGED_EVENT, changed);
      clearInterval(interval);
      clearTimeout(initial);
      if (debounce) clearTimeout(debounce);
    };
  }, []);
  return null;
}
