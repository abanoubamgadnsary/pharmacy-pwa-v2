import React from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { useLang } from '../contexts/LanguageContext';

/**
 * New app versions are applied only when the user agrees, so an automatic reload
 * can never throw away a cart that is half-way through a sale.
 */
export const UpdatePrompt: React.FC = () => {
  const { t } = useLang();
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW();

  if (!needRefresh) return null;

  return (
    <div
      role="status"
      className="fixed bottom-4 left-1/2 z-[100] flex -translate-x-1/2 items-center gap-3 rounded-lg border border-emerald-200 bg-white px-4 py-3 text-sm shadow-lg"
    >
      <span className="font-medium text-slate-800">{t.updateAvailable}</span>
      <button type="button" className="primary-btn px-3 py-1.5 text-xs" onClick={() => updateServiceWorker(true)}>
        {t.updateNow}
      </button>
      <button type="button" className="text-xs text-slate-500 hover:underline" onClick={() => setNeedRefresh(false)}>
        {t.updateLater}
      </button>
    </div>
  );
};
