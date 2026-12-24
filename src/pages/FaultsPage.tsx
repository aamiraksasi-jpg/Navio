import { useState, useMemo, useEffect, useRef } from 'react';
import {
  Wrench,
  Plus,
  Pencil,
  Trash2,
  MapPin,
  Hash,
  Camera,
  Search,
  X,
  Clock,
  CheckCircle2,
  Play,
  Pause,
  Send,
  Timer,
  ArrowRightLeft,
  RotateCcw,
  Calendar,
} from 'lucide-react';
import { useData } from '../context/DataContext';
import { useLanguage } from '../context/LanguageContext';
import { formatShortDateLocalized } from '../lib/i18n';
import {
  deleteFault,
  pauseFaultWork,
  startFaultWork,
  startOfToday,
} from '../lib/repo';
import {
  createRecordResolvers,
  normalizePhone,
  toAsciiDigits,
} from '../lib/smartSearch';
import {
  computeAverageWaitStats,
  getWaitDateColorStyle,
} from '../lib/signalAndWait';
import {
  formatDurationCompact,
  getActiveSession,
  getActiveTransfer,
  getFaultLifespanMs,
  getWorkDurationMs,
} from '../lib/timeTracking';
import type { Area, Fault, FaultStatus, Pbo, Photo } from '../lib/types';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { CallButton } from '../components/CallButton';
import { PboLocationModal, TablerSatelliteIcon } from '../components/PboLocationModal';
import { hasPboLocation } from '../lib/pboLocation';
import {
  CompleteFaultModal,
  ReturnTransferModal,
  TransferFaultModal,
} from '../components/FaultActionModals';
import { useLiveNow } from '../components/LiveTimerText';
import { PageHeader } from '../components/PageHeader';
import { FaultStatusBadge, EmptyState, LoadingState } from '../components/StatusBadge';
import { SignalBadge } from '../components/SignalBadge';
import { PhotoViewer } from '../components/PhotoViewer';
import {
  FaultDetailView,
  LineHistoryView,
  type LineTarget,
} from '../components/RecordDetailSheets';
import { FaultFormPage } from './FaultFormPage';

const EMPTY_PHOTOS: Photo[] = [];

export interface FaultsFilter {
  status?: FaultStatus | 'all' | 'open';
  faultType?: string;
  areaId?: string;
  pboId?: string;
  pboNumber?: string;
  landline?: string;
  transferredTeam?: string;
  transferredOpenOnly?: boolean;
  dateScope?: 'all' | 'today' | 'month';
  openCreate?: boolean;
  openFaultId?: string;
  prefill?: Partial<Fault>;
  nonce?: number;
}

export const FAULT_FILTER_TAB_ORDER: readonly FaultStatus[] | readonly ('pending' | 'completed' | 'in_progress' | 'all')[] = [
  'pending',
  'completed',
  'in_progress',
  'all',
];

export function matchesFaultDateScope(
  fault: Pick<Fault, 'date' | 'status'>,
  dateScope: 'all' | 'today' | 'month',
  todayStart: number,
  monthStart: number
): boolean {
  if (dateScope === 'today') {
    // Today View: all faults registered today (any status) + all unfinished faults from earlier days
    return fault.date >= todayStart || fault.status !== 'completed';
  }
  if (dateScope === 'month') {
    return fault.date >= monthStart;
  }
  return true;
}

