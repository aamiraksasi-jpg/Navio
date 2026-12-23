import { bulkPut, get, put, remove } from './db';
import { normalizeAreaKey, normalizePboKey } from './areaPboRules';
import {
  hasPboLocation,
  isEstimatedStatus,
  isMeasuredStatus,
  isValidLatLng,
  isWithinAlgeriaBounds,
  normalizeLocationStatus,
  roundCoord,
  sanitizePboRecord,
} from './pboLocation';
import { canDeleteArea, listPbos, saveArea, savePbo, savePboLocation } from './repo';
import {
  loadImportHistory,
  loadLastImportUndo,
  PBO_IMPORT_HISTORY_EVENT,
  PBO_IMPORT_HISTORY_STORAGE_KEY,
  PBO_IMPORT_UNDO_EVENT,
  PBO_IMPORT_UNDO_STORAGE_KEY,
  sanitizeImportHistory,
  saveImportHistory,
  saveLastImportUndo,
  type PboImportBatch,
  type PboImportBatchEntry,
  type PboImportEntryAction,
  type PboImportUndoSnapshot,
} from './importHistoryStore';
import type { Area, Pbo, PboLocationStatus } from './types';

export {
  loadImportHistory,
  loadLastImportUndo,
  PBO_IMPORT_HISTORY_EVENT,
  PBO_IMPORT_HISTORY_STORAGE_KEY,
  PBO_IMPORT_UNDO_EVENT,
  PBO_IMPORT_UNDO_STORAGE_KEY,
  sanitizeImportHistory,
  saveImportHistory,
  saveLastImportUndo,
  type PboImportBatch,
  type PboImportBatchEntry,
  type PboImportEntryAction,
  type PboImportUndoSnapshot,
};

export type ImportFileFormat = 'csv' | 'kml' | 'geojson';

export type CsvImportField =
  | 'area'
  | 'pbo'
  | 'lat'
  | 'lng'
  | 'status'
  | 'accuracy'
  | 'ports'
  | 'note'
  | 'plan_site'
  | 'plan_x_pt'
  | 'plan_y_pt';

export const REQUIRED_CSV_FIELDS: CsvImportField[] = ['area', 'pbo', 'lat', 'lng'];

export const ALL_CSV_FIELDS: CsvImportField[] = [
  'area',
  'pbo',
  'lat',
  'lng',
  'status',
  'accuracy',
  'ports',
  'note',
  'plan_site',
  'plan_x_pt',
  'plan_y_pt',
];

export type CsvColumnMapping = Partial<Record<CsvImportField, number>>;

export interface ParsedCsvTable {
  headers: string[];
  rows: string[][];
  delimiter: ',' | ';' | '\t';
}

export interface ImportDraftRow {
  id: string;
  rowIndex: number;
  area: string;
  pbo: string;
  latRaw: string;
  lngRaw: string;
  status?: PboLocationStatus;
  accuracy?: number;
  ports?: number;
  note: string;
  plan_site?: string;
  plan_x_pt?: number;
  plan_y_pt?: number;
}

export type ImportRowKind = 'new' | 'link_existing' | 'conflict' | 'rejected';

export interface EvaluatedImportRow {
  row: ImportDraftRow;
  kind: ImportRowKind;
  reason?: string;
  areaKey: string;
  pboKey: string;
  lat?: number;
  lng?: number;
  matchedArea?: Area;
  matchedPbo?: Pbo;
  isNewArea: boolean;
  blockedMeasuredOverwrite: boolean;
}

export interface ExecutePboImportResult {
  batchId?: string;
  created: number;
  linked: number;
  replaced: number;
  createdAreas: number;
  skipped: number;
}

function stripBom(text: string): string {
  return text.replace(/^\uFEFF/, '');
}

function toAsciiNumberString(raw: string): string {
  return raw
    .replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (c) => String(c.charCodeAt(0) - 0x06f0))
    .replace(/\u066B/g, '.')
    .replace(/,/g, '.')
    .trim();
}

