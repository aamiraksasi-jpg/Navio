/**
 * Dedicated offline vector map storage (`navio_offline_maps`), completely separate from
 * the main `fibernexa` IndexedDB (DB_VERSION = 3) and NEVER included in backups.
 */

export type MapBBox = [number, number, number, number]; // [south, west, north, east]

export type MapFeatureKind = 'b' | 'r' | 's' | 'a'; // building, road, school, amenity

export interface MapFeature {
  k: MapFeatureKind;
  /** Road tier (1=major, 2=local, 3=service/path), amenity subtype (1=general, 2=place, 3=mosque, 4=office/gov, 5=healthcare, 6=park/sport/cemetery), or 0 for buildings/schools */
  t: number;
  /** Flat coordinates [lat1, lng1, lat2, lng2, ...] rounded to 5 decimal places */
  c: number[];
  /** Bounding box [minLat, minLng, maxLat, maxLng] for fast viewport culling */
  b: MapBBox;
  /** Preferred label: Arabic first (name:ar), fallback French/default (name:fr / name) */
  n?: string;
  /** Label anchor [lat, lng] */
  p?: [number, number];
  /** True when feature is a point amenity rather than a polygon/line */
  pt?: boolean;
}

export type ChunkStatus = 'pending' | 'done' | 'failed';

export interface OfflineMapRegion {
  id: string;
  name: string;
  bbox: MapBBox;
  center: [number, number];
  rows: number;
  cols: number;
  chunkStates: Record<string, ChunkStatus>;
  byteSize: number;
  roadsCount: number;
  buildingsCount: number;
  schoolsCount: number;
  amenitiesCount: number;
  updatedAt: number;
  lastError?: string;
  isDefault?: boolean;
}

export interface OfflineMapChunk {
  id: string; // `${regionId}:${row}_${col}`
  regionId: string;
  row: number;
  col: number;
  bbox: MapBBox;
  features: MapFeature[];
  byteSize: number;
  updatedAt: number;
}

export interface MunicipalitySearchResult {
  name: string;
  displayName: string;
  bbox: MapBBox;
  center: [number, number];
}

export const AFLOU_REGION_ID = 'dz-aflou';
export const AFLOU_DEFAULT_BBOX: MapBBox = [34.085, 2.075, 34.140, 2.138];
export const AFLOU_DEFAULT_CENTER: [number, number] = [34.1125, 2.1065];

const MAP_DB_NAME = 'navio_offline_maps';
const MAP_DB_VERSION = 1;
const STORE_REGIONS = 'regions';
const STORE_CHUNKS = 'chunks';

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

const CHUNK_DELAY_MS = 750;
const REQUEST_TIMEOUT_MS = 12000;
const MAX_MIRRORS_PER_LEVEL = 2;
const MAX_SUBDIVIDE_DEPTH = 2;
const OSM_FALLBACK_COOLDOWN_MS = 2 * 60 * 1000;

let preferredEndpointIndex = 0;
let osmFallbackUntil = 0;

let mapDbPromise: Promise<IDBDatabase> | null = null;

function openMapDB(): Promise<IDBDatabase> {
  if (mapDbPromise) return mapDbPromise;
  mapDbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(MAP_DB_NAME, MAP_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_REGIONS)) {
        db.createObjectStore(STORE_REGIONS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_CHUNKS)) {
        const chunkStore = db.createObjectStore(STORE_CHUNKS, { keyPath: 'id' });
        chunkStore.createIndex('regionId', 'regionId', { unique: false });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        mapDbPromise = null;
      };
      db.onclose = () => {
        mapDbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      mapDbPromise = null;
      reject(req.error);
    };
  });
  return mapDbPromise;
}

function idbReq<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function computeGridSize(bbox: MapBBox): { rows: number; cols: number } {
  const latSpan = Math.abs(bbox[2] - bbox[0]);
  const lngSpan = Math.abs(bbox[3] - bbox[1]);
  const maxSpan = Math.max(latSpan, lngSpan);
  if (maxSpan <= 0.03) return { rows: 2, cols: 2 };
  if (maxSpan <= 0.08) return { rows: 3, cols: 3 };
  return { rows: 4, cols: 4 };
}

export function getRegionChunkBBox(region: Pick<OfflineMapRegion, 'bbox' | 'rows' | 'cols'>, row: number, col: number): MapBBox {
  const [s, w, n, e] = region.bbox;
  const latStep = (n - s) / region.rows;
  const lngStep = (e - w) / region.cols;
  const cs = s + row * latStep;
  const cn = row === region.rows - 1 ? n : cs + latStep;
  const cw = w + col * lngStep;
  const ce = col === region.cols - 1 ? e : cw + lngStep;
  return [round5(cs), round5(cw), round5(cn), round5(ce)];
}

