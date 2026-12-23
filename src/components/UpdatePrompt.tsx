import React, { useEffect, useState } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { useLang } from '../contexts/LanguageContext';
import { APP_UPDATE_SAFETY_EVENT, isAppUpdateBlocked } from '../utils/appUpdateSafety';

export const UpdatePrompt: React.FC = () => {
  const { t } = useLang();
  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW();
  const [workInProgress, setWorkInProgress] = useState(() => isAppUpdateBlocked());
  const [applying, setApplying] = useState(false);

  useEffect(() => {
    const sync = () => setWorkInProgress(isAppUpdateBlocked());
    window.addEventListener(APP_UPDATE_SAFETY_EVENT, sync);
    return () => window.removeEventListener(APP_UPDATE_SAFETY_EVENT, sync);
  }, []);

  useEffect(() => {
    const checkForUpdate = () => {
      if (!navigator.onLine || !('serviceWorker' in navigator)) return;
      void navigator.serviceWorker.getRegistration()
        .then((registration) => registration?.update())
        .catch(() => undefined);
    };
    const timer = window.setInterval(checkForUpdate, 5 * 60 * 1000);
    window.addEventListener('online', checkForUpdate);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', checkForUpdate);
    };
  }, []);

  useEffect(() => {
    if (!needRefresh || workInProgress || applying) return;
    const timer = window.setTimeout(() => {
      if (isAppUpdateBlocked()) return;
      setApplying(true);
      void updateServiceWorker(true).catch(() => setApplying(false));
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [needRefresh, workInProgress, applying, updateServiceWorker]);

  if (!needRefresh) return null;

  return (
    <div
      role="status"
      className="fixed bottom-4 left-1/2 z-[100] -translate-x-1/2 rounded-lg border border-emerald-200 bg-white px-4 py-3 text-sm shadow-lg"
    >
      <span className="font-medium text-slate-800">
        {workInProgress ? t.updateWaitingForSafeMoment : applying ? t.updateApplying : t.updateAvailable}
      </span>
    </div>
  );
};
