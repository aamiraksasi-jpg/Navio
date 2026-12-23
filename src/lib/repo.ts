import { getAll, get, put, remove, bulkPut, clearAll } from './db';
import {
  loadIgnoredSuggestions,
  loadMergeRules,
  normalizeAreaKey,
  sanitizeIgnoredSuggestions,
  saveIgnoredSuggestions,
  saveMergeRules,
} from './areaPboRules';
import { appendSignalMeasurement, sanitizeSignalHistory } from './signalAndWait';
import { LANGUAGE_STORAGE_KEY, type AppLang } from './i18n';
import { loadBackupReminderState, saveBackupReminderState, type BackupReminderState } from './backupReminder';
import { loadSearchOptions, saveSearchOptions, type SearchUiOptions } from './searchPrefs';
import {
  loadDriveBackupSettings,
  saveDriveBackupSettings,
  sanitizeDriveBackupSettings,
  type DriveBackupSettings,
} from './googleDriveService';
import { isValidLatLng, normalizeLocationStatus, roundCoord, sanitizePboRecord } from './pboLocation';
import { loadMapNotes, sanitizeMapNotes, saveMapNotes, type MapNote } from './mapNotes';
import {
  loadImportHistory,
  sanitizeImportHistory,
  saveImportHistory,
  type PboImportBatch,
} from './importHistoryStore';
import type { Customer, Fault, Visit, Neighborhood, FaultType, FaultStatus, VisitStatus, Photo, Schema, Area, Pbo, PboLocationStatus, ScanSheet, MergeRule, IgnoredSuggestion, EntitySource } from './types';

