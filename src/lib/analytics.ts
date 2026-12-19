import { createRecordResolvers, normalizePhone, toAsciiDigits } from './smartSearch';
import {
  computeAverageWaitStats,
  getSignalStyle,
  type WaitStats,
} from './signalAndWait';
import {
  getActiveTransfer,
  getFaultResolutionInfo,
  getTotalServiceDurationMs,
  getTransferDurationMs,
  getWaitBeforeWorkMs,
  getWorkDurationMs,
  type FaultResolutionInfo,
} from './timeTracking';
import type { Area, Fault, Pbo, Visit } from './types';
import { pickLang, type AppLang } from './i18n';

export const DAY_MS = 86_400_000;
export const THREE_DAYS_MS = 3 * DAY_MS;
export const SEVEN_DAYS_MS = 7 * DAY_MS;

export type PeriodPreset = 'today' | 'week' | 'month' | 'custom';
export type AnalysisScope = 'period' | 'all';

export interface PeriodRange {
  preset: PeriodPreset;
  start: number;
  end: number;
  fromIso: string;
  toIso: string;
  labelAr: string;
  labelFr: string;
  shortPeriodFr: string;
}

export function formatIsoDateLocal(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function formatDateOnlySlash(ts: number | null | undefined): string {
  if (typeof ts !== 'number' || ts <= 0 || Number.isNaN(ts)) return '—';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}

export function parseLocalDateStart(iso: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(y, mo - 1, d, 0, 0, 0, 0);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
  return dt.getTime();
}

export function parseLocalDateEnd(iso: string): number | null {
  const start = parseLocalDateStart(iso);
  if (start === null) return null;
  const dt = new Date(start);
  dt.setHours(23, 59, 59, 999);
  return dt.getTime();
}

export function getPeriodRange(
  preset: PeriodPreset,
  customFromIso?: string,
  customToIso?: string,
  nowMs = Date.now()
): PeriodRange {
  const nowDate = new Date(nowMs);
  const todayStart = new Date(
    nowDate.getFullYear(),
    nowDate.getMonth(),
    nowDate.getDate(),
    0,
    0,
    0,
    0
  ).getTime();
  const todayEnd = new Date(
    nowDate.getFullYear(),
    nowDate.getMonth(),
    nowDate.getDate(),
    23,
    59,
    59,
    999
  ).getTime();

  if (preset === 'today') {
    const iso = formatIsoDateLocal(todayStart);
    const frDate = formatDateOnlySlash(todayStart);
    return {
      preset,
      start: todayStart,
      end: todayEnd,
      fromIso: iso,
      toIso: iso,
      labelAr: `اليوم (${frDate})`,
      labelFr: `Rapport journalier — ${frDate}`,
      shortPeriodFr: `Le ${frDate}`,
    };
  }

  if (preset === 'week') {
    const startDt = new Date(todayStart);
    startDt.setDate(startDt.getDate() - 6);
    const start = startDt.getTime();
    const fromIso = formatIsoDateLocal(start);
    const toIso = formatIsoDateLocal(todayEnd);
    return {
      preset,
      start,
      end: todayEnd,
      fromIso,
      toIso,
      labelAr: `آخر 7 أيام (${formatDateOnlySlash(start)} — ${formatDateOnlySlash(todayEnd)})`,
      labelFr: `Rapport hebdomadaire — Du ${formatDateOnlySlash(start)} au ${formatDateOnlySlash(todayEnd)}`,
      shortPeriodFr: `Du ${formatDateOnlySlash(start)} au ${formatDateOnlySlash(todayEnd)}`,
    };
  }

  if (preset === 'month') {
    const start = new Date(nowDate.getFullYear(), nowDate.getMonth(), 1, 0, 0, 0, 0).getTime();
    const fromIso = formatIsoDateLocal(start);
    const toIso = formatIsoDateLocal(todayEnd);
    return {
      preset,
      start,
      end: todayEnd,
      fromIso,
      toIso,
      labelAr: `هذا الشهر (${formatDateOnlySlash(start)} — ${formatDateOnlySlash(todayEnd)})`,
      labelFr: `Rapport mensuel — Du ${formatDateOnlySlash(start)} au ${formatDateOnlySlash(todayEnd)}`,
      shortPeriodFr: `Du ${formatDateOnlySlash(start)} au ${formatDateOnlySlash(todayEnd)}`,
    };
  }

  // Custom period
  const fallbackIso = formatIsoDateLocal(todayStart);
  let start = parseLocalDateStart(customFromIso || fallbackIso) ?? todayStart;
  let end = parseLocalDateEnd(customToIso || customFromIso || fallbackIso) ?? todayEnd;
  if (start > end) {
    const tmpStart = parseLocalDateStart(customToIso || fallbackIso) ?? todayStart;
    const tmpEnd = parseLocalDateEnd(customFromIso || fallbackIso) ?? todayEnd;
    start = Math.min(tmpStart, tmpEnd);
    end = Math.max(tmpStart, tmpEnd);
  }
  const fromIso = formatIsoDateLocal(start);
  const toIso = formatIsoDateLocal(end);
  const sameDay = fromIso === toIso;
  return {
    preset: 'custom',
    start,
    end,
    fromIso,
    toIso,
    labelAr: sameDay
      ? formatDateOnlySlash(start)
      : `${formatDateOnlySlash(start)} — ${formatDateOnlySlash(end)}`,
    labelFr: sameDay
      ? `Rapport du ${formatDateOnlySlash(start)}`
      : `Rapport personnalisé — Du ${formatDateOnlySlash(start)} au ${formatDateOnlySlash(end)}`,
    shortPeriodFr: sameDay
      ? `Le ${formatDateOnlySlash(start)}`
      : `Du ${formatDateOnlySlash(start)} au ${formatDateOnlySlash(end)}`,
  };
}

export function getFaultOriginTs(fault: Fault): number {
  return fault.date || fault.createdAt || 0;
}

/**
 * Effective timestamp used for attributing a fault's closure/transfer to a reporting period.
 * Returns null for unresolved faults. For legacy completed faults missing `completedAt`,
 * falls back to `origin` for period attribution ONLY (duration helpers still return null).
 */
export function getFaultPeriodClosureTs(
  fault: Fault,
  resolution = getFaultResolutionInfo(fault)
): number | null {
  if (!resolution.isResolved) return null;
  if (resolution.resolvedAt !== null) return resolution.resolvedAt;
  return getFaultOriginTs(fault) || null;
}

export interface EvaluatedFault {
  fault: Fault;
  origin: number;
  resolution: FaultResolutionInfo;
  periodClosureTs: number | null;
  waitMs: number | null;
  workMs: number | null;
  totalServiceMs: number | null;
}

export function evaluateFault(fault: Fault, nowMs = Date.now()): EvaluatedFault {
  const origin = getFaultOriginTs(fault);
  const resolution = getFaultResolutionInfo(fault);
  return {
    fault,
    origin,
    resolution,
    periodClosureTs: getFaultPeriodClosureTs(fault, resolution),
    waitMs: getWaitBeforeWorkMs(fault),
    workMs: getWorkDurationMs(fault, nowMs),
    totalServiceMs: getTotalServiceDurationMs(fault),
  };
}

export interface QuickPeriodCounts {
  reported: number;
  handled: number;
  directCompleted: number;
  st: number;
  actel: number;
  otherTransfer: number;
}

function summarizeWindow(evaluated: EvaluatedFault[], start: number, end: number): QuickPeriodCounts {
  let reported = 0;
  let handled = 0;
  let directCompleted = 0;
  let st = 0;
  let actel = 0;
  let otherTransfer = 0;

  for (const item of evaluated) {
    if (item.origin >= start && item.origin <= end) reported += 1;
    if (
      item.resolution.isResolved &&
      item.periodClosureTs !== null &&
      item.periodClosureTs >= start &&
      item.periodClosureTs <= end
    ) {
      handled += 1;
      if (item.resolution.kind === 'direct_completed') directCompleted += 1;
      else if (item.resolution.kind === 'transferred_st') st += 1;
      else if (item.resolution.kind === 'transferred_actel') actel += 1;
      else if (item.resolution.kind === 'transferred_other') otherTransfer += 1;
    }
  }

  return { reported, handled, directCompleted, st, actel, otherTransfer };
}

export interface PendingBacklogItem {
  fault: Fault;
  origin: number;
  ageMs: number;
  isOver24h: boolean;
  isOver3Days: boolean;
  isOver7Days: boolean;
  areaId?: string;
  areaCode?: string;
  pboId?: string;
  pboNumber?: string;
}

export interface MaterialStatEntry {
  name: string;
  count: number;
  faults: Fault[];
}

interface FaultWithOptionalMaterials extends Fault {
  materialsUsed?: Array<string | { name: string; quantity?: number }>;
}

const KNOWN_FTTH_MATERIALS: { label: string; pattern: RegExp }[] = [
  { label: 'Pigtail', pattern: /\bpigtail\b|بيغتيل|بيجتيل/i },
  { label: 'Jarretière / Patchcord', pattern: /\bjarreti[eè]re\b|\bpatch\s*cord\b|جارتير|كابل داخلي/i },
  { label: 'Connecteur / Fiche SC', pattern: /\bconnecteur\b|\bfiche\b|\bsc\/?apc\b|\bsc\/?upc\b|كونيكتور|فيشة/i },
  { label: 'Manchon / Gaine de soudure', pattern: /\bmanchon\b|\bsplice\b|\bsmoove\b|لحام|مانشون/i },
  { label: 'Câble drop / Fibre optique', pattern: /\bc[aâ]ble\s*drop\b|\bdrop\b|\bfibre\b|كابل دروب|تبديل الكابل/i },
  { label: 'PTO / Prise optique', pattern: /\bpto\b|\bprise\b|مأخذ/i },
  { label: 'ONT / Modem fibre', pattern: /\bont\b|\bmodem\b|مودم/i },
  { label: 'Splitter / Coupleur', pattern: /\bsplitter\b|\bcoupleur\b|سبليتر/i },
  { label: 'Adaptateur / Raccord', pattern: /\badaptateur\b|\braccord\b|راكور/i },
];

export interface AreaMemoryPattern {
  key: string;
  areaId?: string;
  areaCode: string;
  totalFaults: number;
  topFaultType: string;
  avgDbm: number | null;
  latestFault: Fault;
  faults: Fault[];
}

export interface PboMemoryPattern {
  key: string;
  pboId?: string;
  pboNumber: string;
  areaId?: string;
  areaCode?: string;
  label: string;
  totalFaults: number;
  topFaultType: string;
  avgDbm: number | null;
  latestFault: Fault;
  faults: Fault[];
}

export interface SmartAnalyticsResult {
  period: PeriodRange;
  evaluatedFaults: EvaluatedFault[];
  productivity: {
    reportedInPeriod: Fault[];
    handledInPeriod: EvaluatedFault[];
    directCompletedInPeriod: EvaluatedFault[];
    stTransferredInPeriod: EvaluatedFault[];
    actelTransferredInPeriod: EvaluatedFault[];
    otherTransferredInPeriod: EvaluatedFault[];
    resolvedFromBacklogInPeriod: EvaluatedFault[];
    openingBacklogCount: number;
    periodWorkloadCount: number;
    completionRate: number;
    dailySummary: QuickPeriodCounts;
    weeklySummary: QuickPeriodCounts;
    monthlySummary: QuickPeriodCounts;
    completedVisitsCount: number;
    totalVisitsCount: number;
    totalFaultWorkMs: number;
    totalVisitWorkMs: number;
    totalActualWorkMs: number;
    timedFaultWorkCount: number;
    timedVisitWorkCount: number;
    last7DaysSeries: { label: string; reported: number; handled: number }[];
    last6MonthsSeries: { label: string; reported: number; handled: number }[];
  };
  speed: {
    timedServiceCount: number;
    avgServiceMs: number | null;
    fastest: { fault: Fault; ms: number } | null;
    slowest: { fault: Fault; ms: number } | null;
    timedWaitCount: number;
    avgWaitMs: number | null;
    timedWorkCount: number;
    avgWorkMs: number | null;
    within24hCount: number;
    within24hPct: number | null;
    over3DaysCount: number;
    over3DaysPct: number | null;
    over7DaysCount: number;
    over7DaysPct: number | null;
    legacyMissingTimingCount: number;
  };
  backlog: {
    pendingItems: PendingBacklogItem[];
    pendingCount: number;
    overdue24hCount: number;
    overdue3DaysCount: number;
    overdue7DaysCount: number;
    avgPendingAgeMs: number | null;
    oldestPending: PendingBacklogItem | null;
  };
  waitStats: WaitStats;
  faultAnalysis: {
    scope: AnalysisScope;
    scopeFaultsCount: number;
    topTypes: { type: string; count: number }[];
    topAreas: { label: string; areaId?: string; count: number }[];
    topPbos: { label: string; pboId?: string; pboNumber: string; areaId?: string; count: number }[];
    recurringPbos: { label: string; pboId?: string; pboNumber: string; areaId?: string; count: number }[];
    recurringLandlines: {
      landline: string;
      ownerName: string;
      latestType: string;
      count: number;
      latestDate: number;
    }[];
    recurringAreaTypes: { areaId?: string; areaCode: string; faultType: string; count: number }[];
    signalStats: {
      count: number;
      avgDbm: number | null;
      bestDbm: number | null;
      bestFault: Fault | null;
      worstDbm: number | null;
      worstFault: Fault | null;
      strongCount: number;
      moderateCount: number;
      weakFaults: Fault[];
    };
    materialsStats: {
      entries: MaterialStatEntry[];
      source: 'structured_and_notes' | 'notes_only' | 'none';
      hasStructuredField: boolean;
    };
    teamStats: {
      team: string;
      totalFaults: number;
      completedFaults: number;
      openAtTeamFaults: number;
      avgHandlingMs: number | null;
    }[];
    transferTimeline: {
      key: string;
      fault: Fault;
      toTeam: string;
      transferredAt: number;
      returnedAt?: number;
      durationMs: number;
      isActive: boolean;
      notes?: string;
      resultNotes?: string;
    }[];
    avgTransferHoldMs: number | null;
  };
  memory: {
    solutionRecords: Fault[];
    areaPatterns: AreaMemoryPattern[];
    pboPatterns: PboMemoryPattern[];
  };
}

export function computeSmartAnalytics(
  faults: Fault[],
  visits: Visit[],
  areas: Area[],
  pbos: Pbo[],
  period: PeriodRange,
  analysisScope: AnalysisScope = 'period',
  nowMs = Date.now(),
  lang: AppLang = 'ar'
): SmartAnalyticsResult {
  const resolvers = createRecordResolvers(areas, pbos);
  const evaluatedFaults = faults.map((f) => evaluateFault(f, nowMs));

  const { start, end } = period;
  const reportedInPeriod: Fault[] = [];
  const handledInPeriod: EvaluatedFault[] = [];
  const directCompletedInPeriod: EvaluatedFault[] = [];
  const stTransferredInPeriod: EvaluatedFault[] = [];
  const actelTransferredInPeriod: EvaluatedFault[] = [];
  const otherTransferredInPeriod: EvaluatedFault[] = [];
  const resolvedFromBacklogInPeriod: EvaluatedFault[] = [];

  let openingBacklogCount = 0;

  for (const ev of evaluatedFaults) {
    const inReportedWindow = ev.origin >= start && ev.origin <= end;
    if (inReportedWindow) {
      reportedInPeriod.push(ev.fault);
    }

    const closedInWindow =
      ev.resolution.isResolved &&
      ev.periodClosureTs !== null &&
      ev.periodClosureTs >= start &&
      ev.periodClosureTs <= end;

    if (closedInWindow) {
      handledInPeriod.push(ev);
      if (ev.resolution.kind === 'direct_completed') directCompletedInPeriod.push(ev);
      else if (ev.resolution.kind === 'transferred_st') stTransferredInPeriod.push(ev);
      else if (ev.resolution.kind === 'transferred_actel') actelTransferredInPeriod.push(ev);
      else if (ev.resolution.kind === 'transferred_other') otherTransferredInPeriod.push(ev);

      if (ev.origin < start) {
        resolvedFromBacklogInPeriod.push(ev);
      }
    }

    // Was this fault open at the start of the period?
    if (ev.origin < start) {
      const closedBeforeStart =
        ev.resolution.isResolved && ev.periodClosureTs !== null && ev.periodClosureTs < start;
      if (!closedBeforeStart) {
        openingBacklogCount += 1;
      }
    }
  }

  const periodWorkloadCount = openingBacklogCount + reportedInPeriod.length;
  const completionRate =
    periodWorkloadCount > 0
      ? Math.min(100, Math.round((handledInPeriod.length / periodWorkloadCount) * 100))
      : 0;

  // Quick live anchors for Today / 7d / Current Month
  const todayRange = getPeriodRange('today', undefined, undefined, nowMs);
  const weekRange = getPeriodRange('week', undefined, undefined, nowMs);
  const monthRange = getPeriodRange('month', undefined, undefined, nowMs);
  const dailySummary = summarizeWindow(evaluatedFaults, todayRange.start, todayRange.end);
  const weeklySummary = summarizeWindow(evaluatedFaults, weekRange.start, weekRange.end);
  const monthlySummary = summarizeWindow(evaluatedFaults, monthRange.start, monthRange.end);

  // Visit/Task metrics in selected period (using YYYY-MM-DD comparison cleanly)
  const visitsInPeriod = visits.filter(
    (v) => v.date >= period.fromIso && v.date <= period.toIso
  );
  const completedVisitsCount = visitsInPeriod.filter((v) => v.status === 'completed').length;
  const totalVisitsCount = visitsInPeriod.length;

  let totalFaultWorkMs = 0;
  let timedFaultWorkCount = 0;
  for (const ev of evaluatedFaults) {
    const activeInPeriod =
      (ev.origin >= start && ev.origin <= end) ||
      (ev.periodClosureTs !== null && ev.periodClosureTs >= start && ev.periodClosureTs <= end);
    if (!activeInPeriod) continue;
    if (ev.workMs !== null && ev.workMs > 0) {
      totalFaultWorkMs += ev.workMs;
      timedFaultWorkCount += 1;
    }
  }

  let totalVisitWorkMs = 0;
  let timedVisitWorkCount = 0;
  for (const v of visitsInPeriod) {
    const ms = getWorkDurationMs(v, nowMs);
    if (ms !== null && ms > 0) {
      totalVisitWorkMs += ms;
      timedVisitWorkCount += 1;
    }
  }
  const totalActualWorkMs = totalFaultWorkMs + totalVisitWorkMs;

  // Series: last 7 days (reported vs handled)
  const last7DaysSeries: { label: string; reported: number; handled: number }[] = [];
  for (let i = 6; i >= 0; i -= 1) {
    const d = new Date(nowMs);
    d.setDate(d.getDate() - i);
    d.setHours(0, 0, 0, 0);
    const s = d.getTime();
    const e = s + DAY_MS - 1;
    const summary = summarizeWindow(evaluatedFaults, s, e);
    last7DaysSeries.push({
      label:
        i === 0
          ? pickLang(lang, 'اليوم', "Aujourd'hui")
          : d.toLocaleDateString(lang === 'fr' ? 'fr-FR' : 'ar', { weekday: 'short' }),
      reported: summary.reported,
      handled: summary.handled,
    });
  }

  // Series: last 6 months (reported vs handled)
  const nowDate = new Date(nowMs);
  const last6MonthsSeries: { label: string; reported: number; handled: number }[] = [];
  for (let i = 5; i >= 0; i -= 1) {
    const m = new Date(nowDate.getFullYear(), nowDate.getMonth() - i, 1, 0, 0, 0, 0);
    const s = m.getTime();
    const e = new Date(m.getFullYear(), m.getMonth() + 1, 1, 0, 0, 0, 0).getTime() - 1;
    const summary = summarizeWindow(evaluatedFaults, s, e);
    last6MonthsSeries.push({
      label: m.toLocaleDateString(lang === 'fr' ? 'fr-FR' : 'ar', { month: 'short' }),
      reported: summary.reported,
      handled: summary.handled,
    });
  }

  // Speed metrics for handled faults in period (fallback only never invents timestamps)
  let serviceSum = 0;
  let timedServiceCount = 0;
  let fastest: { fault: Fault; ms: number } | null = null;
  let slowest: { fault: Fault; ms: number } | null = null;
  let waitSum = 0;
  let timedWaitCount = 0;
  let workSum = 0;
  let speedWorkCount = 0;
  let within24hCount = 0;
  let over3DaysCount = 0;
  let over7DaysCount = 0;
  let legacyMissingTimingCount = 0;

  for (const ev of handledInPeriod) {
    if (ev.waitMs !== null) {
      waitSum += ev.waitMs;
      timedWaitCount += 1;
    }
    if (ev.workMs !== null && ev.workMs > 0) {
      workSum += ev.workMs;
      speedWorkCount += 1;
    }
    if (ev.totalServiceMs !== null) {
      const ms = ev.totalServiceMs;
      serviceSum += ms;
      timedServiceCount += 1;
      if (!fastest || ms < fastest.ms) fastest = { fault: ev.fault, ms };
      if (!slowest || ms > slowest.ms) slowest = { fault: ev.fault, ms };
      if (ms <= DAY_MS) within24hCount += 1;
      if (ms > THREE_DAYS_MS) over3DaysCount += 1;
      if (ms > SEVEN_DAYS_MS) over7DaysCount += 1;
    } else {
      legacyMissingTimingCount += 1;
    }
  }

  const avgServiceMs = timedServiceCount > 0 ? Math.round(serviceSum / timedServiceCount) : null;
  const avgWaitMs = timedWaitCount > 0 ? Math.round(waitSum / timedWaitCount) : null;
  const avgWorkMs = speedWorkCount > 0 ? Math.round(workSum / speedWorkCount) : null;
  const within24hPct =
    timedServiceCount > 0 ? Math.round((within24hCount / timedServiceCount) * 100) : null;
  const over3DaysPct =
    timedServiceCount > 0 ? Math.round((over3DaysCount / timedServiceCount) * 100) : null;
  const over7DaysPct =
    timedServiceCount > 0 ? Math.round((over7DaysCount / timedServiceCount) * 100) : null;

  // Pending backlog (all currently unresolved faults whose origin <= max(end, nowMs))
  const backlogRefNow = Math.max(nowMs, period.preset === 'custom' && period.end < nowMs ? period.end : nowMs);
  const pendingItems: PendingBacklogItem[] = [];
  for (const ev of evaluatedFaults) {
    if (ev.resolution.kind !== 'pending') continue;
    const { area, pbo } = resolvers.resolveFaultLinks(ev.fault);
    const ageMs = ev.origin > 0 ? Math.max(0, backlogRefNow - ev.origin) : 0;
    pendingItems.push({
      fault: ev.fault,
      origin: ev.origin,
      ageMs,
      isOver24h: ageMs > DAY_MS,
      isOver3Days: ageMs > THREE_DAYS_MS,
      isOver7Days: ageMs > SEVEN_DAYS_MS,
      areaId: area?.id ?? ev.fault.areaId,
      areaCode: area?.code || ev.fault.address.trim() || undefined,
      pboId: pbo?.id ?? ev.fault.pboId,
      pboNumber: pbo?.number || ev.fault.pboNumber.trim() || undefined,
    });
  }
  pendingItems.sort((a, b) => b.ageMs - a.ageMs);

  const overdue24hCount = pendingItems.filter((p) => p.isOver24h).length;
  const overdue3DaysCount = pendingItems.filter((p) => p.isOver3Days).length;
  const overdue7DaysCount = pendingItems.filter((p) => p.isOver7Days).length;
  const avgPendingAgeMs =
    pendingItems.length > 0
      ? Math.round(pendingItems.reduce((s, p) => s + p.ageMs, 0) / pendingItems.length)
      : null;

  // Fault Analysis (either period-scoped active faults OR all historical faults)
  const scopeSet = new Set<Fault>();
  if (analysisScope === 'all') {
    for (const f of faults) scopeSet.add(f);
  } else {
    for (const f of reportedInPeriod) scopeSet.add(f);
    for (const ev of handledInPeriod) scopeSet.add(ev.fault);
  }
  const scopeFaults = [...scopeSet];

  const typeCounts = new Map<string, number>();
  const areaMap = new Map<string, { label: string; areaId?: string; count: number }>();
  const pboMap = new Map<
    string,
    { label: string; pboId?: string; pboNumber: string; areaId?: string; count: number }
  >();
  const landlineMap = new Map<
    string,
    { landline: string; ownerName: string; latestType: string; count: number; latestDate: number }
  >();
  const areaTypeMap = new Map<
    string,
    { areaId?: string; areaCode: string; faultType: string; count: number }
  >();

  let dbmSum = 0;
  let dbmCount = 0;
  let bestDbm: number | null = null;
  let bestFault: Fault | null = null;
  let worstDbm: number | null = null;
  let worstFault: Fault | null = null;
  let strongCount = 0;
  let moderateCount = 0;
  const weakFaults: Fault[] = [];

  const materialMap = new Map<string, Fault[]>();
  let usedStructuredMaterials = false;
  let usedNotesMaterials = false;

  const addMaterialFault = (name: string, f: Fault) => {
    const clean = name.trim();
    if (!clean) return;
    const list = materialMap.get(clean) ?? [];
    if (!list.some((x) => x.id === f.id)) {
      list.push(f);
      materialMap.set(clean, list);
    }
  };

  for (const f of scopeFaults) {
    const effectiveType = f.actualFaultType?.trim() || f.faultType?.trim();
    if (effectiveType) {
      typeCounts.set(effectiveType, (typeCounts.get(effectiveType) ?? 0) + 1);
    }

    const { area, pbo } = resolvers.resolveFaultLinks(f);
    const areaLabel = area?.code || f.address.trim();
    if (areaLabel) {
      const aKey = area?.id ? `id:${area.id}` : `tx:${areaLabel.toLowerCase()}`;
      const prev = areaMap.get(aKey);
      if (prev) prev.count += 1;
      else areaMap.set(aKey, { label: areaLabel, areaId: area?.id, count: 1 });
    }

    const pboNum = pbo?.number || f.pboNumber.trim();
    if (pboNum) {
      const pKey = pbo?.id ? `id:${pbo.id}` : `num:${pboNum.toLowerCase()}@${area?.id ?? ''}`;
      const label = area?.code ? `PBO ${pboNum} (${area.code})` : `PBO ${pboNum}`;
      const prev = pboMap.get(pKey);
      if (prev) prev.count += 1;
      else pboMap.set(pKey, { label, pboId: pbo?.id, pboNumber: pboNum, areaId: area?.id, count: 1 });
    }

    const llNorm = normalizePhone(f.phone2);
    if (llNorm) {
      const prev = landlineMap.get(llNorm);
      if (prev) {
        prev.count += 1;
        if (f.date > prev.latestDate) {
          prev.latestDate = f.date;
          prev.ownerName = f.customerName || prev.ownerName;
          prev.latestType = effectiveType || prev.latestType;
        }
      } else {
        landlineMap.set(llNorm, {
          landline: f.phone2?.trim() || llNorm,
          ownerName: f.customerName || pickLang(lang, 'صاحب الخط', 'Abonné'),
          latestType: effectiveType || pickLang(lang, 'عطل', 'Dérangement'),
          count: 1,
          latestDate: f.date,
        });
      }
    }

    if (area && effectiveType) {
      const atKey = `${area.id}::${effectiveType.toLowerCase()}`;
      const prev = areaTypeMap.get(atKey);
      if (prev) prev.count += 1;
      else
        areaTypeMap.set(atKey, {
          areaId: area.id,
          areaCode: area.code,
          faultType: effectiveType,
          count: 1,
        });
    }

    if (typeof f.signalDbm === 'number' && Number.isFinite(f.signalDbm)) {
      dbmSum += f.signalDbm;
      dbmCount += 1;
      if (bestDbm === null || f.signalDbm > bestDbm) {
        bestDbm = f.signalDbm;
        bestFault = f;
      }
      if (worstDbm === null || f.signalDbm < worstDbm) {
        worstDbm = f.signalDbm;
        worstFault = f;
      }
      const quality = getSignalStyle(f.signalDbm).quality;
      if (quality === 'good') strongCount += 1;
      else if (quality === 'moderate') moderateCount += 1;
      else weakFaults.push(f);
    }

    // Materials: prefer structured `materialsUsed` if present on record, otherwise scan genuine saved notes
    const fWithMat = f as FaultWithOptionalMaterials;
    if (Array.isArray(fWithMat.materialsUsed) && fWithMat.materialsUsed.length > 0) {
      usedStructuredMaterials = true;
      for (const m of fWithMat.materialsUsed) {
        const label = typeof m === 'string' ? m : m?.name;
        if (label) addMaterialFault(label, f);
      }
    } else {
      const text = [f.solution, f.completionNotes, f.notes].filter(Boolean).join(' ');
      if (text.trim()) {
        for (const mat of KNOWN_FTTH_MATERIALS) {
          if (mat.pattern.test(text)) {
            usedNotesMaterials = true;
            addMaterialFault(mat.label, f);
          }
        }
      }
    }
  }

  weakFaults.sort((a, b) => (a.signalDbm ?? 0) - (b.signalDbm ?? 0));

  // Team transfers across scope (and full timeline)
  interface TeamAggregate {
    team: string;
    faultIds: Set<string>;
    completedIds: Set<string>;
    openAtTeamIds: Set<string>;
    closedHoldTotalMs: number;
    closedHoldCount: number;
  }
  const teamAggMap = new Map<string, TeamAggregate>();
  const transferTimeline: SmartAnalyticsResult['faultAnalysis']['transferTimeline'] = [];
  let totalClosedTransferMs = 0;
  let closedTransferCount = 0;

  for (const f of scopeFaults) {
    const activeTr = getActiveTransfer(f);
    for (const tr of f.transfers ?? []) {
      const teamName = tr.toTeam.trim();
      if (!teamName) continue;
      const teamKey = teamName.toLowerCase();
      let agg = teamAggMap.get(teamKey);
      if (!agg) {
        agg = {
          team: teamName,
          faultIds: new Set(),
          completedIds: new Set(),
          openAtTeamIds: new Set(),
          closedHoldTotalMs: 0,
          closedHoldCount: 0,
        };
        teamAggMap.set(teamKey, agg);
      }
      agg.faultIds.add(f.id);
      if (f.status === 'completed') agg.completedIds.add(f.id);
      if (activeTr && activeTr.id === tr.id) agg.openAtTeamIds.add(f.id);

      const durationMs = getTransferDurationMs(tr, f, nowMs);
      if (tr.returnedAt || (f.status === 'completed' && f.completedAt)) {
        agg.closedHoldTotalMs += durationMs;
        agg.closedHoldCount += 1;
        totalClosedTransferMs += durationMs;
        closedTransferCount += 1;
      }

      transferTimeline.push({
        key: `${f.id}:${tr.id}`,
        fault: f,
        toTeam: teamName,
        transferredAt: tr.transferredAt,
        returnedAt: tr.returnedAt,
        durationMs,
        isActive: Boolean(activeTr && activeTr.id === tr.id),
        notes: tr.notes,
        resultNotes: tr.resultNotes,
      });
    }
  }

  transferTimeline.sort((a, b) => b.transferredAt - a.transferredAt);

  const teamStats = [...teamAggMap.values()]
    .map((agg) => ({
      team: agg.team,
      totalFaults: agg.faultIds.size,
      completedFaults: agg.completedIds.size,
      openAtTeamFaults: agg.openAtTeamIds.size,
      avgHandlingMs:
        agg.closedHoldCount > 0 ? Math.round(agg.closedHoldTotalMs / agg.closedHoldCount) : null,
    }))
    .sort((a, b) => b.totalFaults - a.totalFaults);

  const topTypes = [...typeCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([type, count]) => ({ type, count }));
  const topAreas = [...areaMap.values()].sort((a, b) => b.count - a.count).slice(0, 6);
  const topPbos = [...pboMap.values()].sort((a, b) => b.count - a.count).slice(0, 6);
  const recurringPbos = [...pboMap.values()]
    .filter((x) => x.count >= 2)
    .sort((a, b) => b.count - a.count)
    .slice(0, 6);
  const recurringLandlines = [...landlineMap.values()]
    .filter((x) => x.count >= 2)
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);
  const recurringAreaTypes = [...areaTypeMap.values()]
    .filter((x) => x.count >= 2)
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);

  const materialEntries: MaterialStatEntry[] = [...materialMap.entries()]
    .map(([name, list]) => ({ name, count: list.length, faults: list }))
    .sort((a, b) => b.count - a.count);

  const materialsSource: SmartAnalyticsResult['faultAnalysis']['materialsStats']['source'] =
    usedStructuredMaterials
      ? 'structured_and_notes'
      : usedNotesMaterials
        ? 'notes_only'
        : 'none';

  // Work Memory (always built across ALL historical faults so field knowledge stays rich)
  const solutionRecords = faults
    .filter(
      (f) =>
        Boolean(f.solution?.trim()) ||
        Boolean(f.actualFaultType?.trim()) ||
        Boolean(f.completionNotes?.trim()) ||
        typeof f.signalDbm === 'number' ||
        (f.transfers && f.transfers.some((t) => Boolean(t.resultNotes?.trim() || t.notes?.trim()))) ||
        (f.status === 'completed' && Boolean(f.notes.trim() || f.description.trim()))
    )
    .sort((a, b) => b.date - a.date);

  const areaMemoryBuckets = new Map<string, { areaId?: string; areaCode: string; list: Fault[] }>();
  const pboMemoryBuckets = new Map<
    string,
    { pboId?: string; pboNumber: string; areaId?: string; areaCode?: string; list: Fault[] }
  >();

  for (const f of faults) {
    const { area, pbo } = resolvers.resolveFaultLinks(f);
    const areaCode = area?.code || f.address.trim();
    if (areaCode) {
      const aKey = area?.id ? `id:${area.id}` : `tx:${areaCode.toLowerCase()}`;
      const bucket = areaMemoryBuckets.get(aKey) ?? {
        areaId: area?.id,
        areaCode,
        list: [],
      };
      bucket.list.push(f);
      areaMemoryBuckets.set(aKey, bucket);
    }

    const pboNumber = pbo?.number || f.pboNumber.trim();
    if (pboNumber) {
      const pKey = pbo?.id
        ? `id:${pbo.id}`
        : `num:${pboNumber.toLowerCase()}@${area?.id ?? ''}`;
      const bucket = pboMemoryBuckets.get(pKey) ?? {
        pboId: pbo?.id,
        pboNumber,
        areaId: area?.id,
        areaCode: area?.code || undefined,
        list: [],
      };
      bucket.list.push(f);
      pboMemoryBuckets.set(pKey, bucket);
    }
  }

  const summarizeTopType = (list: Fault[]): string => {
    const counts = new Map<string, number>();
    for (const f of list) {
      const t = (f.actualFaultType?.trim() || f.faultType?.trim());
      if (t) counts.set(t, (counts.get(t) ?? 0) + 1);
    }
    const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    return sorted[0]?.[0] || pickLang(lang, 'غير محدد', 'Non spécifié');
  };

  const summarizeAvgDbm = (list: Fault[]): number | null => {
    const vals = list
      .map((f) => f.signalDbm)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    if (vals.length === 0) return null;
    return Math.round((vals.reduce((s, v) => s + v, 0) / vals.length) * 10) / 10;
  };

  const areaPatterns: AreaMemoryPattern[] = [...areaMemoryBuckets.entries()]
    .map(([key, bucket]) => {
      const sorted = [...bucket.list].sort((a, b) => b.date - a.date);
      return {
        key,
        areaId: bucket.areaId,
        areaCode: bucket.areaCode,
        totalFaults: sorted.length,
        topFaultType: summarizeTopType(sorted),
        avgDbm: summarizeAvgDbm(sorted),
        latestFault: sorted[0],
        faults: sorted,
      };
    })
    .filter((p) => p.totalFaults >= 2)
    .sort((a, b) => b.totalFaults - a.totalFaults);

  const pboPatterns: PboMemoryPattern[] = [...pboMemoryBuckets.entries()]
    .map(([key, bucket]) => {
      const sorted = [...bucket.list].sort((a, b) => b.date - a.date);
      return {
        key,
        pboId: bucket.pboId,
        pboNumber: bucket.pboNumber,
        areaId: bucket.areaId,
        areaCode: bucket.areaCode,
        label: bucket.areaCode ? `PBO ${bucket.pboNumber} (${bucket.areaCode})` : `PBO ${bucket.pboNumber}`,
        totalFaults: sorted.length,
        topFaultType: summarizeTopType(sorted),
        avgDbm: summarizeAvgDbm(sorted),
        latestFault: sorted[0],
        faults: sorted,
      };
    })
    .filter((p) => p.totalFaults >= 2)
    .sort((a, b) => b.totalFaults - a.totalFaults);

  return {
    period,
    evaluatedFaults,
    productivity: {
      reportedInPeriod,
      handledInPeriod,
      directCompletedInPeriod,
      stTransferredInPeriod,
      actelTransferredInPeriod,
      otherTransferredInPeriod,
      resolvedFromBacklogInPeriod,
      openingBacklogCount,
      periodWorkloadCount,
      completionRate,
      dailySummary,
      weeklySummary,
      monthlySummary,
      completedVisitsCount,
      totalVisitsCount,
      totalFaultWorkMs,
      totalVisitWorkMs,
      totalActualWorkMs,
      timedFaultWorkCount,
      timedVisitWorkCount,
      last7DaysSeries,
      last6MonthsSeries,
    },
    speed: {
      timedServiceCount,
      avgServiceMs,
      fastest,
      slowest,
      timedWaitCount,
      avgWaitMs,
      timedWorkCount: speedWorkCount,
      avgWorkMs,
      within24hCount,
      within24hPct,
      over3DaysCount,
      over3DaysPct,
      over7DaysCount,
      over7DaysPct,
      legacyMissingTimingCount,
    },
    backlog: {
      pendingItems,
      pendingCount: pendingItems.length,
      overdue24hCount,
      overdue3DaysCount,
      overdue7DaysCount,
      avgPendingAgeMs,
      oldestPending: pendingItems[0] ?? null,
    },
    waitStats: computeAverageWaitStats(faults, nowMs),
    faultAnalysis: {
      scope: analysisScope,
      scopeFaultsCount: scopeFaults.length,
      topTypes,
      topAreas,
      topPbos,
      recurringPbos,
      recurringLandlines,
      recurringAreaTypes,
      signalStats: {
        count: dbmCount,
        avgDbm: dbmCount > 0 ? Math.round((dbmSum / dbmCount) * 10) / 10 : null,
        bestDbm,
        bestFault,
        worstDbm,
        worstFault,
        strongCount,
        moderateCount,
        weakFaults,
      },
      materialsStats: {
        entries: materialEntries,
        source: materialsSource,
        hasStructuredField: usedStructuredMaterials,
      },
      teamStats,
      transferTimeline,
      avgTransferHoldMs:
        closedTransferCount > 0 ? Math.round(totalClosedTransferMs / closedTransferCount) : null,
    },
    memory: {
      solutionRecords,
      areaPatterns,
      pboPatterns,
    },
  };
}

