import type { MapFeature } from './offlineMapDb';
import type { MapNote } from './mapNotes';
import { getMapNoteKindLabel } from './mapNotes';
import { hasPboLocation } from './pboLocation';
import { createRecordResolvers, normalizePhone, toAsciiDigits } from './smartSearch';
import type { Area, Customer, Fault, Pbo } from './types';

export interface MapSearchPboResult {
  id: string;
  pbo: Pbo;
  area?: Area;
  hasLocation: boolean;
  openFaultsCount: number;
  score: number;
}

export interface MapSearchAreaResult {
  id: string;
  area: Area;
  totalPbos: number;
  locatedPbos: number;
  openFaultsCount: number;
  center: { lat: number; lng: number } | null;
  score: number;
}

export type MapPlaceCategory =
  | 'note'
  | 'school'
  | 'mosque'
  | 'institution'
  | 'health'
  | 'park'
  | 'place'
  | 'building'
  | 'road'
  | 'amenity';

export interface MapSearchPlaceResult {
  id: string;
  source: 'note' | 'osm';
  name: string;
  category: MapPlaceCategory;
  categoryLabelAr: string;
  categoryLabelFr: string;
  lat: number;
  lng: number;
  note?: MapNote;
  score: number;
}

export interface MapSearchCustomerResult {
  key: string;
  customerName: string;
  displayPhone: string;
  areaCode: string;
  areaId?: string;
  pboNumber: string;
  pbo?: Pbo;
  hasLocation: boolean;
  isOpen: boolean;
  faultCount: number;
  latestDate: number;
  matchedBy: 'phone' | 'name' | 'both';
  isLegacyCustomerOnly: boolean;
  score: number;
}

export interface MapSearchResults {
  pbos: MapSearchPboResult[];
  areas: MapSearchAreaResult[];
  places: MapSearchPlaceResult[];
  customers: MapSearchCustomerResult[];
  totalCount: number;
}

/**
 * Strips Arabic diacritics/tatweel, unifies common Arabic letter variants,
 * converts Arabic/Persian digits to ASCII, lowercases, and collapses separators.
 */
