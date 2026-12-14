import type { Fault, FaultTransfer, WorkSession } from './types';
import type { AppLang } from './i18n';

export function getActiveSession(sessions?: WorkSession[]): WorkSession | undefined {
  if (!sessions || sessions.length === 0) return undefined;
  for (let i = sessions.length - 1; i >= 0; i -= 1) {
    if (!sessions[i].endedAt) return sessions[i];
  }
  return undefined;
}

export function sumClosedSessionsMs(sessions?: WorkSession[]): number {
  if (!sessions || sessions.length === 0) return 0;
  let total = 0;
  for (const s of sessions) {
    if (s.endedAt && s.endedAt >= s.startedAt) {
      total += s.endedAt - s.startedAt;
    }
  }
  return total;
}

/**
 * Returns actual active work duration in ms if timing data exists,
 * or null for legacy records that never recorded timing data.
 */
export function getWorkDurationMs(
  record: {
    workSessions?: WorkSession[];
    workDurationMs?: number;
    durationMinutes?: number;
  },
  now = Date.now()
): number | null {
  if (record.workSessions && record.workSessions.length > 0) {
    let total = sumClosedSessionsMs(record.workSessions);
    const active = getActiveSession(record.workSessions);
    if (active && now >= active.startedAt) {
      total += now - active.startedAt;
    }
    return total;
  }
  if (typeof record.workDurationMs === 'number' && record.workDurationMs > 0) {
    return record.workDurationMs;
  }
  if (typeof record.durationMinutes === 'number' && record.durationMinutes > 0) {
    return record.durationMinutes * 60000;
  }
  return null;
}

/**
 * Fault lifespan from original registration (`fault.date || fault.createdAt`)
 * until completion (`fault.completedAt`).
 * Returns null for completed legacy faults that do not have `completedAt`.
 * For open faults, returns elapsed time since registration (`now - origin`).
 */
export function getFaultLifespanMs(fault: Fault, now = Date.now()): number | null {
  const origin = fault.date || fault.createdAt;
  if (!origin) return null;
  if (fault.status === 'completed') {
    if (typeof fault.completedAt === 'number' && fault.completedAt > 0) {
      return fault.completedAt >= origin
        ? fault.completedAt - origin
        : Math.max(0, fault.completedAt - fault.createdAt);
    }
    return null;
  }
  return Math.max(0, now - origin);
}

export function getActiveTransfer(fault: Fault): FaultTransfer | undefined {
  if (!fault.transfers || fault.transfers.length === 0) return undefined;
  if (fault.status === 'completed') return undefined;
  const last = fault.transfers[fault.transfers.length - 1];
  return last && !last.returnedAt ? last : undefined;
}

export function getTransferDurationMs(
  transfer: FaultTransfer,
  fault: Fault,
  now = Date.now()
): number {
  const end = transfer.returnedAt ?? fault.completedAt ?? now;
  return Math.max(0, end - transfer.transferredAt);
}

export function getTimeToFirstTransferMs(fault: Fault): number | null {
  if (!fault.transfers || fault.transfers.length === 0) return null;
  const first = fault.transfers[0];
  const origin = fault.date || fault.createdAt;
  if (!origin || first.transferredAt < origin) return null;
  return first.transferredAt - origin;
}

export function getTimeFromTransferToCloseMs(fault: Fault): number | null {
  if (!fault.transfers || fault.transfers.length === 0) return null;
  if (fault.status !== 'completed' || !fault.completedAt) return null;
  const first = fault.transfers[0];
  if (fault.completedAt < first.transferredAt) return null;
  return fault.completedAt - first.transferredAt;
}

export type FaultOutcomeKind =
  | 'direct_completed'
  | 'transferred_st'
  | 'transferred_actel'
  | 'transferred_other'
  | 'pending';

export interface FaultResolutionInfo {
  kind: FaultOutcomeKind;
  isResolved: boolean;
  /** Exact timestamp of repair (`completedAt`) or external transfer (`transferredAt`), or null when pending or missing on legacy records. */
  resolvedAt: number | null;
  teamName?: string;
  /** French status label for reports (`Terminé`, `ST`, `ACTEL`, team name, or `En attente`). */
  frenchResult: string;
  /** Active transfer if currently handed off to an external team. */
  activeTransfer?: FaultTransfer;
}

/**
 * Classifies a fault's operational outcome:
 * - Direct completion (`status === 'completed'`) -> `Terminé` at `completedAt`
 * - Active transfer to `ST` -> `ST` at `transferredAt` (preserves original `fault.date`)
 * - Active transfer to `ACTEL` -> `ACTEL` at `transferredAt` (preserves original `fault.date`)
 * - Active transfer to another team -> team name at `transferredAt`
 * - Otherwise -> `En attente` (pending backlog)
 */
export function getFaultResolutionInfo(fault: Fault): FaultResolutionInfo {
  const activeTransfer = getActiveTransfer(fault);
  if (activeTransfer) {
    const rawTeam = activeTransfer.toTeam.trim();
    const upper = rawTeam.toUpperCase();
    const kind: FaultOutcomeKind =
      upper === 'ST'
        ? 'transferred_st'
        : upper === 'ACTEL'
          ? 'transferred_actel'
          : 'transferred_other';
    return {
      kind,
      isResolved: true,
      resolvedAt: activeTransfer.transferredAt > 0 ? activeTransfer.transferredAt : null,
      teamName: rawTeam,
      frenchResult: upper === 'ST' ? 'ST' : upper === 'ACTEL' ? 'ACTEL' : rawTeam,
      activeTransfer,
    };
  }

  if (fault.status === 'completed') {
    const resolvedAt =
      typeof fault.completedAt === 'number' && fault.completedAt > 0 ? fault.completedAt : null;
    return {
      kind: 'direct_completed',
      isResolved: true,
      resolvedAt,
      frenchResult: 'Rétabli',
    };
  }

  return {
    kind: 'pending',
    isResolved: false,
    resolvedAt: null,
    frenchResult: 'En attente',
  };
}

