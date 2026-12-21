import { Capacitor, registerPlugin } from '@capacitor/core';
import type { Area, Fault, FaultStatus, Pbo } from './types';

export interface CallerIdIndexRecord {
  phoneKey: string;
  customerName: string;
  neighborhood: string;
  pboNumber: string;
  status: FaultStatus;
  statusLabel: string;
  updatedAt: number;
}

export interface CallerIdNativeStatus {
  enabled: boolean;
  readPhoneState: boolean;
  readCallLog: boolean;
  postNotifications: boolean;
  ignoringBatteryOptimizations: boolean;
  indexedCount: number;
  lastSyncAt: number;
  dbExists: boolean;
}

export interface CallerIdTestResult {
  normalizedPhone: string;
  enabled: boolean;
  indexedCount: number;
  matched: boolean;
  notificationPosted: boolean;
  customerName?: string;
  neighborhood?: string;
  pboNumber?: string;
  status?: FaultStatus;
  statusLabel?: string;
}

interface NavioCallerIdPluginInterface {
  getStatus(): Promise<CallerIdNativeStatus>;
  setEnabled(options: { enabled: boolean }): Promise<CallerIdNativeStatus>;
  requestCallerIdPermissions(): Promise<CallerIdNativeStatus>;
  syncIndex(options: {
    records: CallerIdIndexRecord[];
  }): Promise<CallerIdNativeStatus & { synced: boolean }>;
  testNumber(options: { phone: string }): Promise<CallerIdTestResult>;
  openBatterySettings(): Promise<{ opened: boolean }>;
}

const NavioCallerId = registerPlugin<NavioCallerIdPluginInterface>('NavioCallerId');

export const CALLER_ID_STATUS_EVENT = 'navio-caller-id-status-changed';

export function isCallerIdAndroidNative(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

/**
 * Mirrors NavioCallerIdStore.normalizePhone in Java:
 * converts Arabic-Indic/Persian digits to ASCII and unifies +213 / 00213 / 213 / 0 formats.
 */
export function normalizeCallerIdPhone(raw: string | undefined | null): string {
  if (!raw) return '';
  let digits = '';
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code >= 48 && code <= 57) {
      digits += raw[i];
    } else if (code >= 0x0660 && code <= 0x0669) {
      digits += String(code - 0x0660);
    } else if (code >= 0x06f0 && code <= 0x06f9) {
      digits += String(code - 0x06f0);
    }
  }
  if (!digits) return '';

  if (digits.startsWith('002130') && digits.length >= 14) {
    return digits.slice(5);
  }
  if (digits.startsWith('00213') && digits.length >= 13) {
    return `0${digits.slice(5)}`;
  }
  if (digits.startsWith('2130') && digits.length >= 12) {
    return digits.slice(3);
  }
  if (digits.startsWith('213') && digits.length >= 11) {
    return `0${digits.slice(3)}`;
  }
  if (digits.startsWith('0')) {
    return digits;
  }
  if (digits.length === 9 && (digits[0] === '5' || digits[0] === '6' || digits[0] === '7')) {
    return `0${digits}`;
  }
  if (digits.length === 8 && (digits[0] === '2' || digits[0] === '3' || digits[0] === '4')) {
    return `0${digits}`;
  }
  return digits;
}

function splitPhoneCandidates(raw: string | undefined | null): string[] {
  if (!raw) return [];
  const parts = raw
    .split(/[,;/|\n]+/)
    .map((p) => normalizeCallerIdPhone(p))
    .filter((p) => p.length >= 6);
  return parts;
}

export function getFaultStatusLabelAr(status: FaultStatus): string {
  if (status === 'in_progress') return 'قيد المعالجة';
  if (status === 'completed') return 'مكتمل';
  return 'قيد الانتظار';
}

