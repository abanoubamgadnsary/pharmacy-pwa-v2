import { useEffect, useState } from "react";
import { UpdatePrompt } from './components/UpdatePrompt';
import { LicenseGate } from './components/LicenseGate';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { Layout }             from './components/Layout';
import { AuthGate }           from './components/AuthGate';
import { CatalogInitializer } from './components/CatalogInitializer';
import { SalesPage }          from './pages/SalesPage';
import { InventoryPage }      from './pages/InventoryPage';
import { ReportsPage }        from './pages/ReportsPage';
import { ManagementPage }     from './pages/ManagementPage';
import { DrugFormPage }       from './pages/DrugFormPage';
import { RestockPage }        from './pages/RestockPage';
import { LoginPage }          from './pages/LoginPage';
import { SetupPage }          from './pages/SetupPage';
import { isCatalogLoaded }    from './services/catalogLoader';
import { LanguageProvider, useLang } from './contexts/LanguageContext';
import { ThemeProvider } from './contexts/ThemeContext';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { resetDb, wasDbResetThisSession } from './db';

type AppState = 'checking' | 'need_catalog' | 'ready';

function DbErrorScreen() {
  const { isRtl } = useLang();
  const ar = isRtl;
  const eraseAndRestart = async () => {
    const ok = window.confirm(
      ar
        ? 'سيتم مسح كل بيانات الأدوية والمبيعات المحفوظة على هذا الجهاز نهائياً. هل أنت متأكد؟'
        : 'This permanently erases all drugs and sales stored on this device. Are you sure?',
    );
    if (!ok) return;
    await resetDb();
    window.location.reload();
  };
  return (
    <div className="min-h-screen flex items-center justify-center bg-emerald-50 p-6" dir={ar ? 'rtl' : 'ltr'}>
      <div className="max-w-md w-full rounded-lg bg-white p-6 shadow space-y-4 text-center">
        <h1 className="text-xl font-bold text-slate-900">
          {ar ? 'تعذّر فتح قاعدة البيانات' : 'Could not open the database'}
        </h1>
        <p className="text-sm text-slate-600">
          {ar
            ? 'لم يتم حذف أي بيانات. أغلق أي تبويبات أخرى للتطبيق ثم أعد المحاولة.'
            : 'No data was deleted. Close any other tabs running the app, then try again.'}
        </p>
        <button className="primary-btn w-full py-3" onClick={() => window.location.reload()}>
          {ar ? 'إعادة المحاولة' : 'Try again'}
        </button>
        <button className="danger-btn w-full py-2 text-sm" onClick={eraseAndRestart}>
          {ar ? 'مسح البيانات المحلية والبدء من جديد' : 'Erase local data and start over'}
        </button>
      </div>
    </div>
  );
}

function AppRoutes() {
  const { user, loading, needsSetup, dbError } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-emerald-50">
        <div className="w-10 h-10 border-4 border-emerald-600 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (dbError) return <DbErrorScreen />;
  if (needsSetup) return <SetupPage />;
  if (!user) return <LoginPage />;

  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Layout />}>
          <Route index element={<SalesPage />} />
          <Route element={<AuthGate />}>
            <Route path="inventory"           element={<InventoryPage />}  />
            <Route path="restock"             element={<RestockPage />}    />
            <Route path="reports"            element={<ReportsPage />}    />
            <Route path="management"         element={<ManagementPage />} />
            <Route path="management/add"     element={<DrugFormPage />}   />
            <Route path="management/edit/:id" element={<DrugFormPage />} />
          </Route>
        </Route>
      </Routes>
    </BrowserRouter>
  );
}

function DbResetNotice() {
  const { t } = useLang();
  if (!wasDbResetThisSession()) return null;
  return (
    <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-center text-sm text-amber-800">
      {t.dbResetNotice}
    </div>
  );
}

function App() {
  const [appState, setAppState] = useState<AppState>('checking');

  useEffect(() => {
    let cancelled = false;

    isCatalogLoaded()
      .then((loaded) => {
        if (!cancelled) setAppState(loaded ? 'ready' : 'need_catalog');
      })
      .catch((err) => {
        // A failed DB open is reported by AuthProvider (error screen); don't start a download.
        console.error('[App] Catalog check failed:', err);
        if (!cancelled) setAppState('ready');
      });

    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <LanguageProvider>
      <ThemeProvider>
        <AuthProvider>
          <LicenseGate>
            <UpdatePrompt />
            <DbResetNotice />
            {appState === 'checking' && (
              <div className="min-h-screen flex items-center justify-center bg-emerald-50">
                <div className="w-10 h-10 border-4 border-emerald-600 border-t-transparent rounded-full animate-spin" />
              </div>
            )}

            {appState === 'need_catalog' && (
              <CatalogInitializer onDone={() => setAppState('ready')} />
            )}

            {appState === 'ready' && <AppRoutes />}
          </LicenseGate>
        </AuthProvider>
      </ThemeProvider>
    </LanguageProvider>
  );
}

export default App;
