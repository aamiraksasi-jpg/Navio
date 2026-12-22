import { useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  Camera,
  CheckCircle2,
  ChevronLeft,
  Clock,
  Hash,
  History,
  MapPin,
  Pause,
  Pencil,
  Phone,
  Play,
  Plus,
  RotateCcw,
  Send,
  StickyNote,
  Timer,
  UserCircle,
  Wrench,
} from 'lucide-react';
import { useData } from '../context/DataContext';
import { useLanguage } from '../context/LanguageContext';
import { usePhotoUrls } from '../hooks/usePhotoUrls';
import { formatShortDateLocalized, type AppLang } from '../lib/i18n';
import {
  completeVisitWork,
  pauseFaultWork,
  pauseVisitWork,
  startFaultWork,
  startVisitWork,
} from '../lib/repo';
import {
  buildLineProfiles,
  createRecordResolvers,
  findFaultsByLandline,
  findLinkedCustomersForFault,
  normalizePhone,
} from '../lib/smartSearch';
import {
  formatDateTime,
  formatDurationCompact,
  formatDurationDetailed,
  getActiveSession,
  getActiveTransfer,
  getFaultLifespanMs,
  getTimeFromTransferToCloseMs,
  getTimeToFirstTransferMs,
  getTransferDurationMs,
  getWorkDurationMs,
} from '../lib/timeTracking';
import type { Customer, Fault, FaultStatus, Photo, Visit } from '../lib/types';
import { CallButton } from './CallButton';
import {
  CompleteFaultModal,
  ReturnTransferModal,
  TransferFaultModal,
} from './FaultActionModals';
import { FormShell } from './FormShell';
import { useLiveNow } from './LiveTimerText';
import {
  computeAverageWaitStats,
  formatSignalDbm,
  getSignalSummary,
  getWaitDateColorStyle,
} from '../lib/signalAndWait';
import { PhotoViewer } from './PhotoViewer';
import { PboLocationModal, TablerSatelliteIcon } from './PboLocationModal';
import { hasPboLocation } from '../lib/pboLocation';
import { SignalBadge } from './SignalBadge';
import { FaultStatusBadge, VisitStatusBadge } from './StatusBadge';

const EMPTY_PHOTOS: Photo[] = [];

export interface LineTarget {
  landline?: string;
  mobile?: string;
  ownerName?: string;
  legacyCustomer?: Customer | null;
}

function formatDate(ts: number, lang: AppLang): string {
  return formatShortDateLocalized(ts, lang);
}