function parseFiniteNumber(raw: string | number | undefined | null): number | undefined {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : undefined;
  if (typeof raw !== 'string') return undefined;
  const cleaned = toAsciiNumberString(raw);
  if (!cleaned) return undefined;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : undefined;
}

function parsePorts(raw: string | number | undefined | null): number | undefined {
  const n = parseFiniteNumber(raw);
  if (n === undefined) return undefined;
  if (n === 8 || n === 16) return n;
  return undefined;
}

export function detectImportFileFormat(fileName: string, content: string): ImportFileFormat | null {
  const lower = fileName.trim().toLowerCase();
  if (lower.endsWith('.kml')) return 'kml';
  if (lower.endsWith('.geojson') || lower.endsWith('.json')) return 'geojson';
  if (lower.endsWith('.csv') || lower.endsWith('.txt')) return 'csv';

  const sample = stripBom(content).trimStart();
  if (sample.startsWith('{') || sample.startsWith('[')) return 'geojson';
  if (sample.startsWith('<?xml') || /<kml[\s>]/i.test(sample.slice(0, 400))) return 'kml';
  if (sample.length > 0) return 'csv';
  return null;
}

function detectDelimiter(headerLine: string): ',' | ';' | '\t' {
  let inQuotes = false;
  let commas = 0;
  let semis = 0;
  let tabs = 0;
  for (let i = 0; i < headerLine.length; i++) {
    const ch = headerLine[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (!inQuotes) {
      if (ch === ',') commas++;
      else if (ch === ';') semis++;
      else if (ch === '\t') tabs++;
    }
  }
  if (tabs >= commas && tabs >= semis && tabs > 0) return '\t';
  if (semis > commas) return ';';
  return ',';
}

/**
 * RFC-4180 compliant offline CSV parser supporting UTF-8 (with/without BOM),
 * Arabic text, quoted commas/newlines, and escaped double quotes.
 */
export function parseCsvTable(rawText: string): ParsedCsvTable {
  const text = stripBom(rawText);
  const firstNl = text.search(/\r?\n/);
  const firstLine = firstNl >= 0 ? text.slice(0, firstNl) : text;
  const delimiter = detectDelimiter(firstLine);

  const records: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((c) => c.trim() !== '')) records.push(row);
      row = [];
    } else if (ch === '\n') {
      row.push(field);
      field = '';
      if (row.some((c) => c.trim() !== '')) records.push(row);
      row = [];
    } else {
      field += ch;
    }
  }

  row.push(field);
  if (row.some((c) => c.trim() !== '')) records.push(row);

  if (records.length === 0) {
    return { headers: [], rows: [], delimiter };
  }
  const headers = records[0].map((h) => h.trim());
  const rows = records.slice(1);
  return { headers, rows, delimiter };
}

function normalizeHeaderToken(raw: string): string {
  return raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
}

export function autoMapCsvHeaders(headers: string[]): {
  mapping: CsvColumnMapping;
  needsMapping: boolean;
} {
  const mapping: CsvColumnMapping = {};
  const exactNormHeaders = headers.map(normalizeHeaderToken);

  for (const field of ALL_CSV_FIELDS) {
    const idx = exactNormHeaders.indexOf(field);
    if (idx >= 0) {
      mapping[field] = idx;
    }
  }

  const allRequiredMatched = REQUIRED_CSV_FIELDS.every((f) => typeof mapping[f] === 'number');
  return { mapping, needsMapping: !allRequiredMatched };
}

