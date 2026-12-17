import type { Customer, Fault, Area, Pbo } from './types';
import type { AppLang } from './i18n';

export function formatDurationLabel(minutes?: number, lang: AppLang = 'ar'): string {
  if (!minutes || minutes <= 0) return '';
  if (lang === 'fr') {
    if (minutes < 60) return `${minutes} min`;
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return m > 0 ? `${h} h ${m} min` : `${h} h`;
  }
  if (minutes < 60) return `${minutes} دقيقة`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m > 0 ? `${h} س ${m} د` : `${h} ساعة`;
}

// ---------- types ----------
export type SearchFieldKey = 'name' | 'phone' | 'landline' | 'pbo' | 'area' | 'faults' | 'notes';
export type SortKey = 'newest' | 'oldest' | 'area' | 'pbo' | 'name';

export const ALL_FIELD_KEYS: SearchFieldKey[] = ['name', 'phone', 'landline', 'pbo', 'area', 'faults', 'notes'];

export const FIELD_LABELS: Record<SearchFieldKey, string> = {
  name: 'اسم صاحب الخط',
  phone: 'الهاتف المحمول',
  landline: 'الهاتف الثابت',
  pbo: 'رقم PBO',
  area: 'الحي',
  faults: 'الأعطال',
  notes: 'الملاحظات والحلول',
};

export const FIELD_LABELS_FR: Record<SearchFieldKey, string> = {
  name: "Nom de l'abonné",
  phone: 'Téléphone mobile',
  landline: 'Téléphone fixe',
  pbo: 'N° PBO',
  area: 'Zone',
  faults: 'Dérangements',
  notes: 'Notes et solutions',
};

export function getFieldLabel(key: SearchFieldKey, lang: AppLang = 'ar'): string {
  return lang === 'fr' ? FIELD_LABELS_FR[key] : FIELD_LABELS[key];
}

export const SORT_LABELS: Record<SortKey, string> = {
  newest: 'الأحدث أولاً',
  oldest: 'الأقدم أولاً',
  area: 'حسب الحي',
  pbo: 'حسب PBO',
  name: 'حسب اسم صاحب الخط',
};

export const SORT_LABELS_FR: Record<SortKey, string> = {
  newest: 'Plus récents',
  oldest: 'Plus anciens',
  area: 'Par zone',
  pbo: 'Par PBO',
  name: "Par nom d'abonné",
};

export function getSortLabel(key: SortKey, lang: AppLang = 'ar'): string {
  return lang === 'fr' ? SORT_LABELS_FR[key] : SORT_LABELS[key];
}

export interface CustomerHit {
  customer: Customer;
  /** fields where the query matched (deduped record, all matches listed) */
  labels: string[];
  matchedFaults: Fault[];
  area?: Area;
  pbo?: Pbo;
}

export interface FaultHit {
  fault: Fault;
  labels: string[];
  area?: Area;
  pbo?: Pbo;
}

export interface SearchResults {
  customers: CustomerHit[];
  faults: FaultHit[];
}

export interface DateRange {
  from: number;
  to: number;
}

export interface AdvancedOptions {
  /** subset of fields to search; empty/undefined = all fields */
  fields?: SearchFieldKey[];
  /** registration date window (inclusive) */
  date?: DateRange;
  sort?: SortKey;
  lang?: AppLang;
}

// ---------- date helpers (local device timezone — Algeria for the user) ----------
const DAY = 86400000;

export function dayStart(d = new Date()): number {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x.getTime();
}

export function rangeToday(): DateRange {
  const s = dayStart();
  return { from: s, to: s + DAY - 1 };
}

export function rangeYesterday(): DateRange {
  const s = dayStart() - DAY;
  return { from: s, to: s + DAY - 1 };
}

export function rangeLastDays(n: number): DateRange {
  const s = dayStart() - (n - 1) * DAY;
  return { from: s, to: dayStart() + DAY - 1 };
}

function parseLocalDayParts(dateStr: string): [number, number, number] | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const check = new Date(y, mo - 1, d);
  if (check.getFullYear() !== y || check.getMonth() !== mo - 1 || check.getDate() !== d) return null;
  return [y, mo, d];
}