export function createDefaultAflouRegion(): OfflineMapRegion {
  const { rows, cols } = computeGridSize(AFLOU_DEFAULT_BBOX);
  const chunkStates: Record<string, ChunkStatus> = {};
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      chunkStates[`${r}_${c}`] = 'pending';
    }
  }
  return {
    id: AFLOU_REGION_ID,
    name: 'مدينة أفلو',
    bbox: AFLOU_DEFAULT_BBOX,
    center: AFLOU_DEFAULT_CENTER,
    rows,
    cols,
    chunkStates,
    byteSize: 0,
    roadsCount: 0,
    buildingsCount: 0,
    schoolsCount: 0,
    amenitiesCount: 0,
    updatedAt: 0,
    isDefault: true,
  };
}

export async function listOfflineRegions(): Promise<OfflineMapRegion[]> {
  const db = await openMapDB();
  const tx = db.transaction(STORE_REGIONS, 'readonly');
  const existing = (await idbReq(tx.objectStore(STORE_REGIONS).getAll())) as OfflineMapRegion[];
  if (!existing.some((r) => r.id === AFLOU_REGION_ID)) {
    const aflou = createDefaultAflouRegion();
    await saveOfflineRegion(aflou);
    return [aflou, ...existing];
  }
  return existing.sort((a, b) => {
    if (a.isDefault && !b.isDefault) return -1;
    if (!a.isDefault && b.isDefault) return 1;
    return a.name.localeCompare(b.name, 'ar');
  });
}

export async function saveOfflineRegion(region: OfflineMapRegion): Promise<void> {
  const db = await openMapDB();
  const tx = db.transaction(STORE_REGIONS, 'readwrite');
  await idbReq(tx.objectStore(STORE_REGIONS).put(region));
}