export function uid(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function today(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export const startOfToday = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

export const DB_VERSION_TAG = 1;

export interface BackupData {
  app: 'fibernexa';
  version: number;
  exportedAt: number;
  data: {
    customers: Customer[];
    faults: Fault[];
    visits: Visit[];
    neighborhoods: Neighborhood[];
    faultTypes: FaultType[];
    areas?: Area[];
    pbos?: Pbo[];
    scanSheets?: ScanSheet[];
    mergeRules?: MergeRule[];
    ignoredSuggestions?: IgnoredSuggestion[];
    mapNotes?: MapNote[];
    pboImportHistory?: PboImportBatch[];
    settings?: {
      lang?: AppLang;
      backupReminder?: BackupReminderState;
      searchPrefs?: SearchUiOptions;
      driveBackupSettings?: DriveBackupSettings;
    };
  };
}

// ---------- Customers ----------
export const listCustomers = () => getAll('customers');
export const getCustomer = (id: string) => get('customers', id);
export const saveCustomer = (c: Omit<Customer, 'id' | 'createdAt' | 'updatedAt'> & Partial<Customer>) => {
  const now = Date.now();
  const record: Customer = {
    ...c,
    id: c.id ?? uid(),
    createdAt: c.createdAt ?? now,
    updatedAt: now,
  };
  return put('customers', record).then(() => record);
};
export const deleteCustomer = (id: string) => remove('customers', id);

// Old records stored photos as photosBefore/photosAfter; normalize them into the
// single photos list so legacy data is preserved and never duplicated.
export function normalizeFault(f: Fault): Fault {
  const legacy = f.photos
    ? f.photos
    : [
        ...((f as Partial<Fault> & { photosBefore?: Photo[] }).photosBefore ?? []),
        ...((f as Partial<Fault> & { photosAfter?: Photo[] }).photosAfter ?? []),
      ];
  const validSignalDbm =
    typeof f.signalDbm === 'number' && Number.isFinite(f.signalDbm) ? f.signalDbm : undefined;
  const cleanHistory = sanitizeSignalHistory(f.signalHistory);
  if (f.photos && validSignalDbm === f.signalDbm && cleanHistory === f.signalHistory) {
    return f;
  }
  const { signalHistory: _oldHist, signalDbm: _oldDbm, ...rest } = f; // eslint-disable-line @typescript-eslint/no-unused-vars
  return {
    ...rest,
    photos: legacy,
    ...(validSignalDbm !== undefined ? { signalDbm: validSignalDbm } : {}),
    ...(cleanHistory ? { signalHistory: cleanHistory } : {}),
  };
}

// ---------- Faults ----------
export const listFaults = async () => (await getAll('faults')).map(normalizeFault);
export const saveFault = (f: Omit<Fault, 'id' | 'createdAt' | 'updatedAt'> & Partial<Fault>) => {
  const now = Date.now();
  const record: Fault = {
    ...f,
    id: f.id ?? uid(),
    createdAt: f.createdAt ?? now,
    updatedAt: now,
  };
  return put('faults', record).then(() => record);
};
export const deleteFault = (id: string) => remove('faults', id);

// ---------- Visits ----------
export const listVisits = () => getAll('visits');
export const saveVisit = (v: Omit<Visit, 'id' | 'createdAt' | 'updatedAt'> & Partial<Visit>) => {
  const now = Date.now();
  const record: Visit = {
    ...v,
    id: v.id ?? uid(),
    createdAt: v.createdAt ?? now,
    updatedAt: now,
  };
  return put('visits', record).then(() => record);
};
export const deleteVisit = (id: string) => remove('visits', id);

// ---------- Neighborhoods ----------
export const listNeighborhoods = () => getAll('neighborhoods');
export const saveNeighborhood = (n: Omit<Neighborhood, 'id' | 'createdAt' | 'updatedAt'> & Partial<Neighborhood>) => {
  const now = Date.now();
  const record: Neighborhood = {
    ...n,
    id: n.id ?? uid(),
    createdAt: n.createdAt ?? now,
    updatedAt: now,
  };
  return put('neighborhoods', record).then(() => record);
};
export const deleteNeighborhood = (id: string) => remove('neighborhoods', id);

// ---------- Areas (neighborhood shortcuts) ----------
export const listAreas = () => getAll('areas');
export interface EntitySourceMeta {
  source?: EntitySource;
  sourceSheetId?: string;
  sourceSheetDate?: string;
}

export const saveArea = async (code: string, id?: string, meta?: EntitySourceMeta): Promise<Area> => {
  const trimmed = code.trim();
  const existing = await listAreas();
  const dup = existing.find((a) => normalizeAreaKey(a.code) === normalizeAreaKey(trimmed) && a.id !== id);
  if (dup) throw new Error('duplicate');
  const prev = id ? existing.find((a) => a.id === id) : undefined;
  const now = Date.now();
  const record: Area = {
    ...(prev ?? {}),
    id: id ?? uid(),
    code: trimmed,
    source: meta?.source ?? prev?.source ?? 'manual',
    ...(meta?.sourceSheetId ?? prev?.sourceSheetId
      ? { sourceSheetId: meta?.sourceSheetId ?? prev?.sourceSheetId }
      : {}),
    ...(meta?.sourceSheetDate ?? prev?.sourceSheetDate
      ? { sourceSheetDate: meta?.sourceSheetDate ?? prev?.sourceSheetDate }
      : {}),
    createdAt: prev?.createdAt ?? now,
    updatedAt: now,
  };
  await put('areas', record);
  return record;
};
// Delete only allowed when no PBO references the area.
export const canDeleteArea = async (areaId: string): Promise<boolean> => {
  const pbos = await listPbos();
  return !pbos.some((p) => p.areaId === areaId);
};
export const deleteArea = async (id: string): Promise<boolean> => {
  if (!(await canDeleteArea(id))) return false;
  await remove('areas', id);
  return true;
};

// ---------- PBO boxes ----------
export const listPbos = () => getAll('pbos');
export const getPbo = (id: string) => get('pbos', id);
export const savePbo = async (
  areaId: string,
  number: string,
  capacity: number,
  id?: string,
  meta?: EntitySourceMeta
): Promise<Pbo> => {
  const trimmed = number.trim();
  if (!areaId) throw new Error('no-area');
  const existing = await listPbos();
  const dup = existing.find((p) => p.areaId === areaId && p.number === trimmed && p.id !== id);
  if (dup) throw new Error('duplicate');
  const prev = id ? existing.find((p) => p.id === id) : undefined;
  const now = Date.now();
  const record: Pbo = {
    ...(prev ?? {}),
    id: id ?? uid(),
    areaId,
    number: trimmed,
    capacity: capacity === 16 ? 16 : 8,
    source: meta?.source ?? prev?.source ?? 'manual',
    ...(meta?.sourceSheetId ?? prev?.sourceSheetId
      ? { sourceSheetId: meta?.sourceSheetId ?? prev?.sourceSheetId }
      : {}),
    ...(meta?.sourceSheetDate ?? prev?.sourceSheetDate
      ? { sourceSheetDate: meta?.sourceSheetDate ?? prev?.sourceSheetDate }
      : {}),
    createdAt: prev?.createdAt ?? now,
    updatedAt: now,
  };
  await put('pbos', record);
  return record;
};
// Deleting a PBO detaches it from faults/customers but never deletes those records:
// their text fields (pboNumber) remain as a historical reference.
export const deletePbo = (id: string) => remove('pbos', id);
export const savePboLocation = async (
  id: string,
  coords: {
    lat: number;
    lng: number;
    locationAccuracy?: number;
    locationNote?: string;
    locationStatus?: PboLocationStatus;
    plan_site?: string;
    plan_x_pt?: number;
    plan_y_pt?: number;
  }
): Promise<Pbo> => {
  const prev = await getPbo(id);
  if (!prev) throw new Error('pbo-not-found');
  if (!isValidLatLng(coords.lat, coords.lng)) throw new Error('invalid-coords');
  const now = Date.now();
  const accuracy =
    typeof coords.locationAccuracy === 'number' &&
    Number.isFinite(coords.locationAccuracy) &&
    coords.locationAccuracy >= 0
      ? Math.round(coords.locationAccuracy * 10) / 10
      : undefined;
  const record: Pbo = {
    ...prev,
    lat: roundCoord(coords.lat),
    lng: roundCoord(coords.lng),
    locationUpdatedAt: now,
    updatedAt: now,
  };
  if (accuracy !== undefined) {
    record.locationAccuracy = accuracy;
  } else {
    delete record.locationAccuracy;
  }
  if (coords.locationNote !== undefined) {
    const trimmed = coords.locationNote.trim();
    if (trimmed) record.locationNote = trimmed;
    else delete record.locationNote;
  }
  if (coords.locationStatus !== undefined) {
    const normalized = normalizeLocationStatus(coords.locationStatus);
    if (normalized) record.locationStatus = normalized;
    else delete record.locationStatus;
  }
  if (coords.plan_site !== undefined) {
    const trimmedSite = coords.plan_site.trim();
    if (trimmedSite) record.plan_site = trimmedSite;
    else delete record.plan_site;
  }
  if (coords.plan_x_pt !== undefined) {
    if (Number.isFinite(coords.plan_x_pt)) record.plan_x_pt = coords.plan_x_pt;
    else delete record.plan_x_pt;
  }
  if (coords.plan_y_pt !== undefined) {
    if (Number.isFinite(coords.plan_y_pt)) record.plan_y_pt = coords.plan_y_pt;
    else delete record.plan_y_pt;
  }
  await put('pbos', record);
  return record;
};
export const clearPboLocation = async (id: string): Promise<Pbo> => {
  const prev = await getPbo(id);
  if (!prev) throw new Error('pbo-not-found');
  const record: Pbo = { ...prev, updatedAt: Date.now() };
  delete record.lat;
  delete record.lng;
  delete record.locationAccuracy;
  delete record.locationUpdatedAt;
  delete record.locationNote;
  delete record.locationStatus;
  await put('pbos', record);
  return record;
};

/**
 * Unconditional PBO update used inside Import History editing.
 * Allows editing area, number, location, ports, note, and status with no workflow locks.
 */
export const updatePboUnconditional = async (
  id: string,
  patch: {
    areaId?: string;
    number?: string;
    capacity?: number;
    lat?: number | null;
    lng?: number | null;
    locationAccuracy?: number | null;
    locationNote?: string | null;
    locationStatus?: PboLocationStatus | null;
  }
): Promise<Pbo> => {
  const prev = await getPbo(id);
  if (!prev) throw new Error('pbo-not-found');
  const now = Date.now();
  const next: Pbo = {
    ...prev,
    ...(patch.areaId ? { areaId: patch.areaId } : {}),
    ...(patch.number !== undefined && patch.number.trim() ? { number: patch.number.trim() } : {}),
    ...(patch.capacity === 8 || patch.capacity === 16 ? { capacity: patch.capacity } : {}),
    updatedAt: now,
  };

  if (patch.lat === null || patch.lng === null) {
    delete next.lat;
    delete next.lng;
    delete next.locationAccuracy;
    delete next.locationUpdatedAt;
  } else if (patch.lat !== undefined && patch.lng !== undefined) {
    if (!isValidLatLng(patch.lat, patch.lng)) throw new Error('invalid-coords');
    next.lat = roundCoord(patch.lat);
    next.lng = roundCoord(patch.lng);
    next.locationUpdatedAt = now;
  }

  if (patch.locationAccuracy === null) {
    delete next.locationAccuracy;
  } else if (
    typeof patch.locationAccuracy === 'number' &&
    Number.isFinite(patch.locationAccuracy) &&
    patch.locationAccuracy >= 0
  ) {
    next.locationAccuracy = Math.round(patch.locationAccuracy * 10) / 10;
  }

  if (patch.locationNote === null) {
    delete next.locationNote;
  } else if (patch.locationNote !== undefined) {
    const trimmed = patch.locationNote.trim();
    if (trimmed) next.locationNote = trimmed;
    else delete next.locationNote;
  }

  if (patch.locationStatus === null) {
    delete next.locationStatus;
  } else if (patch.locationStatus !== undefined) {
    const normalized = normalizeLocationStatus(patch.locationStatus);
    if (normalized) next.locationStatus = normalized;
    else delete next.locationStatus;
  }

  await put('pbos', next);
  return next;
};

export const bulkUpdatePbosUnconditional = async (
  ids: string[],
  patch: {
    areaId?: string;
    locationStatus?: PboLocationStatus | null;
  }
): Promise<Pbo[]> => {
  const uniqueIds = [...new Set(ids)];
  const now = Date.now();
  const updated: Pbo[] = [];
  for (const id of uniqueIds) {
    const prev = await getPbo(id);
    if (!prev) continue;
    const next: Pbo = {
      ...prev,
      ...(patch.areaId ? { areaId: patch.areaId } : {}),
      updatedAt: now,
    };
    if (patch.locationStatus === null) {
      delete next.locationStatus;
    } else if (patch.locationStatus !== undefined) {
      const normalized = normalizeLocationStatus(patch.locationStatus);
      if (normalized) next.locationStatus = normalized;
      else delete next.locationStatus;
    }
    updated.push(next);
  }
  if (updated.length > 0) {
    await bulkPut('pbos', updated);
  }
  return updated;
};

export const listPbosByArea = async (areaId: string) =>
  (await listPbos()).filter((p) => p.areaId === areaId).sort((a, b) => a.number.localeCompare(b.number, 'en', { numeric: true }));

// ---------- Linked record counts ----------
export const countCustomersByPbo = async (pboId: string) =>
  (await listCustomers()).filter((c) => c.pboId === pboId).length;
export const countFaultsByPbo = async (pboId: string) =>
  (await listFaults()).filter((f) => f.pboId === pboId).length;

// ---------- Fault Types ----------
export const listFaultTypes = () => getAll('faultTypes');
export const saveFaultType = (name: string, id?: string) =>
  put('faultTypes', { id: id ?? uid(), name, createdAt: Date.now() } satisfies FaultType);
export const deleteFaultType = (id: string) => remove('faultTypes', id);

// ---------- NAVIO SCAN Sheet Files ----------
export const listScanSheets = () => getAll('scanSheets');
export const getScanSheet = (id: string) => get('scanSheets', id);
export const saveScanSheet = (
  sheet: Omit<ScanSheet, 'id' | 'createdAt' | 'updatedAt'> & Partial<ScanSheet>
) => {
  const now = Date.now();
  const record: ScanSheet = {
    ...sheet,
    id: sheet.id ?? uid(),
    createdAt: sheet.createdAt ?? now,
    updatedAt: now,
  };
  return put('scanSheets', record).then(() => record);
};

// ---------- Fault/Visit status, work timer & transfer helpers ----------
function closeOpenSessions(sessions: Fault['workSessions'], now: number) {
  return (sessions ?? []).map((s) => (s.endedAt ? s : { ...s, endedAt: now }));
}

function totalClosedMs(sessions: Fault['workSessions']): number {
  return (sessions ?? []).reduce((sum, s) => {
    if (s.endedAt && s.endedAt >= s.startedAt) return sum + (s.endedAt - s.startedAt);
    return sum;
  }, 0);
}

export const startFaultWork = async (id: string) => {
  const fault = await get('faults', id);
  if (!fault) return;
  const now = Date.now();
  const sessions = [...(fault.workSessions ?? [])];
  if (!sessions.some((s) => !s.endedAt)) {
    sessions.push({ startedAt: now });
  }
  await put('faults', {
    ...fault,
    status: 'in_progress',
    startedAt: fault.startedAt ?? now,
    completedAt: undefined,
    workSessions: sessions,
    updatedAt: now,
  });
};

export const pauseFaultWork = async (id: string, nextStatus: FaultStatus = 'pending') => {
  const fault = await get('faults', id);
  if (!fault) return;
  const now = Date.now();
  const hasSessions = (fault.workSessions?.length ?? 0) > 0;
  const sessions = closeOpenSessions(fault.workSessions, now);
  const workDurationMs = hasSessions ? totalClosedMs(sessions) : fault.workDurationMs;
  const durationMinutes =
    typeof workDurationMs === 'number' && workDurationMs > 0
      ? Math.max(1, Math.round(workDurationMs / 60000))
      : fault.durationMinutes;

  await put('faults', {
    ...fault,
    status: nextStatus === 'completed' ? 'pending' : nextStatus,
    completedAt: undefined,
    ...(hasSessions ? { workSessions: sessions, workDurationMs, durationMinutes } : {}),
    updatedAt: now,
  });
};

export interface CompleteFaultExtras {
  actualFaultType?: string;
  signalDbm?: number;
  solution?: string;
  completionNotes?: string;
}

export const completeFaultWork = async (id: string, extras?: CompleteFaultExtras) => {
  const fault = await get('faults', id);
  if (!fault) return;
  const now = Date.now();
  const hasSessions = (fault.workSessions?.length ?? 0) > 0;
  const sessions = closeOpenSessions(fault.workSessions, now);
  const workDurationMs = hasSessions ? totalClosedMs(sessions) : fault.workDurationMs;
  const durationMinutes =
    typeof workDurationMs === 'number' && workDurationMs > 0
      ? Math.max(1, Math.round(workDurationMs / 60000))
      : fault.durationMinutes;

  const transfers = fault.transfers?.map((t) => (t.returnedAt ? t : { ...t, returnedAt: now }));

  const hasSignalUpdate =
    typeof extras?.signalDbm === 'number' && Number.isFinite(extras.signalDbm);
  const signalPatch = hasSignalUpdate
    ? appendSignalMeasurement(fault, extras!.signalDbm!, now)
    : {};

  await put('faults', {
    ...fault,
    status: 'completed',
    completedAt: fault.completedAt ?? now,
    ...(hasSessions ? { workSessions: sessions, workDurationMs, durationMinutes } : {}),
    ...(transfers ? { transfers } : {}),
    ...(extras?.actualFaultType?.trim() ? { actualFaultType: extras.actualFaultType.trim() } : {}),
    ...signalPatch,
    ...(extras?.solution?.trim() ? { solution: extras.solution.trim() } : {}),
    ...(extras?.completionNotes?.trim() ? { completionNotes: extras.completionNotes.trim() } : {}),
    updatedAt: now,
  });
};

export const transferFault = async (id: string, toTeam: string, notes?: string) => {
  const fault = await get('faults', id);
  if (!fault) return;
  const team = toTeam.trim();
  if (!team) return;
  const now = Date.now();

  const hasSessions = (fault.workSessions?.length ?? 0) > 0;
  const sessions = closeOpenSessions(fault.workSessions, now);
  const workDurationMs = hasSessions ? totalClosedMs(sessions) : fault.workDurationMs;

  const existingTransfers = (fault.transfers ?? []).map((t) =>
    t.returnedAt ? t : { ...t, returnedAt: now }
  );
  existingTransfers.push({
    id: uid(),
    toTeam: team,
    transferredAt: now,
    notes: notes?.trim() || undefined,
  });

  await put('faults', {
    ...fault,
    status: fault.status === 'completed' ? 'in_progress' : fault.status,
    completedAt: fault.status === 'completed' ? undefined : fault.completedAt,
    ...(hasSessions ? { workSessions: sessions, workDurationMs } : {}),
    transfers: existingTransfers,
    updatedAt: now,
  });
};

export const returnFaultFromTransfer = async (id: string, resultNotes?: string) => {
  const fault = await get('faults', id);
  if (!fault || !fault.transfers || fault.transfers.length === 0) return;
  const now = Date.now();
  const transfers = fault.transfers.map((t, idx) => {
    if (idx === fault.transfers!.length - 1 && !t.returnedAt) {
      return {
        ...t,
        returnedAt: now,
        resultNotes: resultNotes?.trim() || t.resultNotes,
      };
    }
    return t;
  });
  await put('faults', { ...fault, transfers, updatedAt: now });
};

export const setStatusFault = async (id: string, status: FaultStatus) => {
  if (status === 'in_progress') {
    await startFaultWork(id);
    return;
  }
  if (status === 'completed') {
    await completeFaultWork(id);
    return;
  }
  await pauseFaultWork(id, 'pending');
};

export const startVisitWork = async (id: string) => {
  const visit = await get('visits', id);
  if (!visit) return;
  const now = Date.now();
  const sessions = [...(visit.workSessions ?? [])];
  if (!sessions.some((s) => !s.endedAt)) {
    sessions.push({ startedAt: now });
  }
  await put('visits', {
    ...visit,
    status: 'in_progress',
    startedAt: visit.startedAt ?? now,
    completedAt: undefined,
    workSessions: sessions,
    updatedAt: now,
  });
};

export const pauseVisitWork = async (id: string) => {
  const visit = await get('visits', id);
  if (!visit) return;
  const now = Date.now();
  const hasSessions = (visit.workSessions?.length ?? 0) > 0;
  const sessions = closeOpenSessions(visit.workSessions, now);
  const workDurationMs = hasSessions ? totalClosedMs(sessions) : visit.workDurationMs;
  const durationMinutes =
    typeof workDurationMs === 'number' && workDurationMs > 0
      ? Math.max(1, Math.round(workDurationMs / 60000))
      : visit.durationMinutes;

  await put('visits', {
    ...visit,
    status: 'pending',
    completedAt: undefined,
    ...(hasSessions ? { workSessions: sessions, workDurationMs, durationMinutes } : {}),
    updatedAt: now,
  });
};

export const completeVisitWork = async (id: string) => {
  const visit = await get('visits', id);
  if (!visit) return;
  const now = Date.now();
  const hasSessions = (visit.workSessions?.length ?? 0) > 0;
  const sessions = closeOpenSessions(visit.workSessions, now);
  const workDurationMs = hasSessions ? totalClosedMs(sessions) : visit.workDurationMs;
  const durationMinutes =
    typeof workDurationMs === 'number' && workDurationMs > 0
      ? Math.max(1, Math.round(workDurationMs / 60000))
      : visit.durationMinutes;

  await put('visits', {
    ...visit,
    status: 'completed',
    completedAt: visit.completedAt ?? now,
    ...(hasSessions ? { workSessions: sessions, workDurationMs, durationMinutes } : {}),
    updatedAt: now,
  });
};

export const setStatusVisit = async (id: string, status: VisitStatus) => {
  if (status === 'in_progress') {
    await startVisitWork(id);
    return;
  }
  if (status === 'completed') {
    await completeVisitWork(id);
    return;
  }
  await pauseVisitWork(id);
};

// ---------- Backup / Restore ----------
function collectPhotos(items: { photos?: Photo[] }[]): Map<string, Blob> {
  const map = new Map<string, Blob>();
  for (const item of items) {
    for (const photo of item.photos ?? []) {
      if (photo && photo.id && photo.blob instanceof Blob) {
        map.set(photo.id, photo.blob);
      }
    }
  }
  return map;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function base64ToBlob(base64: string, type: string): Blob {
  if (typeof base64 !== 'string') throw new Error('invalid');
  const commaIdx = base64.indexOf(',');
  const data = commaIdx >= 0 ? base64.slice(commaIdx + 1) : base64;
  if (!data) throw new Error('invalid');
  const bin = atob(data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

export async function exportBackup(): Promise<Blob> {
  const [customers, faults, visits, neighborhoods, faultTypes, areas, pbos, scanSheets] = await Promise.all([
    listCustomers(),
    listFaults(),
    listVisits(),
    listNeighborhoods(),
    listFaultTypes(),
    listAreas(),
    listPbos(),
    listScanSheets(),
  ]);

  const photoMap = collectPhotos([...customers, ...faults, ...neighborhoods]);
  const photos: Record<string, string> = {};
  for (const [id, blob] of photoMap) {
    photos[id] = await blobToBase64(blob);
  }

  const mergeRules = loadMergeRules();
  const ignoredSuggestions = loadIgnoredSuggestions();
  const mapNotes = loadMapNotes();
  const pboImportHistory = loadImportHistory();
  let lang: AppLang | undefined;
  try {
    const rawLang = typeof window !== 'undefined' ? window.localStorage.getItem(LANGUAGE_STORAGE_KEY) : null;
    if (rawLang === 'ar' || rawLang === 'fr') lang = rawLang;
  } catch {
    // Ignore storage access errors
  }
  const settings: NonNullable<BackupData['data']['settings']> = {
    ...(lang ? { lang } : {}),
    backupReminder: loadBackupReminderState(),
    searchPrefs: loadSearchOptions(),
    driveBackupSettings: loadDriveBackupSettings(),
  };

  const backup: BackupData = {
    app: 'fibernexa',
    version: DB_VERSION_TAG,
    exportedAt: Date.now(),
    data: {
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
      mapNotes,
      pboImportHistory,
      settings,
    },
  };
  return new Blob([JSON.stringify({ ...backup, photos })], { type: 'application/json' });
}

export async function restoreBackup(file: File): Promise<void> {
  const text = await file.text();
  const parsed = JSON.parse(text) as BackupData & { photos?: Record<string, string> };

  if (!parsed || parsed.app !== 'fibernexa' || !parsed.data || typeof parsed.data !== 'object') {
    throw new Error('invalid');
  }

  const asArray = <T>(val: unknown, required = false): T[] => {
    if (val === undefined || val === null) {
      if (required) throw new Error('invalid');
      return [];
    }
    if (!Array.isArray(val)) throw new Error('invalid');
    return val as T[];
  };

  // Validate all collections and decode every photo in memory BEFORE touching existing DB data.
  const rawCustomers = asArray<Customer & { photosBefore?: Photo[]; photosAfter?: Photo[] }>(parsed.data.customers);
  const rawFaults = asArray<Fault & { photosBefore?: Photo[]; photosAfter?: Photo[] }>(parsed.data.faults);
  const rawVisits = asArray<Visit>(parsed.data.visits);
  const rawNeighborhoods = asArray<Neighborhood & { photosBefore?: Photo[]; photosAfter?: Photo[] }>(parsed.data.neighborhoods);
  const rawFaultTypes = asArray<FaultType>(parsed.data.faultTypes);
  const rawAreas = asArray<Area>(parsed.data.areas);
  const rawPbos = asArray<Pbo>(parsed.data.pbos);
  const rawScanSheets = asArray<ScanSheet>(parsed.data.scanSheets);
  const hasMergeRules = parsed.data.mergeRules !== undefined && parsed.data.mergeRules !== null;
  const rawMergeRules = hasMergeRules ? asArray<MergeRule>(parsed.data.mergeRules) : null;
  const hasIgnoredSuggestions =
    parsed.data.ignoredSuggestions !== undefined && parsed.data.ignoredSuggestions !== null;
  const rawIgnoredSuggestions = hasIgnoredSuggestions
    ? asArray<IgnoredSuggestion>(parsed.data.ignoredSuggestions)
    : null;

  const photoBlobs = new Map<string, Blob>();
  if (parsed.photos && typeof parsed.photos === 'object') {
    for (const [id, base64] of Object.entries(parsed.photos)) {
      if (typeof base64 !== 'string') throw new Error('invalid');
      const colonIdx = base64.indexOf(':');
      const semiIdx = base64.indexOf(';');
      const type =
        colonIdx >= 0 && semiIdx > colonIdx
          ? base64.slice(colonIdx + 1, semiIdx)
          : 'image/jpeg';
      photoBlobs.set(id, base64ToBlob(base64, type));
    }
  }

  const revive = <T extends { photos?: Photo[] }>(item: T & { photosBefore?: Photo[]; photosAfter?: Photo[] }): T => {
    const reviver = (p: { id: string; type?: string }): Photo => {
      const mime = p.type || 'image/jpeg';
      return {
        id: p.id,
        type: mime,
        blob: photoBlobs.get(p.id) ?? new Blob([], { type: mime }),
      };
    };
    const legacy = [
      ...(Array.isArray(item.photosBefore) ? item.photosBefore : []),
      ...(Array.isArray(item.photosAfter) ? item.photosAfter : []),
    ].map(reviver);
    const photos = Array.isArray(item.photos) ? item.photos.map(reviver) : legacy;
    const { photosBefore: _b, photosAfter: _a, ...rest } = item; // eslint-disable-line @typescript-eslint/no-unused-vars
    return { ...(rest as T), photos };
  };

  const revivedCustomers = rawCustomers.map(revive);
  const revivedFaults = rawFaults.map(revive).map(normalizeFault);
  const revivedNeighborhoods = rawNeighborhoods.map(revive);

  await clearAll();

  await Promise.all([
    bulkPut('customers', revivedCustomers),
    bulkPut('faults', revivedFaults),
    bulkPut('visits', rawVisits),
    bulkPut('neighborhoods', revivedNeighborhoods),
    bulkPut('faultTypes', rawFaultTypes),
    // Older backup files predate areas/pbos/scanSheets; restore them only when present.
    bulkPut('areas', rawAreas),
    bulkPut('pbos', rawPbos.map(sanitizePboRecord)),
    bulkPut('scanSheets', rawScanSheets),
  ]);

  if (rawMergeRules) {
    const validRules = rawMergeRules.filter(
      (item): item is MergeRule =>
        Boolean(item) &&
        typeof item === 'object' &&
        (item.kind === 'area' || item.kind === 'pbo') &&
        typeof item.id === 'string' &&
        typeof item.oldKey === 'string' &&
        typeof item.oldName === 'string' &&
        typeof item.targetId === 'string' &&
        typeof item.targetName === 'string'
    );
    saveMergeRules(validRules);
  }

  if (rawIgnoredSuggestions) {
    saveIgnoredSuggestions(sanitizeIgnoredSuggestions(rawIgnoredSuggestions));
  }

  if (parsed.data.mapNotes !== undefined && parsed.data.mapNotes !== null) {
    saveMapNotes(sanitizeMapNotes(parsed.data.mapNotes));
  }

  if (parsed.data.pboImportHistory !== undefined && parsed.data.pboImportHistory !== null) {
    saveImportHistory(sanitizeImportHistory(parsed.data.pboImportHistory));
  }

  if (parsed.data.settings && typeof parsed.data.settings === 'object') {
    const s = parsed.data.settings;
    if (s.lang === 'ar' || s.lang === 'fr') {
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          window.localStorage.setItem(LANGUAGE_STORAGE_KEY, s.lang);
        }
      } catch {
        // Ignore storage errors
      }
    }
    if (s.backupReminder && typeof s.backupReminder === 'object') {
      const br = s.backupReminder as Partial<BackupReminderState>;
      const current = loadBackupReminderState();
      const validInterval =
        br.intervalDays === 1 ||
        br.intervalDays === 3 ||
        br.intervalDays === 7 ||
        br.intervalDays === 14 ||
        br.intervalDays === 30
          ? br.intervalDays
          : current.intervalDays;
      saveBackupReminderState({
        ...current,
        enabled: typeof br.enabled === 'boolean' ? br.enabled : current.enabled,
        intervalDays: validInterval,
        systemNotificationsEnabled:
          typeof br.systemNotificationsEnabled === 'boolean'
            ? br.systemNotificationsEnabled
            : current.systemNotificationsEnabled,
      });
    }
    if (s.searchPrefs && typeof s.searchPrefs === 'object') {
      saveSearchOptions(s.searchPrefs as SearchUiOptions);
    }
    if (s.driveBackupSettings && typeof s.driveBackupSettings === 'object') {
      saveDriveBackupSettings(sanitizeDriveBackupSettings(s.driveBackupSettings));
    }
  }
}

export type { Schema };