export function LineHistoryView({
  target,
  onClose,
  onOpenArea,
  onOpenPbo,
  onOpenFault,
  onOpenLine,
  onCreateFaultForLine,
}: {
  target: LineTarget;
  onClose: () => void;
  onOpenArea?: (areaId: string) => void;
  onOpenPbo?: (pboId: string) => void;
  onOpenFault?: (fault: Fault) => void;
  onOpenLine?: (nextTarget: LineTarget) => void;
  onCreateFaultForLine?: (prefill: Partial<Fault>) => void;
}) {
  const { areas, pbos, faults, customers } = useData();
  const { lang, t, tr } = useLanguage();
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);

  const landlineNorm = normalizePhone(target.landline);
  const mobileNorm = normalizePhone(target.mobile);

  const lineFaults = useMemo(() => {
    if (landlineNorm) return findFaultsByLandline(landlineNorm, faults);
    if (mobileNorm) {
      return faults
        .filter(
          (f) =>
            normalizePhone(f.phone) === mobileNorm ||
            normalizePhone(f.phone2) === mobileNorm ||
            (f.extraPhones ?? []).some((ep) => normalizePhone(ep) === mobileNorm)
        )
        .sort((a, b) => b.date - a.date);
    }
    if (target.legacyCustomer) {
      const c = target.legacyCustomer;
      return faults
        .filter((f) => f.customerId === c.id)
        .sort((a, b) => b.date - a.date);
    }
    return [];
  }, [landlineNorm, mobileNorm, target.legacyCustomer, faults]);

  const legacyCustomer = useMemo(() => {
    if (target.legacyCustomer) return target.legacyCustomer;
    return (
      customers.find((c) => {
        if (landlineNorm && (normalizePhone(c.phone2) === landlineNorm || normalizePhone(c.phone) === landlineNorm)) {
          return true;
        }
        if (mobileNorm && (normalizePhone(c.phone) === mobileNorm || normalizePhone(c.phone2) === mobileNorm)) {
          return true;
        }
        return false;
      }) ?? null
    );
  }, [target.legacyCustomer, customers, landlineNorm, mobileNorm]);

  const legacyPhotos = legacyCustomer?.photos ?? EMPTY_PHOTOS;
  const legacyPhotoUrls = usePhotoUrls(legacyPhotos);

  const resolvers = useMemo(() => createRecordResolvers(areas, pbos), [areas, pbos]);

  const latestFault = lineFaults[0];
  const resolvedLinks = useMemo(() => {
    if (latestFault) return resolvers.resolveFaultLinks(latestFault);
    if (legacyCustomer) return resolvers.resolveCustomerLinks(legacyCustomer);
    return { area: undefined, pbo: undefined };
  }, [latestFault, legacyCustomer, resolvers]);

  const fallbackOwnerName = tr('صاحب الخط', 'Abonné');
  const displayName =
    latestFault?.customerName || target.ownerName || legacyCustomer?.name || fallbackOwnerName;
  const displayLandline =
    latestFault?.phone2 || target.landline || legacyCustomer?.phone2 || '';
  const displayMobiles = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    const push = (raw?: string) => {
      const trimmed = raw?.trim() ?? '';
      const norm = normalizePhone(trimmed);
      if (!trimmed || !norm || seen.has(norm)) return;
      seen.add(norm);
      out.push(trimmed);
    };
    for (const f of lineFaults) {
      push(f.phone);
      for (const ep of f.extraPhones ?? []) push(ep);
    }
    push(target.mobile);
    push(legacyCustomer?.phone);
    return out;
  }, [lineFaults, target.mobile, legacyCustomer]);
  const displayMobile = displayMobiles[0] ?? '';
  const displayAddress =
    latestFault?.address || legacyCustomer?.address || legacyCustomer?.neighborhood || '';

  const hasAnyActiveTimer = useMemo(
    () => lineFaults.some((f) => Boolean(getActiveSession(f.workSessions))),
    [lineFaults]
  );
  const now = useLiveNow(hasAnyActiveTimer, 1000);

  const totalWorkMs = useMemo(() => {
    let total = 0;
    let hasTimed = false;
    for (const f of lineFaults) {
      const ms = getWorkDurationMs(f, now);
      if (ms !== null && ms > 0) {
        total += ms;
        hasTimed = true;
      }
    }
    return hasTimed ? total : null;
  }, [lineFaults, now]);

  const completedCount = useMemo(
    () => lineFaults.filter((f) => f.status === 'completed').length,
    [lineFaults]
  );

  // Disambiguate other lines sharing the exact same owner name
  const sameNameOtherLines = useMemo(() => {
    const nameKey = displayName.trim().toLowerCase();
    if (!nameKey || nameKey === 'صاحب الخط' || nameKey === 'abonné') return [];
    const profiles = buildLineProfiles(faults, customers, areas, pbos);
    return profiles.filter((p) => {
      if (p.ownerName.trim().toLowerCase() !== nameKey) return false;
      const pLandline = normalizePhone(p.landline);
      if (landlineNorm && pLandline === landlineNorm) return false;
      if (!landlineNorm && mobileNorm && normalizePhone(p.mobile) === mobileNorm) return false;
      return Boolean(pLandline || normalizePhone(p.mobile));
    });
  }, [displayName, faults, customers, areas, pbos, landlineNorm, mobileNorm]);

  const handleCreateFault = () => {
    if (!onCreateFaultForLine) return;
    onClose();
    onCreateFaultForLine({
      customerName: displayName === fallbackOwnerName ? '' : displayName,
      phone2: displayLandline,
      phone: displayMobile,
      extraPhones: displayMobiles.length > 1 ? displayMobiles.slice(1) : undefined,
      areaId: resolvedLinks.area?.id ?? latestFault?.areaId,
      pboId: resolvedLinks.pbo?.id ?? latestFault?.pboId ?? legacyCustomer?.pboId,
      pboNumber: resolvedLinks.pbo?.number ?? latestFault?.pboNumber ?? legacyCustomer?.pboNumber ?? '',
      address: displayAddress,
    });
  };

  return (
    <>
      <FormShell
        title={tr('سجل الخط والأعطال', 'Historique de la ligne')}
        onClose={onClose}
        actions={
          <>
            {onCreateFaultForLine && (
              <button
                type="button"
                onClick={handleCreateFault}
                className="btn-primary flex-1"
              >
                <Plus size={15} />
                {tr('تسجيل عطل لهذا الخط', 'Signaler sur cette ligne')}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className={onCreateFaultForLine ? 'btn-ghost flex-1' : 'btn-primary flex-1'}
            >
              {t.common.close}
            </button>
          </>
        }
      >
        <div className="card p-4 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-cyan-500/15 text-cyan-400 flex items-center justify-center shrink-0">
                <UserCircle size={22} />
              </div>
              <div className="min-w-0">
                <h2 className="text-base font-bold text-gray-100 truncate">{displayName}</h2>
                <p className="text-[11px] text-gray-500">
                  {lineFaults.length > 0
                    ? tr(
                        `${lineFaults.length} عطل مسجل · ${completedCount} مكتمل`,
                        `${lineFaults.length} dérangement(s) · ${completedCount} rétabli(s)`
                      )
                    : tr('سجل خط محفوظ', 'Fiche ligne enregistrée')}
                </p>
              </div>
            </div>
            {totalWorkMs !== null && (
              <span className="inline-flex items-center gap-1 text-[11px] font-bold bg-cyan-500/10 border border-cyan-500/25 text-cyan-300 rounded-lg px-2 py-1 shrink-0">
                <Clock size={12} />
                {formatDurationCompact(totalWorkMs, false, lang)}
              </span>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="bg-navy-900/60 border border-navy-600/50 rounded-xl p-2.5">
              <p className="text-[10px] text-gray-500 mb-1">{tr('الحي', 'Zone')}</p>
              {resolvedLinks.area && onOpenArea ? (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenArea(resolvedLinks.area!.id);
                  }}
                  className="inline-flex items-center gap-1 text-sm font-bold text-cyan-300 hover:text-cyan-200 active:scale-[0.98] transition-all"
                >
                  <MapPin size={13} />
                  <span dir="ltr">{resolvedLinks.area.code}</span>
                  <ChevronLeft size={13} className="ltr:rotate-180" />
                </button>
              ) : (
                <p className="text-sm font-semibold text-gray-200">
                  {resolvedLinks.area?.code || legacyCustomer?.neighborhood || t.common.unknown}
                </p>
              )}
            </div>

            <div className="bg-navy-900/60 border border-navy-600/50 rounded-xl p-2.5">
              <p className="text-[10px] text-gray-500 mb-1">{tr('صندوق PBO', 'Boîte PBO')}</p>
              {resolvedLinks.pbo && onOpenPbo ? (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenPbo(resolvedLinks.pbo!.id);
                  }}
                  className="inline-flex items-center gap-1 text-sm font-bold text-cyan-300 hover:text-cyan-200 active:scale-[0.98] transition-all"
                >
                  <Hash size={13} />
                  <span>PBO {resolvedLinks.pbo.number}</span>
                  <ChevronLeft size={13} className="ltr:rotate-180" />
                </button>
              ) : (
                <p className="text-sm font-semibold text-cyan-300">
                  {resolvedLinks.pbo?.number || latestFault?.pboNumber || legacyCustomer?.pboNumber
                    ? `PBO ${resolvedLinks.pbo?.number || latestFault?.pboNumber || legacyCustomer?.pboNumber}`
                    : t.common.unknown}
                </p>
              )}
            </div>
          </div>

          {(displayLandline || displayMobiles.length > 0) && (
            <div className="space-y-2">
              {displayLandline && (
                <div className="flex items-center justify-between gap-2 bg-emerald-500/[0.07] border border-emerald-500/20 rounded-xl px-3 py-2">
                  <div>
                    <p className="text-[10px] text-gray-500">
                      {tr('الهاتف الثابت (المعرّف الأساسي)', 'Téléphone fixe (Identifiant principal)')}
                    </p>
                    <p dir="ltr" className="text-sm font-bold text-emerald-400 tabular-nums rtl:text-right ltr:text-left">
                      {displayLandline}
                    </p>
                  </div>
                  <CallButton number={displayLandline} label={displayName} size="md" />
                </div>
              )}
              {displayMobiles.map((mobile, idx) => (
                <div
                  key={`${mobile}-${idx}`}
                  className="flex items-center justify-between gap-2 bg-sky-500/[0.07] border border-sky-500/20 rounded-xl px-3 py-2"
                >
                  <div>
                    <p className="text-[10px] text-gray-500">
                      {idx === 0
                        ? t.common.mobile
                        : tr(`هاتف محمول إضافي (${idx + 1})`, `Mobile supplémentaire (${idx + 1})`)}
                    </p>
                    <p dir="ltr" className="text-sm font-bold text-sky-300 tabular-nums rtl:text-right ltr:text-left">
                      {mobile}
                    </p>
                  </div>
                  <CallButton number={mobile} label={displayName} size="md" />
                </div>
              ))}
            </div>
          )}

          {displayAddress && (
            <div>
              <p className="text-[11px] text-gray-500">{tr('العنوان / الموقع', 'Adresse / Localisation')}</p>
              <p className="text-sm text-gray-200">{displayAddress}</p>
            </div>
          )}

          {legacyCustomer?.notes && (
            <div>
              <p className="text-[11px] text-gray-500 flex items-center gap-1">
                <StickyNote size={11} />
                {tr('ملاحظات محفوظة للخط', 'Notes enregistrées sur la ligne')}
              </p>
              <p className="text-sm text-gray-200 whitespace-pre-wrap mt-0.5">{legacyCustomer.notes}</p>
            </div>
          )}
        </div>

        {sameNameOtherLines.length > 0 && onOpenLine && (
          <div className="card p-4 border-amber-500/30 bg-amber-500/[0.04]">
            <p className="text-xs font-bold text-amber-300 mb-2">
              {tr(
                `تنبيه: توجد خطوط أخرى بالاسم نفسه (${sameNameOtherLines.length})`,
                `Attention : ${sameNameOtherLines.length} autre(s) ligne(s) portent le même nom`
              )}
            </p>
            <div className="space-y-1.5">
              {sameNameOtherLines.map((other) => (
                <button
                  key={other.key}
                  type="button"
                  onClick={() =>
                    onOpenLine({
                      landline: other.landline,
                      mobile: other.mobile,
                      ownerName: other.ownerName,
                      legacyCustomer: other.legacyCustomer,
                    })
                  }
                  className="w-full text-start bg-navy-900/60 border border-navy-600/50 hover:border-cyan-500/40 rounded-xl px-3 py-2 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p dir="ltr" className="text-xs font-bold text-emerald-400 rtl:text-right ltr:text-left tabular-nums">
                      {other.landline || other.mobile}
                    </p>
                    <p className="text-[10px] text-gray-400 truncate">
                      {[
                        other.areaCode,
                        other.pboNumber ? `PBO ${other.pboNumber}` : '',
                        tr(`${other.faultCount} أعطال`, `${other.faultCount} dérangement(s)`),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                  <ChevronLeft size={15} className="text-gray-500 shrink-0 ltr:rotate-180" />
                </button>
              ))}
            </div>
          </div>
        )}

        {legacyPhotos.length > 0 && (
          <div className="card p-4">
            <p className="text-xs font-bold text-cyan-400 mb-2.5 flex items-center gap-1.5">
              <Camera size={14} />
              {tr(`صور محفوظة للخط (${legacyPhotos.length})`, `Photos enregistrées (${legacyPhotos.length})`)}
            </p>
            <div className="grid grid-cols-3 gap-2">
              {legacyPhotoUrls.map((url, i) => (
                <button
                  key={legacyPhotos[i]?.id ?? i}
                  type="button"
                  onClick={() => setViewerIndex(i)}
                  className="aspect-square rounded-xl overflow-hidden border border-navy-600 hover:border-cyan-400 active:scale-95 transition-all"
                  aria-label={tr(`عرض الصورة ${i + 1}`, `Afficher photo ${i + 1}`)}
                >
                  <img src={url} alt={tr(`صورة الخط ${i + 1}`, `Photo ligne ${i + 1}`)} className="w-full h-full object-cover" />
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="card p-4">
          <p className="text-xs font-bold text-orange-400 mb-2.5 flex items-center gap-1.5">
            <History size={14} />
            {tr(`تاريخ الأعطال على هذا الخط (${lineFaults.length})`, `Historique des dérangements (${lineFaults.length})`)}
          </p>
          {lineFaults.length === 0 ? (
            <p className="text-xs text-gray-500 py-1">
              {tr('لا توجد أعطال مسجلة لهذا الخط بعد', 'Aucun dérangement enregistré pour cette ligne')}
            </p>
          ) : (
            <div className="space-y-2">
              {lineFaults.map((f) => {
                const workMs = getWorkDurationMs(f, now);
                const lifespanMs = getFaultLifespanMs(f, now);
                const activeTransfer = getActiveTransfer(f);
                const durText = workMs !== null ? formatDurationCompact(workMs, false, lang) : '';
                const lifeText = lifespanMs !== null ? formatDurationCompact(lifespanMs, false, lang) : '';
                const inner = (
                  <>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs font-bold text-gray-100 truncate">
                          {f.actualFaultType || f.faultType || tr('عطل', 'Dérangement')}
                        </span>
                        <span className="text-[10px] text-gray-500 tabular-nums shrink-0">{formatDate(f.date, lang)}</span>
                        <SignalBadge fault={f} compact />
                      </div>
                      {(f.solution || f.completionNotes || f.description) && (
                        <p className="text-[11px] text-gray-400 truncate mt-0.5">
                          {f.solution
                            ? tr(`الحل: ${f.solution}`, `Solution : ${f.solution}`)
                            : f.completionNotes || f.description}
                        </p>
                      )}
                      <div className="flex flex-wrap items-center gap-2 mt-1">
                        {durText && (
                          <span className="text-[10px] text-cyan-300 inline-flex items-center gap-1">
                            <Clock size={10} />
                            {tr(`عمل: ${durText}`, `Travail : ${durText}`)}
                          </span>
                        )}
                        {lifeText && (
                          <span className="text-[10px] text-amber-300 inline-flex items-center gap-1">
                            <Timer size={10} />
                            {tr(`عمر: ${lifeText}`, `Âge : ${lifeText}`)}
                          </span>
                        )}
                        {activeTransfer && (
                          <span className="text-[10px] font-bold text-sky-300 bg-sky-500/10 border border-sky-500/25 rounded px-1.5 py-0.5">
                            {t.status.transferredTo} {activeTransfer.toTeam}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <FaultStatusBadge status={f.status} />
                      {onOpenFault && <ChevronLeft size={15} className="text-gray-500 ltr:rotate-180" />}
                    </div>
                  </>
                );
                return onOpenFault ? (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => onOpenFault(f)}
                    className="w-full text-start bg-navy-900/60 border border-navy-600/50 hover:border-cyan-500/40 rounded-xl px-3 py-2.5 flex items-center justify-between gap-2 active:scale-[0.99] transition-all"
                  >
                    {inner}
                  </button>
                ) : (
                  <div
                    key={f.id}
                    className="bg-navy-900/60 border border-navy-600/50 rounded-xl px-3 py-2.5 flex items-center justify-between gap-2"
                  >
                    {inner}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </FormShell>

      <PhotoViewer
        open={viewerIndex !== null}
        photos={legacyPhotos}
        initialIndex={viewerIndex ?? 0}
        title={tr(`صور ${displayName}`, `Photos — ${displayName}`)}
        onClose={() => setViewerIndex(null)}
      />
    </>
  );
}

export function FaultDetailView({
  fault,
  onClose,
  onEdit,
  onCreateFaultForLine,
  onOpenLine,
  onOpenArea,
  onOpenPbo,
  onOpenFaultsByType,
  onOpenFaultsByStatus,
  onOpenFault,
  onOpenScanSheet,
  onOpenMap,
}: {
  fault: Fault;
  onClose: () => void;
  onEdit?: (fault: Fault) => void;
  onCreateFaultForLine?: (prefill: Partial<Fault>) => void;
  onOpenLine?: (target: LineTarget) => void;
  onOpenArea?: (areaId: string) => void;
  onOpenPbo?: (pboId: string) => void;
  onOpenFaultsByType?: (faultType: string) => void;
  onOpenFaultsByStatus?: (status: FaultStatus) => void;
  onOpenFault?: (fault: Fault) => void;
  onOpenScanSheet?: (sheetId: string) => void;
  onOpenMap?: (pboId: string) => void;
}) {
  const { areas, pbos, customers, faults, scanSheets, refresh } = useData();
  const { lang, t, tr } = useLanguage();
  const liveFault = useMemo(() => faults.find((f) => f.id === fault.id) ?? fault, [faults, fault]);
  const linkedScanSheet = useMemo(
    () => (liveFault.scanSheetId ? scanSheets.find((s) => s.id === liveFault.scanSheetId) : undefined),
    [liveFault.scanSheetId, scanSheets]
  );

  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [completingFault, setCompletingFault] = useState<Fault | null>(null);
  const [transferringFault, setTransferringFault] = useState<Fault | null>(null);
  const [returningFault, setReturningFault] = useState<Fault | null>(null);
  const [pboLocationOpen, setPboLocationOpen] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);

  const photoUrls = usePhotoUrls(liveFault.photos);

  const activeSession = getActiveSession(liveFault.workSessions);
  const activeTransfer = getActiveTransfer(liveFault);
  const now = useLiveNow(
    liveFault.status !== 'completed' || Boolean(activeSession),
    activeSession ? 1000 : 30000
  );

  const workMs = getWorkDurationMs(liveFault, now);
  const lifespanMs = getFaultLifespanMs(liveFault, now);
  const timeToFirstTransferMs = getTimeToFirstTransferMs(liveFault);
  const timeFromTransferToCloseMs = getTimeFromTransferToCloseMs(liveFault);
  const sessionsCount = liveFault.workSessions?.length ?? 0;
  const waitStats = useMemo(() => computeAverageWaitStats(faults, now), [faults, now]);
  const waitDateStyle = getWaitDateColorStyle(liveFault, waitStats.avgWaitMs, now);
  const signalSummary = useMemo(() => getSignalSummary(liveFault), [liveFault]);

  const { area, pbo } = useMemo(
    () => createRecordResolvers(areas, pbos).resolveFaultLinks(liveFault),
    [areas, pbos, liveFault]
  );

  const linkedLegacy = useMemo(
    () => findLinkedCustomersForFault(liveFault, customers),
    [liveFault, customers]
  );

  const faultMobiles = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of [liveFault.phone, ...(liveFault.extraPhones ?? [])]) {
      const trimmed = raw?.trim() ?? '';
      const norm = normalizePhone(trimmed);
      if (!trimmed || !norm || seen.has(norm)) continue;
      seen.add(norm);
      out.push(trimmed);
    }
    return out;
  }, [liveFault.phone, liveFault.extraPhones]);

  const relatedPhoneFaults = useMemo(() => {
    const targetNums = new Set(
      [liveFault.phone2, liveFault.phone, ...(liveFault.extraPhones ?? [])]
        .map((p) => normalizePhone(p))
        .filter(Boolean)
    );
    if (targetNums.size === 0) return [];
    return faults
      .filter((other) => {
        if (other.id === liveFault.id) return false;
        const otherNums = [other.phone2, other.phone, ...(other.extraPhones ?? [])]
          .map((p) => normalizePhone(p))
          .filter(Boolean);
        return otherNums.some((n) => targetNums.has(n));
      })
      .sort((a, b) => b.date - a.date);
  }, [liveFault, faults]);

  const openLineHistory = () => {
    if (!onOpenLine) return;
    onOpenLine({
      landline: liveFault.phone2,
      mobile: liveFault.phone,
      ownerName: liveFault.customerName,
      legacyCustomer: linkedLegacy[0] ?? null,
    });
  };

  const canOpenLine = Boolean(
    onOpenLine && (liveFault.phone2 || liveFault.phone || linkedLegacy.length > 0)
  );

  const handleStartOrResume = async () => {
    setActionBusy(true);
    try {
      await startFaultWork(liveFault.id);
      await refresh();
    } finally {
      setActionBusy(false);
    }
  };

  const handlePause = async () => {
    setActionBusy(true);
    try {
      await pauseFaultWork(liveFault.id, 'pending');
      await refresh();
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <>
      <FormShell
        title={tr('تفاصيل العطل', 'Détails du dérangement')}
        onClose={onClose}
        actions={
          <>
            {onEdit && (
              <button
                type="button"
                onClick={() => onEdit(liveFault)}
                className="btn-primary flex-1"
              >
                <Pencil size={15} />
                {t.common.edit}
              </button>
            )}
            {onCreateFaultForLine && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onCreateFaultForLine({
                    customerName: liveFault.customerName,
                    phone2: liveFault.phone2,
                    phone: liveFault.phone,
                    extraPhones: liveFault.extraPhones,
                    areaId: area?.id ?? liveFault.areaId,
                    pboId: pbo?.id ?? liveFault.pboId,
                    pboNumber: pbo?.number ?? liveFault.pboNumber,
                    address: liveFault.address,
                  });
                }}
                className="btn-ghost flex-1 text-cyan-300 border-cyan-500/30"
              >
                <Plus size={15} />
                {tr('عطل جديد للخط', 'Nouveau sur ligne')}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className={onEdit || onCreateFaultForLine ? 'btn-ghost flex-1' : 'btn-primary flex-1'}
            >
              {t.common.close}
            </button>
          </>
        }
      >
        <div className="card p-4 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              {canOpenLine ? (
                <button
                  type="button"
                  onClick={openLineHistory}
                  className="text-start group inline-flex items-center gap-1.5 max-w-full hover:text-cyan-300 transition-colors"
                >
                  <span className="text-base font-bold text-gray-100 group-hover:text-cyan-300 truncate">
                    {liveFault.customerName || tr('بدون اسم', 'Sans nom')}
                  </span>
                  <ChevronLeft size={15} className="text-cyan-400 shrink-0 ltr:rotate-180" />
                </button>
              ) : (
                <h2 className="text-base font-bold text-gray-100 truncate">
                  {liveFault.customerName || tr('بدون اسم', 'Sans nom')}
                </h2>
              )}
              <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                {waitDateStyle ? (
                  <span
                    className="text-[11px] font-bold tabular-nums rounded-md px-1.5 py-0.5 border"
                    style={{
                      color: waitDateStyle.textColor,
                      backgroundColor: waitDateStyle.bgColor,
                      borderColor: waitDateStyle.borderColor,
                    }}
                  >
                    {formatDateTime(liveFault.date || liveFault.createdAt, lang)}
                  </span>
                ) : (
                  <p className="text-[11px] text-gray-400 tabular-nums">
                    {formatDateTime(liveFault.date || liveFault.createdAt, lang)}
                  </p>
                )}
                {activeTransfer && (
                  <span className="text-[10px] font-bold text-sky-300 bg-sky-500/15 border border-sky-500/35 rounded-md px-2 py-0.5 inline-flex items-center gap-1">
                    <Send size={10} />
                    {t.status.transferredTo} {activeTransfer.toTeam}
                  </span>
                )}
                {linkedScanSheet && (
                  onOpenScanSheet ? (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenScanSheet(linkedScanSheet.id);
                      }}
                      className="text-[10px] font-bold text-cyan-300 bg-cyan-500/10 border border-cyan-500/30 hover:bg-cyan-500/20 rounded-md px-2 py-0.5 inline-flex items-center gap-1 transition-colors"
                    >
                      {tr(`من NAVIO SCAN: ${linkedScanSheet.title}`, `Depuis NAVIO SCAN : ${linkedScanSheet.title}`)}
                      <ChevronLeft size={11} className="ltr:rotate-180" />
                    </button>
                  ) : (
                    <span className="text-[10px] font-bold text-cyan-300 bg-cyan-500/10 border border-cyan-500/30 rounded-md px-2 py-0.5">
                      {tr(`من NAVIO SCAN: ${linkedScanSheet.title}`, `Depuis NAVIO SCAN : ${linkedScanSheet.title}`)}
                    </span>
                  )
                )}
              </div>
            </div>

            {onOpenFaultsByStatus ? (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenFaultsByStatus(liveFault.status);
                }}
                className="shrink-0 hover:brightness-110 active:scale-95 transition-all rounded-lg"
                title={tr('عرض الأعطال بهذه الحالة', 'Voir les dérangements avec ce statut')}
              >
                <FaultStatusBadge status={liveFault.status} />
              </button>
            ) : (
              <FaultStatusBadge status={liveFault.status} />
            )}
          </div>

          {/* Dual Time Tracking Cards */}
          <div className="grid grid-cols-2 gap-2">
            <div
              className={`rounded-xl p-3 border ${
                activeSession
                  ? 'bg-cyan-500/10 border-cyan-500/40'
                  : 'bg-navy-900/60 border-navy-600/50'
              }`}
            >
              <p className="text-[10px] text-gray-400 flex items-center gap-1">
                <Clock size={11} className="text-cyan-400" />
                {tr('وقت العمل الفعلي', 'Temps de travail effectif')}
              </p>
              <p className="text-sm font-extrabold text-cyan-300 mt-1 tabular-nums">
                {workMs !== null
                  ? formatDurationCompact(workMs, Boolean(activeSession), lang)
                  : tr('لم يُبدأ بعد', 'Non démarré')}
              </p>
              <p className="text-[10px] text-gray-500 mt-0.5">
                {activeSession
                  ? tr('المؤقت يعمل الآن', 'Chrono en cours')
                  : sessionsCount > 1
                    ? tr(`${sessionsCount} جلسات عمل`, `${sessionsCount} sessions`)
                    : workMs !== null
                      ? tr('وقت الإصلاح الفعلي', 'Durée effective')
                      : tr('يبدأ بالضغط على بدء العمل', 'Démarre avec Démarrer')}
              </p>
            </div>

            <div className="bg-navy-900/60 border border-navy-600/50 rounded-xl p-3">
              <p className="text-[10px] text-gray-400 flex items-center gap-1">
                <Timer size={11} className="text-amber-400" />
                {tr('عمر العطل', 'Âge du dérangement')}
              </p>
              <p className="text-sm font-extrabold text-amber-300 mt-1 tabular-nums">
                {lifespanMs !== null ? formatDurationCompact(lifespanMs, false, lang) : '—'}
              </p>
              <p className="text-[10px] text-gray-500 mt-0.5">
                {liveFault.status === 'completed'
                  ? liveFault.completedAt
                    ? tr('من التسجيل حتى الإغلاق', 'Du signalement au rétablissement')
                    : tr('سجل قديم بدون وقت إغلاق', 'Ancienne fiche sans horodatage')
                  : tr('من التسجيل حتى الآن', "Du signalement jusqu'ici")}
              </p>
            </div>
          </div>

          {/* Field Work & Transfer Actions */}
          {liveFault.status !== 'completed' ? (
            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-2">
                {activeSession ? (
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={handlePause}
                    className="rounded-xl py-2.5 px-3 text-xs font-extrabold flex items-center justify-center gap-1.5 bg-amber-500/15 border border-amber-500/40 text-amber-300 hover:bg-amber-500/25 active:scale-[0.98] transition-all"
                  >
                    <Pause size={14} />
                    {tr('إيقاف مؤقت', 'Pause')}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={handleStartOrResume}
                    className="rounded-xl py-2.5 px-3 text-xs font-extrabold flex items-center justify-center gap-1.5 bg-cyan-500/20 border border-cyan-500/50 text-cyan-300 hover:bg-cyan-500/30 active:scale-[0.98] transition-all"
                  >
                    <Play size={14} />
                    {workMs !== null && workMs > 0
                      ? tr('استئناف العمل', 'Reprendre')
                      : tr('بدء العمل', 'Démarrer')}
                  </button>
                )}

                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => setCompletingFault(liveFault)}
                  className="rounded-xl py-2.5 px-3 text-xs font-extrabold flex items-center justify-center gap-1.5 bg-emerald-500/20 border border-emerald-500/50 text-emerald-300 hover:bg-emerald-500/30 active:scale-[0.98] transition-all"
                >
                  <CheckCircle2 size={14} />
                  {tr('تمت إعادة الخدمة', 'Rétabli')}
                </button>
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => setTransferringFault(liveFault)}
                  className="flex-1 rounded-xl py-2 px-3 text-xs font-bold flex items-center justify-center gap-1.5 bg-sky-500/10 border border-sky-500/35 text-sky-300 hover:bg-sky-500/20 active:scale-[0.98] transition-all"
                >
                  <Send size={13} />
                  {activeTransfer
                    ? tr('تحويل لجهة أخرى', 'Transférer ailleurs')
                    : tr('تحويل لجهة / فريق', 'Transférer vers service')}
                </button>
                {activeTransfer && (
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => setReturningFault(liveFault)}
                    className="flex-1 rounded-xl py-2 px-3 text-xs font-bold flex items-center justify-center gap-1.5 bg-purple-500/10 border border-purple-500/35 text-purple-300 hover:bg-purple-500/20 active:scale-[0.98] transition-all"
                  >
                    <ArrowRightLeft size={13} />
                    {tr(`استلام من ${activeTransfer.toTeam}`, `Retour de ${activeTransfer.toTeam}`)}
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="flex gap-2">
              <button
                type="button"
                disabled={actionBusy}
                onClick={handleStartOrResume}
                className="flex-1 rounded-xl py-2 px-3 text-xs font-bold flex items-center justify-center gap-1.5 bg-orange-500/10 border border-orange-500/30 text-orange-300 hover:bg-orange-500/20 transition-all"
              >
                <RotateCcw size={13} />
                {tr('إعادة فتح واستئناف العمل', 'Rouvrir et reprendre')}
              </button>
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => setCompletingFault(liveFault)}
                className="rounded-xl py-2 px-3 text-xs font-bold flex items-center justify-center gap-1.5 bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/20 transition-all"
              >
                <Plus size={13} />
                {tr('تفاصيل الإكمال', 'Détails rétablissement')}
              </button>
            </div>
          )}

          {(liveFault.faultType || liveFault.actualFaultType || typeof liveFault.signalDbm === 'number') && (
            <div className="space-y-2">
              {liveFault.faultType && (
                <div>
                  <p className="text-[11px] text-gray-500 mb-1">{tr('نوع العطل المسجل', 'Type signalé')}</p>
                  {onOpenFaultsByType ? (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenFaultsByType(liveFault.faultType);
                      }}
                      className="inline-flex items-center gap-1.5 bg-cyan-500/10 border border-cyan-500/30 text-cyan-300 hover:bg-cyan-500/20 text-xs font-bold rounded-lg px-2.5 py-1.5 active:scale-95 transition-all"
                    >
                      <Wrench size={12} />
                      <span>{liveFault.faultType}</span>
                      <ChevronLeft size={13} className="ltr:rotate-180" />
                    </button>
                  ) : (
                    <p className="text-sm text-cyan-300">{liveFault.faultType}</p>
                  )}
                </div>
              )}

              {(liveFault.actualFaultType || typeof liveFault.signalDbm === 'number') && (
                <div className="flex flex-wrap items-center gap-2">
                  {liveFault.actualFaultType && (
                    <span className="inline-flex items-center gap-1.5 bg-orange-500/10 border border-orange-500/30 text-orange-300 text-xs font-bold rounded-lg px-2.5 py-1">
                      <Wrench size={12} />
                      {tr(`العطل الفعلي: ${liveFault.actualFaultType}`, `Panne réelle : ${liveFault.actualFaultType}`)}
                    </span>
                  )}
                  <SignalBadge fault={liveFault} />
                </div>
              )}
              {signalSummary && signalSummary.history.length > 1 && (
                <div className="bg-navy-900/60 border border-navy-600/50 rounded-xl px-2.5 py-2 space-y-1">
                  <p className="text-[10px] font-bold text-gray-400">
                    {tr(
                      `سجل قياسات الإشارة (${signalSummary.history.length})`,
                      `Historique des mesures (${signalSummary.history.length})`
                    )}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {signalSummary.history.map((m, idx) => (
                      <span
                        key={`${m.recordedAt}-${idx}`}
                        dir="ltr"
                        className={`text-[10px] rounded px-1.5 py-0.5 border tabular-nums ${
                          idx === signalSummary.history.length - 1
                            ? 'bg-navy-800 border-cyan-500/40 text-gray-100 font-bold'
                            : 'bg-navy-800/60 border-navy-600/50 text-gray-400'
                        }`}
                        title={formatDateTime(m.recordedAt, lang)}
                      >
                        {formatSignalDbm(m.value)} dBm
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <div className="bg-navy-900/60 border border-navy-600/50 rounded-xl p-2.5">
              <p className="text-[10px] text-gray-500 mb-1">{tr('الحي / المنطقة', 'Zone')}</p>
              {area && onOpenArea ? (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenArea(area.id);
                  }}
                  className="inline-flex items-center gap-1 text-sm font-bold text-cyan-300 hover:text-cyan-200 active:scale-[0.98] transition-all"
                >
                  <MapPin size={13} />
                  <span dir="ltr">{area.code}</span>
                  <ChevronLeft size={13} className="ltr:rotate-180" />
                </button>
              ) : (
                <p className="text-sm font-semibold text-gray-200">
                  {area?.code || liveFault.address || tr('غير مسجل', 'Non renseigné')}
                </p>
              )}
            </div>

            <div className="bg-navy-900/60 border border-navy-600/50 rounded-xl p-2.5">
              <p className="text-[10px] text-gray-500 mb-1">{tr('صندوق PBO', 'Boîte PBO')}</p>
              <div className="flex items-center justify-between gap-1.5">
                {pbo && onOpenPbo ? (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenPbo(pbo.id);
                    }}
                    className="inline-flex items-center gap-1 text-sm font-bold text-cyan-300 hover:text-cyan-200 active:scale-[0.98] transition-all min-w-0 truncate"
                  >
                    <Hash size={13} className="shrink-0" />
                    <span className="truncate">PBO {pbo.number}</span>
                    <ChevronLeft size={13} className="ltr:rotate-180 shrink-0" />
                  </button>
                ) : (
                  <p className="text-sm font-semibold text-cyan-300 truncate">
                    {pbo?.number || liveFault.pboNumber ? `PBO ${pbo?.number || liveFault.pboNumber}` : t.common.unknown}
                  </p>
                )}
                {(pbo || liveFault.pboNumber) && (
                  <button
                    type="button"
                    onClick={() => setPboLocationOpen(true)}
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
                    className={`w-7 h-7 rounded-lg inline-flex items-center justify-center shrink-0 transition-colors ${
                      hasPboLocation(pbo)
                        ? 'text-[#39FF14] bg-[#39FF14]/15 hover:bg-[#39FF14]/25'
                        : 'text-[#5B6B82] bg-navy-800 hover:text-[#5B6B82]/80'
                    }`}
                  >
                    <TablerSatelliteIcon
                      size={16}
                      className={
                        hasPboLocation(pbo)
                          ? 'drop-shadow-[0_0_6px_rgba(57,255,20,0.65)]'
                          : ''
                      }
                    />
                  </button>
                )}
              </div>
            </div>
          </div>

          {(liveFault.phone2 || faultMobiles.length > 0) && (
            <div className="space-y-2">
              {liveFault.phone2 && (
                <div className="flex items-center justify-between gap-2 bg-emerald-500/[0.07] border border-emerald-500/20 rounded-xl px-3 py-2">
                  {canOpenLine ? (
                    <button
                      type="button"
                      onClick={openLineHistory}
                      className="text-start min-w-0 flex-1"
                    >
                      <p className="text-[10px] text-gray-500">
                        {tr('الهاتف الثابت (اضغط لعرض سجل الخط)', 'Téléphone fixe (Voir historique)')}
                      </p>
                      <p dir="ltr" className="text-sm font-bold text-emerald-400 tabular-nums rtl:text-right ltr:text-left">
                        {liveFault.phone2}
                      </p>
                    </button>
                  ) : (
                    <div>
                      <p className="text-[10px] text-gray-500">{t.common.landline}</p>
                      <p dir="ltr" className="text-sm font-bold text-emerald-400 tabular-nums">{liveFault.phone2}</p>
                    </div>
                  )}
                  <CallButton number={liveFault.phone2} label={liveFault.customerName} size="md" />
                </div>
              )}
              {faultMobiles.map((mobile, idx) => (
                <div
                  key={`${mobile}-${idx}`}
                  className="flex items-center justify-between gap-2 bg-sky-500/[0.07] border border-sky-500/20 rounded-xl px-3 py-2"
                >
                  {canOpenLine ? (
                    <button
                      type="button"
                      onClick={openLineHistory}
                      className="text-start min-w-0 flex-1"
                    >
                      <p className="text-[10px] text-gray-500">
                        {idx === 0
                          ? t.common.mobile
                          : tr(`هاتف محمول إضافي (${idx + 1})`, `Mobile supplémentaire (${idx + 1})`)}
                      </p>
                      <p dir="ltr" className="text-sm font-bold text-sky-300 tabular-nums rtl:text-right ltr:text-left">
                        {mobile}
                      </p>
                    </button>
                  ) : (
                    <div>
                      <p className="text-[10px] text-gray-500">
                        {idx === 0
                          ? t.common.mobile
                          : tr(`هاتف محمول إضافي (${idx + 1})`, `Mobile supplémentaire (${idx + 1})`)}
                      </p>
                      <p dir="ltr" className="text-sm font-bold text-sky-300 tabular-nums">{mobile}</p>
                    </div>
                  )}
                  <CallButton number={mobile} label={liveFault.customerName} size="md" />
                </div>
              ))}
            </div>
          )}

          {liveFault.address && (
            <div>
              <p className="text-[11px] text-gray-500">{tr('العنوان / تفاصيل الموقع', 'Adresse / Détails du lieu')}</p>
              <p className="text-sm text-gray-200">{liveFault.address}</p>
            </div>
          )}

          {liveFault.description && (
            <div>
              <p className="text-[11px] text-gray-500">{tr('وصف العطل', 'Description')}</p>
              <p className="text-sm text-gray-200 whitespace-pre-wrap">{liveFault.description}</p>
            </div>
          )}

          {liveFault.solution && (
            <div className="bg-emerald-500/[0.07] border border-emerald-500/25 rounded-xl p-3">
              <p className="text-[11px] font-bold text-emerald-400 flex items-center gap-1 mb-1">
                <CheckCircle2 size={12} />
                {tr('الحل / الإصلاح المنفذ', 'Solution appliquée')}
              </p>
              <p className="text-sm text-gray-100 whitespace-pre-wrap">{liveFault.solution}</p>
            </div>
          )}

          {liveFault.completionNotes && (
            <div className="bg-cyan-500/[0.06] border border-cyan-500/25 rounded-xl p-3">
              <p className="text-[11px] font-bold text-cyan-300 mb-1">
                {tr('ملاحظات نتيجة المعاينة والإغلاق', 'Notes de diagnostic et clôture')}
              </p>
              <p className="text-sm text-gray-200 whitespace-pre-wrap">{liveFault.completionNotes}</p>
            </div>
          )}

          {liveFault.notes && (
            <div>
              <p className="text-[11px] text-gray-500 flex items-center gap-1">
                <StickyNote size={11} />
                {tr('الملاحظات الفنية', 'Notes techniques')}
              </p>
              <p className="text-sm text-gray-200 whitespace-pre-wrap mt-0.5">{liveFault.notes}</p>
            </div>
          )}
        </div>

        {/* Transfer History */}
        {liveFault.transfers && liveFault.transfers.length > 0 && (
          <div className="card p-4 space-y-2.5">
            <p className="text-xs font-bold text-sky-400 flex items-center gap-1.5">
              <Send size={13} />
              {tr(`سجل التحويلات والمتابعة (${liveFault.transfers.length})`, `Historique des transferts (${liveFault.transfers.length})`)}
            </p>

            {(timeToFirstTransferMs !== null || timeFromTransferToCloseMs !== null) && (
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                {timeToFirstTransferMs !== null && (
                  <div className="bg-navy-900/60 border border-navy-600/50 rounded-xl p-2.5">
                    <p className="text-[10px] text-gray-500">{tr('من التسجيل إلى التحويل', 'Délai avant transfert')}</p>
                    <p className="font-bold text-gray-200 mt-0.5">{formatDurationDetailed(timeToFirstTransferMs, lang)}</p>
                  </div>
                )}
                <div className="bg-navy-900/60 border border-navy-600/50 rounded-xl p-2.5">
                  <p className="text-[10px] text-gray-500">{tr('من التحويل إلى الإغلاق', 'Du transfert à la clôture')}</p>
                  <p className="font-bold text-gray-200 mt-0.5">
                    {timeFromTransferToCloseMs !== null
                      ? formatDurationDetailed(timeFromTransferToCloseMs, lang)
                      : tr('ما زال مفتوحاً', 'Toujours ouvert')}
                  </p>
                </div>
              </div>
            )}

            <div className="space-y-2">
              {liveFault.transfers.map((trItem) => {
                const trDurationMs = getTransferDurationMs(trItem, liveFault, now);
                const isActive = !trItem.returnedAt && liveFault.status !== 'completed';
                return (
                  <div
                    key={trItem.id}
                    className={`rounded-xl p-3 border ${
                      isActive
                        ? 'bg-sky-500/[0.08] border-sky-500/35'
                        : 'bg-navy-900/60 border-navy-600/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-extrabold text-sky-300">
                        {tr(`الجهة: ${trItem.toTeam}`, `Service : ${trItem.toTeam}`)}
                      </span>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                          isActive
                            ? 'bg-sky-500/20 text-sky-300 border border-sky-500/30'
                            : 'bg-navy-800 text-gray-400 border border-navy-600'
                        }`}
                      >
                        {isActive ? tr('ما زال لدى الجهة', 'En attente du service') : tr('تمت المتابعة / الاستلام', 'Suivi / Retour effectué')}
                      </span>
                    </div>
                    <p className="text-[11px] text-gray-400 mt-1 tabular-nums">
                      {tr('تاريخ التحويل:', 'Date de transfert :')} {formatDateTime(trItem.transferredAt, lang)}
                    </p>
                    {trItem.returnedAt && (
                      <p className="text-[11px] text-gray-400 mt-0.5 tabular-nums">
                        {tr('تاريخ الاستلام / الإغلاق:', 'Date de retour / clôture :')} {formatDateTime(trItem.returnedAt, lang)}
                      </p>
                    )}
                    <p className="text-[11px] text-amber-300 font-bold mt-1">
                      {tr(`المدة لدى ${trItem.toTeam}:`, `Durée chez ${trItem.toTeam} :`)} {formatDurationDetailed(trDurationMs, lang)}
                    </p>
                    {trItem.notes && (
                      <p className="text-xs text-gray-300 mt-1.5 whitespace-pre-wrap">
                        {tr(`ملاحظة التحويل: ${trItem.notes}`, `Note de transfert : ${trItem.notes}`)}
                      </p>
                    )}
                    {trItem.resultNotes && (
                      <p className="text-xs text-emerald-300 mt-1 whitespace-pre-wrap">
                        {tr(`نتيجة المتابعة: ${trItem.resultNotes}`, `Résultat du suivi : ${trItem.resultNotes}`)}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {liveFault.photos.length > 0 && (
          <div className="card p-4">
            <p className="text-xs font-bold text-cyan-400 mb-2.5 flex items-center gap-1.5">
              <Camera size={14} />
              {tr(`صور العطل (${liveFault.photos.length})`, `Photos du dérangement (${liveFault.photos.length})`)}
            </p>
            <div className="grid grid-cols-3 gap-2">
              {photoUrls.map((url, i) => (
                <button
                  key={liveFault.photos[i]?.id ?? i}
                  type="button"
                  onClick={() => setViewerIndex(i)}
                  className="aspect-square rounded-xl overflow-hidden border border-navy-600 hover:border-cyan-400 active:scale-95 transition-all"
                  aria-label={tr(`عرض الصورة ${i + 1}`, `Afficher photo ${i + 1}`)}
                >
                  <img src={url} alt={tr(`صورة العطل ${i + 1}`, `Photo dérangement ${i + 1}`)} className="w-full h-full object-cover" />
                </button>
              ))}
            </div>
          </div>
        )}

        {relatedPhoneFaults.length > 0 && (
          <div className="card p-4">
            <div className="flex items-center justify-between mb-2">
              <p className="text-xs font-bold text-orange-400 flex items-center gap-1.5">
                <Phone size={13} />
                {tr(`أعطال سابقة لنفس الرقم (${relatedPhoneFaults.length})`, `Historique du numéro (${relatedPhoneFaults.length})`)}
              </p>
              {canOpenLine && (
                <button
                  type="button"
                  onClick={openLineHistory}
                  className="text-[11px] font-bold text-cyan-400 hover:text-cyan-300"
                >
                  {tr('سجل الخط الكامل', 'Historique complet')}
                </button>
              )}
            </div>
            <div className="space-y-1.5">
              {relatedPhoneFaults.map((rf) => {
                const rfWork = getWorkDurationMs(rf, now);
                const rfDur = rfWork !== null ? formatDurationCompact(rfWork, false, lang) : '';
                return onOpenFault ? (
                  <button
                    key={rf.id}
                    type="button"
                    onClick={() => onOpenFault(rf)}
                    className="w-full text-start bg-navy-900/60 border border-navy-600/50 hover:border-cyan-500/40 rounded-xl px-3 py-2 flex items-center justify-between gap-2 active:scale-[0.99] transition-all"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p className="text-xs font-bold text-gray-100 truncate">
                          {rf.actualFaultType || rf.faultType || rf.customerName}
                        </p>
                        <span className="text-[10px] text-gray-500 tabular-nums shrink-0">{formatDate(rf.date, lang)}</span>
                      </div>
                      {(rf.solution || rfDur) && (
                        <p className="text-[10px] text-gray-400 truncate mt-0.5">
                          {[rf.solution ? tr(`الحل: ${rf.solution}`, `Solution : ${rf.solution}`) : '', rfDur].filter(Boolean).join(' · ')}
                        </p>
                      )}
                    </div>
                    <FaultStatusBadge status={rf.status} />
                  </button>
                ) : (
                  <div
                    key={rf.id}
                    className="bg-navy-900/60 border border-navy-600/50 rounded-xl px-3 py-2 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-gray-100 truncate">{rf.actualFaultType || rf.faultType || rf.customerName}</p>
                      <p className="text-[10px] text-gray-500 tabular-nums">{formatDate(rf.date, lang)}</p>
                    </div>
                    <FaultStatusBadge status={rf.status} />
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </FormShell>

      <PhotoViewer
        open={viewerIndex !== null}
        photos={liveFault.photos}
        initialIndex={viewerIndex ?? 0}
        title={tr(`صور عطل ${liveFault.customerName}`, `Photos — ${liveFault.customerName}`)}
        onClose={() => setViewerIndex(null)}
      />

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
        open={pboLocationOpen}
        pbo={pbo ?? null}
        area={area ?? null}
        fallbackPboNumber={pbo?.number || liveFault.pboNumber}
        onClose={() => setPboLocationOpen(false)}
        onSaved={refresh}
        onShowOnMap={
          onOpenMap
            ? (targetPbo) => {
                onClose();
                onOpenMap(targetPbo.id);
              }
            : undefined
        }
      />
    </>
  );
}

export function VisitDetailView({
  visit,
  onClose,
  onEdit,
  onOpenLine,
  onOpenFault,
}: {
  visit: Visit;
  onClose: () => void;
  onEdit?: (visit: Visit) => void;
  onOpenLine?: (target: LineTarget) => void;
  onOpenFault?: (fault: Fault) => void;
}) {
  const { customers, faults, visits, refresh } = useData();
  const { lang, t, tr } = useLanguage();
  const liveVisit = useMemo(() => visits.find((v) => v.id === visit.id) ?? visit, [visits, visit]);
  const [busy, setBusy] = useState(false);

  const activeSession = getActiveSession(liveVisit.workSessions);
  const now = useLiveNow(Boolean(activeSession), 1000);
  const workMs = getWorkDurationMs(liveVisit, now);
  const sessionsCount = liveVisit.workSessions?.length ?? 0;

  const linkedFaults = useMemo(() => {
    const vPhone = normalizePhone(liveVisit.phone);
    return faults
      .filter((f) => {
        if (liveVisit.customerId && (f.customerId === liveVisit.customerId || normalizePhone(f.phone2) === normalizePhone(liveVisit.customerId))) {
          return true;
        }
        if (!vPhone) return false;
        return (
          normalizePhone(f.phone) === vPhone ||
          normalizePhone(f.phone2) === vPhone ||
          (f.extraPhones ?? []).some((ep) => normalizePhone(ep) === vPhone)
        );
      })
      .sort((a, b) => b.date - a.date);
  }, [faults, liveVisit]);

  const matchedLegacy = useMemo(() => {
    const vPhone = normalizePhone(liveVisit.phone);
    return (
      customers.find((c) => {
        if (liveVisit.customerId && c.id === liveVisit.customerId) return true;
        if (!vPhone) return false;
        return normalizePhone(c.phone) === vPhone || normalizePhone(c.phone2) === vPhone;
      }) ?? null
    );
  }, [customers, liveVisit]);

  const canOpenLine = Boolean(
    onOpenLine && (liveVisit.phone || linkedFaults.length > 0 || matchedLegacy)
  );

  const handleOpenLine = () => {
    if (!onOpenLine) return;
    const f = linkedFaults[0];
    onOpenLine({
      landline: f?.phone2 || liveVisit.phone,
      mobile: f?.phone || liveVisit.phone,
      ownerName: liveVisit.customerName,
      legacyCustomer: matchedLegacy,
    });
  };

  const runAction = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormShell
      title={tr('تفاصيل المهمة', 'Détails de la tâche')}
      onClose={onClose}
      actions={
        <>
          {onEdit && (
            <button type="button" onClick={() => onEdit(liveVisit)} className="btn-primary flex-1">
              <Pencil size={15} />
              {t.common.edit}
            </button>
          )}
          <button type="button" onClick={onClose} className={onEdit ? 'btn-ghost flex-1' : 'btn-primary flex-1'}>
            {t.common.close}
          </button>
        </>
      }
    >
      <div className="card p-4 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            {canOpenLine ? (
              <button
                type="button"
                onClick={handleOpenLine}
                className="inline-flex items-center gap-1.5 text-base font-bold text-gray-100 hover:text-cyan-300 transition-colors"
              >
                <span className="truncate">{liveVisit.customerName}</span>
                <ChevronLeft size={15} className="text-cyan-400 shrink-0 ltr:rotate-180" />
              </button>
            ) : (
              <h2 className="text-base font-bold text-gray-100 truncate">{liveVisit.customerName}</h2>
            )}
            <p className="text-[11px] text-gray-500 tabular-nums mt-0.5">{liveVisit.date}</p>
          </div>
          <VisitStatusBadge status={liveVisit.status} />
        </div>

        {/* Automatic Task Work Timer (never auto-starts on open) */}
        <div
          className={`rounded-xl p-3 border ${
            activeSession
              ? 'bg-cyan-500/10 border-cyan-500/40'
              : 'bg-navy-900/60 border-navy-600/50'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-[10px] text-gray-400 flex items-center gap-1">
                <Clock size={11} className="text-cyan-400" />
                {tr('وقت العمل الفعلي للمهمة', 'Temps effectif sur la tâche')}
              </p>
              <p className="text-sm font-extrabold text-cyan-300 mt-1 tabular-nums">
                {workMs !== null
                  ? formatDurationCompact(workMs, Boolean(activeSession), lang)
                  : tr('لم يُبدأ بعد', 'Non démarré')}
              </p>
            </div>
            <span className="text-[10px] text-gray-500">
              {activeSession
                ? tr('المؤقت يعمل الآن', 'Chrono en cours')
                : sessionsCount > 1
                  ? tr(`${sessionsCount} جلسات عمل`, `${sessionsCount} sessions`)
                  : workMs !== null
                    ? tr('محفوظ تلقائياً', 'Enregistré automatiquement')
                    : tr('اضغط بدء العمل عند الشروع', 'Appuyez sur Démarrer au début')}
            </span>
          </div>
        </div>

        {liveVisit.status !== 'completed' ? (
          <div className="grid grid-cols-2 gap-2">
            {activeSession ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => runAction(() => pauseVisitWork(liveVisit.id))}
                className="rounded-xl py-2.5 px-3 text-xs font-extrabold flex items-center justify-center gap-1.5 bg-amber-500/15 border border-amber-500/40 text-amber-300 hover:bg-amber-500/25 active:scale-[0.98] transition-all"
              >
                <Pause size={14} />
                {tr('إيقاف مؤقت', 'Pause')}
              </button>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => runAction(() => startVisitWork(liveVisit.id))}
                className="rounded-xl py-2.5 px-3 text-xs font-extrabold flex items-center justify-center gap-1.5 bg-cyan-500/20 border border-cyan-500/50 text-cyan-300 hover:bg-cyan-500/30 active:scale-[0.98] transition-all"
              >
                <Play size={14} />
                {workMs !== null && workMs > 0
                  ? tr('استئناف العمل', 'Reprendre')
                  : tr('بدء العمل', 'Démarrer')}
              </button>
            )}

            <button
              type="button"
              disabled={busy}
              onClick={() => runAction(() => completeVisitWork(liveVisit.id))}
              className="rounded-xl py-2.5 px-3 text-xs font-extrabold flex items-center justify-center gap-1.5 bg-emerald-500/20 border border-emerald-500/50 text-emerald-300 hover:bg-emerald-500/30 active:scale-[0.98] transition-all"
            >
              <CheckCircle2 size={14} />
              {tr('إكمال المهمة', 'Terminer')}
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => runAction(() => startVisitWork(liveVisit.id))}
              className="rounded-xl py-2.5 px-3 text-xs font-bold flex items-center justify-center gap-1.5 bg-cyan-500/15 border border-cyan-500/35 text-cyan-300 hover:bg-cyan-500/25 transition-all"
            >
              <Play size={13} />
              {tr('استئناف العمل', 'Reprendre')}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => runAction(() => pauseVisitWork(liveVisit.id))}
              className="rounded-xl py-2.5 px-3 text-xs font-bold flex items-center justify-center gap-1.5 bg-orange-500/10 border border-orange-500/30 text-orange-300 hover:bg-orange-500/20 transition-all"
            >
              <RotateCcw size={13} />
              {tr('إرجاع لفي الانتظار', 'Remettre en attente')}
            </button>
          </div>
        )}

        {liveVisit.phone && (
          <div className="flex items-center justify-between gap-2 bg-emerald-500/[0.07] border border-emerald-500/20 rounded-xl px-3 py-2">
            {canOpenLine ? (
              <button type="button" onClick={handleOpenLine} className="text-start min-w-0 flex-1">
                <p className="text-[10px] text-gray-500">
                  {tr('رقم الهاتف (اضغط لعرض سجل الخط)', 'Téléphone (Voir historique ligne)')}
                </p>
                <p dir="ltr" className="text-sm font-bold text-emerald-400 tabular-nums rtl:text-right ltr:text-left">
                  {liveVisit.phone}
                </p>
              </button>
            ) : (
              <div>
                <p className="text-[10px] text-gray-500">{tr('رقم الهاتف', 'Téléphone')}</p>
                <p dir="ltr" className="text-sm font-bold text-emerald-400 tabular-nums">{liveVisit.phone}</p>
              </div>
            )}
            <CallButton number={liveVisit.phone} label={liveVisit.customerName} size="md" />
          </div>
        )}

        {liveVisit.address && (
          <div>
            <p className="text-[11px] text-gray-500">{t.common.address}</p>
            <p className="text-sm text-gray-200">{liveVisit.address}</p>
          </div>
        )}

        {liveVisit.notes && (
          <div>
            <p className="text-[11px] text-gray-500">{tr('ملاحظات المهمة', 'Notes de la tâche')}</p>
            <p className="text-sm text-gray-200 whitespace-pre-wrap">{liveVisit.notes}</p>
          </div>
        )}
      </div>

      {linkedFaults.length > 0 && onOpenFault && (
        <div className="card p-4">
          <p className="text-xs font-bold text-orange-400 mb-2 flex items-center gap-1.5">
            <Wrench size={14} />
            {tr(`أعطال مرتبطة (${linkedFaults.length})`, `Dérangements liés (${linkedFaults.length})`)}
          </p>
          <div className="space-y-1.5">
            {linkedFaults.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => onOpenFault(f)}
                className="w-full text-start bg-navy-900/60 border border-navy-600/50 hover:border-cyan-500/40 rounded-xl px-3 py-2 flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <p className="text-xs font-bold text-gray-100 truncate">{f.actualFaultType || f.faultType || f.customerName}</p>
                  <p className="text-[10px] text-gray-500 tabular-nums">{formatDate(f.date, lang)}</p>
                </div>
                <FaultStatusBadge status={f.status} />
              </button>
            ))}
          </div>
        </div>
      )}
    </FormShell>
  );
}
