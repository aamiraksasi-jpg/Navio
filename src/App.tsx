import { useEffect, useRef, useState } from 'react';
import { ShieldCheck, TriangleAlert } from 'lucide-react';
import type { FaultStatus } from './lib/types';
import { DataProvider, useData } from './context/DataContext';
import { LanguageProvider, useLanguage } from './context/LanguageContext';
import { ThemeProvider } from './context/ThemeContext';
import { BottomNav, type PageId } from './components/BottomNav';
import { BackupReminderBanner } from './components/BackupReminderBanner';
import {
  BACKUP_REMINDER_EVENT,
  evaluateBackupReminder,
  loadBackupReminderState,
  maybeSendLocalBackupSystemNotification,
  snoozeBackupReminder,
  type BackupReminderState,
} from './lib/backupReminder';
import { exportAndDownloadBackup } from './lib/backupExport';
import {
  CALLER_ID_LAUNCH_EVENT,
  consumeCallerIdLaunchAction,
  isCallerIdAndroidNative,
} from './lib/callerId';
import { DashboardPage } from './pages/DashboardPage';
import { FaultsPage, type FaultsFilter } from './pages/FaultsPage';
import { AreasPage } from './pages/AreasPage';
import { SearchPage } from './pages/SearchPage';
import { StatsPage } from './pages/StatsPage';
import { BackupPage } from './pages/BackupPage';
import { VisitsPage } from './pages/VisitsPage';
import { NotebookPage } from './pages/NotebookPage';
import { ScanPage } from './pages/ScanPage';
import { MapPage } from './pages/MapPage';
import { AppearancePage } from './pages/AppearancePage';

type AppPage = PageId | 'visits' | 'notebook' | 'scan' | 'map' | 'appearance';

