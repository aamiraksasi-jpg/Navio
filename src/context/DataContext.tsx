import { createContext, useContext, useEffect, useState, useCallback, useMemo, useRef, type ReactNode } from 'react';
import {
  listCustomers,
  listFaults,
  listVisits,
  listNeighborhoods,
  listFaultTypes,
  listAreas,
  listPbos,
  listScanSheets,
  type BackupData,
} from '../lib/repo';
import { migrateFaultAndLineLinks } from '../lib/areaPboMerge';
import {
  IGNORED_SUGGESTIONS_EVENT,
  IGNORED_SUGGESTIONS_STORAGE_KEY,
  loadIgnoredSuggestions,
  loadMergeRules,
  MERGE_RULES_EVENT,
  MERGE_RULES_STORAGE_KEY,
} from '../lib/areaPboRules';
import { syncCallerIdIndexIfEnabled } from '../lib/callerId';
import type {
  Customer,
  Fault,
  Visit,
  Neighborhood,
  FaultType,
  Area,
  Pbo,
  ScanSheet,
  MergeRule,
  IgnoredSuggestion,
} from '../lib/types';

interface AppData {
  customers: Customer[];
  faults: Fault[];
  visits: Visit[];
  neighborhoods: Neighborhood[];
  faultTypes: FaultType[];
  areas: Area[];
  pbos: Pbo[];
  scanSheets: ScanSheet[];
  mergeRules: MergeRule[];
  ignoredSuggestions: IgnoredSuggestion[];
  loading: boolean;
  refresh: () => Promise<void>;
}

const DataContext = createContext<AppData | null>(null);

export function DataProvider({ children }: { children: ReactNode }) {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [faults, setFaults] = useState<Fault[]>([]);
  const [visits, setVisits] = useState<Visit[]>([]);
  const [neighborhoods, setNeighborhoods] = useState<Neighborhood[]>([]);
  const [faultTypes, setFaultTypes] = useState<FaultType[]>([]);
  const [areas, setAreas] = useState<Area[]>([]);
  const [pbos, setPbos] = useState<Pbo[]>([]);
  const [scanSheets, setScanSheets] = useState<ScanSheet[]>([]);
  const [mergeRules, setMergeRules] = useState<MergeRule[]>(() => loadMergeRules());
  const [ignoredSuggestions, setIgnoredSuggestions] = useState<IgnoredSuggestion[]>(() =>
    loadIgnoredSuggestions()
  );
  const [loading, setLoading] = useState(true);
  const migrationDoneRef = useRef(false);

  const refresh = useCallback(async () => {
    try {
      if (!migrationDoneRef.current) {
        migrationDoneRef.current = true;
        try {
          await migrateFaultAndLineLinks();
        } catch (migErr) {
          console.warn('Link migration skipped:', migErr);
        }
      }
      const [c, f, v, n, ft, ar, pb, ss] = await Promise.all([
        listCustomers(),
        listFaults(),
        listVisits(),
        listNeighborhoods(),
        listFaultTypes(),
        listAreas(),
        listPbos(),
        listScanSheets(),
      ]);
      setCustomers(c.sort((a, b) => b.createdAt - a.createdAt));
      setFaults(f.sort((a, b) => (a.date - b.date) || (a.createdAt - b.createdAt)));
      setVisits(v.sort((a, b) => b.createdAt - a.createdAt));
      setNeighborhoods(n.sort((a, b) => b.createdAt - a.createdAt));
      setFaultTypes(ft.sort((a, b) => a.name.localeCompare(b.name, 'ar')));
      setAreas(ar.sort((a, b) => a.code.localeCompare(b.code, 'en')));
      setPbos(pb.sort((a, b) => a.number.localeCompare(b.number, 'en', { numeric: true })));
      setScanSheets(ss.sort((a, b) => b.createdAt - a.createdAt));
      setMergeRules(loadMergeRules());
      setIgnoredSuggestions(loadIgnoredSuggestions());
    } catch (err) {
      console.error('Failed to load IndexedDB data:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (loading) return;
    void syncCallerIdIndexIfEnabled(faults, areas, pbos);
  }, [loading, faults, areas, pbos]);

  useEffect(() => {
    const onRulesChange = () => setMergeRules(loadMergeRules());
    const onIgnoredChange = () => setIgnoredSuggestions(loadIgnoredSuggestions());
    const onStorage = (e: StorageEvent) => {
      if (e.key === MERGE_RULES_STORAGE_KEY || e.key === null) {
        setMergeRules(loadMergeRules());
      }
      if (e.key === IGNORED_SUGGESTIONS_STORAGE_KEY || e.key === null) {
        setIgnoredSuggestions(loadIgnoredSuggestions());
      }
    };
    window.addEventListener(MERGE_RULES_EVENT, onRulesChange);
    window.addEventListener(IGNORED_SUGGESTIONS_EVENT, onIgnoredChange);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(MERGE_RULES_EVENT, onRulesChange);
      window.removeEventListener(IGNORED_SUGGESTIONS_EVENT, onIgnoredChange);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const value = useMemo(
    () => ({
      customers,
      faults,
      visits,
      neighborhoods,
      faultTypes,
      areas,
      pbos,
      scanSheets,
      mergeRules,
      ignoredSuggestions,
      loading,
      refresh,
    }),
    [
      customers,
      faults,
      visits,
      neighborhoods,
      faultTypes,
      areas,
      pbos,
      scanSheets,
      mergeRules,
      ignoredSuggestions,
      loading,
      refresh,
    ]
  );

  return (
    <DataContext.Provider value={value}>
      {children}
    </DataContext.Provider>
  );
}

export function useData(): AppData {
  const ctx = useContext(DataContext);
  if (!ctx) throw new Error('useData must be used within DataProvider');
  return ctx;
}

export type { BackupData };