export async function createCustomRegion(name: string, bbox: MapBBox): Promise<OfflineMapRegion> {
  const [s, w, n, e] = bbox;
  const south = Math.min(s, n);
  const north = Math.max(s, n);
  const west = Math.min(w, e);
  const east = Math.max(w, e);
  const normBbox: MapBBox = [round5(south), round5(west), round5(north), round5(east)];
  const { rows, cols } = computeGridSize(normBbox);
  const chunkStates: Record<string, ChunkStatus> = {};
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      chunkStates[`${r}_${c}`] = 'pending';
    }
  }
  const region: OfflineMapRegion = {
    id: `reg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: name.trim(),
    bbox: normBbox,
    center: [round5((south + north) / 2), round5((west + east) / 2)],
    rows,
    cols,
    chunkStates,
    byteSize: 0,
    roadsCount: 0,
    buildingsCount: 0,
    schoolsCount: 0,
    amenitiesCount: 0,
    updatedAt: 0,
    isDefault: false,
  };
  await saveOfflineRegion(region);
  return region;
}

export async function loadRegionChunks(regionId: string): Promise<OfflineMapChunk[]> {
  const db = await openMapDB();
  const tx = db.transaction(STORE_CHUNKS, 'readonly');
  const idx = tx.objectStore(STORE_CHUNKS).index('regionId');
  return (await idbReq(idx.getAll(regionId))) as OfflineMapChunk[];
}

export async function loadAllOfflineFeatures(): Promise<MapFeature[]> {
  const db = await openMapDB();
  const tx = db.transaction(STORE_CHUNKS, 'readonly');
  const chunks = (await idbReq(tx.objectStore(STORE_CHUNKS).getAll())) as OfflineMapChunk[];
  const out: MapFeature[] = [];
  for (const chunk of chunks) {
    if (Array.isArray(chunk.features)) {
      for (const f of chunk.features) out.push(f);
    }
  }
  return out;
}

export async function deleteOfflineRegionData(region: OfflineMapRegion, removeRegionEntry: boolean): Promise<OfflineMapRegion | null> {
  const db = await openMapDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_CHUNKS, STORE_REGIONS], 'readwrite');
    const chunkStore = tx.objectStore(STORE_CHUNKS);
    const regionStore = tx.objectStore(STORE_REGIONS);
    const idx = chunkStore.index('regionId');
    const keyReq = idx.getAllKeys(region.id);
    keyReq.onsuccess = () => {
      for (const k of keyReq.result) {
        chunkStore.delete(k);
      }
      if (removeRegionEntry && !region.isDefault) {
        regionStore.delete(region.id);
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  if (removeRegionEntry && !region.isDefault) {
    return null;
  }
  const resetStates: Record<string, ChunkStatus> = {};
  for (let r = 0; r < region.rows; r++) {
    for (let c = 0; c < region.cols; c++) {
      resetStates[`${r}_${c}`] = 'pending';
    }
  }
  const reset: OfflineMapRegion = {
    ...region,
    chunkStates: resetStates,
    byteSize: 0,
    roadsCount: 0,
    buildingsCount: 0,
    schoolsCount: 0,
    amenitiesCount: 0,
    updatedAt: 0,
    lastError: undefined,
  };
  await saveOfflineRegion(reset);
  return reset;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function getRegionProgress(region: OfflineMapRegion): { done: number; total: number; failed: number } {
  const total = region.rows * region.cols;
  let done = 0;
  let failed = 0;
  for (const state of Object.values(region.chunkStates)) {
    if (state === 'done') done++;
    else if (state === 'failed') failed++;
  }
  return { done, total, failed };
}

function round5(n: number): number {
  return Math.round(n * 100_000) / 100_000;
}

function hasArabic(text: string): boolean {
  return /[\u0600-\u06FF]/.test(text);
}

function pickPreferredName(tags: Record<string, string> | undefined): string | undefined {
  if (!tags) return undefined;
  const ar = tags['name:ar']?.trim();
  if (ar) return ar;
  const officialAr = tags['official_name:ar']?.trim();
  if (officialAr) return officialAr;
  const base = tags['name']?.trim();
  if (base && hasArabic(base)) return base;
  const altAr = tags['alt_name:ar']?.split(';')[0]?.trim();
  if (altAr) return altAr;
  const fr = tags['name:fr']?.trim();
  if (fr) return fr;
  if (base) return base;
  const official = tags['official_name']?.trim();
  if (official) return official;
  const brandAr = tags['brand:ar']?.trim();
  if (brandAr) return brandAr;
  const brand = tags['brand']?.trim();
  return brand || undefined;
}

const SCHOOL_RE = /^(school|college|university|kindergarten|prep_school|language_school|training)$/;
const MOSQUE_RE = /^(mosque|place_of_worship|church|synagogue|temple|chapel|cathedral)$/;
const HEALTHCARE_RE = /^(hospital|clinic|doctors|dentist|pharmacy)$/;
const GOV_OFFICE_AMENITY_RE = /^(townhall|police|courthouse|fire_station|post_office|embassy|public_building|social_facility|community_centre|library|civic)$/;
const LEISURE_KEEP_RE = /^(stadium|sports_centre|park|garden|pitch)$/;
const BUILDING_CIVIC_RE = /^(government|public|civic|townhall)$/;

function classifyFeature(tags: Record<string, string>): { k: MapFeatureKind; t: number } | null {
  const amenity = tags.amenity;
  const building = tags.building;
  const office = tags.office;
  const gov = tags.government;
  const healthcare = tags.healthcare;
  const leisure = tags.leisure;
  const landuse = tags.landuse;

  if (tags.highway) {
    return { k: 'r', t: classifyRoadTier(tags.highway) };
  }
  if ((amenity && SCHOOL_RE.test(amenity)) || (building && SCHOOL_RE.test(building))) {
    return { k: 's', t: 0 };
  }
  if (amenity === 'place_of_worship' || (building && MOSQUE_RE.test(building))) {
    return { k: 'a', t: 3 };
  }
  if ((amenity && HEALTHCARE_RE.test(amenity)) || healthcare || (building && HEALTHCARE_RE.test(building))) {
    return { k: 'a', t: 5 };
  }
  if (
    office ||
    gov ||
    (amenity && GOV_OFFICE_AMENITY_RE.test(amenity)) ||
    (building && BUILDING_CIVIC_RE.test(building))
  ) {
    return { k: 'a', t: 4 };
  }
  if (tags.place) {
    return { k: 'a', t: 2 };
  }
  if (amenity) {
    return { k: 'a', t: 1 };
  }
  if (leisure && LEISURE_KEEP_RE.test(leisure)) {
    return { k: 'a', t: 6 };
  }
  if (landuse === 'cemetery') {
    return { k: 'a', t: 6 };
  }
  if (building) {
    return { k: 'b', t: 0 };
  }
  if (tags.shop && pickPreferredName(tags)) {
    return { k: 'a', t: 1 };
  }
  return null;
}

function classifyRoadTier(highway: string | undefined): number {
  if (!highway) return 3;
  if (
    highway === 'motorway' ||
    highway === 'motorway_link' ||
    highway === 'trunk' ||
    highway === 'trunk_link' ||
    highway === 'primary' ||
    highway === 'primary_link' ||
    highway === 'secondary' ||
    highway === 'secondary_link'
  ) {
    return 1;
  }
  if (
    highway === 'tertiary' ||
    highway === 'tertiary_link' ||
    highway === 'residential' ||
    highway === 'unclassified' ||
    highway === 'living_street' ||
    highway === 'road'
  ) {
    return 2;
  }
  return 3;
}

interface OverpassGeomPoint {
  lat: number;
  lon: number;
}

interface OsmRelationMember {
  type: 'node' | 'way' | 'relation';
  ref: number;
  role?: string;
}

interface OverpassElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  nodes?: number[];
  members?: OsmRelationMember[];
  center?: OverpassGeomPoint;
  geometry?: OverpassGeomPoint[];
  tags?: Record<string, string>;
}

function buildOverpassQuery(bbox: MapBBox, includeBuildings = true, includeMinor = true): string {
  const [s, w, n, e] = bbox;
  const b = `${s},${w},${n},${e}`;
  const parts: string[] = [
    includeMinor
      ? `way["highway"](${b});`
      : `way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|road)"](${b});`,
    `nwr["amenity"](${b});`,
    `nwr["office"](${b});`,
    `nwr["government"](${b});`,
    `nwr["healthcare"](${b});`,
    `node["shop"]["name"](${b});`,
    `node["place"~"^(neighbourhood|suburb|quarter|hamlet|town|city)$"](${b});`,
    `way["leisure"~"^(stadium|sports_centre|park|garden|pitch)$"](${b});`,
    `way["landuse"="cemetery"](${b});`,
  ];
  if (includeBuildings) {
    parts.splice(1, 0, `way["building"](${b});`, `relation["building"](${b});`);
  }
  return `[out:json][timeout:18][maxsize:33554432];(${parts.join('')});out qt geom;`;
}