/** 'YYYY-MM-DD' parsed as a LOCAL day */
export function rangeSpecificDate(dateStr: string): DateRange | undefined {
  const parts = parseLocalDayParts(dateStr);
  if (!parts) return undefined;
  const s = new Date(parts[0], parts[1] - 1, parts[2]).setHours(0, 0, 0, 0);
  return { from: s, to: s + DAY - 1 };
}

export function rangeFromTo(fromStr: string, toStr: string): DateRange | undefined {
  const fp = parseLocalDayParts(fromStr);
  const tp = parseLocalDayParts(toStr || fromStr);
  if (!fp && !tp) return undefined;
  const [fy, fm, fd] = fp ?? tp!;
  const [ty, tm, td] = tp ?? fp!;
  const from = new Date(fy, fm - 1, fd).setHours(0, 0, 0, 0);
  const to = new Date(ty, tm - 1, td).setHours(23, 59, 59, 999);
  if (from <= to) return { from, to };
  const swappedFrom = new Date(ty, tm - 1, td).setHours(0, 0, 0, 0);
  const swappedTo = new Date(fy, fm - 1, fd).setHours(23, 59, 59, 999);
  return { from: swappedFrom, to: swappedTo };
}

export const inRange = (ts: number, r?: DateRange): boolean => !r || (ts >= r.from && ts <= r.to);

// ---------- sorting ----------
function areaKeyOfCustomer(h: CustomerHit): string {
  return h.area?.code ?? h.customer.neighborhood ?? '';
}
function pboKeyOfCustomer(h: CustomerHit): string {
  return h.pbo?.number ?? h.customer.pboNumber ?? '';
}

export function sortCustomerHits(hits: CustomerHit[], sort: SortKey): CustomerHit[] {
  const arr = [...hits];
  switch (sort) {
    case 'oldest':
      arr.sort((a, b) => a.customer.createdAt - b.customer.createdAt);
      break;
    case 'name':
      arr.sort((a, b) => a.customer.name.localeCompare(b.customer.name, 'ar'));
      break;
    case 'area':
      arr.sort((a, b) => areaKeyOfCustomer(a).localeCompare(areaKeyOfCustomer(b), 'en'));
      break;
    case 'pbo':
      arr.sort((a, b) => pboKeyOfCustomer(a).localeCompare(pboKeyOfCustomer(b), 'en', { numeric: true }));
      break;
    default:
      arr.sort((a, b) => b.customer.createdAt - a.customer.createdAt);
  }
  return arr;
}

export function sortFaultHits(hits: FaultHit[], sort: SortKey): FaultHit[] {
  const arr = [...hits];
  switch (sort) {
    case 'oldest':
      arr.sort((a, b) => a.fault.date - b.fault.date);
      break;
    case 'name':
      arr.sort((a, b) => a.fault.customerName.localeCompare(b.fault.customerName, 'ar'));
      break;
    case 'area':
      arr.sort((a, b) => (a.area?.code ?? '').localeCompare(b.area?.code ?? '', 'en'));
      break;
    case 'pbo':
      arr.sort((a, b) => (a.pbo?.number ?? a.fault.pboNumber).localeCompare(b.pbo?.number ?? b.fault.pboNumber, 'en', { numeric: true }));
      break;
    default:
      arr.sort((a, b) => b.fault.date - a.fault.date);
  }
  return arr;
}