function FaultCard({
  fault,
  area,
  pbo,
  todayStart,
  avgWaitMs,
  onOpenDetail,
  onOpenLine,
  onOpenArea,
  onOpenPbo,
  onOpenPboLocation,
  onFilterType,
  onFilterStatus,
  onFilterTeam,
  onOpenPhotos,
  onComplete,
  onTransfer,
  onReturnTransfer,
  onEdit,
  onDelete,
}: {
  fault: Fault;
  area?: Area;
  pbo?: Pbo;
  todayStart: number;
  avgWaitMs: number;
  onOpenDetail: () => void;
  onOpenLine: () => void;
  onOpenArea?: (areaId: string) => void;
  onOpenPbo?: (pboId: string) => void;
  onOpenPboLocation?: (target: { pbo: Pbo | null; area?: Area; fallbackPboNumber?: string }) => void;
  onFilterType: (type: string) => void;
  onFilterStatus: (status: FaultStatus) => void;
  onFilterTeam: (team: string) => void;
  onOpenPhotos: () => void;
  onComplete: () => void;
  onTransfer: () => void;
  onReturnTransfer: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { refresh } = useData();
  const { lang, tr, t } = useLanguage();
  const [busy, setBusy] = useState(false);

  const activeSession = getActiveSession(fault.workSessions);
  const activeTransfer = getActiveTransfer(fault);
  const now = useLiveNow(
    Boolean(activeSession) || fault.status !== 'completed',
    activeSession ? 1000 : 30000
  );
  const workMs = getWorkDurationMs(fault, now);
  const lifespanMs = getFaultLifespanMs(fault, now);

  const handleStart = async () => {
    setBusy(true);
    try {
      await startFaultWork(fault.id);
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const handlePause = async () => {
    setBusy(true);
    try {
      await pauseFaultWork(fault.id, 'pending');
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const dateLabel = formatShortDateLocalized(fault.date || fault.createdAt, lang);
  const isCarryover = (fault.date || fault.createdAt) < todayStart && fault.status !== 'completed';
  const waitDateStyle = getWaitDateColorStyle(fault, avgWaitMs, now);
  const areaText = area?.code || fault.address || '—';
  const pboText = pbo?.number || fault.pboNumber || '—';

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest('a, button')) return;
        onOpenDetail();
      }}
      onKeyDown={(e) => {
        if ((e.target as HTMLElement).closest('a, button')) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpenDetail();
        }
      }}
      className="card p-3.5 animate-fade-up cursor-pointer hover:border-cyan-500/35 active:bg-navy-700/40 transition-colors"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-bold text-gray-100 truncate">{fault.customerName}</p>
        {waitDateStyle ? (
          <span
            className="text-[10px] font-bold rounded-md px-1.5 py-0.5 shrink-0 tabular-nums border"
            style={{
              color: waitDateStyle.textColor,
              backgroundColor: waitDateStyle.bgColor,
              borderColor: waitDateStyle.borderColor,
            }}
            title={
              waitDateStyle.isOverAverage
                ? tr('تجاوز متوسط مدة الانتظار', "Dépasse le délai moyen d'attente")
                : tr('مدة الانتظار مقارنة بالمتوسط', 'Attente comparée à la moyenne')
            }
          >
            {isCarryover ? tr(`سابق · ${dateLabel}`, `Antérieur · ${dateLabel}`) : dateLabel}
          </span>
        ) : (
          <span className="text-[10px] text-gray-400 shrink-0 tabular-nums">{dateLabel}</span>
        )}
      </div>

      <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px]">
        {area && onOpenArea ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenArea(area.id);
            }}
            className="text-gray-300 hover:text-cyan-300 truncate inline-flex items-center gap-1 transition-colors"
          >
            <MapPin size={11} className="shrink-0 text-cyan-400" />
            <span dir="ltr" className="truncate">{areaText}</span>
          </button>
        ) : (
          <span className="text-gray-400 truncate inline-flex items-center gap-1">
            <MapPin size={11} className="shrink-0" />
            {areaText}
          </span>
        )}

        <div className="shrink-0 inline-flex items-center gap-1.5">
          {pbo && onOpenPbo ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenPbo(pbo.id);
              }}
              className="text-cyan-300 hover:text-cyan-200 shrink-0 inline-flex items-center gap-1 font-bold transition-colors"
            >
              <Hash size={11} />
              PBO {pboText}
            </button>
          ) : (
            <span className="text-cyan-300 shrink-0 inline-flex items-center gap-1">
              <Hash size={11} />
              PBO {pboText}
            </span>
          )}
          {(pbo || fault.pboNumber) && onOpenPboLocation && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenPboLocation({
                  pbo: pbo ?? null,
                  area,
                  fallbackPboNumber: pbo?.number || fault.pboNumber,
                });
              }}
              aria-label={
                hasPboLocation(pbo)
                  ? tr('عرض/تحديث موقع PBO', 'Voir/modifier la position PBO')
                  : tr('تسجيل موقع PBO', 'Enregistrer la position PBO')
              }
              title={
                hasPboLocation(pbo)
                  ? tr('موقع الصندوق مسجّل', 'Position de la boîte enregistrée')
                  : tr('لا يوجد موقع مسجّل للصندوق', 'Aucune position enregistrée')
              }
              className={`w-6 h-6 rounded-lg inline-flex items-center justify-center transition-colors ${
                hasPboLocation(pbo)
                  ? 'text-[#39FF14] bg-[#39FF14]/10 hover:bg-[#39FF14]/20'
                  : 'text-[#5B6B82] bg-navy-900/50 hover:text-[#5B6B82]/80'
              }`}
            >
              <TablerSatelliteIcon
                size={14}
                className={
                  hasPboLocation(pbo)
                    ? 'drop-shadow-[0_0_5px_rgba(57,255,20,0.65)]'
                    : ''
                }
              />
            </button>
          )}
        </div>
      </div>

      {(fault.faultType ||
        fault.actualFaultType ||
        typeof fault.signalDbm === 'number' ||
        workMs !== null ||
        lifespanMs !== null) && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {fault.faultType && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onFilterType(fault.faultType);
              }}
              className="text-[11px] text-cyan-300/90 hover:text-cyan-200 truncate inline-flex items-center gap-1 bg-cyan-500/[0.07] border border-cyan-500/20 rounded-md px-2 py-0.5 transition-colors"
              title={tr('تصفية حسب نوع العطل', 'Filtrer par type de dérangement')}
            >
              <Wrench size={11} />
              {fault.faultType}
            </button>
          )}
          {fault.actualFaultType && fault.actualFaultType !== fault.faultType && (
            <span className="text-[10px] font-bold text-orange-300 bg-orange-500/10 border border-orange-500/25 rounded-md px-2 py-0.5">
              {tr('الفعلي:', 'Réel :')} {fault.actualFaultType}
            </span>
          )}
          <SignalBadge fault={fault} compact />
          {workMs !== null && (
            <span
              className={`text-[10px] font-bold rounded-md px-2 py-0.5 inline-flex items-center gap-1 tabular-nums border ${
                activeSession
                  ? 'text-cyan-200 bg-cyan-500/15 border-cyan-400/40'
                  : 'text-gray-300 bg-navy-900/70 border-navy-600/60'
              }`}
              title={tr('وقت العمل الفعلي', 'Temps de travail effectif')}
            >
              <Clock size={10} className="text-cyan-400" />
              {tr('عمل:', 'Travail :')} {formatDurationCompact(workMs, Boolean(activeSession), lang)}
            </span>
          )}
          {lifespanMs !== null && (
            <span
              className="text-[10px] font-bold text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded-md px-2 py-0.5 inline-flex items-center gap-1 tabular-nums"
              title={tr('عمر العطل من التسجيل', 'Âge depuis signalisation')}
            >
              <Timer size={10} />
              {tr('عمر:', 'Âge :')} {formatDurationCompact(lifespanMs, false, lang)}
            </span>
          )}
        </div>
      )}

      {fault.solution && (
        <p className="mt-1.5 text-[11px] text-emerald-300/90 truncate flex items-center gap-1">
          <CheckCircle2 size={11} className="shrink-0 text-emerald-400" />
          <span className="truncate">{fault.solution}</span>
        </p>
      )}

      <div className="mt-2 flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onFilterStatus(fault.status);
            }}
            className="rounded-lg hover:brightness-110 active:scale-95 transition-all"
            title={tr('تصفية حسب الحالة', 'Filtrer par statut')}
          >
            <FaultStatusBadge status={fault.status} />
          </button>

          {activeTransfer && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onFilterTeam(activeTransfer.toTeam);
              }}
              className="inline-flex items-center gap-1 text-[10px] font-bold text-sky-300 bg-sky-500/15 border border-sky-500/35 rounded-md px-2 py-0.5 hover:bg-sky-500/25"
            >
              <Send size={10} />
              {t.status.transferredTo} {activeTransfer.toTeam}
            </button>
          )}
        </div>

        {fault.photos?.length > 0 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenPhotos();
            }}
            className="inline-flex items-center gap-1 text-[11px] text-cyan-400 hover:text-cyan-300 bg-cyan-500/10 border border-cyan-500/25 rounded-lg px-2 py-1 active:scale-95 transition-all"
            aria-label={tr('عرض صور العطل', 'Voir les photos')}
          >
            <Camera size={13} />
            <span>{fault.photos.length}</span>
          </button>
        )}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        {fault.phone2 && (
          <div className="inline-flex items-center gap-1.5 bg-emerald-500/[0.07] border border-emerald-500/20 rounded-lg ps-2 pe-1 py-0.5">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenLine();
              }}
              dir="ltr"
              className="text-[11px] font-bold text-emerald-400 hover:text-emerald-300 transition-colors"
              title={tr('عرض سجل هذا الخط', 'Voir l’historique de la ligne')}
            >
              {fault.phone2}
            </button>
            <CallButton number={fault.phone2} label={fault.customerName} />
          </div>
        )}
        {fault.phone && (
          <div className="inline-flex items-center gap-1.5 bg-sky-500/[0.07] border border-sky-500/20 rounded-lg ps-2 pe-1 py-0.5">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenLine();
              }}
              dir="ltr"
              className="text-[11px] font-bold text-sky-300 hover:text-sky-200 transition-colors"
              title={tr('عرض سجل هذا الخط', 'Voir l’historique de la ligne')}
            >
              {fault.phone}
            </button>
            <CallButton number={fault.phone} label={fault.customerName} />
          </div>
        )}
        {(fault.extraPhones ?? []).map((ep, idx) => (
          <div
            key={`${ep}-${idx}`}
            className="inline-flex items-center gap-1.5 bg-sky-500/[0.07] border border-sky-500/20 rounded-lg ps-2 pe-1 py-0.5"
          >
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenLine();
              }}
              dir="ltr"
              className="text-[11px] font-bold text-sky-300 hover:text-sky-200 transition-colors"
              title={tr('عرض سجل هذا الخط', 'Voir l’historique de la ligne')}
            >
              {ep}
            </button>
            <CallButton number={ep} label={fault.customerName} />
          </div>
        ))}
        <div className="ms-auto flex gap-1">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onEdit();
            }}
            className="p-1.5 rounded-lg bg-navy-700/70 text-cyan-400 hover:bg-navy-600 transition-colors"
            aria-label={t.common.edit}
          >
            <Pencil size={14} />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDelete();
            }}
            className="p-1.5 rounded-lg bg-navy-700/70 text-red-400 hover:bg-navy-600 transition-colors"
            aria-label={t.common.delete}
          >
            <Trash2 size={14} />
          </button>
        </div>
      </div>

      {/* Field workflow actions */}
      {fault.status !== 'completed' ? (
        <div className={`mt-2.5 grid gap-1.5 ${activeTransfer ? 'grid-cols-4' : 'grid-cols-3'}`}>
          {activeSession ? (
            <button
              type="button"
              disabled={busy}
              onClick={(e) => {
                e.stopPropagation();
                handlePause();
              }}
              className="min-w-0 text-[10px] font-extrabold rounded-lg py-1.5 px-1 border border-amber-500/40 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25 inline-flex items-center justify-center gap-1 text-center leading-tight transition-colors"
            >
              <Pause size={11} className="shrink-0" />
              <span className="truncate">{tr('إيقاف', 'Pause')}</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={(e) => {
                e.stopPropagation();
                handleStart();
              }}
              className="min-w-0 text-[10px] font-extrabold rounded-lg py-1.5 px-1 border border-cyan-500/45 bg-cyan-500/15 text-cyan-300 hover:bg-cyan-500/25 inline-flex items-center justify-center gap-1 text-center leading-tight transition-colors"
            >
              <Play size={11} className="shrink-0" />
              <span className="truncate">
                {workMs !== null && workMs > 0
                  ? tr('استئناف', 'Reprendre')
                  : tr('بدء العمل', 'Démarrer')}
              </span>
            </button>
          )}

          <button
            type="button"
            disabled={busy}
            onClick={(e) => {
              e.stopPropagation();
              onComplete();
            }}
            className="min-w-0 text-[10px] font-extrabold rounded-lg py-1.5 px-1 border border-emerald-500/45 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 inline-flex items-center justify-center gap-1 text-center leading-tight transition-colors"
          >
            <CheckCircle2 size={11} className="shrink-0" />
            <span className="truncate">{tr('إكمال', 'Clôturer')}</span>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={(e) => {
              e.stopPropagation();
              onTransfer();
            }}
            className="min-w-0 text-[10px] font-extrabold rounded-lg py-1.5 px-1 border border-sky-500/35 bg-sky-500/10 text-sky-300 hover:bg-sky-500/20 inline-flex items-center justify-center gap-1 text-center leading-tight transition-colors"
          >
            <Send size={11} className="shrink-0" />
            <span className="truncate">{tr('تحويل', 'Transférer')}</span>
          </button>

          {activeTransfer && (
            <button
              type="button"
              disabled={busy}
              onClick={(e) => {
                e.stopPropagation();
                onReturnTransfer();
              }}
              className="min-w-0 text-[10px] font-extrabold rounded-lg py-1.5 px-1 border border-purple-500/35 bg-purple-500/10 text-purple-300 hover:bg-purple-500/20 inline-flex items-center justify-center gap-1 text-center leading-tight transition-colors"
            >
              <ArrowRightLeft size={11} className="shrink-0" />
              <span className="truncate">{tr('استلام', 'Récupérer')}</span>
            </button>
          )}
        </div>
      ) : (
        <div className="mt-2.5 flex justify-end">
          <button
            type="button"
            disabled={busy}
            onClick={(e) => {
              e.stopPropagation();
              handlePause();
            }}
            className="text-[10px] font-bold rounded-lg py-1 px-2.5 border border-orange-500/30 bg-orange-500/10 text-orange-300 hover:bg-orange-500/20 inline-flex items-center gap-1 transition-colors"
          >
            <RotateCcw size={10} />
            {tr('إعادة فتح', 'Réouvrir')}
          </button>
        </div>
      )}
    </div>
  );
}