function convertOverpassElements(elements: OverpassElement[]): {
  features: MapFeature[];
  roads: number;
  buildings: number;
  schools: number;
  amenities: number;
} {
  const features: MapFeature[] = [];
  let roads = 0;
  let buildings = 0;
  let schools = 0;
  let amenities = 0;

  for (const el of elements) {
    const tags = el.tags;
    if (!tags) continue;

    const cls = classifyFeature(tags);
    if (!cls) continue;

    const label = pickPreferredName(tags);

    if (el.type === 'node' && typeof el.lat === 'number' && typeof el.lon === 'number') {
      if (cls.k === 'r' || cls.k === 'b') continue;
      const lat = round5(el.lat);
      const lon = round5(el.lon);
      if (cls.k === 's') {
        schools++;
        features.push({ k: 's', t: 0, c: [lat, lon], b: [lat, lon, lat, lon], n: label, p: [lat, lon], pt: true });
      } else {
        amenities++;
        features.push({
          k: 'a',
          t: cls.t,
          c: [lat, lon],
          b: [lat, lon, lat, lon],
          ...(label ? { n: label, p: [lat, lon] } : {}),
          pt: true,
        });
      }
      continue;
    }

    if ((el.type === 'way' || el.type === 'relation') && Array.isArray(el.geometry) && el.geometry.length >= 2) {
      let minLat = 90;
      let maxLat = -90;
      let minLng = 180;
      let maxLng = -180;
      const flat: number[] = [];

      for (const g of el.geometry) {
        if (typeof g.lat !== 'number' || typeof g.lon !== 'number') continue;
        const lat = round5(g.lat);
        const lng = round5(g.lon);
        flat.push(lat, lng);
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
        if (lng < minLng) minLng = lng;
        if (lng > maxLng) maxLng = lng;
      }
      if (flat.length < 4) continue;

      const bbox: MapBBox = [minLat, minLng, maxLat, maxLng];
      const midIdx = Math.floor(flat.length / 4) * 2;
      const anchor: [number, number] =
        cls.k === 'r'
          ? [flat[midIdx], flat[midIdx + 1]]
          : [round5((minLat + maxLat) / 2), round5((minLng + maxLng) / 2)];

      if (cls.k === 's') {
        schools++;
        features.push({ k: 's', t: 0, c: flat, b: bbox, ...(label ? { n: label, p: anchor } : {}) });
      } else if (cls.k === 'r') {
        roads++;
        features.push({
          k: 'r',
          t: cls.t,
          c: flat,
          b: bbox,
          ...(label ? { n: label, p: anchor } : {}),
        });
      } else if (cls.k === 'b') {
        buildings++;
        features.push({
          k: 'b',
          t: 0,
          c: flat,
          b: bbox,
          ...(label ? { n: label, p: anchor } : {}),
        });
      } else {
        amenities++;
        features.push({
          k: 'a',
          t: cls.t,
          c: flat,
          b: bbox,
          ...(label ? { n: label, p: anchor } : {}),
        });
      }
    }
  }

  return { features, roads, buildings, schools, amenities };
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function splitBBoxIntoQuadrants(bbox: MapBBox): MapBBox[] {
  const [s, w, n, e] = bbox;
  const midLat = round5((s + n) / 2);
  const midLng = round5((w + e) / 2);
  return [
    [s, w, midLat, midLng],
    [s, midLng, midLat, e],
    [midLat, w, n, midLng],
    [midLat, midLng, n, e],
  ];
}

function isTimeoutOrHeavyError(message: string): boolean {
  return /504|502|503|429|timeout|مهلة|مزدحم|runtime error|out of memory|too busy/i.test(message);
}

function dedupeOverpassElements(elements: OverpassElement[]): OverpassElement[] {
  const seen = new Set<string>();
  const out: OverpassElement[] = [];
  for (const el of elements) {
    const key = `${el.type}:${el.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(el);
  }
  return out;
}

function extractXmlErrorMessage(raw: string): string {
  const cleaned = raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const match = cleaned.match(/Error\s*:\s*([^|]{1,120})/i);
  if (match) return `خطأ من خادم Overpass: ${match[1].trim()}`;
  return 'خادم Overpass أعاد صفحة خطأ (XML/HTML) بدل بيانات JSON.';
}

async function fetchOsmV06Chunk(bbox: MapBBox, signal?: AbortSignal): Promise<OverpassElement[]> {
  const [s, w, n, e] = bbox;
  // OpenStreetMap v0.6 map.json expects bbox=west,south,east,north
  const url = `https://api.openstreetmap.org/api/0.6/map.json?bbox=${w.toFixed(5)},${s.toFixed(5)},${e.toFixed(5)},${n.toFixed(5)}`;
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 20000);
  const onOuterAbort = () => controller.abort();
  signal?.addEventListener('abort', onOuterAbort, { once: true });

  try {
    let raw = '';
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await fetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      raw = await res.text();
      if (res.ok) break;
      if (res.status === 429 && attempt === 0) {
        await sleep(2400, signal);
        continue;
      }
      if (res.status === 400) {
        throw new Error('المنطقة كبيرة أو مزدحمة (400). جارٍ التقسيم...');
      }
      if (res.status === 429) {
        throw new Error('خادم OpenStreetMap مزدحم حالياً (429).');
      }
      throw new Error(`خطأ من خادم OpenStreetMap (${res.status}).`);
    }
    if (!raw.trimStart().startsWith('{')) {
      throw new Error(extractXmlErrorMessage(raw));
    }
    const json = JSON.parse(raw) as { elements?: OverpassElement[] };
    if (!json || !Array.isArray(json.elements)) {
      throw new Error('استجابة غير متوقعة من خادم OpenStreetMap.');
    }

    // Build node & way coordinate maps to materialize way and multipolygon relation geometries
    const nodeCoords = new Map<number, OverpassGeomPoint>();
    const wayNodes = new Map<number, number[]>();
    for (const el of json.elements) {
      if (el.type === 'node' && typeof el.lat === 'number' && typeof el.lon === 'number') {
        nodeCoords.set(el.id, { lat: el.lat, lon: el.lon });
      } else if (el.type === 'way' && Array.isArray(el.nodes)) {
        wayNodes.set(el.id, el.nodes);
      }
    }

    const out: OverpassElement[] = [];
    for (const el of json.elements) {
      if (!el.tags) continue;
      if (!classifyFeature(el.tags)) continue;

      if (el.type === 'node') {
        out.push(el);
      } else if (el.type === 'way' && Array.isArray(el.nodes)) {
        const geometry: OverpassGeomPoint[] = [];
        for (const nid of el.nodes) {
          const pt = nodeCoords.get(nid);
          if (pt) geometry.push(pt);
        }
        if (geometry.length >= 2) {
          out.push({
            type: 'way',
            id: el.id,
            tags: el.tags,
            geometry,
          });
        }
      } else if (el.type === 'relation' && Array.isArray(el.members)) {
        const outerWay = el.members.find((m) => m.type === 'way' && (m.role === 'outer' || !m.role));
        const nodes = outerWay ? wayNodes.get(outerWay.ref) : undefined;
        if (!nodes) continue;
        const geometry: OverpassGeomPoint[] = [];
        for (const nid of nodes) {
          const pt = nodeCoords.get(nid);
          if (pt) geometry.push(pt);
        }
        if (geometry.length >= 3) {
          out.push({
            type: 'relation',
            id: el.id,
            tags: el.tags,
            geometry,
          });
        }
      }
    }
    return out;
  } catch (err) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    if ((err as Error).name === 'AbortError') {
      throw new Error('انتهت مهلة انتظار خادم OpenStreetMap.');
    }
    throw err;
  } finally {
    window.clearTimeout(timeoutId);
    signal?.removeEventListener('abort', onOuterAbort);
  }
}