// Convert Arabic-Indic and Eastern Arabic-Indic digits to ASCII 0-9.
export function toAsciiDigits(value: unknown): string {
  return String(value ?? '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 1632))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 1776));
}

// Strip all non-digit characters while preserving leading zeros for phone matching.
export function normalizePhone(value: unknown): string {
  return toAsciiDigits(value).replace(/[^0-9]/g, '');
}

// Detect queries that look numeric or like a partial/full phone number.
export function isPhoneLikeQuery(query: string): boolean {
  const ascii = toAsciiDigits(query).trim();
  if (!ascii) return false;
  return /\d/.test(ascii) && /^[+\d\s\-().]+$/.test(ascii);
}

// Normalize Arabic/Persian digits and text before comparison.
function normalizeSearch(value: unknown): string {
  return toAsciiDigits(value)
    .toLowerCase()
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .trim();
}

function phoneMatchTier(
  qDigits: string,
  mobiles?: string | string[],
  landline?: string,
  allowMobile = true,
  allowLandline = true
): 0 | 1 | 2 {
  if (!qDigits) return 2;
  let best: 0 | 1 | 2 = 2;
  const check = (raw?: string) => {
    if (!raw) return;
    const norm = normalizePhone(raw);
    if (!norm || !norm.includes(qDigits)) return;
    const rank: 0 | 1 = norm.startsWith(qDigits) ? 0 : 1;
    if (rank < best) best = rank;
  };
  if (allowMobile) {
    if (Array.isArray(mobiles)) {
      for (const m of mobiles) check(m);
    } else {
      check(mobiles);
    }
  }
  if (allowLandline) check(landline);
  return best;
}

export interface PhoneSuggestion {
  recordKey: string;
  kind: 'customer' | 'fault';
  ownerName: string;
  matchedPhone: string;
  phoneKind: 'mobile' | 'landline';
  pboNumber?: string;
  areaCode?: string;
  areaId?: string;
  pboId?: string;
  matchRank: 0 | 1;
  timestamp: number;
  customer?: Customer;
  fault?: Fault;
}

export function createRecordResolvers(areas: Area[], pbos: Pbo[]) {
  const pboById = new Map(pbos.map((p) => [p.id, p]));
  const areaById = new Map(areas.map((a) => [a.id, a]));
  const areaByCode = new Map(areas.map((a) => [a.code.trim().toLowerCase(), a]));
  const pbosByNumber = new Map<string, Pbo[]>();

  for (const p of pbos) {
    const key = p.number.trim().toLowerCase();
    if (!key) continue;
    const list = pbosByNumber.get(key) ?? [];
    list.push(p);
    pbosByNumber.set(key, list);
  }

  const resolveUniquePboByNumber = (pboNumber: string, area?: Area): Pbo | undefined => {
    const list = pbosByNumber.get(pboNumber.trim().toLowerCase());
    if (!list || list.length === 0) return undefined;
    if (area) {
      const inArea = list.filter((p) => p.areaId === area.id);
      if (inArea.length === 1) return inArea[0];
    }
    return list.length === 1 ? list[0] : undefined;
  };

  const resolveCustomerLinks = (c: Customer): { area?: Area; pbo?: Pbo } => {
    let pbo = c.pboId ? pboById.get(c.pboId) : undefined;
    let area = pbo ? areaById.get(pbo.areaId) : areaByCode.get(c.neighborhood.trim().toLowerCase());
    if (!pbo && c.pboNumber.trim()) {
      pbo = resolveUniquePboByNumber(c.pboNumber, area);
      if (!area && pbo) area = areaById.get(pbo.areaId);
    }
    return { area, pbo };
  };

  const resolveFaultLinks = (f: Fault): { area?: Area; pbo?: Pbo } => {
    let pbo = f.pboId ? pboById.get(f.pboId) : undefined;
    let area = f.areaId ? areaById.get(f.areaId) : pbo ? areaById.get(pbo.areaId) : undefined;
    if (!area && f.address.trim()) {
      area = areaByCode.get(f.address.trim().toLowerCase());
    }
    if (!pbo && f.pboNumber.trim()) {
      pbo = resolveUniquePboByNumber(f.pboNumber, area);
      if (!area && pbo) area = areaById.get(pbo.areaId);
    }
    return { area, pbo };
  };

  return { resolveCustomerLinks, resolveFaultLinks };
}

export function findLinkedCustomersForFault(fault: Fault, customers: Customer[]): Customer[] {
  const fMobiles = [fault.phone, ...(fault.extraPhones ?? [])].map(normalizePhone).filter(Boolean);
  const fPhone2 = normalizePhone(fault.phone2);
  return customers.filter((c) => {
    if (fault.customerId && c.id === fault.customerId) return true;
    const cPhone = normalizePhone(c.phone);
    const cPhone2 = normalizePhone(c.phone2);
    if (fPhone2 && (cPhone2 === fPhone2 || cPhone === fPhone2)) return true;
    if (fMobiles.some((m) => cPhone === m || cPhone2 === m)) return true;
    return false;
  });
}

export function findLinkedFaultsForCustomer(customer: Customer, faults: Fault[]): Fault[] {
  const cPhone = normalizePhone(customer.phone);
  const cPhone2 = normalizePhone(customer.phone2);
  return faults.filter((f) => {
    if (f.customerId && f.customerId === customer.id) return true;
    const fMobiles = [f.phone, ...(f.extraPhones ?? [])].map(normalizePhone).filter(Boolean);
    const fPhone2 = normalizePhone(f.phone2);
    if (cPhone2 && (fPhone2 === cPhone2 || fMobiles.includes(cPhone2))) return true;
    if (cPhone && (fMobiles.includes(cPhone) || fPhone2 === cPhone)) return true;
    return false;
  });
}

export function findFaultsByLandline(landline: string, faults: Fault[]): Fault[] {
  const target = normalizePhone(landline);
  if (!target) return [];
  return faults
    .filter((f) => normalizePhone(f.phone2) === target)
    .sort((a, b) => b.date - a.date);
}

export interface LineOwnerSuggestion {
  key: string;
  ownerName: string;
  landline: string;
  mobile: string;
  address: string;
  areaId?: string;
  areaCode?: string;
  pboId?: string;
  pboNumber?: string;
  faultCount: number;
  lastFault?: Fault;
  legacyCustomer?: Customer;
}

/**
 * Builds deduplicated line-owner profiles keyed by normalized landline (with fallback
 * for legacy records that lack a landline), combining faults as primary source
 * and preserving legacy customer records seamlessly.
 */
export function buildLineProfiles(
  faults: Fault[],
  customers: Customer[],
  areas: Area[],
  pbos: Pbo[]
): LineOwnerSuggestion[] {
  const { resolveFaultLinks, resolveCustomerLinks } = createRecordResolvers(areas, pbos);
  const map = new Map<string, LineOwnerSuggestion>();

  const sortedFaults = [...faults].sort((a, b) => b.date - a.date);
  for (const f of sortedFaults) {
    const landlineNorm = normalizePhone(f.phone2);
    const mobileNorm = normalizePhone(f.phone);
    const key = landlineNorm ? `ll:${landlineNorm}` : mobileNorm ? `mb:${mobileNorm}` : `f:${f.id}`;
    const { area, pbo } = resolveFaultLinks(f);
    const existing = map.get(key);
    if (!existing) {
      map.set(key, {
        key,
        ownerName: f.customerName,
        landline: f.phone2?.trim() || '',
        mobile: f.phone?.trim() || '',
        address: f.address?.trim() || '',
        areaId: area?.id ?? f.areaId,
        areaCode: area?.code,
        pboId: pbo?.id ?? f.pboId,
        pboNumber: pbo?.number ?? (f.pboNumber?.trim() || undefined),
        faultCount: 1,
        lastFault: f,
      });
    } else {
      existing.faultCount += 1;
      if (!existing.ownerName && f.customerName) existing.ownerName = f.customerName;
      if (!existing.mobile && f.phone?.trim()) existing.mobile = f.phone.trim();
      if (!existing.areaId && (area?.id ?? f.areaId)) {
        existing.areaId = area?.id ?? f.areaId;
        existing.areaCode = area?.code;
      }
      if (!existing.pboId && (pbo?.id ?? f.pboId)) {
        existing.pboId = pbo?.id ?? f.pboId;
        existing.pboNumber = pbo?.number ?? (f.pboNumber?.trim() || undefined);
      }
      if (!existing.address && f.address?.trim()) existing.address = f.address.trim();
    }
  }

  for (const c of customers) {
    const landlineNorm = normalizePhone(c.phone2);
    const mobileNorm = normalizePhone(c.phone);
    const key = landlineNorm ? `ll:${landlineNorm}` : mobileNorm ? `mb:${mobileNorm}` : `c:${c.id}`;
    const { area, pbo } = resolveCustomerLinks(c);
    const existing = map.get(key);
    if (existing) {
      if (!existing.legacyCustomer) existing.legacyCustomer = c;
      if (!existing.mobile && c.phone?.trim()) existing.mobile = c.phone.trim();
      if (!existing.areaId && area?.id) {
        existing.areaId = area.id;
        existing.areaCode = area.code;
      }
      if (!existing.pboId && pbo?.id) {
        existing.pboId = pbo.id;
        existing.pboNumber = pbo.number;
      }
    } else {
      map.set(key, {
        key,
        ownerName: c.name,
        landline: c.phone2?.trim() || '',
        mobile: c.phone?.trim() || '',
        address: c.address?.trim() || c.neighborhood?.trim() || '',
        areaId: area?.id,
        areaCode: area?.code ?? (c.neighborhood?.trim() || undefined),
        pboId: pbo?.id ?? c.pboId,
        pboNumber: pbo?.number ?? (c.pboNumber?.trim() || undefined),
        faultCount: 0,
        legacyCustomer: c,
      });
    }
  }

  return [...map.values()];
}

/**
 * Immediate phone-only suggestions for numeric / phone-like queries.
 * Searches both mobile (`phone`) and fixed landline (`phone2`), supports
 * Arabic/Persian/Latin digits and partial matching, prioritizes starts-with
 * matches, and deduplicates per record.
 */
export function searchPhoneSuggestions(
  query: string,
  customers: Customer[],
  faults: Fault[],
  areas: Area[],
  pbos: Pbo[],
  opts: AdvancedOptions = {}
): PhoneSuggestion[] {
  if (!isPhoneLikeQuery(query)) return [];
  const qDigits = normalizePhone(query);
  if (!qDigits) return [];

  const fields = opts.fields && opts.fields.length > 0 ? new Set(opts.fields) : null;
  const allowMobile = !fields || fields.has('phone');
  const allowLandline = !fields || fields.has('landline');
  if (!allowMobile && !allowLandline) return [];

  const { resolveCustomerLinks, resolveFaultLinks } = createRecordResolvers(areas, pbos);

  const pickBestPhone = (
    mobiles: (string | undefined)[],
    landline?: string
  ): { matchedPhone: string; phoneKind: 'mobile' | 'landline'; matchRank: 0 | 1 } | null => {
    const candidates: { raw: string; kind: 'mobile' | 'landline'; rank: 0 | 1 }[] = [];
    if (allowMobile) {
      for (const mobile of mobiles) {
        if (!mobile) continue;
        const norm = normalizePhone(mobile);
        if (norm.includes(qDigits)) {
          candidates.push({ raw: mobile, kind: 'mobile', rank: norm.startsWith(qDigits) ? 0 : 1 });
        }
      }
    }
    if (allowLandline && landline) {
      const norm = normalizePhone(landline);
      if (norm.includes(qDigits)) {
        candidates.push({ raw: landline, kind: 'landline', rank: norm.startsWith(qDigits) ? 0 : 1 });
      }
    }
    if (candidates.length === 0) return null;
    candidates.sort((a, b) => a.rank - b.rank);
    return {
      matchedPhone: candidates[0].raw,
      phoneKind: candidates[0].kind,
      matchRank: candidates[0].rank,
    };
  };

  const suggestions: PhoneSuggestion[] = [];
  const seenRecords = new Set<string>();
  const faultPhoneKeys = new Set<string>();

  for (const f of faults) {
    if (!inRange(f.date, opts.date)) continue;
    const recordKey = `fault:${f.id}`;
    if (seenRecords.has(recordKey)) continue;

    const match = pickBestPhone([f.phone, ...(f.extraPhones ?? [])], f.phone2);
    if (!match) continue;
    seenRecords.add(recordKey);
    const normMatch = normalizePhone(match.matchedPhone);
    if (normMatch) faultPhoneKeys.add(normMatch);

    const { area, pbo } = resolveFaultLinks(f);
    suggestions.push({
      recordKey,
      kind: 'fault',
      ownerName: f.customerName,
      matchedPhone: match.matchedPhone,
      phoneKind: match.phoneKind,
      pboNumber: pbo?.number || f.pboNumber.trim() || undefined,
      areaCode: area?.code || undefined,
      areaId: area?.id,
      pboId: pbo?.id,
      matchRank: match.matchRank,
      timestamp: f.date,
      fault: f,
    });
  }

  for (const c of customers) {
    if (!inRange(c.createdAt, opts.date)) continue;
    const recordKey = `customer:${c.id}`;
    if (seenRecords.has(recordKey)) continue;

    const match = pickBestPhone([c.phone], c.phone2);
    if (!match) continue;
    // If a fault record already surfaced this exact phone number, skip redundant legacy entry
    const normMatch = normalizePhone(match.matchedPhone);
    if (normMatch && faultPhoneKeys.has(normMatch)) continue;
    seenRecords.add(recordKey);

    const { area, pbo } = resolveCustomerLinks(c);
    suggestions.push({
      recordKey,
      kind: 'customer',
      ownerName: c.name,
      matchedPhone: match.matchedPhone,
      phoneKind: match.phoneKind,
      pboNumber: pbo?.number || c.pboNumber.trim() || undefined,
      areaCode: area?.code || c.neighborhood.trim() || undefined,
      areaId: area?.id,
      pboId: pbo?.id,
      matchRank: match.matchRank,
      timestamp: c.createdAt,
      customer: c,
    });
  }

  const sort = opts.sort ?? 'newest';
  suggestions.sort((a, b) => {
    if (a.matchRank !== b.matchRank) return a.matchRank - b.matchRank;
    switch (sort) {
      case 'oldest':
        return a.timestamp - b.timestamp;
      case 'name':
        return a.ownerName.localeCompare(b.ownerName, 'ar');
      case 'area':
        return (a.areaCode ?? '').localeCompare(b.areaCode ?? '', 'en');
      case 'pbo':
        return (a.pboNumber ?? '').localeCompare(b.pboNumber ?? '', 'en', { numeric: true });
      default:
        return b.timestamp - a.timestamp;
    }
  });

  return suggestions;
}

// ---------- main engine ----------
/**
 * Universal smart search. Each record appears at most once; every field that
 * matched is listed in `labels`. Customers are date-filtered by createdAt,
 * faults by their registration date. With an empty query the date window
 * alone selects the records (statistics mode).
 */
export function searchAdvanced(
  query: string,
  customers: Customer[],
  faults: Fault[],
  areas: Area[],
  pbos: Pbo[],
  opts: AdvancedOptions = {}
): SearchResults {
  const fields = opts.fields && opts.fields.length > 0 ? new Set(opts.fields) : null;
  const has = (k: SearchFieldKey) => !fields || fields.has(k);
  const q = normalizeSearch(query);
  const phoneQuery = isPhoneLikeQuery(query);
  const qPhone = phoneQuery ? normalizePhone(query) : '';

  const matchesPhoneValue = (raw: unknown): boolean =>
    normalizeSearch(raw).includes(q) || (qPhone !== '' && normalizePhone(raw).includes(qPhone));

  const { resolveCustomerLinks, resolveFaultLinks } = createRecordResolvers(areas, pbos);

  const hitLang: AppLang = opts.lang ?? 'ar';
  const fieldLabel = (k: SearchFieldKey) => getFieldLabel(k, hitLang);

  // ---- customers ----
  const customerHits = new Map<string, CustomerHit>();
  for (const c of customers) {
    // registration date (createdAt) — never updatedAt
    if (!inRange(c.createdAt, opts.date)) continue;

    const { area: a, pbo: linkedPbo } = resolveCustomerLinks(c);
    const labels: string[] = [];
    const add = (k: SearchFieldKey) => {
      const lbl = fieldLabel(k);
      if (has(k) && !labels.includes(lbl)) labels.push(lbl);
    };

    if (q) {
      if (has('name') && normalizeSearch(c.name).includes(q)) add('name');
      if (has('notes') && normalizeSearch(c.notes).includes(q)) add('notes');
      if (has('phone') && matchesPhoneValue(c.phone)) add('phone');
      if (has('landline') && matchesPhoneValue(c.phone2)) add('landline');
      if (has('pbo')) {
        if (normalizeSearch(c.pboNumber).includes(q) || (linkedPbo && normalizeSearch(linkedPbo.number).includes(q))) add('pbo');
      }
      if (has('area')) {
        if (normalizeSearch(c.neighborhood).includes(q) || (a && normalizeSearch(a.code).includes(q))) add('area');
      }
    }

    // linked faults (scope 'faults')
    const matchedFaults: Fault[] = [];
    for (const f of faults) {
      const sameLandline = Boolean(f.phone2 && c.phone2 && normalizePhone(f.phone2) === normalizePhone(c.phone2));
      if (f.customerId !== c.id && !sameLandline) continue;
      if (!inRange(f.date, opts.date)) continue;
      const transferText = (f.transfers ?? [])
        .map((t) => `${t.toTeam} ${t.notes ?? ''} ${t.resultNotes ?? ''}`)
        .join(' ');
      const faultMatch =
        normalizeSearch(f.faultType).includes(q) ||
        normalizeSearch(f.actualFaultType).includes(q) ||
        normalizeSearch(f.description).includes(q) ||
        normalizeSearch(f.solution).includes(q) ||
        normalizeSearch(f.completionNotes).includes(q) ||
        normalizeSearch(f.notes).includes(q) ||
        (typeof f.signalDbm === 'number' && normalizeSearch(`${f.signalDbm} dbm`).includes(q)) ||
        normalizeSearch(transferText).includes(q) ||
        (!phoneQuery && normalizeSearch(f.id).includes(q));
      if (!q || (has('faults') && faultMatch)) {
        matchedFaults.push(f);
        if (q && faultMatch) add('faults');
      }
    }

    if (q && labels.length === 0) continue; // no match anywhere
    customerHits.set(c.id, {
      customer: c,
      labels,
      matchedFaults,
      area: a,
      pbo: linkedPbo,
    });
  }

  // ---- faults ----
  const faultHits: FaultHit[] = [];
  for (const f of faults) {
    if (!inRange(f.date, opts.date)) continue;
    const labels: string[] = [];
    const { area: a, pbo: p } = resolveFaultLinks(f);

    if (q) {
      if (has('name') && normalizeSearch(f.customerName).includes(q)) labels.push(fieldLabel('name'));
      if (
        has('phone') &&
        (matchesPhoneValue(f.phone) || (f.extraPhones ?? []).some((m) => matchesPhoneValue(m)))
      ) {
        labels.push(fieldLabel('phone'));
      }
      if (has('landline') && matchesPhoneValue(f.phone2)) labels.push(fieldLabel('landline'));
      if (has('pbo') && (normalizeSearch(f.pboNumber).includes(q) || (p && normalizeSearch(p.number).includes(q)))) labels.push(fieldLabel('pbo'));
      if (has('area') && a && normalizeSearch(a.code).includes(q)) labels.push(fieldLabel('area'));
      const matchesSolutionOrNotes =
        normalizeSearch(f.solution).includes(q) ||
        normalizeSearch(f.completionNotes).includes(q) ||
        normalizeSearch(f.notes).includes(q);
      const transferText = (f.transfers ?? [])
        .map((t) => `${t.toTeam} ${t.notes ?? ''} ${t.resultNotes ?? ''}`)
        .join(' ');
      const matchesFaultCore =
        normalizeSearch(f.faultType).includes(q) ||
        normalizeSearch(f.actualFaultType).includes(q) ||
        normalizeSearch(f.description).includes(q) ||
        (typeof f.signalDbm === 'number' && normalizeSearch(`${f.signalDbm} dbm`).includes(q)) ||
        normalizeSearch(transferText).includes(q) ||
        (!phoneQuery && normalizeSearch(f.id).includes(q));
      if (has('faults') && (matchesFaultCore || matchesSolutionOrNotes)) {
        labels.push(fieldLabel('faults'));
      } else if (has('notes') && matchesSolutionOrNotes) {
        labels.push(fieldLabel('notes'));
      }
      if (labels.length === 0) continue;
    }

    faultHits.push({ fault: f, labels, area: a, pbo: p });
  }

  const sort = opts.sort ?? 'newest';
  const sortedCustomers = sortCustomerHits([...customerHits.values()], sort);
  const sortedFaults = sortFaultHits(faultHits, sort);

  if (phoneQuery && qPhone) {
    sortedCustomers.sort(
      (a, b) =>
        phoneMatchTier(qPhone, a.customer.phone, a.customer.phone2, has('phone'), has('landline')) -
        phoneMatchTier(qPhone, b.customer.phone, b.customer.phone2, has('phone'), has('landline'))
    );
    sortedFaults.sort(
      (a, b) =>
        phoneMatchTier(
          qPhone,
          [a.fault.phone, ...(a.fault.extraPhones ?? [])],
          a.fault.phone2,
          has('phone'),
          has('landline')
        ) -
        phoneMatchTier(
          qPhone,
          [b.fault.phone, ...(b.fault.extraPhones ?? [])],
          b.fault.phone2,
          has('phone'),
          has('landline')
        )
    );
  }

  return {
    customers: sortedCustomers,
    faults: sortedFaults,
  };
}