export function buildDraftRowsFromCsv(
  table: ParsedCsvTable,
  mapping: CsvColumnMapping
): ImportDraftRow[] {
  const getCell = (cells: string[], field: CsvImportField): string => {
    const idx = mapping[field];
    if (typeof idx !== 'number' || idx < 0 || idx >= cells.length) return '';
    return (cells[idx] ?? '').trim();
  };

  return table.rows.map((cells, i) => {
    const statusRaw = getCell(cells, 'status');
    const acc = parseFiniteNumber(getCell(cells, 'accuracy'));
    const ports = parsePorts(getCell(cells, 'ports'));
    const planSite = getCell(cells, 'plan_site');
    const planX = parseFiniteNumber(getCell(cells, 'plan_x_pt'));
    const planY = parseFiniteNumber(getCell(cells, 'plan_y_pt'));
    return {
      id: `csv-${i + 1}-${Math.random().toString(36).slice(2, 6)}`,
      rowIndex: i + 2, // 1-based including header row
      area: getCell(cells, 'area'),
      pbo: getCell(cells, 'pbo'),
      latRaw: getCell(cells, 'lat'),
      lngRaw: getCell(cells, 'lng'),
      ...(statusRaw ? { status: normalizeLocationStatus(statusRaw) } : {}),
      ...(acc !== undefined && acc >= 0 ? { accuracy: Math.round(acc * 10) / 10 } : {}),
      ...(ports !== undefined ? { ports } : {}),
      note: getCell(cells, 'note'),
      ...(planSite ? { plan_site: planSite } : {}),
      ...(planX !== undefined ? { plan_x_pt: planX } : {}),
      ...(planY !== undefined ? { plan_y_pt: planY } : {}),
    };
  });
}

/**
 * Parses a placemark / feature name formatted as "الحي PBO الرقم"
 * (strictly preserves suffixes like "299-1").
 */
export function parseAreaPboName(rawName: string): { area: string; pbo: string } {
  const trimmed = rawName.trim();
  if (!trimmed) return { area: '', pbo: '' };
  const match = /^(.+?)\s+PBO\s+(.+)$/i.exec(trimmed);
  if (match) {
    return { area: match[1].trim(), pbo: match[2].trim() };
  }
  return { area: '', pbo: '' };
}

function getExtendedDataMap(placemark: Element): Record<string, string> {
  const map: Record<string, string> = {};
  const dataEls = placemark.getElementsByTagName('Data');
  for (let i = 0; i < dataEls.length; i++) {
    const el = dataEls[i];
    const key = normalizeHeaderToken(el.getAttribute('name') || '');
    if (!key) continue;
    const valEl = el.getElementsByTagName('value')[0];
    map[key] = (valEl?.textContent ?? el.textContent ?? '').trim();
  }
  const simpleEls = placemark.getElementsByTagName('SimpleData');
  for (let i = 0; i < simpleEls.length; i++) {
    const el = simpleEls[i];
    const key = normalizeHeaderToken(el.getAttribute('name') || '');
    if (!key) continue;
    map[key] = (el.textContent ?? '').trim();
  }
  return map;
}

export function parseKmlDraftRows(rawText: string): ImportDraftRow[] {
  const text = stripBom(rawText);
  const parser = new DOMParser();
  const doc = parser.parseFromString(text, 'text/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) {
    throw new Error('ملف KML غير صالح أو تالف.');
  }

  let placemarks = doc.getElementsByTagName('Placemark');
  if (placemarks.length === 0) {
    placemarks = doc.getElementsByTagNameNS('*', 'Placemark');
  }

  const rows: ImportDraftRow[] = [];
  for (let i = 0; i < placemarks.length; i++) {
    const pm = placemarks[i];
    const nameText = pm.getElementsByTagName('name')[0]?.textContent?.trim() ?? '';
    const descText = pm.getElementsByTagName('description')[0]?.textContent?.trim() ?? '';
    const ext = getExtendedDataMap(pm);

    const parsedName = parseAreaPboName(nameText);
    const area = (ext.area || parsedName.area).trim();
    const pbo = (ext.pbo || parsedName.pbo).trim();

    let latRaw = '';
    let lngRaw = '';
    const pointEl = pm.getElementsByTagName('Point')[0];
    const coordText = pointEl?.getElementsByTagName('coordinates')[0]?.textContent?.trim() ?? '';
    if (coordText) {
      // KML order is longitude,latitude[,altitude]
      const parts = coordText.split(/[\s,]+/).filter(Boolean);
      if (parts.length >= 2) {
        lngRaw = parts[0];
        latRaw = parts[1];
      }
    }

    const status = normalizeLocationStatus(ext.status);
    const acc = parseFiniteNumber(ext.accuracy);
    const ports = parsePorts(ext.ports);
    const planSite = ext.plan_site?.trim() || undefined;
    const planX = parseFiniteNumber(ext.plan_x_pt);
    const planY = parseFiniteNumber(ext.plan_y_pt);

    rows.push({
      id: `kml-${i + 1}-${Math.random().toString(36).slice(2, 6)}`,
      rowIndex: i + 1,
      area,
      pbo,
      latRaw,
      lngRaw,
      ...(status ? { status } : {}),
      ...(acc !== undefined && acc >= 0 ? { accuracy: Math.round(acc * 10) / 10 } : {}),
      ...(ports !== undefined ? { ports } : {}),
      note: (ext.note || descText).trim(),
      ...(planSite ? { plan_site: planSite } : {}),
      ...(planX !== undefined ? { plan_x_pt: planX } : {}),
      ...(planY !== undefined ? { plan_y_pt: planY } : {}),
    });
  }

  return rows;
}

