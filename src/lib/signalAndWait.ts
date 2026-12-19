import { toAsciiDigits } from './smartSearch';
import type { Fault, SignalMeasurement } from './types';

/**
 * Single source of truth for configurable signal & wait-time thresholds.
 * Adjust these constants here to tune coloring and baseline behavior globally.
 */
export const SIGNAL_GOOD_DBM = -15; // -15 dBm or stronger = best (green)
export const SIGNAL_WORST_DBM = -35; // -35 dBm or weaker = worst (dark red / high noise)

export const DEFAULT_AVG_WAIT_DAYS = 3; // Fallback average when fewer than MIN_REPAIRED_FOR_REAL_AVG faults are repaired
export const MIN_REPAIRED_FOR_REAL_AVG = 5;
export const WAIT_DAY_MS = 86_400_000;

export type SignalQuality = 'good' | 'moderate' | 'weak';

export interface SignalInputParseResult {
  valid: boolean;
  value: number | undefined;
  wasNegated: boolean;
}

export interface SignalStyle {
  quality: SignalQuality;
  labelAr: string;
  labelFr: string;
  textColor: string;
  bgColor: string;
  borderColor: string;
  t: number; // 0 = best (-15 or stronger), 1 = worst (-35 or weaker)
}

export interface SignalSummary {
  latest: number;
  previous: number | null;
  delta: number | null;
  count: number;
  history: SignalMeasurement[];
}

export interface WaitStats {
  avgWaitMs: number;
  avgWaitDays: number;
  isDefault: boolean;
  sampleCount: number;
  overdueFaults: Array<{ fault: Fault; origin: number; waitMs: number }>;
}

export interface WaitDateStyle {
  waitMs: number;
  ratio: number;
  isOverAverage: boolean;
  textColor: string;
  bgColor: string;
  borderColor: string;
}

function clamp01(n: number): number {
  if (n <= 0) return 0;
  if (n >= 1) return 1;
  return n;
}

function lerp(a: number, b: number, t: number): number {
  return Math.round(a + (b - a) * t);
}

type Rgb = [number, number, number];

function lerpRgb(c1: Rgb, c2: Rgb, t: number): Rgb {
  return [lerp(c1[0], c2[0], t), lerp(c1[1], c2[1], t), lerp(c1[2], c2[2], t)];
}