async function fetchOverpassSingle(
  bbox: MapBBox,
  signal?: AbortSignal,
  includeBuildings = true
): Promise<OverpassElement[]> {
  const query = buildOverpassQuery(bbox, includeBuildings, true);
  let lastError = 'فشل الاتصال بخادم الخريطة (Overpass).';

  const count = Math.min(OVERPASS_ENDPOINTS.length, MAX_MIRRORS_PER_LEVEL);
  for (let offset = 0; offset < count; offset++) {
    const idx = (preferredEndpointIndex + offset) % OVERPASS_ENDPOINTS.length;
    const endpoint = OVERPASS_ENDPOINTS[idx];
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    const onOuterAbort = () => controller.abort();
    signal?.addEventListener('abort', onOuterAbort, { once: true });

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller.signal,
      });

      const raw = await res.text();
      if (!res.ok) {
        if (res.status === 429) {
          lastError = 'خادم Overpass مزدحم حالياً (429 Too Many Requests).';
        } else if (res.status === 504 || res.status === 502 || res.status === 503) {
          lastError = `انتهت مهلة خادم Overpass (${res.status}).`;
        } else {
          lastError = `خطأ من خادم Overpass (${res.status}).`;
        }
        if (offset < count - 1) {
          await sleep(750, signal);
          continue;
        }
        preferredEndpointIndex = (preferredEndpointIndex + count) % OVERPASS_ENDPOINTS.length;
        throw new Error(lastError);
      }

      // Guard against 200 OK XHTML error pages (e.g., osm3s_osm_base Unix_Socket error)
      if (!raw.trimStart().startsWith('{')) {
        lastError = extractXmlErrorMessage(raw);
        if (offset < count - 1) {
          await sleep(600, signal);
          continue;
        }
        preferredEndpointIndex = (preferredEndpointIndex + count) % OVERPASS_ENDPOINTS.length;
        throw new Error(lastError);
      }

      const json = JSON.parse(raw) as { elements?: OverpassElement[]; remark?: string };
      if (!json || !Array.isArray(json.elements)) {
        lastError = 'استجابة غير متوقعة من خادم Overpass.';
        throw new Error(lastError);
      }
      if (json.remark && /timed out|out of memory|runtime error/i.test(json.remark)) {
        lastError = `انتهت مهلة خادم Overpass (${json.remark.slice(0, 60)}).`;
        if (offset < count - 1) {
          await sleep(750, signal);
          continue;
        }
        preferredEndpointIndex = (preferredEndpointIndex + count) % OVERPASS_ENDPOINTS.length;
        throw new Error(lastError);
      }
      // Remember the fastest working mirror for subsequent chunks.
      preferredEndpointIndex = idx;
      return json.elements;
    } catch (err) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      if ((err as Error).name === 'AbortError') {
        lastError = 'انتهت مهلة انتظار خادم Overpass.';
      } else if (err instanceof Error && err.message) {
        lastError = err.message;
      }
      if (offset < count - 1) {
        await sleep(650, signal);
      } else {
        preferredEndpointIndex = (preferredEndpointIndex + count) % OVERPASS_ENDPOINTS.length;
        throw new Error(lastError);
      }
    } finally {
      window.clearTimeout(timeoutId);
      signal?.removeEventListener('abort', onOuterAbort);
    }
  }

  preferredEndpointIndex = (preferredEndpointIndex + count) % OVERPASS_ENDPOINTS.length;
  throw new Error(lastError);
}

