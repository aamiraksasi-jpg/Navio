import type { AppLang } from './i18n';

export type BackupReminderIntervalDays = 1 | 3 | 7 | 14 | 30;

export interface BackupReminderState {
  enabled: boolean;
  intervalDays: BackupReminderIntervalDays;
  lastBackupAt: number | null;
  lastBackupFilename: string | null;
  lastBackupRecordCount: number | null;
  snoozedUntil: number | null;
  lastNotifiedAt: number | null;
  systemNotificationsEnabled: boolean;
}

export type BackupReminderReason =
  | 'disabled'
  | 'no_data'
  | 'snoozed'
  | 'never_backed_up'
  | 'overdue'
  | 'up_to_date';

export interface BackupReminderEvaluation {
  isDue: boolean;
  reason: BackupReminderReason;
  daysSinceLastBackup: number | null;
  nextDueAt: number | null;
}

const STORAGE_KEY = 'navio_backup_reminder_v1';
export const BACKUP_REMINDER_EVENT = 'navio-backup-reminder-change';
const DAY_MS = 24 * 60 * 60 * 1000;

export const BACKUP_INTERVAL_OPTIONS: BackupReminderIntervalDays[] = [1, 3, 7, 14, 30];

const DEFAULT_STATE: BackupReminderState = {
  enabled: true,
  intervalDays: 7,
  lastBackupAt: null,
  lastBackupFilename: null,
  lastBackupRecordCount: null,
  snoozedUntil: null,
  lastNotifiedAt: null,
  systemNotificationsEnabled: false,
};

function isValidInterval(val: unknown): val is BackupReminderIntervalDays {
  return val === 1 || val === 3 || val === 7 || val === 14 || val === 30;
}

export function loadBackupReminderState(): BackupReminderState {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { ...DEFAULT_STATE };
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_STATE };
    const parsed = JSON.parse(raw) as Partial<BackupReminderState>;
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : DEFAULT_STATE.enabled,
      intervalDays: isValidInterval(parsed.intervalDays)
        ? parsed.intervalDays
        : DEFAULT_STATE.intervalDays,
      lastBackupAt:
        typeof parsed.lastBackupAt === 'number' && Number.isFinite(parsed.lastBackupAt)
          ? parsed.lastBackupAt
          : null,
      lastBackupFilename:
        typeof parsed.lastBackupFilename === 'string' && parsed.lastBackupFilename.trim()
          ? parsed.lastBackupFilename
          : null,
      lastBackupRecordCount:
        typeof parsed.lastBackupRecordCount === 'number' &&
        Number.isFinite(parsed.lastBackupRecordCount)
          ? parsed.lastBackupRecordCount
          : null,
      snoozedUntil:
        typeof parsed.snoozedUntil === 'number' && Number.isFinite(parsed.snoozedUntil)
          ? parsed.snoozedUntil
          : null,
      lastNotifiedAt:
        typeof parsed.lastNotifiedAt === 'number' && Number.isFinite(parsed.lastNotifiedAt)
          ? parsed.lastNotifiedAt
          : null,
      systemNotificationsEnabled:
        typeof parsed.systemNotificationsEnabled === 'boolean'
          ? parsed.systemNotificationsEnabled
          : false,
    };
  } catch {
    return { ...DEFAULT_STATE };
  }
}

export function saveBackupReminderState(next: BackupReminderState): BackupReminderState {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      window.dispatchEvent(new CustomEvent(BACKUP_REMINDER_EVENT, { detail: next }));
    } catch {
      // Ignore storage quota / private mode failures gracefully
    }
  }
  return next;
}

export function updateBackupReminderSettings(
  patch: Partial<Pick<BackupReminderState, 'enabled' | 'intervalDays' | 'systemNotificationsEnabled'>>
): BackupReminderState {
  const current = loadBackupReminderState();
  const next: BackupReminderState = {
    ...current,
    ...patch,
    intervalDays:
      patch.intervalDays && isValidInterval(patch.intervalDays)
        ? patch.intervalDays
        : current.intervalDays,
  };
  return saveBackupReminderState(next);
}

export function recordBackupCompleted(
  recordCount: number,
  fileName?: string,
  nowMs = Date.now()
): BackupReminderState {
  const current = loadBackupReminderState();
  return saveBackupReminderState({
    ...current,
    lastBackupAt: nowMs,
    lastBackupFilename: fileName ?? current.lastBackupFilename,
    lastBackupRecordCount: recordCount,
    snoozedUntil: null,
  });
}