function rgbToHex([r, g, b]: Rgb): string {
  const hex = (n: number) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

function rgbToRgba([r, g, b]: Rgb, alpha: number): string {
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Parses a user-entered dBm string:
 * - Supports Arabic-Indic digits and comma decimal separator
 * - Positive numbers (e.g. "17") are automatically treated as negative (-17)
 */
export function normalizeSignalInput(raw: string): SignalInputParseResult {
  const clean = toAsciiDigits(raw).trim().replace(',', '.');
  if (clean === '') {
    return { valid: true, value: undefined, wasNegated: false };
  }
  const n = Number(clean);
  if (!Number.isFinite(n)) {
    return { valid: false, value: undefined, wasNegated: false };
  }
  if (n > 0) {
    return { valid: true, value: -Math.abs(n), wasNegated: true };
  }
  return { valid: true, value: n === 0 ? 0 : n, wasNegated: false };
}

export function formatSignalDbm(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return String(rounded === 0 ? 0 : rounded);
}

export function formatSignalDelta(delta: number): string {
  const rounded = Math.round(delta * 100) / 100;
  if (rounded === 0) return '0';
  return rounded > 0 ? `+${rounded}` : `${rounded}`;
}

/**
 * Continuous gradient color and accessible label for optical signal strength (dBm).
 * -15 or stronger = green (best) -> yellow -> orange -> -35 or weaker = dark red (worst).
 * Text colors are kept bright enough to maintain clear readability on dark navy backgrounds.
 */
export function getSignalStyle(dbm: number): SignalStyle {
  const span = SIGNAL_GOOD_DBM - SIGNAL_WORST_DBM; // 20
  const t = span > 0 ? clamp01((SIGNAL_GOOD_DBM - dbm) / span) : 0;

  // Gradient stops tuned for dark navy surfaces
  const green: Rgb = [52, 211, 153]; // #34d399
  const yellow: Rgb = [250, 204, 21]; // #facc15
  const orange: Rgb = [251, 146, 60]; // #fb923c
  const darkRedBorder: Rgb = [185, 28, 28]; // #b91c1c (dark red)
  const darkRedText: Rgb = [252, 165, 165]; // #fca5a5 (high-contrast on dark red fill)
  const darkRedBg: Rgb = [127, 29, 29]; // #7f1d1d (rich dark red badge surface)

  let textRgb: Rgb;
  let accentRgb: Rgb;
  let bgAlpha = 0.16;

  if (t <= 0.35) {
    const local = t / 0.35;
    textRgb = lerpRgb(green, yellow, local);
    accentRgb = textRgb;
  } else if (t <= 0.68) {
    const local = (t - 0.35) / 0.33;
    textRgb = lerpRgb(yellow, orange, local);
    accentRgb = textRgb;
  } else {
    const local = (t - 0.68) / 0.32;
    textRgb = lerpRgb(orange, darkRedText, local);
    accentRgb = lerpRgb(orange, darkRedBorder, local);
    bgAlpha = 0.18 + local * 0.34;
  }

  const bgRgb = t > 0.68 ? lerpRgb(orange, darkRedBg, (t - 0.68) / 0.32) : accentRgb;

  const quality: SignalQuality = t <= 0.35 ? 'good' : t <= 0.68 ? 'moderate' : 'weak';
  const labelAr = quality === 'good' ? 'جيدة' : quality === 'moderate' ? 'متوسطة' : 'ضعيفة';
  const labelFr = quality === 'good' ? 'Bon' : quality === 'moderate' ? 'Moyen' : 'Faible';

  return {
    quality,
    labelAr,
    labelFr,
    textColor: rgbToHex(textRgb),
    bgColor: rgbToRgba(bgRgb, bgAlpha),
    borderColor: rgbToRgba(accentRgb, t > 0.68 ? 0.65 : 0.42),
    t,
  };
}

export function sanitizeSignalHistory(raw: unknown): SignalMeasurement[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const cleaned = raw
    .filter(
      (item): item is SignalMeasurement =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as SignalMeasurement).value === 'number' &&
        Number.isFinite((item as SignalMeasurement).value) &&
        typeof (item as SignalMeasurement).recordedAt === 'number' &&
        Number.isFinite((item as SignalMeasurement).recordedAt)
    )
    .map((item) => ({ value: item.value, recordedAt: item.recordedAt }));
  return cleaned.length > 0 ? cleaned : undefined;
}

/**
 * Builds the next signalDbm + signalHistory fields when saving a fault measurement.
 * Deduplicates consecutive identical values so editing unrelated fields never creates noise.
 */
export function appendSignalMeasurement(
  existing: Pick<Fault, 'signalDbm' | 'signalHistory' | 'updatedAt' | 'completedAt' | 'date' | 'createdAt'>,
  newValue: number,
  recordedAt = Date.now()
): { signalDbm: number; signalHistory: SignalMeasurement[] } {
  const history: SignalMeasurement[] = sanitizeSignalHistory(existing.signalHistory) ?? [];

  if (
    history.length === 0 &&
    typeof existing.signalDbm === 'number' &&
    Number.isFinite(existing.signalDbm)
  ) {
    history.push({
      value: existing.signalDbm,
      recordedAt: existing.updatedAt || existing.completedAt || existing.date || existing.createdAt || recordedAt,
    });
  }

  const last = history[history.length - 1];
  if (!last || last.value !== newValue) {
    history.push({ value: newValue, recordedAt });
  }

  return { signalDbm: newValue, signalHistory: history };
}

/**
 * Returns the latest signal reading, previous reading (if >= 2 measurements), and delta (latest - previous).
 */
export function getSignalSummary(
  fault: Pick<Fault, 'signalDbm' | 'signalHistory'>
): SignalSummary | null {
  const history = sanitizeSignalHistory(fault.signalHistory) ?? [];
  const hasScalar = typeof fault.signalDbm === 'number' && Number.isFinite(fault.signalDbm);

  if (history.length === 0) {
    if (!hasScalar) return null;
    return {
      latest: fault.signalDbm!,
      previous: null,
      delta: null,
      count: 1,
      history: [],
    };
  }

  const latest = hasScalar ? fault.signalDbm! : history[history.length - 1].value;
  // Find the most recent entry if scalar matches last, otherwise compare last entry as previous
  let previous: number | null = null;
  if (hasScalar && history[history.length - 1].value !== fault.signalDbm) {
    previous = history[history.length - 1].value;
  } else if (history.length >= 2) {
    previous = history[history.length - 2].value;
  }

  const delta = previous !== null ? Math.round((latest - previous) * 100) / 100 : null;
  return {
    latest,
    previous,
    delta,
    count: history.length,
    history,
  };
}

/**
 * Returns the fault's effective origin timestamp (falls back to createdAt when date is missing).
 */
export function getEffectiveFaultOriginTs(fault: Pick<Fault, 'date' | 'createdAt'>): number {
  if (typeof fault.date === 'number' && fault.date > 0 && Number.isFinite(fault.date)) {
    return fault.date;
  }
  if (typeof fault.createdAt === 'number' && fault.createdAt > 0 && Number.isFinite(fault.createdAt)) {
    return fault.createdAt;
  }
  return 0;
}

/**
 * Computes average wait duration from repaired faults (`status === 'completed'` with recorded `completedAt`).
 * Legacy completed faults without `completedAt` are strictly excluded.
 * Falls back to `DEFAULT_AVG_WAIT_DAYS` when sample count < `MIN_REPAIRED_FOR_REAL_AVG`.
 */
export function computeAverageWaitStats(faults: Fault[], nowMs = Date.now()): WaitStats {
  let sumMs = 0;
  let sampleCount = 0;

  for (const f of faults) {
    if (f.status !== 'completed') continue;
    if (typeof f.completedAt !== 'number' || f.completedAt <= 0 || !Number.isFinite(f.completedAt)) {
      continue;
    }
    const origin = getEffectiveFaultOriginTs(f);
    if (!origin || f.completedAt < origin) continue;
    sumMs += f.completedAt - origin;
    sampleCount += 1;
  }

  const isDefault = sampleCount < MIN_REPAIRED_FOR_REAL_AVG;
  const avgWaitMs = isDefault
    ? DEFAULT_AVG_WAIT_DAYS * WAIT_DAY_MS
    : Math.max(1, Math.round(sumMs / sampleCount));
  const avgWaitDays = Math.round((avgWaitMs / WAIT_DAY_MS) * 10) / 10;

  const overdueFaults: WaitStats['overdueFaults'] = [];
  for (const f of faults) {
    if (f.status === 'completed') continue;
    const origin = getEffectiveFaultOriginTs(f);
    if (!origin) continue;
    const waitMs = Math.max(0, nowMs - origin);
    if (waitMs > avgWaitMs) {
      overdueFaults.push({ fault: f, origin, waitMs });
    }
  }
  // Oldest first (largest waitMs / smallest origin)
  overdueFaults.sort((a, b) => b.waitMs - a.waitMs || a.origin - b.origin);

  return {
    avgWaitMs,
    avgWaitDays,
    isDefault,
    sampleCount,
    overdueFaults,
  };
}

/**
 * Continuous date color for unresolved faults compared against average wait time:
 * - <= 0.5x avg: fluorescent green (readable on dark bg)
 * - 1.0x avg: orange
 * - >= 2.0x avg: red
 * Returns null for completed faults (caller renders neutral fixed color).
 */
export function getWaitDateColorStyle(
  fault: Pick<Fault, 'status' | 'date' | 'createdAt'>,
  avgWaitMs: number,
  nowMs = Date.now()
): WaitDateStyle | null {
  if (fault.status === 'completed') return null;

  const origin = getEffectiveFaultOriginTs(fault);
  const waitMs = origin > 0 ? Math.max(0, nowMs - origin) : 0;
  const safeAvg = avgWaitMs > 0 ? avgWaitMs : DEFAULT_AVG_WAIT_DAYS * WAIT_DAY_MS;
  const ratio = waitMs / safeAvg;

  // Bright, high-contrast stops on dark navy background (#0f172a / #162033)
  const neonGreen: Rgb = [74, 222, 128]; // #4ade80 fluorescent green
  const orange: Rgb = [251, 146, 60]; // #fb923c orange
  const red: Rgb = [248, 113, 113]; // #f87171 bright readable red
  const redBg: Rgb = [239, 68, 68];

  let rgb: Rgb;
  if (ratio <= 0.5) {
    rgb = neonGreen;
  } else if (ratio <= 1.0) {
    rgb = lerpRgb(neonGreen, orange, (ratio - 0.5) / 0.5);
  } else if (ratio < 2.0) {
    rgb = lerpRgb(orange, red, ratio - 1.0);
  } else {
    rgb = red;
  }

  const bgRgb = ratio >= 1.5 ? lerpRgb(rgb, redBg, 0.5) : rgb;
  const bgAlpha = ratio >= 1.5 ? 0.2 : 0.14;
  const borderAlpha = ratio >= 1.5 ? 0.52 : 0.36;

  return {
    waitMs,
    ratio,
    isOverAverage: waitMs > safeAvg,
    textColor: rgbToHex(rgb),
    bgColor: rgbToRgba(bgRgb, bgAlpha),
    borderColor: rgbToRgba(rgb, borderAlpha),
  };
}