/**
 * Fetches a map chunk from Overpass mirrors first; if Overpass fails/returns XML errors/times out,
 * automatically switches to the official OpenStreetMap v0.6 map.json API (and remembers that
 * fallback for 2 minutes so remaining chunks finish in seconds). If a cell is too large/dense,
 * subdivides it into 4 smaller quadrants recursively.
 */
async function fetchOverpassChunk(
  bbox: MapBBox,
  signal?: AbortSignal,
  depth = 0,
  onSubStatus?: (detail: string) => void
): Promise<OverpassElement[]> {
  const preferOsmFallback = Date.now() < osmFallbackUntil;

  if (preferOsmFallback) {
    try {
      return await fetchOsmV06Chunk(bbox, signal);
    } catch (err) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const msg = err instanceof Error ? err.message : '';
      if (depth < MAX_SUBDIVIDE_DEPTH && /400|429|504|مهلة|مزدحم/.test(msg)) {
        const quads = splitBBoxIntoQuadrants(bbox);
        const merged: OverpassElement[] = [];
        for (let i = 0; i < quads.length; i++) {
          if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
          onSubStatus?.(`تقسيم فرعي ${i + 1}/4`);
          const sub = await fetchOverpassChunk(quads[i], signal, depth + 1, onSubStatus);
          for (const el of sub) merged.push(el);
          if (i < quads.length - 1) await sleep(500, signal);
        }
        return dedupeOverpassElements(merged);
      }
      throw err;
    }
  }

  try {
    return await fetchOverpassSingle(bbox, signal, true);
  } catch (err) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    // Primary fallback: official OpenStreetMap v0.6 map.json API
    try {
      onSubStatus?.('خادم OpenStreetMap البديل');
      const fallbackData = await fetchOsmV06Chunk(bbox, signal);
      osmFallbackUntil = Date.now() + OSM_FALLBACK_COOLDOWN_MS;
      return fallbackData;
    } catch (osmErr) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const osmMsg = osmErr instanceof Error ? osmErr.message : '';
      if (depth < MAX_SUBDIVIDE_DEPTH && /400|429|504|مهلة|مزدحم/.test(osmMsg)) {
        osmFallbackUntil = Date.now() + OSM_FALLBACK_COOLDOWN_MS;
        const quads = splitBBoxIntoQuadrants(bbox);
        const merged: OverpassElement[] = [];
        for (let i = 0; i < quads.length; i++) {
          if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
          onSubStatus?.(`تقسيم فرعي ${i + 1}/4`);
          const sub = await fetchOverpassChunk(quads[i], signal, depth + 1, onSubStatus);
          for (const el of sub) merged.push(el);
          if (i < quads.length - 1) await sleep(500, signal);
        }
        return dedupeOverpassElements(merged);
      }
    }

    const msg = err instanceof Error ? err.message : '';
    if (depth < MAX_SUBDIVIDE_DEPTH && isTimeoutOrHeavyError(msg)) {
      const quads = splitBBoxIntoQuadrants(bbox);
      const merged: OverpassElement[] = [];
      for (let i = 0; i < quads.length; i++) {
        if (signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        onSubStatus?.(`تقسيم فرعي ${i + 1}/4`);
        const sub = await fetchOverpassChunk(quads[i], signal, depth + 1, onSubStatus);
        for (const el of sub) merged.push(el);
        if (i < quads.length - 1) {
          await sleep(550, signal);
        }
      }
      return dedupeOverpassElements(merged);
    }
    throw err;
  }
}