export interface MemorySearchMatch {
  fault: Fault;
  reasons: string[];
  score: number;
}

/**
 * Retrieves real historical faults matching a free-text query or similar to a given fault
 * (same PBO, same area, same fault type, or keyword match in notes/solutions).
 */
export function searchWorkMemory(
  query: string,
  faults: Fault[],
  areas: Area[],
  pbos: Pbo[],
  referenceFault?: Fault | null,
  lang: AppLang = 'ar'
): MemorySearchMatch[] {
  const resolvers = createRecordResolvers(areas, pbos);
  const q = toAsciiDigits(query).trim().toLowerCase();
  const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
  const refLinks = referenceFault ? resolvers.resolveFaultLinks(referenceFault) : null;
  const refType = referenceFault
    ? (referenceFault.actualFaultType?.trim() || referenceFault.faultType?.trim() || '').toLowerCase()
    : '';
  const refPbo = refLinks?.pbo?.number || referenceFault?.pboNumber.trim() || '';
  const refArea = refLinks?.area?.code || referenceFault?.address.trim() || '';
  const refLandline = referenceFault ? normalizePhone(referenceFault.phone2) : '';

  const matches: MemorySearchMatch[] = [];

  for (const f of faults) {
    if (referenceFault && f.id === referenceFault.id) continue;
    const { area, pbo } = resolvers.resolveFaultLinks(f);
    const reasons: string[] = [];
    let score = 0;

    if (referenceFault) {
      const fPbo = pbo?.number || f.pboNumber.trim();
      const fArea = area?.code || f.address.trim();
      const fType = (f.actualFaultType?.trim() || f.faultType?.trim() || '').toLowerCase();
      const fLandline = normalizePhone(f.phone2);

      if (refLandline && fLandline === refLandline) {
        score += 5;
        reasons.push(pickLang(lang, 'نفس الخط الثابت', 'Même ligne fixe'));
      }
      if (refPbo && fPbo && refPbo.toLowerCase() === fPbo.toLowerCase()) {
        score += 4;
        reasons.push(pickLang(lang, `نفس الصندوق PBO ${fPbo}`, `Même PBO ${fPbo}`));
      }
      if (refArea && fArea && refArea.toLowerCase() === fArea.toLowerCase()) {
        score += 2;
        reasons.push(pickLang(lang, `نفس الحي ${fArea}`, `Même zone ${fArea}`));
      }
      if (refType && fType && (fType === refType || fType.includes(refType) || refType.includes(fType))) {
        score += 3;
        reasons.push(
          pickLang(
            lang,
            `عطل مشابه: ${f.actualFaultType || f.faultType}`,
            `Dérangement similaire : ${f.actualFaultType || f.faultType}`
          )
        );
      }
      if (score === 0) continue;
    }

    if (tokens.length > 0) {
      const haystack = toAsciiDigits(
        [
          f.customerName,
          f.phone2,
          f.phone,
          area?.code,
          f.address,
          pbo?.number ?? f.pboNumber,
          f.faultType,
          f.actualFaultType,
          typeof f.signalDbm === 'number' ? `${f.signalDbm} dbm` : '',
          f.solution,
          f.completionNotes,
          f.notes,
          f.description,
          ...(f.transfers ?? []).map((t) => `${t.toTeam} ${t.notes ?? ''} ${t.resultNotes ?? ''}`),
        ].join(' ')
      ).toLowerCase();

      const allMatch = tokens.every((t) => haystack.includes(t));
      if (!allMatch) continue;
      score += 3;
      if (f.solution?.trim()) reasons.push(pickLang(lang, 'حل مسجّل', 'Solution enregistrée'));
      if (typeof f.signalDbm === 'number') reasons.push(`${f.signalDbm} dBm`);
    } else if (!referenceFault) {
      // Default curated memory stream: records that contain actionable technician knowledge
      const hasKnowledge =
        Boolean(f.solution?.trim()) ||
        Boolean(f.actualFaultType?.trim()) ||
        Boolean(f.completionNotes?.trim()) ||
        typeof f.signalDbm === 'number' ||
        Boolean(f.transfers && f.transfers.length > 0);
      if (!hasKnowledge) continue;
      score += 1;
      if (f.solution?.trim()) reasons.push(pickLang(lang, 'حل منفذ', 'Solution appliquée'));
      if (typeof f.signalDbm === 'number') reasons.push(`${f.signalDbm} dBm`);
    }

    matches.push({ fault: f, reasons, score });
  }

  matches.sort((a, b) => b.score - a.score || b.fault.date - a.fault.date);
  return matches;
}