export function snoozeBackupReminder(hours = 24, nowMs = Date.now()): BackupReminderState {
  const current = loadBackupReminderState();
  return saveBackupReminderState({
    ...current,
    snoozedUntil: nowMs + hours * 60 * 60 * 1000,
  });
}

export function evaluateBackupReminder(
  state: BackupReminderState,
  totalRecords: number,
  nowMs = Date.now()
): BackupReminderEvaluation {
  if (!state.enabled) {
    return {
      isDue: false,
      reason: 'disabled',
      daysSinceLastBackup:
        state.lastBackupAt !== null ? Math.max(0, Math.floor((nowMs - state.lastBackupAt) / DAY_MS)) : null,
      nextDueAt: null,
    };
  }

  if (totalRecords <= 0) {
    return {
      isDue: false,
      reason: 'no_data',
      daysSinceLastBackup:
        state.lastBackupAt !== null ? Math.max(0, Math.floor((nowMs - state.lastBackupAt) / DAY_MS)) : null,
      nextDueAt: state.lastBackupAt !== null ? state.lastBackupAt + state.intervalDays * DAY_MS : null,
    };
  }

  const daysSince =
    state.lastBackupAt !== null ? Math.max(0, Math.floor((nowMs - state.lastBackupAt) / DAY_MS)) : null;
  const scheduledDueAt =
    state.lastBackupAt !== null ? state.lastBackupAt + state.intervalDays * DAY_MS : nowMs;

  if (state.snoozedUntil !== null && nowMs < state.snoozedUntil) {
    return {
      isDue: false,
      reason: 'snoozed',
      daysSinceLastBackup: daysSince,
      nextDueAt: Math.max(scheduledDueAt, state.snoozedUntil),
    };
  }

  if (state.lastBackupAt === null) {
    return {
      isDue: true,
      reason: 'never_backed_up',
      daysSinceLastBackup: null,
      nextDueAt: nowMs,
    };
  }

  if (nowMs >= scheduledDueAt) {
    return {
      isDue: true,
      reason: 'overdue',
      daysSinceLastBackup: daysSince,
      nextDueAt: scheduledDueAt,
    };
  }

  return {
    isDue: false,
    reason: 'up_to_date',
    daysSinceLastBackup: daysSince,
    nextDueAt: scheduledDueAt,
  };
}

export function isWebNotificationSupported(): boolean {
  return typeof window !== 'undefined' && typeof Notification !== 'undefined';
}

export async function requestBackupNotificationPermission(): Promise<'granted' | 'denied' | 'default' | 'unsupported'> {
  if (!isWebNotificationSupported()) return 'unsupported';
  try {
    if (Notification.permission === 'granted') return 'granted';
    return await Notification.requestPermission();
  } catch {
    return 'unsupported';
  }
}

export function maybeSendLocalBackupSystemNotification(
  state: BackupReminderState,
  evaluation: BackupReminderEvaluation,
  totalRecords: number,
  lang: AppLang,
  nowMs = Date.now(),
  onOpenBackup?: () => void
): boolean {
  if (!evaluation.isDue || !state.systemNotificationsEnabled || !isWebNotificationSupported()) {
    return false;
  }
  if (Notification.permission !== 'granted') return false;
  if (state.lastNotifiedAt !== null && nowMs - state.lastNotifiedAt < DAY_MS) {
    return false;
  }

  // Record notification timestamp before triggering OS notification to avoid repeats
  saveBackupReminderState({ ...state, lastNotifiedAt: nowMs });

  const title =
    lang === 'fr' ? 'NAVIO — Rappel de sauvegarde locale' : 'NAVIO — تذكير بالنسخ الاحتياطي المحلي';
  const body =
    evaluation.reason === 'never_backed_up'
      ? lang === 'fr'
        ? `Vous avez ${totalRecords} enregistrement(s) non sauvegardés. Exportez une sauvegarde locale.`
        : `لديك ${totalRecords} سجل محفوظ محلياً بدون نسخة احتياطية بعد. يُنصح بتصدير نسخة الآن.`
      : lang === 'fr'
        ? `Dernière sauvegarde il y a ${evaluation.daysSinceLastBackup ?? state.intervalDays} jour(s). Exportez vos données.`
        : `مضى ${evaluation.daysSinceLastBackup ?? state.intervalDays} يوم على آخر نسخة احتياطية. صدّر بياناتك الآن.`;

  try {
    const n = new Notification(title, {
      body,
      tag: 'navio-local-backup-reminder',
    });
    if (onOpenBackup) {
      n.onclick = () => {
        window.focus?.();
        onOpenBackup();
        n.close();
      };
    }
    return true;
  } catch {
    return false;
  }
}