async function saveChunkAndRecomputeRegion(
  region: OfflineMapRegion,
  chunk: OfflineMapChunk
): Promise<OfflineMapRegion> {
  const db = await openMapDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_CHUNKS, 'readwrite');
    tx.objectStore(STORE_CHUNKS).put(chunk);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  const allChunks = await loadRegionChunks(region.id);
  let byteSize = 0;
  let roadsCount = 0;
  let buildingsCount = 0;
  let schoolsCount = 0;
  let amenitiesCount = 0;
  for (const ch of allChunks) {
    byteSize += ch.byteSize;
    for (const f of ch.features) {
      if (f.k === 'r') roadsCount++;
      else if (f.k === 'b') buildingsCount++;
      else if (f.k === 's') schoolsCount++;
      else if (f.k === 'a') amenitiesCount++;
    }
  }

  const updated: OfflineMapRegion = {
    ...region,
    chunkStates: { ...region.chunkStates, [`${chunk.row}_${chunk.col}`]: 'done' },
    byteSize,
    roadsCount,
    buildingsCount,
    schoolsCount,
    amenitiesCount,
    updatedAt: Date.now(),
    lastError: undefined,
  };
  await saveOfflineRegion(updated);
  return updated;
}

export interface DownloadRegionProgress {
  region: OfflineMapRegion;
  done: number;
  total: number;
  currentChunkLabel: string;
}

/**
 * Downloads pending/failed chunks sequentially with gentle spacing and clear stop-on-failure.
 * If `forceRefresh` is true, resets chunk states first (old chunks are overwritten as new ones arrive).
 */
