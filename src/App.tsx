import { useRef, useState } from 'react';
import type { FaultStatus } from './lib/types';
import { DataProvider } from './context/DataContext';
import { LanguageProvider } from './context/LanguageContext';
import { BottomNav, type PageId } from './components/BottomNav';
import { DashboardPage } from './pages/DashboardPage';
import { FaultsPage, type FaultsFilter } from './pages/FaultsPage';
import { AreasPage } from './pages/AreasPage';
import { SearchPage } from './pages/SearchPage';
import { StatsPage } from './pages/StatsPage';
import { BackupPage } from './pages/BackupPage';
import { VisitsPage } from './pages/VisitsPage';
import { NotebookPage } from './pages/NotebookPage';
import { ScanPage } from './pages/ScanPage';

type AppPage = PageId | 'visits' | 'notebook' | 'scan';

function AppContent() {
  const nonceRef = useRef(0);
  const nextNonce = () => {
    nonceRef.current += 1;
    return nonceRef.current;
  };

  const [page, setPage] = useState<AppPage>('dashboard');
  const [returnPage, setReturnPage] = useState<PageId>('dashboard');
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

  const goBackFromSubPage = () => {
    setPage(returnPage);
    window.scrollTo({ top: 0 });
  };

  const activeNavTab: PageId =
    page === 'visits' || page === 'notebook' || page === 'scan' ? returnPage : page;

  return (
    <div className="min-h-screen bg-navy-900">
      <div className="max-w-md mx-auto px-4 pt-6 pb-28">
        {page === 'dashboard' && (
          <DashboardPage
            onNavigate={navigate}
            onCreateFault={() => openFaults({ openCreate: true })}
          />
        )}
        {page === 'faults' && (
          <FaultsPage
            initialFilter={faultsFilter}
            onOpenArea={openArea}
            onOpenPbo={openPbo}
            onOpenScanSheet={(sheetId) => openScan(sheetId, 'faults')}
          />
        )}
        {page === 'areas' && (
          <AreasPage
            initialAreaId={areasTarget.areaId}
            initialPboId={areasTarget.pboId}
            targetNonce={areasTarget.nonce}
            onOpenFaults={(f) => openFaults({ dateScope: 'all', ...f })}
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
      </div>
      <BottomNav active={activeNavTab} onChange={navigate} />
    </div>
  );
}

export default function App() {
  return (
    <LanguageProvider>
      <DataProvider>
        <AppContent />
      </DataProvider>
    </LanguageProvider>
  );
}