export function parseGeoJsonDraftRows(rawText: string): ImportDraftRow[] {
  const text = stripBom(rawText);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('ملف GeoJSON غير صالح أو تالف.');
  }

  const features: Array<{ geometry?: { type?: string; coordinates?: unknown }; properties?: Record<string, unknown> }> = [];
  if (parsed && typeof parsed === 'object') {
    const obj = parsed as { type?: string; features?: unknown };
    if (obj.type === 'FeatureCollection' && Array.isArray(obj.features)) {
      for (const f of obj.features) {
        if (f && typeof f === 'object') features.push(f as (typeof features)[number]);
      }
    } else if (obj.type === 'Feature') {
      features.push(obj as (typeof features)[number]);
    } else if (Array.isArray(parsed)) {
      for (const f of parsed) {
        if (f && typeof f === 'object') features.push(f as (typeof features)[number]);
      }
    }
  }

  return features.map((feat, i) => {
    const props = feat.properties && typeof feat.properties === 'object' ? feat.properties : {};
    const getPropStr = (key: string): string => {
      const val = props[key];
      if (val === undefined || val === null) return '';
      return String(val).trim();
    };
    const parsedName = parseAreaPboName(getPropStr('name'));
    const area = (getPropStr('area') || parsedName.area).trim();
    const pbo = (getPropStr('pbo') || parsedName.pbo).trim();

    let latRaw = '';
    let lngRaw = '';
    if (
      feat.geometry?.type === 'Point' &&
      Array.isArray(feat.geometry.coordinates) &&
      feat.geometry.coordinates.length >= 2
    ) {
      // GeoJSON order is [longitude, latitude]
      lngRaw = String(feat.geometry.coordinates[0] ?? '').trim();
      latRaw = String(feat.geometry.coordinates[1] ?? '').trim();
    }

    const status = normalizeLocationStatus(getPropStr('status'));
    const acc = parseFiniteNumber(props.accuracy as string | number | undefined);
    const ports = parsePorts(props.ports as string | number | undefined);
    const planSite = getPropStr('plan_site') || undefined;
    const planX = parseFiniteNumber(props.plan_x_pt as string | number | undefined);
    const planY = parseFiniteNumber(props.plan_y_pt as string | number | undefined);

    return {
      id: `geo-${i + 1}-${Math.random().toString(36).slice(2, 6)}`,
      rowIndex: i + 1,
      area,
      pbo,
      latRaw,
      lngRaw,
      ...(status ? { status } : {}),
      ...(acc !== undefined && acc >= 0 ? { accuracy: Math.round(acc * 10) / 10 } : {}),
      ...(ports !== undefined ? { ports } : {}),
      note: getPropStr('note'),
      ...(planSite ? { plan_site: planSite } : {}),
      ...(planX !== undefined ? { plan_x_pt: planX } : {}),
      ...(planY !== undefined ? { plan_y_pt: planY } : {}),
    };
  });
}

