import { sanitizePboRecord } from './pboLocation';
import type { Pbo } from './types';

export type PboImportEntryAction = 'created' | 'linked' | 'replaced';

export interface PboImportBatchEntry {
  id: string;
  pboId: string;
  action: PboImportEntryAction;
  areaCodeAtImport: string;
  pboNumberAtImport: string;
  previousPbo?: Pbo;
  importedSnapshot: Pbo;
  undone?: boolean;
  undoneAt?: number;
}

export interface PboImportBatch {
  id: string;
  fileName: string;
  importedAt: number;
  createdAreaIds: string[];
  entries: PboImportBatchEntry[];
  summary: {
    created: number;
    linked: number;
    replaced: number;
    createdAreas: number;
  };
  undoneAt?: number;
}

export interface PboImportUndoSnapshot {
  importedAt: number;
  createdAreaIds: string[];
  createdPboIds: string[];
  previousPbos: Pbo[];
  summary: {
    created: number;
    linked: number;
    replaced: number;
    createdAreas: number;
  };
}

export const PBO_IMPORT_UNDO_STORAGE_KEY = 'navio_pbo_import_undo_v1';
export const PBO_IMPORT_UNDO_EVENT = 'navio-pbo-import-undo-change';
export const PBO_IMPORT_HISTORY_STORAGE_KEY = 'navio_pbo_import_history_v1';
export const PBO_IMPORT_HISTORY_EVENT = 'navio-pbo-import-history-change';

export function sanitizeImportHistory(raw: unknown): PboImportBatch[] {
  if (!Array.isArray(raw)) return [];
  const validActions = new Set<string>(['created', 'linked', 'replaced']);
  const out: PboImportBatch[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const b = item as Partial<PboImportBatch>;
    if (typeof b.id !== 'string' || typeof b.importedAt !== 'number' || !Array.isArray(b.entries)) {
      continue;
    }
    const entries: PboImportBatchEntry[] = [];
    for (const e of b.entries) {
      if (!e || typeof e !== 'object') continue;
      const entry = e as Partial<PboImportBatchEntry>;
      if (
        typeof entry.id !== 'string' ||
        typeof entry.pboId !== 'string' ||
        !validActions.has(String(entry.action)) ||
        !entry.importedSnapshot ||
        typeof entry.importedSnapshot !== 'object'
      ) {
        continue;
      }
      entries.push({
        id: entry.id,
        pboId: entry.pboId,
        action: entry.action as PboImportEntryAction,
        areaCodeAtImport: typeof entry.areaCodeAtImport === 'string' ? entry.areaCodeAtImport : '',
        pboNumberAtImport: typeof entry.pboNumberAtImport === 'string' ? entry.pboNumberAtImport : '',
        ...(entry.previousPbo && typeof entry.previousPbo === 'object'
          ? { previousPbo: sanitizePboRecord(entry.previousPbo as Pbo) }
          : {}),
        importedSnapshot: sanitizePboRecord(entry.importedSnapshot as Pbo),
        ...(entry.undone ? { undone: true } : {}),
        ...(typeof entry.undoneAt === 'number' ? { undoneAt: entry.undoneAt } : {}),
      });
    }
    const sum = b.summary && typeof b.summary === 'object' ? b.summary : undefined;
    out.push({
      id: b.id,
      fileName: typeof b.fileName === 'string' && b.fileName.trim() ? b.fileName.trim() : 'import',
      importedAt: b.importedAt,
      createdAreaIds: Array.isArray(b.createdAreaIds)
        ? b.createdAreaIds.filter((id): id is string => typeof id === 'string')
        : [],
      entries,
      summary: {
        created:
          typeof sum?.created === 'number'
            ? sum.created
            : entries.filter((e) => e.action === 'created').length,
        linked:
          typeof sum?.linked === 'number'
            ? sum.linked
            : entries.filter((e) => e.action === 'linked').length,
        replaced:
          typeof sum?.replaced === 'number'
            ? sum.replaced
            : entries.filter((e) => e.action === 'replaced').length,
        createdAreas: typeof sum?.createdAreas === 'number' ? sum.createdAreas : 0,
      },
      ...(typeof b.undoneAt === 'number' ? { undoneAt: b.undoneAt } : {}),
    });
  }
  return out.sort((a, b) => b.importedAt - a.importedAt);
}

export function loadImportHistory(): PboImportBatch[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(PBO_IMPORT_HISTORY_STORAGE_KEY);
    if (!raw) return [];
    return sanitizeImportHistory(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function saveImportHistory(batches: PboImportBatch[]): PboImportBatch[] {
  const sorted = [...batches].sort((a, b) => b.importedAt - a.importedAt);
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(PBO_IMPORT_HISTORY_STORAGE_KEY, JSON.stringify(sorted));
      window.dispatchEvent(new CustomEvent(PBO_IMPORT_HISTORY_EVENT, { detail: sorted }));
      // Keep legacy last-undo key synced with the newest non-undone batch.
      const latestActive = sorted.find((b) => !b.undoneAt && b.entries.some((e) => !e.undone));
      if (latestActive) {
        const activeEntries = latestActive.entries.filter((e) => !e.undone);
        const snap: PboImportUndoSnapshot = {
          importedAt: latestActive.importedAt,
          createdAreaIds: latestActive.createdAreaIds,
          createdPboIds: activeEntries.filter((e) => e.action === 'created').map((e) => e.pboId),
          previousPbos: activeEntries
            .filter((e) => e.action !== 'created' && e.previousPbo)
            .map((e) => e.previousPbo as Pbo),
          summary: {
            created: activeEntries.filter((e) => e.action === 'created').length,
            linked: activeEntries.filter((e) => e.action === 'linked').length,
            replaced: activeEntries.filter((e) => e.action === 'replaced').length,
            createdAreas: latestActive.summary.createdAreas,
          },
        };
        window.localStorage.setItem(PBO_IMPORT_UNDO_STORAGE_KEY, JSON.stringify(snap));
        window.dispatchEvent(new CustomEvent(PBO_IMPORT_UNDO_EVENT, { detail: snap }));
      } else {
        window.localStorage.removeItem(PBO_IMPORT_UNDO_STORAGE_KEY);
        window.dispatchEvent(new CustomEvent(PBO_IMPORT_UNDO_EVENT, { detail: null }));
      }
    } catch {
      // Ignore storage quota errors
    }
  }
  return sorted;
}

export function loadLastImportUndo(): PboImportUndoSnapshot | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(PBO_IMPORT_UNDO_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PboImportUndoSnapshot;
    if (
      !parsed ||
      typeof parsed.importedAt !== 'number' ||
      !Array.isArray(parsed.createdAreaIds) ||
      !Array.isArray(parsed.createdPboIds) ||
      !Array.isArray(parsed.previousPbos)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveLastImportUndo(snapshot: PboImportUndoSnapshot | null): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    if (snapshot) {
      window.localStorage.setItem(PBO_IMPORT_UNDO_STORAGE_KEY, JSON.stringify(snapshot));
    } else {
      window.localStorage.removeItem(PBO_IMPORT_UNDO_STORAGE_KEY);
    }
    window.dispatchEvent(new CustomEvent(PBO_IMPORT_UNDO_EVENT, { detail: snapshot }));
  } catch {
    // Ignore storage quota errors
  }
}