/**
 * Wait duration between fault report (`fault.date || fault.createdAt`) and
 * processing start (`fault.startedAt`). Returns null when `startedAt` is absent
 * or precedes report time so legacy records never receive invented timings.
 */
export function getWaitBeforeWorkMs(fault: Fault): number | null {
  const origin = fault.date || fault.createdAt;
  if (!origin || typeof fault.startedAt !== 'number' || fault.startedAt <= 0) return null;
  if (fault.startedAt < origin) return null;
  return fault.startedAt - origin;
}

/**
 * Total service duration from original report timestamp (`fault.date || fault.createdAt`)
 * until either direct repair (`completedAt`) or external transfer (`transferredAt`).
 * Returns null if unresolved or if the closing timestamp is missing (legacy records).
 */
export function getTotalServiceDurationMs(fault: Fault): number | null {
  const info = getFaultResolutionInfo(fault);
  if (!info.isResolved || info.resolvedAt === null) return null;
  const origin = fault.date || fault.createdAt;
  if (!origin || info.resolvedAt < origin) return null;
  return info.resolvedAt - origin;
}

export function formatDurationCompact(
  ms: number | null | undefined,
  showSeconds = false,
  lang: AppLang = 'ar'
): string {
  if (ms === null || ms === undefined || ms < 0) return '';
  const totalSeconds = Math.floor(ms / 1000);
  const totalMinutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  if (lang === 'fr') {
    if (totalMinutes === 0) {
      if (showSeconds) return `${seconds} s`;
      return totalSeconds > 0 ? '< 1 min' : '0 min';
    }
    if (totalMinutes < 60) {
      return showSeconds && totalMinutes < 5
        ? `${totalMinutes} min ${seconds} s`
        : `${totalMinutes} min`;
    }
    const totalHours = Math.floor(totalMinutes / 60);
    const remMinutes = totalMinutes % 60;
    if (totalHours < 24) {
      return remMinutes > 0 ? `${totalHours} h ${remMinutes} min` : `${totalHours} h`;
    }
    const days = Math.floor(totalHours / 24);
    const remHours = totalHours % 24;
    return remHours > 0 ? `${days} j ${remHours} h` : `${days} j`;
  }

  if (totalMinutes === 0) {
    if (showSeconds) return `${seconds} ث`;
    return totalSeconds > 0 ? 'أقل من دقيقة' : '0 د';
  }
  if (totalMinutes < 60) {
    return showSeconds && totalMinutes < 5
      ? `${totalMinutes} د ${seconds} ث`
      : `${totalMinutes} دقيقة`;
  }
  const totalHours = Math.floor(totalMinutes / 60);
  const remMinutes = totalMinutes % 60;
  if (totalHours < 24) {
    return remMinutes > 0 ? `${totalHours} س ${remMinutes} د` : `${totalHours} ساعة`;
  }
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  return remHours > 0 ? `${days} ي ${remHours} س` : `${days} يوم`;
}

export function formatDurationDetailed(
  ms: number | null | undefined,
  lang: AppLang = 'ar'
): string {
  if (ms === null || ms === undefined || ms < 0) return '—';
  const totalMinutes = Math.floor(ms / 60000);
  const totalSeconds = Math.floor(ms / 1000);

  if (lang === 'fr') {
    if (totalMinutes === 0) {
      return totalSeconds > 0 ? `${totalSeconds} s` : "Moins d'une minute";
    }
    if (totalMinutes < 60) {
      return `${totalMinutes} min`;
    }
    const hours = Math.floor(totalMinutes / 60);
    const mins = totalMinutes % 60;
    if (hours < 24) {
      return mins > 0 ? `${hours} h ${mins} min` : `${hours} h`;
    }
    const days = Math.floor(hours / 24);
    const remHours = hours % 24;
    const dLabel = days === 1 ? '1 jour' : `${days} jours`;
    return remHours > 0 ? `${dLabel} et ${remHours} h` : dLabel;
  }

  if (totalMinutes === 0) {
    return totalSeconds > 0 ? `${totalSeconds} ثانية` : 'أقل من دقيقة';
  }
  if (totalMinutes < 60) {
    return `${totalMinutes} دقيقة`;
  }
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours < 24) {
    const hLabel = hours === 1 ? 'ساعة' : hours === 2 ? 'ساعتان' : `${hours} ساعات`;
    return mins > 0 ? `${hLabel} و${mins} دقيقة` : hLabel;
  }
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  const dLabel = days === 1 ? 'يوم' : days === 2 ? 'يومان' : `${days} أيام`;
  return remHours > 0 ? `${dLabel} و${remHours} س` : dLabel;
}

export function formatDateTime(ts?: number, lang: AppLang = 'ar'): string {
  if (!ts) return '—';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n: number) => String(n).padStart(2, '0');
  const datePart =
    lang === 'fr'
      ? `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`
      : `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`;
  return `${datePart} · ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