/**
 * Classifies every row strictly by exact (normalizeAreaKey(area) + normalizePboKey(pbo)).
 * Never merges distinct numbers (e.g., 299 vs 299-1) or across different areas.
 */
export function evaluateImportRows(
  rows: ImportDraftRow[],
  areas: Area[],
  pbos: Pbo[]
): EvaluatedImportRow[] {
  const areaByKey = new Map<string, Area>();
  for (const a of areas) {
    areaByKey.set(normalizeAreaKey(a.code), a);
  }

  const pboByAreaAndNum = new Map<string, Pbo>();
  for (const p of pbos) {
    pboByAreaAndNum.set(`${p.areaId}::${normalizePboKey(p.number)}`, p);
  }

  const seenInFile = new Set<string>();

  return rows.map((row) => {
    const areaTrimmed = row.area.trim();
    const pboTrimmed = row.pbo.trim();
    const areaKey = normalizeAreaKey(areaTrimmed);
    const pboKey = normalizePboKey(pboTrimmed);

    if (!areaTrimmed) {
      return {
        row,
        kind: 'rejected',
        reason: 'الحي مفقود',
        areaKey,
        pboKey,
        isNewArea: false,
        blockedMeasuredOverwrite: false,
      };
    }
    if (!pboTrimmed) {
      return {
        row,
        kind: 'rejected',
        reason: 'رقم PBO مفقود',
        areaKey,
        pboKey,
        isNewArea: false,
        blockedMeasuredOverwrite: false,
      };
    }

    const latNum = parseFiniteNumber(row.latRaw);
    const lngNum = parseFiniteNumber(row.lngRaw);
    if (latNum === undefined || lngNum === undefined || !isValidLatLng(latNum, lngNum)) {
      return {
        row,
        kind: 'rejected',
        reason: 'إحداثيات غير صالحة',
        areaKey,
        pboKey,
        isNewArea: false,
        blockedMeasuredOverwrite: false,
      };
    }

    if (!isWithinAlgeriaBounds(latNum, lngNum)) {
      return {
        row,
        kind: 'rejected',
        reason: 'إحداثيات خارج الجزائر',
        areaKey,
        pboKey,
        lat: roundCoord(latNum),
        lng: roundCoord(lngNum),
        isNewArea: false,
        blockedMeasuredOverwrite: false,
      };
    }

    const lat = roundCoord(latNum);
    const lng = roundCoord(lngNum);
    const pairKey = `${areaKey}::${pboKey}`;

    if (seenInFile.has(pairKey)) {
      return {
        row,
        kind: 'rejected',
        reason: 'مكرر داخل نفس الملف',
        areaKey,
        pboKey,
        lat,
        lng,
        isNewArea: false,
        blockedMeasuredOverwrite: false,
      };
    }
    seenInFile.add(pairKey);

    const matchedArea = areaByKey.get(areaKey);
    if (!matchedArea) {
      return {
        row,
        kind: 'new',
        areaKey,
        pboKey,
        lat,
        lng,
        isNewArea: true,
        blockedMeasuredOverwrite: false,
      };
    }

    const matchedPbo = pboByAreaAndNum.get(`${matchedArea.id}::${pboKey}`);
    if (!matchedPbo) {
      return {
        row,
        kind: 'new',
        areaKey,
        pboKey,
        lat,
        lng,
        matchedArea,
        isNewArea: false,
        blockedMeasuredOverwrite: false,
      };
    }

    if (!hasPboLocation(matchedPbo)) {
      return {
        row,
        kind: 'link_existing',
        areaKey,
        pboKey,
        lat,
        lng,
        matchedArea,
        matchedPbo,
        isNewArea: false,
        blockedMeasuredOverwrite: false,
      };
    }

    const blockedMeasuredOverwrite =
      isMeasuredStatus(matchedPbo.locationStatus) && isEstimatedStatus(row.status);

    return {
      row,
      kind: 'conflict',
      ...(blockedMeasuredOverwrite
        ? { reason: 'محمي: موقع مقاس لا يستبدله تقديري' }
        : {}),
      areaKey,
      pboKey,
      lat,
      lng,
      matchedArea,
      matchedPbo,
      isNewArea: false,
      blockedMeasuredOverwrite,
    };
  });
}