function AppContent() {
  const { loading, customers, faults, visits, neighborhoods, faultTypes, areas, pbos, scanSheets } =
    useData();
  const { lang, tr } = useLanguage();
  const nonceRef = useRef(0);
  const nextNonce = () => {
    nonceRef.current += 1;
    return nonceRef.current;
  };

  const [page, setPage] = useState<AppPage>('dashboard');
  const [returnPage, setReturnPage] = useState<PageId>('dashboard');
  const [reminderState, setReminderState] = useState<BackupReminderState>(() =>
    loadBackupReminderState()
  );
  const [clockTick, setClockTick] = useState<number>(() => Date.now());
  const [quickBackupToast, setQuickBackupToast] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [faultsFilter, setFaultsFilter] = useState<FaultsFilter>({
    status: 'all',
    dateScope: 'today',
    nonce: 0,
  });
  const [areasTarget, setAreasTarget] = useState<{ areaId: string | null; pboId: string | null; nonce: number }>({
    areaId: null,
    pboId: null,
    nonce: 0,
  });
  const [visitsFilter, setVisitsFilter] = useState<{ dateFilter: 'today' | 'all'; nonce: number }>({
    dateFilter: 'today',
    nonce: 0,
  });
  const [scanTarget, setScanTarget] = useState<{ sheetId: string | null; nonce: number }>({
    sheetId: null,
    nonce: 0,
  });
  const [mapTarget, setMapTarget] = useState<{ pboId: string | null; nonce: number }>({
    pboId: null,
    nonce: 0,
  });

  const navigate = (p: PageId | 'visits' | 'scan', status: FaultStatus | 'all' | 'open' = 'all') => {
    if (p === 'visits') {
      openVisits('today', 'dashboard');
      return;
    }
    if (p === 'scan') {
      openScan(null, 'dashboard');
      return;
    }
    setAreasTarget({ areaId: null, pboId: null, nonce: nextNonce() });
    if (p === 'faults') {
      setFaultsFilter({
        status,
        dateScope: status === 'completed' ? 'all' : 'today',
        openCreate: false,
        nonce: nextNonce(),
      });
    }
    setPage(p);
    window.scrollTo({ top: 0 });
  };

  const openFaults = (filter: FaultsFilter = {}) => {
    setAreasTarget({ areaId: null, pboId: null, nonce: nextNonce() });
    setFaultsFilter({
      status: 'all',
      dateScope: 'today',
      openCreate: false,
      ...filter,
      nonce: nextNonce(),
    });
    setPage('faults');
    window.scrollTo({ top: 0 });
  };

  const openArea = (areaId: string) => {
    setAreasTarget({ areaId, pboId: null, nonce: nextNonce() });
    setPage('areas');
    window.scrollTo({ top: 0 });
  };

  const openPbo = (pboId: string) => {
    setAreasTarget({ areaId: null, pboId, nonce: nextNonce() });
    setPage('areas');
    window.scrollTo({ top: 0 });
  };

  const openVisits = (dateFilter: 'today' | 'all' = 'today', from: PageId = 'stats') => {
    setReturnPage(from);
    setVisitsFilter({ dateFilter, nonce: nextNonce() });
    setPage('visits');
    window.scrollTo({ top: 0 });
  };

  const openNotebook = (from: PageId = 'backup') => {
    setReturnPage(from);
    setPage('notebook');
    window.scrollTo({ top: 0 });
  };

  const openScan = (sheetId: string | null = null, from: PageId = 'dashboard') => {
    setReturnPage(from);
    setScanTarget({ sheetId, nonce: nextNonce() });
    setPage('scan');
    window.scrollTo({ top: 0 });
  };

  const openMap = (pboId: string | null = null, from: PageId = 'areas') => {
    setReturnPage(from);
    setMapTarget({ pboId, nonce: nextNonce() });
    setPage('map');
    window.scrollTo({ top: 0 });
  };

  const openAppearance = (from: PageId = 'backup') => {
    setReturnPage(from);
    setPage('appearance');
    window.scrollTo({ top: 0 });
  };

  const goBackFromSubPage = () => {
    setPage(returnPage);
    window.scrollTo({ top: 0 });
  };

  const totalRecords =
    customers.length +
    faults.length +
    visits.length +
    neighborhoods.length +
    faultTypes.length +
    areas.length +
    pbos.length +
    scanSheets.length;

  useEffect(() => {
    const syncReminder = () => {
      setReminderState(loadBackupReminderState());
      setClockTick(Date.now());
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncReminder();
      }
    };
    window.addEventListener(BACKUP_REMINDER_EVENT, syncReminder);
    window.addEventListener('storage', syncReminder);
    window.addEventListener('focus', syncReminder);
    document.addEventListener('visibilitychange', handleVisibility);
    const intervalId = window.setInterval(syncReminder, 15 * 60 * 1000);
    return () => {
      window.removeEventListener(BACKUP_REMINDER_EVENT, syncReminder);
      window.removeEventListener('storage', syncReminder);
      window.removeEventListener('focus', syncReminder);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.clearInterval(intervalId);
    };
  }, []);

  const reminderEval = evaluateBackupReminder(reminderState, totalRecords, clockTick);
  const isBackupDue = !loading && reminderEval.isDue;

  useEffect(() => {
    if (!isBackupDue) return;
    maybeSendLocalBackupSystemNotification(reminderState, reminderEval, totalRecords, lang, clockTick, () => {
      setPage('backup');
      window.scrollTo({ top: 0 });
    });
  }, [isBackupDue, reminderState, reminderEval, totalRecords, lang, clockTick]);

  useEffect(() => {
    if (!quickBackupToast) return;
    const timer = window.setTimeout(() => setQuickBackupToast(null), 4500);
    return () => window.clearTimeout(timer);
  }, [quickBackupToast]);

  // Handle "فتح العطل" / "الصندوق على الخريطة" actions launched from the native caller ID overlay
  useEffect(() => {
    if (!isCallerIdAndroidNative()) return;
    let cancelled = false;
    const checkPending = async () => {
      const pending = await consumeCallerIdLaunchAction();
      if (cancelled || !pending) return;
      if (pending.action === 'open_fault' && pending.faultId) {
        setAreasTarget({ areaId: null, pboId: null, nonce: nextNonce() });
        setFaultsFilter({
          status: 'all',
          dateScope: 'all',
          openCreate: false,
          openFaultId: pending.faultId,
          nonce: nextNonce(),
        });
        setPage('faults');
        window.scrollTo({ top: 0 });
      } else if (pending.action === 'open_map' && pending.pboId) {
        setReturnPage('faults');
        setMapTarget({ pboId: pending.pboId, nonce: nextNonce() });
        setPage('map');
        window.scrollTo({ top: 0 });
      }
    };
    void checkPending();
    const onResume = () => {
      if (document.visibilityState === 'visible') {
        void checkPending();
      }
    };
    window.addEventListener(CALLER_ID_LAUNCH_EVENT, checkPending);
    window.addEventListener('focus', onResume);
    document.addEventListener('visibilitychange', onResume);
    return () => {
      cancelled = true;
      window.removeEventListener(CALLER_ID_LAUNCH_EVENT, checkPending);
      window.removeEventListener('focus', onResume);
      document.removeEventListener('visibilitychange', onResume);
    };
  }, []);

  const handleQuickExportFromBanner = async () => {
    try {
      const { reminderState: nextState } = await exportAndDownloadBackup(totalRecords);
      setReminderState(nextState);
      setQuickBackupToast({
        type: 'success',
        text: tr(
          'تم تصدير النسخة الاحتياطية بنجاح، تحقق من مجلد التنزيلات.',
          'Sauvegarde exportée avec succès, vérifiez le dossier Téléchargements.'
        ),
      });
    } catch {
      setQuickBackupToast({
        type: 'error',
        text: tr(
          'فشل تصدير النسخة الاحتياطية. حاول مرة أخرى.',
          "Échec de l'exportation de la sauvegarde. Réessayez."
        ),
      });
    }
  };

  const handleSnoozeFromBanner = () => {
    setReminderState(snoozeBackupReminder(24));
  };

  const activeNavTab: PageId =
    page === 'visits' || page === 'notebook' || page === 'scan' || page === 'map' || page === 'appearance'
      ? returnPage
      : page;

  return (
    <div className="min-h-screen bg-navy-900">
      <div className="max-w-md mx-auto px-4 pt-6 pb-28">
        {quickBackupToast && page !== 'backup' && (
          <div
            role="status"
            className={`card p-3.5 mb-4 flex items-center gap-2.5 ${
              quickBackupToast.type === 'success' ? 'border-emerald-500/40' : 'border-red-500/40'
            }`}
          >
            {quickBackupToast.type === 'success' ? (
              <ShieldCheck size={18} className="text-emerald-400 shrink-0" />
            ) : (
              <TriangleAlert size={18} className="text-red-400 shrink-0" />
            )}
            <p className="text-xs text-gray-200 leading-relaxed">{quickBackupToast.text}</p>
          </div>
        )}
        {isBackupDue && page !== 'backup' && (
          <BackupReminderBanner
            evaluation={reminderEval}
            totalRecords={totalRecords}
            onQuickExport={handleQuickExportFromBanner}
            onSnooze={handleSnoozeFromBanner}
            onOpenSettings={() => navigate('backup')}
          />
        )}
        {page === 'dashboard' && (
          <DashboardPage
            onNavigate={navigate}
            onCreateFault={() => openFaults({ openCreate: true })}
            onOpenAppearance={() => openAppearance('dashboard')}
          />
        )}
        {page === 'faults' && (
          <FaultsPage
            initialFilter={faultsFilter}
            onOpenArea={openArea}
            onOpenPbo={openPbo}
            onOpenScanSheet={(sheetId) => openScan(sheetId, 'faults')}
            onOpenMap={(pboId) => openMap(pboId, 'faults')}
          />
        )}
        {page === 'areas' && (
          <AreasPage
            initialAreaId={areasTarget.areaId}
            initialPboId={areasTarget.pboId}
            targetNonce={areasTarget.nonce}
            onOpenFaults={(f) => openFaults({ dateScope: 'all', ...f })}
            onOpenMap={(pboId) => openMap(pboId ?? null, 'areas')}
          />
        )}
        {page === 'search' && (
          <SearchPage
            onOpenArea={openArea}
            onOpenPbo={openPbo}
            onOpenFaults={openFaults}
          />
        )}
        {page === 'stats' && (
          <StatsPage
            onOpenFaults={(f) => openFaults({ dateScope: 'all', ...f })}
            onOpenArea={openArea}
            onOpenPbo={openPbo}
            onOpenVisits={(df) => openVisits(df, 'stats')}
          />
        )}
        {page === 'backup' && (
          <BackupPage
            onOpenFaults={() => openFaults({ status: 'all', dateScope: 'all' })}
            onOpenVisits={() => openVisits('all', 'backup')}
            onOpenNotebook={() => openNotebook('backup')}
            onOpenAreas={() => navigate('areas')}
            onOpenSearch={() => navigate('search')}
            onOpenScan={() => openScan(null, 'backup')}
            onOpenAppearance={() => openAppearance('backup')}
          />
        )}
        {page === 'visits' && (
          <VisitsPage
            initialDateFilter={visitsFilter.dateFilter}
            targetNonce={visitsFilter.nonce}
            onBack={goBackFromSubPage}
            onOpenArea={openArea}
            onOpenPbo={openPbo}
            onOpenFaults={(f) => openFaults({ dateScope: 'all', ...f })}
          />
        )}
        {page === 'notebook' && <NotebookPage onBack={goBackFromSubPage} />}
        {page === 'scan' && (
          <ScanPage
            initialSheetId={scanTarget.sheetId}
            targetNonce={scanTarget.nonce}
            onBack={goBackFromSubPage}
            onOpenArea={openArea}
            onOpenPbo={openPbo}
            onOpenFaults={(f) => openFaults({ dateScope: 'all', ...f })}
          />
        )}
        {page === 'map' && (
          <MapPage
            initialFocusPboId={mapTarget.pboId}
            targetNonce={mapTarget.nonce}
            onBack={goBackFromSubPage}
          />
        )}
        {page === 'appearance' && <AppearancePage onBack={goBackFromSubPage} />}
      </div>
      {page !== 'map' && (
        <BottomNav active={activeNavTab} onChange={navigate} backupReminderDue={isBackupDue} />
      )}
    </div>
  );
}

export default function App() {
  return (
    <LanguageProvider>
      <ThemeProvider>
        <DataProvider>
          <AppContent />
        </DataProvider>
      </ThemeProvider>
    </LanguageProvider>
  );
}