export function FaultsPage({
  initialFilter,
  onOpenArea,
  onOpenPbo,
  onOpenScanSheet,
  onOpenMap,
}: {
  initialFilter?: FaultsFilter;
  onOpenArea?: (areaId: string) => void;
  onOpenPbo?: (pboId: string) => void;
  onOpenScanSheet?: (sheetId: string) => void;
  onOpenMap?: (pboId: string) => void;
}) {
  const { faults, areas, pbos, loading, refresh } = useData();
  const { t, tr } = useLanguage();

  const [statusFilter, setStatusFilter] = useState<FaultStatus | 'all' | 'open'>(initialFilter?.status ?? 'all');
  const [faultTypeFilter, setFaultTypeFilter] = useState<string>(initialFilter?.faultType ?? '');
  const [areaIdFilter, setAreaIdFilter] = useState<string>(initialFilter?.areaId ?? '');
  const [pboIdFilter, setPboIdFilter] = useState<string>(initialFilter?.pboId ?? '');
  const [pboNumberFilter, setPboNumberFilter] = useState<string>(initialFilter?.pboNumber ?? '');
  const [landlineFilter, setLandlineFilter] = useState<string>(initialFilter?.landline ?? '');
  const [transferredTeamFilter, setTransferredTeamFilter] = useState<string>(initialFilter?.transferredTeam ?? '');
  const [transferredOpenOnly, setTransferredOpenOnly] = useState<boolean>(Boolean(initialFilter?.transferredOpenOnly));
  const [dateScopeFilter, setDateScopeFilter] = useState<'all' | 'today' | 'month'>(
    initialFilter?.dateScope ?? 'today'
  );
  const [search, setSearch] = useState('');
  const [formOpen, setFormOpen] = useState(Boolean(initialFilter?.openCreate));
  const [editing, setEditing] = useState<Fault | null>(null);
  const [prefillFault, setPrefillFault] = useState<Partial<Fault> | null>(initialFilter?.prefill ?? null);
  const [deleting, setDeleting] = useState<Fault | null>(null);
  const [selectedFault, setSelectedFault] = useState<Fault | null>(null);
  const [selectedLine, setSelectedLine] = useState<LineTarget | null>(null);
  const [photoFault, setPhotoFault] = useState<Fault | null>(null);
  const [completingFault, setCompletingFault] = useState<Fault | null>(null);
  const [transferringFault, setTransferringFault] = useState<Fault | null>(null);
  const [returningFault, setReturningFault] = useState<Fault | null>(null);
  const [pboLocationTarget, setPboLocationTarget] = useState<{
    pboId: string | null;
    area?: Area;
    fallbackPboNumber?: string;
  } | null>(null);

  const filterNonce = initialFilter?.nonce;
  const filterStatus = initialFilter?.status;
  const filterFaultType = initialFilter?.faultType;
  const filterAreaId = initialFilter?.areaId;
  const filterPboId = initialFilter?.pboId;
  const filterPboNumber = initialFilter?.pboNumber;
  const filterLandline = initialFilter?.landline;
  const filterTransferredTeam = initialFilter?.transferredTeam;
  const filterTransferredOpenOnly = initialFilter?.transferredOpenOnly;
  const filterDateScope = initialFilter?.dateScope;
  const filterOpenCreate = initialFilter?.openCreate;
  const filterOpenFaultId = initialFilter?.openFaultId;
  const filterPrefill = initialFilter?.prefill;

  useEffect(() => {
    if (
      filterNonce === undefined &&
      !filterStatus &&
      !filterFaultType &&
      !filterAreaId &&
      !filterPboId &&
      !filterPboNumber &&
      !filterLandline &&
      !filterTransferredTeam &&
      !filterTransferredOpenOnly &&
      !filterDateScope &&
      !filterOpenCreate &&
      !filterOpenFaultId
    ) {
      return;
    }
    setStatusFilter(filterStatus ?? 'all');
    setFaultTypeFilter(filterFaultType ?? '');
    setAreaIdFilter(filterAreaId ?? '');
    setPboIdFilter(filterPboId ?? '');
    setPboNumberFilter(filterPboNumber ?? '');
    setLandlineFilter(filterLandline ?? '');
    setTransferredTeamFilter(filterTransferredTeam ?? '');
    setTransferredOpenOnly(Boolean(filterTransferredOpenOnly));
    setDateScopeFilter(filterDateScope ?? 'today');
    setSelectedFault(null);
    setSelectedLine(null);
    setPhotoFault(null);
    setCompletingFault(null);
    setTransferringFault(null);
    setReturningFault(null);
    setEditing(null);
    setPrefillFault(filterPrefill ?? null);
    setFormOpen(Boolean(filterOpenCreate));
  }, [
    filterNonce,
    filterStatus,
    filterFaultType,
    filterAreaId,
    filterPboId,
    filterPboNumber,
    filterLandline,
    filterTransferredTeam,
    filterTransferredOpenOnly,
    filterDateScope,
    filterOpenCreate,
    filterOpenFaultId,
    filterPrefill,
  ]);

  const openedFaultTargetRef = useRef<string>('');
  useEffect(() => {
    if (!filterOpenFaultId || faults.length === 0) return;
    const key = `${filterNonce ?? 0}:${filterOpenFaultId}`;
    if (openedFaultTargetRef.current === key) return;
    const target = faults.find((f) => f.id === filterOpenFaultId);
    if (target) {
      openedFaultTargetRef.current = key;
      setSelectedFault(target);
    }
  }, [filterOpenFaultId, filterNonce, faults]);

  // Exact 4 status tabs in order: pending, completed, in_progress, all (no "open" tab)
  const filterStatusTabs: { value: FaultStatus | 'all'; label: string }[] = useMemo(
    () => [
      { value: 'pending', label: t.status.pending },
      { value: 'completed', label: t.status.completed },
      { value: 'in_progress', label: t.status.in_progress },
      { value: 'all', label: t.status.all },
    ],
    [t]
  );

  const resolvers = useMemo(() => createRecordResolvers(areas, pbos), [areas, pbos]);

  const activeArea = useMemo(
    () => (areaIdFilter ? areas.find((a) => a.id === areaIdFilter) : undefined),
    [areas, areaIdFilter]
  );

  const activePbo = useMemo(
    () => (pboIdFilter ? pbos.find((p) => p.id === pboIdFilter) : undefined),
    [pbos, pboIdFilter]
  );

  const monthStart = useMemo(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  }, []);

  const todayStart = startOfToday();
  const waitStats = useMemo(() => computeAverageWaitStats(faults), [faults]);

  const resolvedFaults = useMemo(
    () =>
      faults.map((f) => ({
        fault: f,
        ...resolvers.resolveFaultLinks(f),
      })),
    [faults, resolvers]
  );

  const filtered = useMemo(() => {
    const q = toAsciiDigits(search).trim().toLowerCase();
    const normLandlineTarget = landlineFilter ? normalizePhone(landlineFilter) : '';
    const normTeamFilter = transferredTeamFilter.trim().toLowerCase();

    return resolvedFaults
      .filter(({ fault: f, area, pbo }) => {
        if (statusFilter === 'open' && f.status === 'completed') return false;
        if (statusFilter !== 'all' && statusFilter !== 'open' && f.status !== statusFilter) return false;
        if (faultTypeFilter) {
          const matchesType =
            f.faultType === faultTypeFilter || f.actualFaultType === faultTypeFilter;
          if (!matchesType) return false;
        }
        if (areaIdFilter && area?.id !== areaIdFilter && f.areaId !== areaIdFilter) return false;
        if (pboIdFilter && pbo?.id !== pboIdFilter && f.pboId !== pboIdFilter) return false;
        if (pboNumberFilter) {
          const pNum = (pbo?.number || f.pboNumber || '').trim().toLowerCase();
          if (pNum !== pboNumberFilter.trim().toLowerCase()) return false;
        }
        if (
          normLandlineTarget &&
          normalizePhone(f.phone2) !== normLandlineTarget &&
          normalizePhone(f.phone) !== normLandlineTarget &&
          !(f.extraPhones ?? []).some((ep) => normalizePhone(ep) === normLandlineTarget)
        ) {
          return false;
        }
        if (transferredOpenOnly) {
          const activeT = getActiveTransfer(f);
          if (!activeT) return false;
          if (normTeamFilter && activeT.toTeam.trim().toLowerCase() !== normTeamFilter) return false;
        } else if (normTeamFilter) {
          const hasTeam = (f.transfers ?? []).some(
            (tItem) => tItem.toTeam.trim().toLowerCase() === normTeamFilter
          );
          if (!hasTeam) return false;
        }
        if (!matchesFaultDateScope(f, dateScopeFilter, todayStart, monthStart)) return false;
        if (!q) return true;
        const transferText = (f.transfers ?? [])
          .map((tItem) => `${tItem.toTeam} ${tItem.notes ?? ''} ${tItem.resultNotes ?? ''}`)
          .join(' ');
        return toAsciiDigits(
          [
            f.customerName,
            f.address,
            f.phone,
            ...(f.extraPhones ?? []),
            f.phone2,
            f.pboNumber,
            f.faultType,
            f.actualFaultType,
            f.description,
            f.solution,
            f.completionNotes,
            typeof f.signalDbm === 'number' ? `${f.signalDbm} dbm` : '',
            f.notes,
            transferText,
            area?.code,
            pbo?.number,
          ].join(' ')
        )
          .toLowerCase()
          .includes(q);
      })
      .sort(
        (a, b) =>
          (a.fault.date || a.fault.createdAt) - (b.fault.date || b.fault.createdAt) ||
          a.fault.createdAt - b.fault.createdAt
      );
  }, [
    resolvedFaults,
    statusFilter,
    faultTypeFilter,
    areaIdFilter,
    pboIdFilter,
    pboNumberFilter,
    landlineFilter,
    transferredTeamFilter,
    transferredOpenOnly,
    dateScopeFilter,
    todayStart,
    monthStart,
    search,
  ]);

  const todayViewCount = useMemo(
    () => faults.filter((f) => matchesFaultDateScope(f, 'today', todayStart, monthStart)).length,
    [faults, todayStart, monthStart]
  );

  const hasExtraFilters = Boolean(
    statusFilter === 'open' ||
      faultTypeFilter ||
      areaIdFilter ||
      pboIdFilter ||
      pboNumberFilter ||
      landlineFilter ||
      transferredTeamFilter ||
      transferredOpenOnly ||
      dateScopeFilter === 'month'
  );

  const clearExtraFilters = () => {
    if (statusFilter === 'open') setStatusFilter('all');
    setFaultTypeFilter('');
    setAreaIdFilter('');
    setPboIdFilter('');
    setPboNumberFilter('');
    setLandlineFilter('');
    setTransferredTeamFilter('');
    setTransferredOpenOnly(false);
    if (dateScopeFilter === 'month') setDateScopeFilter('today');
  };

  if (formOpen) {
    return (
      <FaultFormPage
        initial={editing}
        prefill={prefillFault}
        onClose={() => {
          setFormOpen(false);
          setEditing(null);
          setPrefillFault(null);
        }}
        onSaved={async () => {
          setFormOpen(false);
          setEditing(null);
          setPrefillFault(null);
          await refresh();
        }}
      />
    );
  }

  return (
    <div className="animate-fade-up">
      <PageHeader
        title={tr('الأعطال والإصلاحات', 'Dérangements & réparations')}
        subtitle={tr(
          `${filtered.length} من ${faults.length} عطل · مرتبة من الأقدم للأحدث`,
          `${filtered.length} sur ${faults.length} dérangements · du plus ancien au plus récent`
        )}
        icon={Wrench}
        action={
          <button
            type="button"
            onClick={() => {
              setEditing(null);
              setPrefillFault(null);
              setFormOpen(true);
            }}
            className="btn-primary !px-3.5"
          >
            <Plus size={17} />
            <span className="text-xs">{tr('عطل', 'Dérangement')}</span>
          </button>
        }
      />

      <div className="relative mb-3">
        <Search size={16} className="absolute start-3.5 top-1/2 -translate-y-1/2 text-gray-500" />
        <input
          className="input !ps-10 !pe-10"
          placeholder={tr(
            'بحث عن عطل، هاتف، حل، جهة، dBm، أو PBO...',
            'Rechercher dérangement, tél, solution, équipe, dBm, PBO...'
          )}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {search !== '' && (
          <button
            type="button"
            onClick={() => setSearch('')}
            className="absolute end-2 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-gray-400 hover:text-gray-100 hover:bg-navy-700 active:scale-95 transition-all"
            aria-label={tr('مسح البحث', 'Effacer la recherche')}
          >
            <X size={16} />
          </button>
        )}
      </div>

      {/* Phase 2: Exact 4 status tabs in order */}
      <div className="flex gap-1.5 mb-2.5 overflow-x-auto pb-1">
        {filterStatusTabs.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            onClick={() => setStatusFilter(value)}
            className={`text-xs font-bold rounded-lg px-3 py-1.5 border whitespace-nowrap transition-colors ${
              statusFilter === value
                ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-300'
                : 'bg-navy-800 border-navy-600/60 text-gray-400'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Phase 3: Default Today View + All Dates switcher */}
      <div className="flex items-center gap-1.5 mb-3">
        <button
          type="button"
          onClick={() => setDateScopeFilter('today')}
          className={`flex-1 text-[11px] font-bold rounded-xl px-3 py-2 border inline-flex items-center justify-center gap-1.5 transition-colors ${
            dateScopeFilter === 'today'
              ? 'bg-cyan-500/15 border-cyan-500/45 text-cyan-300'
              : 'bg-navy-800/80 border-navy-600/60 text-gray-400 hover:text-gray-200'
          }`}
        >
          <Calendar size={12} />
          <span>{tr('عرض اليوم', "Aujourd'hui")}</span>
          <span className="text-[10px] opacity-80 tabular-nums">({todayViewCount})</span>
        </button>
        <button
          type="button"
          onClick={() => setDateScopeFilter('all')}
          className={`flex-1 text-[11px] font-bold rounded-xl px-3 py-2 border inline-flex items-center justify-center gap-1.5 transition-colors ${
            dateScopeFilter === 'all'
              ? 'bg-cyan-500/15 border-cyan-500/45 text-cyan-300'
              : 'bg-navy-800/80 border-navy-600/60 text-gray-400 hover:text-gray-200'
          }`}
        >
          <span>{t.common.allDates}</span>
          <span className="text-[10px] opacity-80 tabular-nums">({faults.length})</span>
        </button>
      </div>

      {hasExtraFilters && (
        <div className="flex flex-wrap items-center gap-1.5 mb-3">
          {statusFilter === 'open' && (
            <button
              type="button"
              onClick={() => setStatusFilter('all')}
              className="inline-flex items-center gap-1.5 text-[11px] font-bold bg-amber-500/15 border border-amber-500/35 text-amber-300 rounded-lg px-2.5 py-1"
            >
              <span>{tr('في الانتظار + جاري العمل', 'En attente + En cours')}</span>
              <X size={12} />
            </button>
          )}
          {landlineFilter && (
            <button
              type="button"
              onClick={() => setLandlineFilter('')}
              className="inline-flex items-center gap-1.5 text-[11px] font-bold bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 rounded-lg px-2.5 py-1"
            >
              <span dir="ltr">{tr('الخط:', 'Fixe :')} {landlineFilter}</span>
              <X size={12} />
            </button>
          )}
          {faultTypeFilter && (
            <button
              type="button"
              onClick={() => setFaultTypeFilter('')}
              className="inline-flex items-center gap-1.5 text-[11px] font-bold bg-orange-500/15 border border-orange-500/35 text-orange-300 rounded-lg px-2.5 py-1"
            >
              <span>{tr('النوع:', 'Type :')} {faultTypeFilter}</span>
              <X size={12} />
            </button>
          )}
          {(transferredTeamFilter || transferredOpenOnly) && (
            <button
              type="button"
              onClick={() => {
                setTransferredTeamFilter('');
                setTransferredOpenOnly(false);
              }}
              className="inline-flex items-center gap-1.5 text-[11px] font-bold bg-sky-500/15 border border-sky-500/35 text-sky-300 rounded-lg px-2.5 py-1"
            >
              <span>
                {transferredOpenOnly
                  ? tr(
                      `متبقية لدى ${transferredTeamFilter || 'الجهات'}`,
                      `En attente chez ${transferredTeamFilter || 'équipes'}`
                    )
                  : tr(`محوّلة إلى ${transferredTeamFilter}`, `Transférés vers ${transferredTeamFilter}`)}
              </span>
              <X size={12} />
            </button>
          )}
          {areaIdFilter && (
            <button
              type="button"
              onClick={() => setAreaIdFilter('')}
              className="inline-flex items-center gap-1.5 text-[11px] font-bold bg-sky-500/15 border border-sky-500/35 text-sky-300 rounded-lg px-2.5 py-1"
            >
              <span>{tr('الحي:', 'Zone :')} {activeArea?.code ?? tr('محدد', 'Sélectionnée')}</span>
              <X size={12} />
            </button>
          )}
          {(pboIdFilter || pboNumberFilter) && (
            <button
              type="button"
              onClick={() => {
                setPboIdFilter('');
                setPboNumberFilter('');
              }}
              className="inline-flex items-center gap-1.5 text-[11px] font-bold bg-purple-500/15 border border-purple-500/35 text-purple-300 rounded-lg px-2.5 py-1"
            >
              <span>PBO {activePbo?.number ?? pboNumberFilter ?? tr('محدد', 'Sélectionné')}</span>
              <X size={12} />
            </button>
          )}
          {dateScopeFilter === 'month' && (
            <button
              type="button"
              onClick={() => setDateScopeFilter('today')}
              className="inline-flex items-center gap-1.5 text-[11px] font-bold bg-cyan-500/15 border border-cyan-500/35 text-cyan-300 rounded-lg px-2.5 py-1"
            >
              <span>{tr('أعطال هذا الشهر', 'Ce mois-ci')}</span>
              <X size={12} />
            </button>
          )}
          <button
            type="button"
            onClick={clearExtraFilters}
            className="text-[11px] text-gray-400 hover:text-gray-200 px-2 py-1"
          >
            {tr('مسح الفلاتر', 'Effacer les filtres')}
          </button>
        </div>
      )}

      {loading ? (
        <LoadingState />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<Wrench size={26} />}
          title={
            search || statusFilter !== 'all' || hasExtraFilters
              ? tr('لا توجد نتائج', 'Aucun résultat')
              : dateScopeFilter === 'today'
                ? tr('لا توجد أعطال لليوم أو معلّقة', "Aucun dérangement aujourd'hui ou en attente")
                : tr('لا توجد أعطال مسجلة', 'Aucun dérangement enregistré')
          }
          subtitle={
            search || statusFilter !== 'all' || hasExtraFilters
              ? tr('جرّب تعديل البحث أو الفلتر أو عرض كل التواريخ', 'Modifiez la recherche, le filtre ou affichez toutes les dates')
              : dateScopeFilter === 'today' && faults.length > 0
                ? tr('اضغط "كل التواريخ" لعرض السجلات المكتملة السابقة', 'Touchez « Toutes les dates » pour voir les archives')
                : tr('اضغط زر "عطل" لتسجيل أول عطل مباشرة', 'Appuyez sur « Dérangement » pour enregistrer le premier')
          }
        />
      ) : (
        <div className="space-y-2.5">
          {filtered.map(({ fault: f, area, pbo }) => (
            <FaultCard
              key={f.id}
              fault={f}
              area={area}
              pbo={pbo}
              todayStart={todayStart}
              avgWaitMs={waitStats.avgWaitMs}
              onOpenDetail={() => {
                setSelectedLine(null);
                setSelectedFault(f);
              }}
              onOpenLine={() => {
                setSelectedFault(null);
                setSelectedLine({
                  landline: f.phone2,
                  mobile: f.phone,
                  ownerName: f.customerName,
                });
              }}
              onOpenArea={onOpenArea}
              onOpenPbo={onOpenPbo}
              onOpenPboLocation={({ pbo: targetPbo, area: targetArea, fallbackPboNumber }) =>
                setPboLocationTarget({
                  pboId: targetPbo?.id ?? null,
                  area: targetArea,
                  fallbackPboNumber,
                })
              }
              onFilterType={(type) => setFaultTypeFilter((cur) => (cur === type ? '' : type))}
              onFilterStatus={(st) => setStatusFilter((cur) => (cur === st ? 'all' : st))}
              onFilterTeam={(team) =>
                setTransferredTeamFilter((cur) => (cur === team ? '' : team))
              }
              onOpenPhotos={() => setPhotoFault(f)}
              onComplete={() => setCompletingFault(f)}
              onTransfer={() => setTransferringFault(f)}
              onReturnTransfer={() => setReturningFault(f)}
              onEdit={() => {
                setEditing(f);
                setPrefillFault(null);
                setFormOpen(true);
              }}
              onDelete={() => setDeleting(f)}
            />
          ))}
        </div>
      )}

      {selectedFault && (
        <FaultDetailView
          fault={selectedFault}
          onClose={() => setSelectedFault(null)}
          onEdit={(f) => {
            setSelectedFault(null);
            setEditing(f);
            setPrefillFault(null);
            setFormOpen(true);
          }}
          onCreateFaultForLine={(prefill) => {
            setSelectedFault(null);
            setEditing(null);
            setPrefillFault(prefill);
            setFormOpen(true);
          }}
          onOpenLine={(target) => {
            setSelectedFault(null);
            setSelectedLine(target);
          }}
          onOpenArea={onOpenArea}
          onOpenPbo={onOpenPbo}
          onOpenFaultsByType={(typeVal) => {
            setSelectedFault(null);
            setDateScopeFilter('all');
            setFaultTypeFilter(typeVal);
          }}
          onOpenFaultsByStatus={(s) => {
            setSelectedFault(null);
            setDateScopeFilter('all');
            setStatusFilter(s);
          }}
          onOpenFault={(f) => setSelectedFault(f)}
          onOpenScanSheet={onOpenScanSheet}
          onOpenMap={onOpenMap}
        />
      )}

      {selectedLine && (
        <LineHistoryView
          target={selectedLine}
          onClose={() => setSelectedLine(null)}
          onOpenArea={onOpenArea}
          onOpenPbo={onOpenPbo}
          onOpenLine={(nextTarget) => setSelectedLine(nextTarget)}
          onOpenFault={(f) => {
            setSelectedLine(null);
            setSelectedFault(f);
          }}
          onCreateFaultForLine={(prefill) => {
            setSelectedLine(null);
            setEditing(null);
            setPrefillFault(prefill);
            setFormOpen(true);
          }}
        />
      )}

      <CompleteFaultModal
        fault={completingFault}
        onClose={() => setCompletingFault(null)}
        onCompleted={async () => {
          setCompletingFault(null);
          await refresh();
        }}
      />

      <TransferFaultModal
        fault={transferringFault}
        onClose={() => setTransferringFault(null)}
        onTransferred={async () => {
          setTransferringFault(null);
          await refresh();
        }}
      />

      <ReturnTransferModal
        fault={returningFault}
        onClose={() => setReturningFault(null)}
        onReturned={async () => {
          setReturningFault(null);
          await refresh();
        }}
      />

      <PboLocationModal
        open={Boolean(pboLocationTarget)}
        pbo={
          pboLocationTarget?.pboId
            ? pbos.find((item) => item.id === pboLocationTarget.pboId) ?? null
            : null
        }
        area={pboLocationTarget?.area ?? null}
        fallbackPboNumber={pboLocationTarget?.fallbackPboNumber}
        onClose={() => setPboLocationTarget(null)}
        onSaved={refresh}
        onShowOnMap={onOpenMap ? (targetPbo) => onOpenMap(targetPbo.id) : undefined}
      />

      <PhotoViewer
        open={Boolean(photoFault && photoFault.photos.length > 0)}
        photos={photoFault?.photos ?? EMPTY_PHOTOS}
        title={photoFault ? tr(`صور عطل ${photoFault.customerName}`, `Photos · ${photoFault.customerName}`) : undefined}
        onClose={() => setPhotoFault(null)}
      />

      <ConfirmDialog
        open={!!deleting}
        title={tr('حذف العطل', 'Supprimer le dérangement')}
        message={tr(
          `هل أنت متأكد من حذف عطل "${deleting?.customerName}"؟`,
          `Voulez-vous vraiment supprimer le dérangement « ${deleting?.customerName} » ?`
        )}
        onConfirm={async () => {
          if (deleting) await deleteFault(deleting.id);
          setDeleting(null);
          await refresh();
        }}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}