export async function downloadOfflineRegion(
  regionInput: OfflineMapRegion,
  options: {
    forceRefresh?: boolean;
    signal?: AbortSignal;
    onProgress?: (progress: DownloadRegionProgress) => void;
  } = {}
): Promise<OfflineMapRegion> {
  let region = { ...regionInput, chunkStates: { ...regionInput.chunkStates } };
  if (options.forceRefresh) {
    for (let r = 0; r < region.rows; r++) {
      for (let c = 0; c < region.cols; c++) {
        region.chunkStates[`${r}_${c}`] = 'pending';
      }
    }
    region.lastError = undefined;
    await saveOfflineRegion(region);
  }

  const queue: Array<{ row: number; col: number; key: string }> = [];
  for (let r = 0; r < region.rows; r++) {
    for (let c = 0; c < region.cols; c++) {
      const key = `${r}_${c}`;
      if (region.chunkStates[key] !== 'done') {
        queue.push({ row: r, col: c, key });
      }
    }
  }

  const total = region.rows * region.cols;
  if (queue.length === 0) {
    return region;
  }

  for (let i = 0; i < queue.length; i++) {
    const item = queue[i];
    if (options.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const alreadyDone = Object.values(region.chunkStates).filter((s) => s === 'done').length;
    options.onProgress?.({
      region,
      done: alreadyDone,
      total,
      currentChunkLabel: `${alreadyDone + 1} / ${total}`,
    });

    const chunkBbox = getRegionChunkBBox(region, item.row, item.col);
    try {
      const elements = await fetchOverpassChunk(chunkBbox, options.signal, 0, (detail) => {
        options.onProgress?.({
          region,
          done: alreadyDone,
          total,
          currentChunkLabel: `${alreadyDone + 1} / ${total} (${detail})`,
        });
      });
      const converted = convertOverpassElements(elements);
      const byteSize = new TextEncoder().encode(JSON.stringify(converted.features)).length;
      const chunk: OfflineMapChunk = {
        id: `${region.id}:${item.key}`,
        regionId: region.id,
        row: item.row,
        col: item.col,
        bbox: chunkBbox,
        features: converted.features,
        byteSize,
        updatedAt: Date.now(),
      };
      region = await saveChunkAndRecomputeRegion(region, chunk);
      const nextDone = Object.values(region.chunkStates).filter((s) => s === 'done').length;
      options.onProgress?.({
        region,
        done: nextDone,
        total,
        currentChunkLabel: `${nextDone} / ${total}`,
      });
    } catch (err) {
      if (options.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const message = err instanceof Error ? err.message : 'فشل تحميل جزء من الخريطة.';
      region = {
        ...region,
        chunkStates: { ...region.chunkStates, [item.key]: 'failed' },
        lastError: message,
      };
      await saveOfflineRegion(region);
      throw new Error(message);
    }

    if (i < queue.length - 1) {
      await sleep(CHUNK_DELAY_MS, options.signal);
    }
  }

  return region;
}

export async function searchMunicipalityBbox(query: string): Promise<MunicipalitySearchResult[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const url =
    `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&countrycodes=dz&accept-language=ar,fr&q=` +
    encodeURIComponent(trimmed);
  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`تعذّر البحث عبر Nominatim (${res.status}).`);
  }
  const rows = (await res.json()) as Array<{
    name?: string;
    display_name?: string;
    lat?: string;
    lon?: string;
    boundingbox?: string[];
  }>;
  if (!Array.isArray(rows)) return [];
  const results: MunicipalitySearchResult[] = [];
  for (const row of rows) {
    const bb = row.boundingbox;
    if (!bb || bb.length !== 4) continue;
    const south = Number(bb[0]);
    const north = Number(bb[1]);
    const west = Number(bb[2]);
    const east = Number(bb[3]);
    const lat = Number(row.lat);
    const lon = Number(row.lon);
    if (![south, north, west, east, lat, lon].every(Number.isFinite)) continue;
    // Clamp overly huge province bounding boxes to a practical municipality frame (~7km radius)
    const maxHalf = 0.065;
    const finalBbox: MapBBox = [
      round5(Math.max(south, lat - maxHalf)),
      round5(Math.max(west, lon - maxHalf)),
      round5(Math.min(north, lat + maxHalf)),
      round5(Math.min(east, lon + maxHalf)),
    ];
    results.push({
      name: (row.name || row.display_name?.split(',')[0] || trimmed).trim(),
      displayName: (row.display_name || trimmed).trim(),
      bbox: finalBbox,
      center: [round5(lat), round5(lon)],
    });
  }
  return results;
}
