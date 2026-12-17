import { createContext, useContext, useEffect, useState, useCallback, useMemo, type ReactNode } from 'react';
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
import type { Customer, Fault, Visit, Neighborhood, FaultType, Area, Pbo, ScanSheet } from '../lib/types';

interface AppData {
  customers: Customer[];
  faults: Fault[];
  visits: Visit[];
  neighborhoods: Neighborhood[];
  faultTypes: FaultType[];
  areas: Area[];
  pbos: Pbo[];
  scanSheets: ScanSheet[];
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
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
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
    } catch (err) {
      console.error('Failed to load IndexedDB data:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const value = useMemo(
    () => ({ customers, faults, visits, neighborhoods, faultTypes, areas, pbos, scanSheets, loading, refresh }),
    [customers, faults, visits, neighborhoods, faultTypes, areas, pbos, scanSheets, loading, refresh]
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
