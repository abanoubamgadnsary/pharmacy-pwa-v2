import React, { useCallback, useEffect, useState } from 'react';
import { KeyRound, Loader2, ShieldCheck } from 'lucide-react';
import { useLang } from '../contexts/LanguageContext';
import { activateLicense, checkLicense, LicenseResult } from '../services/licenseClient';

export const LicenseGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { t, isRtl } = useLang();
  const [result, setResult] = useState<LicenseResult | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const refresh = useCallback(async () => setResult(await checkLicense()), []);

  useEffect(() => {
    if (import.meta.env.DEV) { setResult({ status: 'active' }); return; }
    void refresh();
    const interval = setInterval(() => { void refresh(); }, 15 * 60 * 1000);
    const online = () => { void refresh(); };
    window.addEventListener('online', online);
    const visible = () => { if (document.visibilityState === 'visible') void refresh(); };
    document.addEventListener('visibilitychange', visible);
    return () => { clearInterval(interval); window.removeEventListener('online', online); document.removeEventListener('visibilitychange', visible); };
  }, [refresh]);

  const activate = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true); setError('');
    try {
      await activateLicense(code);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t.licenseActivationFailed);
    } finally { setBusy(false); }
  };

  if (result?.status === 'active' || result?.status === 'offline') return <>{children}</>;
  if (!result) return <div className="min-h-screen grid place-items-center bg-emerald-50"><Loader2 className="h-9 w-9 animate-spin text-emerald-700" /></div>;

  return (
    <main className="min-h-screen grid place-items-center bg-emerald-50 p-4" dir={isRtl ? 'rtl' : 'ltr'}>
      <section className="w-full max-w-md space-y-4 rounded-2xl bg-white p-7 shadow-xl">
        <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-emerald-50 text-emerald-800">
          {result.status === 'expired' ? <KeyRound className="h-7 w-7" /> : <ShieldCheck className="h-7 w-7" />}
        </div>
        <h1 className="text-center text-xl font-bold text-slate-900">{t.licenseTitle}</h1>
        <p className="text-center text-sm text-slate-600">
          {result.status === 'expired' ? t.licenseExpired : result.status === 'unlicensed' ? t.licenseRequired : t.licenseServiceUnavailable}
        </p>
        <form onSubmit={activate} className="space-y-3">
          <label className="block text-sm font-medium text-slate-700">
            {t.licenseCode}
            <input className="field-input mt-1 font-mono uppercase" value={code} maxLength={32}
              onChange={(event) => setCode(event.target.value.replace(/[^a-f0-9]/gi, '').toUpperCase())}
              placeholder="00000000000000000000000000000000" required />
          </label>
          {error && <p className="text-sm text-rose-700">{error}</p>}
          <button className="primary-btn w-full py-3" disabled={busy || code.length !== 32}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
            {t.licenseActivate}
          </button>
        </form>
        <p className="text-center text-xs text-slate-400">{t.licenseSupport}</p>
      </section>
    </main>
  );
};