export function normalizeMapSearchText(value: unknown): string {
  return toAsciiDigits(value)
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[-_.,/\\'"()[\]{}:;]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenizeSearchQuery(query: string): string[] {
  const norm = normalizeMapSearchText(query);
  if (!norm) return [];
  return norm.split(' ').filter(Boolean);
}

/**
 * Returns true when every query token appears somewhere in `target`,
 * regardless of word order or letter casing.
 */
export function matchesAllTokensAnyOrder(target: unknown, queryTokens: string[]): boolean {
  if (queryTokens.length === 0) return false;
  const normTarget = normalizeMapSearchText(target);
  if (!normTarget) return false;
  return queryTokens.every((tok) => normTarget.includes(tok));
}

/**
 * Extracts Algerian local core digits by removing international prefixes
 * (`00213`, `+213` / `213`) or a single leading `0`.
 */
export function extractPhoneCore(raw: unknown): string {
  const digits = normalizePhone(raw);
  if (!digits) return '';
  if (digits.startsWith('00213') && digits.length >= 12) {
    return digits.slice(5).replace(/^0+/, '');
  }
  if (digits.startsWith('213') && digits.length >= 11) {
    return digits.slice(3).replace(/^0+/, '');
  }
  return digits.replace(/^0+/, '');
}

/**
 * Matches a phone/landline query against a stored number ignoring spaces,
 * dashes, dots, parentheses, and Algerian prefix variants (`029...` vs `+213 29...`).
 * Requires at least 4 digits to avoid noisy partial matches.
 */
export function matchPhoneFlexible(rawPhone: unknown, rawQuery: string): { matched: boolean; score: number } {
  const qDigits = normalizePhone(rawQuery);
  if (qDigits.length < 4) return { matched: false, score: 0 };

  const storedDigits = normalizePhone(rawPhone);
  if (!storedDigits || storedDigits.length < 4) return { matched: false, score: 0 };

  const qCore = extractPhoneCore(rawQuery);
  const storedCore = extractPhoneCore(rawPhone);
  const storedLocal = storedCore ? `0${storedCore}` : storedDigits;

  if (storedDigits === qDigits || (storedCore && qCore && storedCore === qCore)) {
    return { matched: true, score: 100 };
  }
  if (
    storedDigits.endsWith(qDigits) ||
    (qCore.length >= 4 && storedCore.endsWith(qCore))
  ) {
    return { matched: true, score: 85 };
  }
  if (
    storedDigits.startsWith(qDigits) ||
    storedLocal.startsWith(qDigits) ||
    (qCore.length >= 4 && storedCore.startsWith(qCore))
  ) {
    return { matched: true, score: 80 };
  }
  if (
    storedDigits.includes(qDigits) ||
    storedLocal.includes(qDigits) ||
    (qCore.length >= 4 && storedCore.includes(qCore))
  ) {
    return { matched: true, score: 65 };
  }
  return { matched: false, score: 0 };
}

function getOsmFeatureCategory(f: MapFeature): {
  category: MapPlaceCategory;
  ar: string;
  fr: string;
  priority: number;
} {
  if (f.k === 's') return { category: 'school', ar: 'مدرسة', fr: 'École', priority: 90 };
  if (f.k === 'a') {
    if (f.t === 3) return { category: 'mosque', ar: 'مسجد', fr: 'Mosquée', priority: 90 };
    if (f.t === 4) return { category: 'institution', ar: 'مؤسسة / إدارة', fr: 'Institution', priority: 88 };
    if (f.t === 5) return { category: 'health', ar: 'مرفق صحي', fr: 'Santé', priority: 86 };
    if (f.t === 6) return { category: 'park', ar: 'حديقة / مرفق رياضي', fr: 'Parc / Sport', priority: 80 };
    if (f.t === 2) return { category: 'place', ar: 'حي / مكان', fr: 'Lieu', priority: 85 };
    return { category: 'amenity', ar: 'مرفق', fr: 'Lieu', priority: 75 };
  }
  if (f.k === 'b') return { category: 'building', ar: 'مبنى', fr: 'Bâtiment', priority: 60 };
  return { category: 'road', ar: 'طريق', fr: 'Route', priority: 50 };
}

function getFeatureCenter(f: MapFeature): { lat: number; lng: number } {
  if (f.p && Number.isFinite(f.p[0]) && Number.isFinite(f.p[1])) {
    return { lat: f.p[0], lng: f.p[1] };
  }
  return {
    lat: (f.b[0] + f.b[2]) / 2,
    lng: (f.b[1] + f.b[3]) / 2,
  };
}

export interface MapSearchParams {
  query: string;
  areas: Area[];
  pbos: Pbo[];
  faults: Fault[];
  customers: Customer[];
  features: MapFeature[];
  notes: MapNote[];
  openFaultCountByPboId?: Map<string, number>;
  lang?: 'ar' | 'fr';
  limits?: {
    pbos?: number;
    areas?: number;
    places?: number;
    customers?: number;
  };
}

/**
 * 100% local, zero-network unified search across PBO boxes, areas,
 * downloaded offline map places + user notes, and ALL customer fault records.
 */
export function runLocalMapSearch(params: MapSearchParams): MapSearchResults {
  const rawQuery = params.query.trim();
  const empty: MapSearchResults = {
    pbos: [],
    areas: [],
    places: [],
    customers: [],
    totalCount: 0,
  };
  if (!rawQuery) return empty;

  const tokens = tokenizeSearchQuery(rawQuery);
  const queryDigits = normalizePhone(rawQuery);
  const canMatchPhone = queryDigits.length >= 4;
  // Strip optional "pbo" token for box-only queries like "PBO 56"
  const pboTokens = tokens.filter((t) => t !== 'pbo' && t !== 'علبه' && t !== 'صندوق');
  const activeBoxTokens = pboTokens.length > 0 ? pboTokens : tokens;

  const maxPbos = params.limits?.pbos ?? 12;
  const maxAreas = params.limits?.areas ?? 8;
  const maxPlaces = params.limits?.places ?? 12;
  const maxCustomers = params.limits?.customers ?? 20;

  const areaById = new Map(params.areas.map((a) => [a.id, a]));
  const resolvers = createRecordResolvers(params.areas, params.pbos);

  // Build open-faults-per-PBO map if caller didn't supply one
  const openFaultCounts =
    params.openFaultCountByPboId ??
    (() => {
      const m = new Map<string, number>();
      for (const f of params.faults) {
        if (f.status === 'completed') continue;
        const { pbo } = resolvers.resolveFaultLinks(f);
        if (!pbo) continue;
        m.set(pbo.id, (m.get(pbo.id) ?? 0) + 1);
      }
      return m;
    })();

  // 1) PBO Boxes ("الحي · الرقم")
  const pboResults: MapSearchPboResult[] = [];
  for (const p of params.pbos) {
    const area = areaById.get(p.areaId);
    const areaCode = area?.code ?? '';
    const combo = `${areaCode} ${p.number}`;
    if (!matchesAllTokensAnyOrder(combo, activeBoxTokens)) continue;

    const normNum = normalizeMapSearchText(p.number);
    const normQuery = normalizeMapSearchText(activeBoxTokens.join(' '));
    const hasLoc = hasPboLocation(p);
    const openCount = openFaultCounts.get(p.id) ?? 0;

    let score = 40;
    if (normNum === normQuery) score = 100;
    else if (normNum.startsWith(normQuery)) score = 85;
    else if (normalizeMapSearchText(combo) === normQuery) score = 95;
    if (openCount > 0) score += 8;
    if (hasLoc) score += 4;

    pboResults.push({
      id: p.id,
      pbo: p,
      area,
      hasLocation: hasLoc,
      openFaultsCount: openCount,
      score,
    });
  }
  pboResults.sort(
    (a, b) =>
      b.score - a.score ||
      a.pbo.number.localeCompare(b.pbo.number, 'en', { numeric: true })
  );

  // 2) Areas
  const areaResults: MapSearchAreaResult[] = [];
  for (const area of params.areas) {
    if (!matchesAllTokensAnyOrder(area.code, tokens)) continue;
    const areaPbos = params.pbos.filter((p) => p.areaId === area.id);
    const located = areaPbos.filter((p) => hasPboLocation(p));
    let center: { lat: number; lng: number } | null = null;
    if (located.length > 0) {
      const sumLat = located.reduce((acc, p) => acc + (p.lat as number), 0);
      const sumLng = located.reduce((acc, p) => acc + (p.lng as number), 0);
      center = { lat: sumLat / located.length, lng: sumLng / located.length };
    }
    const openCount = areaPbos.reduce((acc, p) => acc + (openFaultCounts.get(p.id) ?? 0), 0);
    const normCode = normalizeMapSearchText(area.code);
    const normQ = normalizeMapSearchText(rawQuery);
    const score = normCode === normQ ? 100 : normCode.startsWith(normQ) ? 85 : 60;

    areaResults.push({
      id: area.id,
      area,
      totalPbos: areaPbos.length,
      locatedPbos: located.length,
      openFaultsCount: openCount,
      center,
      score,
    });
  }
  areaResults.sort((a, b) => b.score - a.score || a.area.code.localeCompare(b.area.code, 'en'));

  // 3) Places (user notes "أماكني" + offline OSM features: mosques, schools, institutions, etc.)
  const placeResults: MapSearchPlaceResult[] = [];
  const seenPlaces = new Set<string>();
  const lang = params.lang ?? 'ar';

  for (const note of params.notes) {
    const searchable = `${note.name} ${note.note} ${getMapNoteKindLabel(note.kind, lang)}`;
    if (!matchesAllTokensAnyOrder(searchable, tokens)) continue;
    const normName = normalizeMapSearchText(note.name);
    const normQ = normalizeMapSearchText(rawQuery);
    const score = normName === normQ ? 105 : normName.startsWith(normQ) ? 96 : 82;
    placeResults.push({
      id: `note:${note.id}`,
      source: 'note',
      name: note.name || note.note || getMapNoteKindLabel(note.kind, lang),
      category: 'note',
      categoryLabelAr: 'أماكني',
      categoryLabelFr: 'Mes lieux',
      lat: note.lat,
      lng: note.lng,
      note,
      score,
    });
  }

  for (let i = 0; i < params.features.length; i++) {
    const f = params.features[i];
    if (!f.n) continue;
    if (!matchesAllTokensAnyOrder(f.n, tokens)) continue;
    const meta = getOsmFeatureCategory(f);
    const center = getFeatureCenter(f);
    const normName = normalizeMapSearchText(f.n);
    const dedupeKey = `${meta.category}:${normName}:${Math.round(center.lat * 400)}:${Math.round(center.lng * 400)}`;
    if (seenPlaces.has(dedupeKey)) continue;
    seenPlaces.add(dedupeKey);

    const normQ = normalizeMapSearchText(rawQuery);
    const matchBonus = normName === normQ ? 20 : normName.startsWith(normQ) ? 12 : 0;
    placeResults.push({
      id: `osm:${i}:${normName}`,
      source: 'osm',
      name: f.n,
      category: meta.category,
      categoryLabelAr: meta.ar,
      categoryLabelFr: meta.fr,
      lat: center.lat,
      lng: center.lng,
      score: meta.priority + matchBonus,
    });
  }
  placeResults.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'ar'));

  // 4) Customers across ALL faults (open & closed, old & new) + legacy customers
  // Group per (customerIdentity, pboBox) so multiple faults in DIFFERENT boxes appear on separate lines!
  const customerMap = new Map<string, MapSearchCustomerResult>();
  const faultCustomerIds = new Set<string>();
  const faultPhones = new Set<string>();

  const evalCustomerMatch = (
    name: string,
    phones: Array<string | undefined>
  ): { matched: boolean; matchedBy: 'phone' | 'name' | 'both'; bestPhone: string; score: number } => {
    const nameMatched = tokens.length > 0 && matchesAllTokensAnyOrder(name, tokens);
    let phoneMatched = false;
    let bestPhoneScore = 0;
    let matchedPhone = '';

    if (canMatchPhone) {
      for (const ph of phones) {
        if (!ph) continue;
        const m = matchPhoneFlexible(ph, rawQuery);
        if (m.matched && m.score > bestPhoneScore) {
          phoneMatched = true;
          bestPhoneScore = m.score;
          matchedPhone = ph.trim();
        }
      }
    }

    if (!nameMatched && !phoneMatched) {
      return { matched: false, matchedBy: 'name', bestPhone: '', score: 0 };
    }

    const normName = normalizeMapSearchText(name);
    const normQ = normalizeMapSearchText(rawQuery);
    const nameScore = !nameMatched
      ? 0
      : normName === normQ
        ? 95
        : normName.startsWith(normQ)
          ? 80
          : 60;

    return {
      matched: true,
      matchedBy: nameMatched && phoneMatched ? 'both' : phoneMatched ? 'phone' : 'name',
      bestPhone: matchedPhone || phones.find((x) => Boolean(x?.trim()))?.trim() || '',
      score: Math.max(bestPhoneScore, nameScore),
    };
  };

  const sortedFaults = [...params.faults].sort((a, b) => b.date - a.date);
  for (const f of sortedFaults) {
    if (f.customerId) faultCustomerIds.add(f.customerId);
    const fLand = normalizePhone(f.phone2);
    const fMob = normalizePhone(f.phone);
    if (fLand) faultPhones.add(fLand);
    if (fMob) faultPhones.add(fMob);

    const allPhones = [f.phone2, f.phone, ...(f.extraPhones ?? [])];
    const match = evalCustomerMatch(f.customerName ?? '', allPhones);
    if (!match.matched) continue;

    const { area, pbo } = resolvers.resolveFaultLinks(f);
    const areaCode = area?.code ?? f.originalAreaCode ?? '';
    const pboNumber = pbo?.number ?? f.pboNumber?.trim() ?? '';
    const personKey = fLand
      ? `ll:${extractPhoneCore(f.phone2) || fLand}`
      : fMob
        ? `mb:${extractPhoneCore(f.phone) || fMob}`
        : `nm:${normalizeMapSearchText(f.customerName) || f.id}`;
    const boxKey = pbo
      ? `pbo:${pbo.id}`
      : pboNumber
        ? `raw:${normalizeMapSearchText(areaCode)}:${normalizeMapSearchText(pboNumber)}`
        : 'nobox';
    const rowKey = `${personKey}::${boxKey}`;
    const isOpen = f.status !== 'completed';
    const hasLoc = Boolean(pbo && hasPboLocation(pbo));

    const existing = customerMap.get(rowKey);
    if (!existing) {
      customerMap.set(rowKey, {
        key: rowKey,
        customerName: f.customerName?.trim() || '—',
        displayPhone: match.bestPhone,
        areaCode,
        areaId: area?.id ?? f.areaId,
        pboNumber,
        pbo,
        hasLocation: hasLoc,
        isOpen,
        faultCount: 1,
        latestDate: f.date,
        matchedBy: match.matchedBy,
        isLegacyCustomerOnly: false,
        score: match.score + (isOpen ? 10 : 0),
      });
    } else {
      existing.faultCount += 1;
      if (isOpen) {
        existing.isOpen = true;
        existing.score = Math.max(existing.score, match.score + 10);
      }
      if (f.date > existing.latestDate) {
        existing.latestDate = f.date;
      }
      if (!existing.displayPhone && match.bestPhone) existing.displayPhone = match.bestPhone;
      if (!existing.pbo && pbo) {
        existing.pbo = pbo;
        existing.hasLocation = hasLoc;
      }
    }
  }

  // Include legacy customers that aren't represented in faults
  for (const c of params.customers) {
    const cLand = normalizePhone(c.phone2);
    const cMob = normalizePhone(c.phone);
    if (
      faultCustomerIds.has(c.id) ||
      (cLand && faultPhones.has(cLand)) ||
      (cMob && faultPhones.has(cMob))
    ) {
      continue;
    }

    const match = evalCustomerMatch(c.name ?? '', [c.phone2, c.phone]);
    if (!match.matched) continue;

    const { area, pbo } = resolvers.resolveCustomerLinks(c);
    const areaCode = area?.code ?? c.neighborhood?.trim() ?? '';
    const pboNumber = pbo?.number ?? c.pboNumber?.trim() ?? '';
    const boxKey = pbo
      ? `pbo:${pbo.id}`
      : pboNumber
        ? `raw:${normalizeMapSearchText(areaCode)}:${normalizeMapSearchText(pboNumber)}`
        : 'nobox';
    const rowKey = `cust:${c.id}::${boxKey}`;

    if (!customerMap.has(rowKey)) {
      customerMap.set(rowKey, {
        key: rowKey,
        customerName: c.name?.trim() || '—',
        displayPhone: match.bestPhone,
        areaCode,
        areaId: area?.id ?? c.areaId,
        pboNumber,
        pbo,
        hasLocation: Boolean(pbo && hasPboLocation(pbo)),
        isOpen: false,
        faultCount: 0,
        latestDate: c.updatedAt || c.createdAt,
        matchedBy: match.matchedBy,
        isLegacyCustomerOnly: true,
        score: match.score - 2,
      });
    }
  }

  const customerResults = [...customerMap.values()].sort(
    (a, b) =>
      b.score - a.score ||
      Number(b.isOpen) - Number(a.isOpen) ||
      b.latestDate - a.latestDate
  );

  const slicedPbos = pboResults.slice(0, maxPbos);
  const slicedAreas = areaResults.slice(0, maxAreas);
  const slicedPlaces = placeResults.slice(0, maxPlaces);
  const slicedCustomers = customerResults.slice(0, maxCustomers);

  return {
    pbos: slicedPbos,
    areas: slicedAreas,
    places: slicedPlaces,
    customers: slicedCustomers,
    totalCount:
      slicedPbos.length +
      slicedAreas.length +
      slicedPlaces.length +
      slicedCustomers.length,
  };
}