// ---------- Multi-batch Import History & Undo (keeps DB_VERSION=3 untouched) ----------

function makeBatchId(): string {
  return `imp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export async function executePboImport(options: {
  evaluated: EvaluatedImportRow[];
  approvedNewAreaKeys: Set<string>;
  selectedOnly: boolean;
  selectedRowIds: Set<string>;
  replaceRowIds: Set<string>;
  fileName?: string;
}): Promise<ExecutePboImportResult> {
  const { evaluated, approvedNewAreaKeys, selectedOnly, selectedRowIds, replaceRowIds, fileName } =
    options;

  const createdAreaByKey = new Map<string, Area>();
  const createdAreaIds: string[] = [];
  const entries: PboImportBatchEntry[] = [];

  let created = 0;
  let linked = 0;
  let replaced = 0;
  let skipped = 0;

  for (const item of evaluated) {
    if (item.kind === 'rejected' || item.lat === undefined || item.lng === undefined) {
      skipped++;
      continue;
    }
    if (selectedOnly && !selectedRowIds.has(item.row.id)) {
      skipped++;
      continue;
    }
    if (item.isNewArea && !approvedNewAreaKeys.has(item.areaKey)) {
      skipped++;
      continue;
    }

    if (item.kind === 'conflict') {
      if (item.blockedMeasuredOverwrite || !replaceRowIds.has(item.row.id) || !item.matchedPbo) {
        skipped++;
        continue;
      }
      const prevSnap: Pbo = { ...item.matchedPbo };
      const nextCap = item.row.ports === 16 ? 16 : item.row.ports === 8 ? 8 : item.matchedPbo.capacity;
      if (nextCap !== item.matchedPbo.capacity) {
        await savePbo(item.matchedPbo.areaId, item.matchedPbo.number, nextCap, item.matchedPbo.id);
      }
      const savedPbo = await savePboLocation(item.matchedPbo.id, {
        lat: item.lat,
        lng: item.lng,
        ...(item.row.accuracy !== undefined ? { locationAccuracy: item.row.accuracy } : {}),
        ...(item.row.note ? { locationNote: item.row.note } : {}),
        ...(item.row.status ? { locationStatus: item.row.status } : {}),
        ...(item.row.plan_site !== undefined ? { plan_site: item.row.plan_site } : {}),
        ...(item.row.plan_x_pt !== undefined ? { plan_x_pt: item.row.plan_x_pt } : {}),
        ...(item.row.plan_y_pt !== undefined ? { plan_y_pt: item.row.plan_y_pt } : {}),
      });
      entries.push({
        id: makeBatchId(),
        pboId: savedPbo.id,
        action: 'replaced',
        areaCodeAtImport: item.matchedArea?.code ?? item.row.area.trim(),
        pboNumberAtImport: savedPbo.number,
        previousPbo: prevSnap,
        importedSnapshot: { ...savedPbo },
      });
      replaced++;
      continue;
    }

    if (item.kind === 'link_existing' && item.matchedPbo) {
      const prevSnap: Pbo = { ...item.matchedPbo };
      const nextCap = item.row.ports === 16 ? 16 : item.row.ports === 8 ? 8 : item.matchedPbo.capacity;
      if (nextCap !== item.matchedPbo.capacity) {
        await savePbo(item.matchedPbo.areaId, item.matchedPbo.number, nextCap, item.matchedPbo.id);
      }
      const savedPbo = await savePboLocation(item.matchedPbo.id, {
        lat: item.lat,
        lng: item.lng,
        ...(item.row.accuracy !== undefined ? { locationAccuracy: item.row.accuracy } : {}),
        ...(item.row.note ? { locationNote: item.row.note } : {}),
        ...(item.row.status ? { locationStatus: item.row.status } : {}),
        ...(item.row.plan_site !== undefined ? { plan_site: item.row.plan_site } : {}),
        ...(item.row.plan_x_pt !== undefined ? { plan_x_pt: item.row.plan_x_pt } : {}),
        ...(item.row.plan_y_pt !== undefined ? { plan_y_pt: item.row.plan_y_pt } : {}),
      });
      entries.push({
        id: makeBatchId(),
        pboId: savedPbo.id,
        action: 'linked',
        areaCodeAtImport: item.matchedArea?.code ?? item.row.area.trim(),
        pboNumberAtImport: savedPbo.number,
        previousPbo: prevSnap,
        importedSnapshot: { ...savedPbo },
      });
      linked++;
      continue;
    }

    if (item.kind === 'new') {
      let targetArea = item.matchedArea ?? createdAreaByKey.get(item.areaKey);
      if (!targetArea) {
        targetArea = await saveArea(item.row.area.trim(), undefined, { source: 'manual' });
        createdAreaByKey.set(item.areaKey, targetArea);
        createdAreaIds.push(targetArea.id);
      }
      const capacity = item.row.ports === 16 ? 16 : 8;
      const newPbo = await savePbo(targetArea.id, item.row.pbo.trim(), capacity, undefined, {
        source: 'manual',
      });
      const savedPbo = await savePboLocation(newPbo.id, {
        lat: item.lat,
        lng: item.lng,
        ...(item.row.accuracy !== undefined ? { locationAccuracy: item.row.accuracy } : {}),
        ...(item.row.note ? { locationNote: item.row.note } : {}),
        ...(item.row.status ? { locationStatus: item.row.status } : {}),
        ...(item.row.plan_site !== undefined ? { plan_site: item.row.plan_site } : {}),
        ...(item.row.plan_x_pt !== undefined ? { plan_x_pt: item.row.plan_x_pt } : {}),
        ...(item.row.plan_y_pt !== undefined ? { plan_y_pt: item.row.plan_y_pt } : {}),
      });
      entries.push({
        id: makeBatchId(),
        pboId: savedPbo.id,
        action: 'created',
        areaCodeAtImport: targetArea.code,
        pboNumberAtImport: savedPbo.number,
        importedSnapshot: { ...savedPbo },
      });
      created++;
    }
  }

  let batchId: string | undefined;
  const totalApplied = created + linked + replaced;
  if (totalApplied > 0 || createdAreaIds.length > 0) {
    batchId = makeBatchId();
    const newBatch: PboImportBatch = {
      id: batchId,
      fileName: fileName?.trim() || 'import',
      importedAt: Date.now(),
      createdAreaIds,
      entries,
      summary: {
        created,
        linked,
        replaced,
        createdAreas: createdAreaIds.length,
      },
    };
    const existingHistory = loadImportHistory();
    saveImportHistory([newBatch, ...existingHistory]);
  }

  return {
    batchId,
    created,
    linked,
    replaced,
    createdAreas: createdAreaIds.length,
    skipped,
  };
}

export async function undoImportBatchEntry(
  batchId: string,
  entryId: string
): Promise<{
  restored: boolean;
  removed: boolean;
  removedAreas: number;
} | null> {
  const history = loadImportHistory();
  const batchIdx = history.findIndex((b) => b.id === batchId);
  if (batchIdx < 0) return null;
  const batch = history[batchIdx];
  const entryIdx = batch.entries.findIndex((e) => e.id === entryId);
  if (entryIdx < 0) return null;
  const entry = batch.entries[entryIdx];
  if (entry.undone) return null;

  let restored = false;
  let removed = false;
  let removedAreas = 0;

  if (entry.action === 'created') {
    const live = await get('pbos', entry.pboId);
    if (live) {
      await remove('pbos', entry.pboId);
      removed = true;
    }
    if (batch.createdAreaIds.length > 0) {
      const remainingPbos = await listPbos();
      for (const areaId of batch.createdAreaIds) {
        const hasPbos = remainingPbos.some((p) => p.areaId === areaId);
        if (!hasPbos && (await canDeleteArea(areaId))) {
          await remove('areas', areaId);
          removedAreas++;
        }
      }
    }
  } else if (entry.previousPbo) {
    await put('pbos', sanitizePboRecord(entry.previousPbo));
    restored = true;
  }

  const now = Date.now();
  const nextEntries = batch.entries.map((e, i) =>
    i === entryIdx ? { ...e, undone: true, undoneAt: now } : e
  );
  const allUndone = nextEntries.every((e) => e.undone);
  const nextBatch: PboImportBatch = {
    ...batch,
    entries: nextEntries,
    ...(allUndone ? { undoneAt: now } : {}),
  };
  const nextHistory = [...history];
  nextHistory[batchIdx] = nextBatch;
  saveImportHistory(nextHistory);

  return { restored, removed, removedAreas };
}

export async function undoImportBatch(batchId: string): Promise<{
  restoredPbos: number;
  removedPbos: number;
  removedAreas: number;
} | null> {
  const history = loadImportHistory();
  const batchIdx = history.findIndex((b) => b.id === batchId);
  if (batchIdx < 0) return null;
  const batch = history[batchIdx];

  const activeEntries = batch.entries.filter((e) => !e.undone);
  if (activeEntries.length === 0) return null;

  let restoredPbos = 0;
  let removedPbos = 0;
  const toRestore: Pbo[] = [];
  const toRemove: string[] = [];

  for (const e of activeEntries) {
    if (e.action === 'created') {
      toRemove.push(e.pboId);
    } else if (e.previousPbo) {
      toRestore.push(sanitizePboRecord(e.previousPbo));
    }
  }

  if (toRestore.length > 0) {
    await bulkPut('pbos', toRestore);
    restoredPbos = toRestore.length;
  }
  for (const pboId of toRemove) {
    await remove('pbos', pboId);
    removedPbos++;
  }

  let removedAreas = 0;
  if (batch.createdAreaIds.length > 0) {
    const remainingPbos = await listPbos();
    for (const areaId of batch.createdAreaIds) {
      const hasPbos = remainingPbos.some((p) => p.areaId === areaId);
      if (!hasPbos && (await canDeleteArea(areaId))) {
        await remove('areas', areaId);
        removedAreas++;
      }
    }
  }

  const now = Date.now();
  const nextHistory = [...history];
  nextHistory[batchIdx] = {
    ...batch,
    undoneAt: now,
    entries: batch.entries.map((e) => (e.undone ? e : { ...e, undone: true, undoneAt: now })),
  };
  saveImportHistory(nextHistory);

  return { restoredPbos, removedPbos, removedAreas };
}

export async function undoLastPboImport(): Promise<{
  restoredPbos: number;
  removedPbos: number;
  removedAreas: number;
} | null> {
  const history = loadImportHistory();
  const latestActive = history.find((b) => !b.undoneAt && b.entries.some((e) => !e.undone));
  if (latestActive) {
    return undoImportBatch(latestActive.id);
  }

  // Fallback for legacy single-undo snapshots created before import history existed
  const snap = loadLastImportUndo();
  if (!snap) return null;

  if (snap.previousPbos.length > 0) {
    await bulkPut('pbos', snap.previousPbos);
  }

  for (const pboId of snap.createdPboIds) {
    await remove('pbos', pboId);
  }

  let removedAreas = 0;
  if (snap.createdAreaIds.length > 0) {
    const remainingPbos = await listPbos();
    for (const areaId of snap.createdAreaIds) {
      const hasPbos = remainingPbos.some((p) => p.areaId === areaId);
      if (!hasPbos && (await canDeleteArea(areaId))) {
        await remove('areas', areaId);
        removedAreas++;
      }
    }
  }

  saveLastImportUndo(null);
  return {
    restoredPbos: snap.previousPbos.length,
    removedPbos: snap.createdPboIds.length,
    removedAreas,
  };
}