export function buildCallerIdIndexRecords(
  faults: Fault[],
  areas: Area[],
  pbos: Pbo[]
): CallerIdIndexRecord[] {
  const areaCodeById = new Map<string, string>();
  for (const area of areas) {
    if (area.id && area.code?.trim()) {
      areaCodeById.set(area.id, area.code.trim());
    }
  }

  const pboNumById = new Map<string, string>();
  for (const pbo of pbos) {
    if (pbo.id && pbo.number?.trim()) {
      pboNumById.set(pbo.id, pbo.number.trim());
    }
  }

  const records: CallerIdIndexRecord[] = [];
  for (const fault of faults) {
    const rawPhones: Array<string | undefined> = [
      fault.phone,
      fault.phone2,
      ...(Array.isArray(fault.extraPhones) ? fault.extraPhones : []),
    ];
    const uniquePhones = new Set<string>();
    for (const raw of rawPhones) {
      for (const normalized of splitPhoneCandidates(raw)) {
        uniquePhones.add(normalized);
      }
    }
    if (uniquePhones.size === 0) continue;

    const areaCode = fault.areaId ? areaCodeById.get(fault.areaId) || '' : '';
    const neighborhood = areaCode || (fault.address || '').trim();
    const pboNumber = (fault.pboNumber || '').trim() || (fault.pboId ? pboNumById.get(fault.pboId) || '' : '');
    const customerName = (fault.customerName || '').trim();
    const status = fault.status;
    const statusLabel = getFaultStatusLabelAr(status);
    const updatedAt = fault.updatedAt || fault.createdAt || fault.date || 0;

    for (const phoneKey of uniquePhones) {
      records.push({
        phoneKey,
        customerName,
        neighborhood,
        pboNumber,
        status,
        statusLabel,
        updatedAt,
      });
    }
  }
  return records;
}

function emitStatusChanged(status: CallerIdNativeStatus | null): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(CALLER_ID_STATUS_EVENT, { detail: status }));
}

export async function getCallerIdStatus(): Promise<CallerIdNativeStatus | null> {
  if (!isCallerIdAndroidNative()) return null;
  try {
    return await NavioCallerId.getStatus();
  } catch (err) {
    console.warn('NavioCallerId.getStatus failed:', err);
    return null;
  }
}

export async function setCallerIdEnabled(enabled: boolean): Promise<CallerIdNativeStatus | null> {
  if (!isCallerIdAndroidNative()) return null;
  const status = await NavioCallerId.setEnabled({ enabled });
  emitStatusChanged(status);
  return status;
}

export async function requestCallerIdPermissions(): Promise<CallerIdNativeStatus | null> {
  if (!isCallerIdAndroidNative()) return null;
  const status = await NavioCallerId.requestCallerIdPermissions();
  emitStatusChanged(status);
  return status;
}

export async function rebuildCallerIdIndex(
  faults: Fault[],
  areas: Area[],
  pbos: Pbo[]
): Promise<(CallerIdNativeStatus & { synced: boolean }) | null> {
  if (!isCallerIdAndroidNative()) return null;
  const records = buildCallerIdIndexRecords(faults, areas, pbos);
  const res = await NavioCallerId.syncIndex({ records });
  emitStatusChanged(res);
  return res;
}

/**
 * Called automatically when local faults/areas/pbos change.
 * Always rebuilds the complete SQLite index when enabled so deleted faults disappear.
 * Strictly a no-op on web or when the feature is disabled.
 */
export async function syncCallerIdIndexIfEnabled(
  faults: Fault[],
  areas: Area[],
  pbos: Pbo[]
): Promise<void> {
  if (!isCallerIdAndroidNative()) return;
  try {
    const status = await NavioCallerId.getStatus();
    if (!status.enabled) return;
    await rebuildCallerIdIndex(faults, areas, pbos);
  } catch (err) {
    console.warn('NavioCallerId background sync failed:', err);
  }
}

export async function testCallerIdNumber(phone: string): Promise<CallerIdTestResult | null> {
  if (!isCallerIdAndroidNative()) return null;
  return await NavioCallerId.testNumber({ phone });
}

export async function openCallerIdBatterySettings(): Promise<boolean> {
  if (!isCallerIdAndroidNative()) return false;
  try {
    const res = await NavioCallerId.openBatterySettings();
    return Boolean(res?.opened);
  } catch (err) {
    console.warn('NavioCallerId.openBatterySettings failed:', err);
    return false;
  }
}
