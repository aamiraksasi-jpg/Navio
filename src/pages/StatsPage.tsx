import { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  BookOpen,
  Box,
  CalendarCheck,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  Clock,
  ExternalLink,
  FileDown,
  FileText,
  Gauge,
  History,
  Layers,
  Lightbulb,
  Loader2,
  MapPin,
  Package,
  Printer,
  Repeat,
  Search,
  Send,
  Share2,
  Signal,
  Sparkles,
  Timer,
  TrendingUp,
  Wrench,
  X,
} from 'lucide-react';
import { useData } from '../context/DataContext';
import { useLanguage } from '../context/LanguageContext';
import {
  computeSmartAnalytics,
  formatDateOnlySlash,
  formatIsoDateLocal,
  getPeriodRange,
  searchWorkMemory,
  type AnalysisScope,
  type PeriodPreset,
} from '../lib/analytics';
import {
  openSavedPdfOnAndroid,
  shareSavedPdfOnAndroid,
} from '../lib/nativePdfSave';
import {
  buildFrenchPdfReportModel,
  exportFrenchPdfReport,
  printFrenchPdfReport,
  type PdfExportResult,
} from '../lib/pdfReport';
import { createRecordResolvers } from '../lib/smartSearch';
import {
  formatDateTime,
  formatDurationCompact,
  formatDurationDetailed,
  getWorkDurationMs,
} from '../lib/timeTracking';
import type { Fault } from '../lib/types';
import { PageHeader } from '../components/PageHeader';
import {
  FaultDetailView,
  LineHistoryView,
  type LineTarget,
} from '../components/RecordDetailSheets';
import {
  DEFAULT_AVG_WAIT_DAYS,
  MIN_REPAIRED_FOR_REAL_AVG,
  SIGNAL_GOOD_DBM,
  SIGNAL_WORST_DBM,
  getWaitDateColorStyle,
} from '../lib/signalAndWait';
import { FaultStatusBadge, LoadingState } from '../components/StatusBadge';
import { SignalBadge } from '../components/SignalBadge';
import type { FaultsFilter } from './FaultsPage';

type StatsTab = 'summary' | 'analytics' | 'reports' | 'memory';

function MetricTile({
  icon: Icon,
  label,
  value,
  sub,
  color,
  onClick,
}: {
  icon: typeof Wrench;
  label: string;
  value: number | string;
  sub?: string;
  color: string;
  onClick?: () => void;
}) {
  const inner = (
    <>
      <div className="flex items-center justify-between mb-2">
        <div className={`w-9 h-9 rounded-xl flex items-center justify-center ${color}`}>
          <Icon size={17} />
        </div>
        {onClick && <ChevronLeft size={15} className="text-gray-600 shrink-0 ltr:rotate-180" />}
      </div>
      <p className="text-2xl font-extrabold text-gray-100 tabular-nums leading-none">{value}</p>
      <p className="text-[11px] font-semibold text-gray-300 mt-1.5">{label}</p>
      {sub && <p className="text-[10px] text-gray-500 mt-0.5 tabular-nums truncate">{sub}</p>}
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="card p-3.5 text-start w-full min-h-[44px] hover:border-cyan-500/40 active:scale-[0.98] transition-all"
      >
        {inner}
      </button>
    );
  }
  return <div className="card p-3.5">{inner}</div>;
}

function BarRow({
  label,
  count,
  max,
  color,
  onClick,
}: {
  label: string;
  count: number;
  max: number;
  color: string;
  onClick?: () => void;
}) {
  const pct = max > 0 ? Math.max((count / max) * 100, 6) : 0;
  const inner = (
    <>
      <div className="flex items-center justify-between mb-1">
        <span className="text-xs font-semibold text-gray-200 truncate">{label}</span>
        <span className="inline-flex items-center gap-1 text-xs font-extrabold text-gray-300 tabular-nums shrink-0 ms-2">
          {count}
          {onClick && <ChevronLeft size={13} className="text-gray-600 ltr:rotate-180" />}
        </span>
      </div>
      <div className="h-2 bg-navy-900 rounded-full overflow-hidden">
        <div
          className={`h-full rounded-full ${color} transition-all duration-500`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="w-full text-start mb-2 last:mb-0 rounded-lg p-1.5 -mx-1.5 min-h-[44px] hover:bg-navy-700/40 active:scale-[0.99] transition-all block"
      >
        {inner}
      </button>
    );
  }
  return <div className="mb-2.5 last:mb-0">{inner}</div>;
}

function DualTrendBars({
  data,
}: {
  data: { label: string; reported: number; handled: number }[];
}) {
  const { tr } = useLanguage();
  const max = Math.max(...data.flatMap((d) => [d.reported, d.handled]), 1);
  return (
    <div>
      <div className="flex items-center justify-end gap-4 mb-2 text-[10px] text-gray-400">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm bg-cyan-400/75" />
          {tr('مسجّل', 'Signalés')}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm bg-emerald-400" />
          {tr('معالج', 'Traités')}
        </span>
      </div>
      <div className="flex items-end justify-between gap-2 h-36 pt-2" dir="ltr">
        {data.map((d, i) => (
          <div key={`${d.label}-${i}`} className="flex flex-col items-center gap-1 flex-1 min-w-0">
            <span className="text-[9px] font-bold text-gray-400 tabular-nums whitespace-nowrap">
              {d.reported > 0 || d.handled > 0 ? `${d.handled}/${d.reported}` : ''}
            </span>
            <div className="w-full flex items-end justify-center gap-1 h-24">
              <div
                className="w-2.5 rounded-t bg-cyan-400/65 transition-all duration-500"
                style={{ height: `${Math.max((d.reported / max) * 100, d.reported > 0 ? 8 : 3)}%` }}
                title={`${tr('مسجّل:', 'Signalés :')} ${d.reported}`}
              />
              <div
                className="w-2.5 rounded-t bg-emerald-400 transition-all duration-500"
                style={{ height: `${Math.max((d.handled / max) * 100, d.handled > 0 ? 8 : 3)}%` }}
                title={`${tr('معالج:', 'Traités :')} ${d.handled}`}
              />
            </div>
            <span className="text-[9px] text-gray-500 whitespace-nowrap truncate max-w-full">
              {d.label}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function StatsPage({
  onOpenFaults,
  onOpenArea,
  onOpenPbo,
  onOpenVisits,
}: {
  onOpenFaults?: (filter: FaultsFilter) => void;
  onOpenArea?: (areaId: string) => void;
  onOpenPbo?: (pboId: string) => void;
  onOpenVisits?: (dateFilter?: 'today' | 'all') => void;
} = {}) {
  const { faults, visits, areas, pbos, loading } = useData();
  const { lang, t, tr } = useLanguage();
  const [activeTab, setActiveTab] = useState<StatsTab>('summary');
  const [periodPreset, setPeriodPreset] = useState<PeriodPreset>('today');
  const todayIso = useMemo(() => formatIsoDateLocal(Date.now()), []);
  const [customFromIso, setCustomFromIso] = useState(todayIso);
  const [customToIso, setCustomToIso] = useState(todayIso);
  const [analysisScope, setAnalysisScope] = useState<AnalysisScope>('period');

  const [solutionSearch, setSolutionSearch] = useState('');
  const [referenceFaultId, setReferenceFaultId] = useState<string>('');
  const [selectedFault, setSelectedFault] = useState<Fault | null>(null);
  const [selectedLine, setSelectedLine] = useState<LineTarget | null>(null);
  const [overdueModalOpen, setOverdueModalOpen] = useState(false);
  const [pdfExporting, setPdfExporting] = useState(false);
  const [pdfFeedback, setPdfFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
    exportResult?: PdfExportResult;
  } | null>(null);

  const tabs: { id: StatsTab; label: string; icon: typeof BarChart3 }[] = useMemo(
    () => [
      { id: 'summary', label: tr('الملخص الذكي', 'Résumé'), icon: TrendingUp },
      { id: 'analytics', label: tr('التحليل', 'Analyse'), icon: BarChart3 },
      { id: 'reports', label: tr('التقارير PDF', 'Rapports PDF'), icon: FileText },
      { id: 'memory', label: tr('ذاكرة العمل', 'Mémoire'), icon: BookOpen },
    ],
    [tr]
  );

  const periodOptions: { id: PeriodPreset; label: string }[] = useMemo(
    () => [
      { id: 'today', label: tr('اليوم', "Aujourd'hui") },
      { id: 'week', label: tr('أسبوعي', 'Semaine') },
      { id: 'month', label: tr('شهري', 'Mensuel') },
      { id: 'custom', label: tr('فترة مخصصة', 'Personnalisé') },
    ],
    [tr]
  );

  const resolvers = useMemo(() => createRecordResolvers(areas, pbos), [areas, pbos]);

  const period = useMemo(
    () => getPeriodRange(periodPreset, customFromIso, customToIso),
    [periodPreset, customFromIso, customToIso]
  );

  const analytics = useMemo(
    () => computeSmartAnalytics(faults, visits, areas, pbos, period, analysisScope, Date.now(), lang),
    [faults, visits, areas, pbos, period, analysisScope, lang]
  );

  const pdfModel = useMemo(
    () => buildFrenchPdfReportModel(faults, areas, pbos, period),
    [faults, areas, pbos, period]
  );

  const referenceFault = useMemo(
    () => (referenceFaultId ? faults.find((f) => f.id === referenceFaultId) ?? null : null),
    [referenceFaultId, faults]
  );

  const memoryMatches = useMemo(
    () => searchWorkMemory(solutionSearch, faults, areas, pbos, referenceFault, lang),
    [solutionSearch, faults, areas, pbos, referenceFault, lang]
  );

  const handleDownloadPdf = async () => {
    if (pdfExporting) return;
    setPdfExporting(true);
    setPdfFeedback(null);
    try {
      const result = await exportFrenchPdfReport(pdfModel);
      if (!result.saved || result.bytesWritten <= 0) {
        throw new Error('SAVE_VERIFICATION_FAILED');
      }
      if (result.platform === 'android') {
        setPdfFeedback({
          type: 'success',
          exportResult: result,
          message: tr(
            `تم حفظ ملف PDF بنجاح في مجلد التنزيلات: ${result.location}`,
            `PDF enregistré dans Téléchargements : ${result.location}`
          ),
        });
      } else {
        setPdfFeedback({
          type: 'success',
          exportResult: result,
          message: tr(
            `تم إنشاء وتحميل التقرير: ${result.fileName}`,
            `Rapport PDF généré et téléchargé : ${result.fileName}`
          ),
        });
      }
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      let errorMsg: string;
      if (code.includes('NATIVE_PLUGIN_UNAVAILABLE')) {
        errorMsg = tr(
          'تعذر العثور على وحدة حفظ PDF الأصلية في التطبيق. أعد مزامنة وبناء ملف APK عبر Capacitor ثم أعد المحاولة.',
          "Module natif d'enregistrement PDF indisponible dans cette build APK."
        );
      } else if (code.includes('INVALID_PDF')) {
        errorMsg = tr(
          'فشل التحقق من بنية ملف PDF المُنشأ ولم يتم حفظ أي ملف.',
          'La vérification du fichier PDF généré a échoué.'
        );
      } else {
        errorMsg = tr(
          'فشل حفظ ملف PDF في مجلد التنزيلات على الجهاز. تأكد من توفر مساحة تخزين ثم أعد المحاولة.',
          "Échec de l'enregistrement du PDF dans le dossier Téléchargements."
        );
      }
      setPdfFeedback({ type: 'error', message: errorMsg });
    } finally {
      setPdfExporting(false);
    }
  };

  const handleOpenSavedPdf = async () => {
    const uri = pdfFeedback?.exportResult?.uri;
    if (!uri) return;
    try {
      await openSavedPdfOnAndroid(uri);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      setPdfFeedback((prev) => ({
        type: 'error',
        exportResult: prev?.exportResult,
        message: msg.includes('NO_PDF_VIEWER')
          ? tr(
              'تم حفظ الملف، لكن لا يوجد تطبيق عارض PDF مثبت على الهاتف لفتحه. يمكنك استخدام زر المشاركة أو فتحه من مدير الملفات.',
              'Fichier enregistré, mais aucun lecteur PDF n’est installé. Utilisez Partager ou le gestionnaire de fichiers.'
            )
          : tr(
              'تعذر فتح ملف PDF مباشرة من التطبيق. يمكنك فتحه من مجلد Download في مدير الملفات.',
              'Impossible d’ouvrir le PDF directement. Ouvrez-le depuis Téléchargements.'
            ),
      }));
    }
  };

  const handleShareSavedPdf = async () => {
    const res = pdfFeedback?.exportResult;
    if (!res?.uri) return;
    try {
      await shareSavedPdfOnAndroid(res.uri, res.fileName);
    } catch {
      setPdfFeedback((prev) => ({
        type: 'error',
        exportResult: prev?.exportResult,
        message: tr(
          'تعذر فتح قائمة مشاركة الملف على الجهاز.',
          'Impossible d’ouvrir le menu de partage sur cet appareil.'
        ),
      }));
    }
  };

  const handlePrintPdf = () => {
    const ok = printFrenchPdfReport(pdfModel);
    if (!ok) {
      setPdfFeedback({
        type: 'error',
        message: tr(
          'تعذر تشغيل نافذة الطباعة في هذا المتصفح.',
          "Impossible d'ouvrir la fenêtre d'impression dans ce navigateur."
        ),
      });
    } else {
      setPdfFeedback(null);
    }
  };

  if (loading) return <LoadingState />;

  const { productivity, speed, backlog, waitStats, faultAnalysis, memory } = analytics;

  return (
    <>
      <div className="animate-fade-up">
        <PageHeader
          title={tr('الإحصائيات والبيانات', 'Statistiques & Données')}
          subtitle={tr(
            'التحليل الذكي، تقارير PDF الفرنسية، وذاكرة العمل الميدانية',
            'Analyse terrain, rapports PDF officiels et mémoire technique'
          )}
          icon={BarChart3}
        />

        {/* 4 Internal Sections Navigation */}
        <div
          role="tablist"
          aria-label={tr('أقسام الإحصائيات والبيانات', 'Sections statistiques et données')}
          className="grid grid-cols-4 gap-1 p-1 bg-navy-800 border border-navy-600/60 rounded-2xl mb-4"
        >
          {tabs.map(({ id, label, icon: Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                role="tab"
                aria-selected={active}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`min-h-[44px] min-w-0 px-1 py-2 rounded-xl flex flex-col items-center justify-center gap-1 text-[10px] font-bold text-center leading-tight transition-colors ${
                  active
                    ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                    : 'text-gray-400 hover:text-gray-200 border border-transparent'
                }`}
              >
                <Icon size={15} />
                <span className="max-w-full leading-tight">{label}</span>
              </button>
            );
          })}
        </div>

        {/* Period Filter Bar (shown on Summary, Analytics, Reports) */}
        {activeTab !== 'memory' && (
          <div className="card p-3 mb-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold text-gray-300 inline-flex items-center gap-1.5">
                <CalendarDays size={13} className="text-cyan-400" />
                {tr('الفترة الزمنية', 'Période')}
              </span>
              <span className="text-[11px] text-cyan-300 font-semibold tabular-nums truncate">
                {lang === 'fr' ? period.shortPeriodFr : period.labelAr}
              </span>
            </div>

            <div className="grid grid-cols-4 gap-1.5">
              {periodOptions.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setPeriodPreset(opt.id)}
                  className={`min-h-[40px] min-w-0 rounded-xl px-1 py-1 text-[11px] font-bold border text-center leading-tight transition-colors ${
                    periodPreset === opt.id
                      ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-300'
                      : 'bg-navy-900/70 border-navy-600/60 text-gray-400 hover:text-gray-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {periodPreset === 'custom' && (
              <div className="grid grid-cols-2 gap-2 pt-1">
                <div>
                  <label className="label !mb-1 text-[10px]">{tr('من تاريخ', 'Date début')}</label>
                  <input
                    type="date"
                    className="input !py-1.5 text-xs"
                    value={customFromIso}
                    onChange={(e) => setCustomFromIso(e.target.value)}
                  />
                </div>
                <div>
                  <label className="label !mb-1 text-[10px]">{tr('إلى تاريخ', 'Date fin')}</label>
                  <input
                    type="date"
                    className="input !py-1.5 text-xs"
                    value={customToIso}
                    onChange={(e) => setCustomToIso(e.target.value)}
                  />
                </div>
              </div>
            )}
          </div>
        )}

        {/* ==================== 1. SMART SUMMARY TAB ==================== */}
        {activeTab === 'summary' && (
          <div className="space-y-4">
            {/* Backlog-aware Completion Rate Focal Card */}
            <div className="card p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-gray-100">
                    {tr('نسبة الإنجاز الفعلية للفترة', 'Taux de résolution effectif')}
                  </h2>
                  <p className="text-[11px] text-gray-400 mt-0.5 tabular-nums">
                    {tr(
                      'تشمل المتراكم المفتوح عند بداية الفترة + الأعطال المسجّلة خلالها',
                      'Inclut le reliquat ouvert au début + les signalisations de la période'
                    )}
                  </p>
                </div>
                <span className="text-2xl font-extrabold text-emerald-400 tabular-nums shrink-0">
                  {productivity.completionRate}%
                </span>
              </div>

              <div className="h-2.5 bg-navy-900 rounded-full overflow-hidden">
                <div
                  className="h-full rtl:bg-gradient-to-l ltr:bg-gradient-to-r from-emerald-400 to-cyan-400 rounded-full transition-all duration-500"
                  style={{ width: `${productivity.completionRate}%` }}
                />
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-gray-400 tabular-nums">
                <span>
                  {tr('المعالج:', 'Traités :')}{' '}
                  <strong className="text-gray-100">{productivity.handledInPeriod.length}</strong>{' '}
                  {tr('من', 'sur')}{' '}
                  <strong className="text-gray-100">{productivity.periodWorkloadCount}</strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {tr('متراكم سابق:', 'Reliquat initial :')} {productivity.openingBacklogCount}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {tr('مسجّل بالفترة:', 'Signalés :')} {productivity.reportedInPeriod.length}
                </span>
                {productivity.resolvedFromBacklogInPeriod.length > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-emerald-300 font-semibold">
                      {tr('من المتراكم القديم:', 'Du reliquat antérieur :')}{' '}
                      {productivity.resolvedFromBacklogInPeriod.length}
                    </span>
                  </>
                )}
              </div>
            </div>

            {/* 4 Key Interactive Tiles */}
            <div className="grid grid-cols-2 gap-2.5">
              <MetricTile
                icon={CheckCircle2}
                label={tr('إصلاح مباشر (Rétabli)', 'Réparation directe (Rétabli)')}
                value={productivity.directCompletedInPeriod.length}
                sub={tr(
                  `من أصل ${productivity.handledInPeriod.length} معالجة`,
                  `Sur ${productivity.handledInPeriod.length} traités`
                )}
                color="bg-emerald-500/15 text-emerald-400"
                onClick={onOpenFaults ? () => onOpenFaults({ status: 'completed' }) : undefined}
              />
              <MetricTile
                icon={Send}
                label={tr('تحويل ST و ACTEL', 'Transferts ST & ACTEL')}
                value={
                  productivity.stTransferredInPeriod.length +
                  productivity.actelTransferredInPeriod.length
                }
                sub={`ST: ${productivity.stTransferredInPeriod.length} · ACTEL: ${productivity.actelTransferredInPeriod.length}`}
                color="bg-sky-500/15 text-sky-400"
                onClick={
                  onOpenFaults
                    ? () =>
                        onOpenFaults({
                          transferredTeam:
                            productivity.stTransferredInPeriod.length >=
                            productivity.actelTransferredInPeriod.length
                              ? 'ST'
                              : 'ACTEL',
                        })
                    : undefined
                }
              />
              <MetricTile
                icon={Clock}
                label={tr('المتراكم المعلّق حالياً', 'En attente (reliquat)')}
                value={backlog.pendingCount}
                sub={
                  backlog.overdue3DaysCount > 0
                    ? tr(`${backlog.overdue3DaysCount} تجاوز 3 أيام`, `${backlog.overdue3DaysCount} > 3 jours`)
                    : tr('كل الأعطال قيد الانتظار', 'Dérangements en attente')
                }
                color="bg-amber-500/15 text-amber-400"
                onClick={onOpenFaults ? () => onOpenFaults({ status: 'open' }) : undefined}
              />
              <MetricTile
                icon={Wrench}
                label={tr('مسجّل في الفترة', 'Signalés (période)')}
                value={productivity.reportedInPeriod.length}
                sub={tr(`إجمالي القاعدة: ${faults.length} عطل`, `Total base : ${faults.length}`)}
                color="bg-cyan-500/15 text-cyan-400"
                onClick={
                  onOpenFaults
                    ? () =>
                        onOpenFaults({
                          dateScope:
                            periodPreset === 'today'
                              ? 'today'
                              : periodPreset === 'month'
                                ? 'month'
                                : 'all',
                        })
                    : undefined
                }
              />
            </div>

            {/* Average Wait Time (Repaired Faults) & Overdue Unresolved Counter */}
            <div className="grid grid-cols-2 gap-2.5">
              <MetricTile
                icon={Timer}
                label={
                  waitStats.isDefault
                    ? tr('متوسط مدة الانتظار (افتراضي)', 'Attente moyenne (défaut)')
                    : tr('متوسط مدة الانتظار', 'Attente moyenne')
                }
                value={tr(`${waitStats.avgWaitDays} يوم`, `${waitStats.avgWaitDays} j`)}
                sub={
                  waitStats.isDefault
                    ? tr(
                        `قيمة افتراضية (${DEFAULT_AVG_WAIT_DAYS} أيام) — أقل من ${MIN_REPAIRED_FOR_REAL_AVG} أعطال مُصلَحة بتوقيت`,
                        `Défaut (${DEFAULT_AVG_WAIT_DAYS} j) — moins de ${MIN_REPAIRED_FOR_REAL_AVG} réparations horodatées`
                      )
                    : tr(
                        `محسوب من ${waitStats.sampleCount} عطل مُصلَح`,
                        `Basé sur ${waitStats.sampleCount} réparations`
                      )
                }
                color="bg-orange-500/15 text-orange-400"
              />
              <MetricTile
                icon={AlertTriangle}
                label={tr('أعطال منتظرة أكثر من المتوسط', 'En attente > moyenne')}
                value={waitStats.overdueFaults.length}
                sub={tr('اضغط لعرض القائمة من الأقدم', 'Touchez pour voir du plus ancien')}
                color={
                  waitStats.overdueFaults.length > 0
                    ? 'bg-rose-500/15 text-rose-400'
                    : 'bg-emerald-500/15 text-emerald-400'
                }
                onClick={() => setOverdueModalOpen(true)}
              />
            </div>

            {/* Quick Productivity Comparison: Today / Week / Month */}
            <div className="card p-4 space-y-3">
              <h3 className="text-sm font-bold text-gray-100 flex items-center gap-2">
                <Activity size={16} className="text-cyan-400" />
                {tr('الإنتاجية السريعة (مباشر + ST + ACTEL)', 'Productivité rapide (Direct + ST + ACTEL)')}
              </h3>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { title: tr('اليوم', "Aujourd'hui"), data: productivity.dailySummary, preset: 'today' as PeriodPreset },
                  { title: tr('7 أيام', '7 jours'), data: productivity.weeklySummary, preset: 'week' as PeriodPreset },
                  { title: tr('الشهر', 'Mois'), data: productivity.monthlySummary, preset: 'month' as PeriodPreset },
                ].map((box) => (
                  <button
                    key={box.preset}
                    type="button"
                    onClick={() => setPeriodPreset(box.preset)}
                    className={`rounded-xl p-2.5 text-center border transition-colors min-h-[44px] ${
                      periodPreset === box.preset
                        ? 'bg-cyan-500/10 border-cyan-500/40'
                        : 'bg-navy-900/60 border-navy-600/50 hover:border-cyan-500/30'
                    }`}
                  >
                    <p className="text-[11px] font-bold text-gray-400">{box.title}</p>
                    <p className="text-lg font-extrabold text-gray-100 tabular-nums mt-0.5">
                      {box.data.handled}
                    </p>
                    <p className="text-[10px] text-gray-400 tabular-nums mt-0.5">
                      ✓ {box.data.directCompleted} · ST {box.data.st} · AC {box.data.actel}
                    </p>
                  </button>
                ))}
              </div>
            </div>

            {/* Service Speed & 3 Independent Timestamps */}
            <div className="card p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-gray-100 flex items-center gap-2">
                  <Gauge size={16} className="text-amber-400" />
                  {tr('سرعة الخدمة والأوقات الثلاثة', 'Rapidité de service & 3 temps')}
                </h3>
                <span className="text-[10px] text-gray-500 tabular-nums">
                  {tr(`${speed.timedServiceCount} عطل بتوقيت مكتمل`, `${speed.timedServiceCount} horodatés`)}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="bg-navy-900/60 border border-navy-600/50 rounded-xl p-2.5 text-center">
                  <p className="text-[10px] text-gray-400">{tr('متوسط الانتظار', 'Attente moy.')}</p>
                  <p className="text-xs font-extrabold text-amber-300 mt-1 tabular-nums">
                    {speed.avgWaitMs !== null ? formatDurationCompact(speed.avgWaitMs, false, lang) : '—'}
                  </p>
                </div>
                <div className="bg-navy-900/60 border border-navy-600/50 rounded-xl p-2.5 text-center">
                  <p className="text-[10px] text-gray-400">{tr('متوسط العمل', 'Travail moy.')}</p>
                  <p className="text-xs font-extrabold text-cyan-300 mt-1 tabular-nums">
                    {speed.avgWorkMs !== null ? formatDurationCompact(speed.avgWorkMs, false, lang) : '—'}
                  </p>
                </div>
                <div className="bg-navy-900/60 border border-navy-600/50 rounded-xl p-2.5 text-center">
                  <p className="text-[10px] text-gray-400">{tr('متوسط الإجمالي', 'Total moy.')}</p>
                  <p className="text-xs font-extrabold text-emerald-300 mt-1 tabular-nums">
                    {speed.avgServiceMs !== null ? formatDurationCompact(speed.avgServiceMs, false, lang) : '—'}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="bg-navy-900/60 border border-navy-600/50 rounded-xl p-2">
                  <p className="text-xs font-extrabold text-emerald-400 tabular-nums">
                    {speed.within24hPct !== null ? `${speed.within24hPct}%` : '—'}
                  </p>
                  <p className="text-[10px] text-gray-400 mt-0.5">{tr('خلال 24 ساعة', 'Sous 24h')}</p>
                </div>
                <div className="bg-navy-900/60 border border-navy-600/50 rounded-xl p-2">
                  <p className="text-xs font-extrabold text-amber-300 tabular-nums">
                    {speed.over3DaysPct !== null ? `${speed.over3DaysPct}%` : '—'}
                  </p>
                  <p className="text-[10px] text-gray-400 mt-0.5">{tr('تجاوز 3 أيام', '> 3 jours')}</p>
                </div>
                <div className="bg-navy-900/60 border border-navy-600/50 rounded-xl p-2">
                  <p className="text-xs font-extrabold text-rose-400 tabular-nums">
                    {speed.over7DaysPct !== null ? `${speed.over7DaysPct}%` : '—'}
                  </p>
                  <p className="text-[10px] text-gray-400 mt-0.5">{tr('تجاوز أسبوع', '> 7 jours')}</p>
                </div>
              </div>

              {(speed.fastest || speed.slowest) && (
                <div className="grid grid-cols-2 gap-2">
                  {speed.fastest && (
                    <button
                      type="button"
                      onClick={() => setSelectedFault(speed.fastest!.fault)}
                      className="bg-navy-900/60 border border-navy-600/50 hover:border-emerald-500/40 rounded-xl p-2.5 text-start min-h-[44px] transition-colors"
                    >
                      <p className="text-[10px] text-gray-400">
                        {tr('أسرع إصلاح / تحويل', 'Plus rapide')}
                      </p>
                      <p className="text-xs font-extrabold text-emerald-300 mt-0.5 tabular-nums">
                        {formatDurationCompact(speed.fastest.ms, false, lang)}
                      </p>
                      <p className="text-[10px] text-gray-400 truncate mt-0.5">
                        {speed.fastest.fault.customerName}
                      </p>
                    </button>
                  )}
                  {speed.slowest && (
                    <button
                      type="button"
                      onClick={() => setSelectedFault(speed.slowest!.fault)}
                      className="bg-navy-900/60 border border-navy-600/50 hover:border-amber-500/40 rounded-xl p-2.5 text-start min-h-[44px] transition-colors"
                    >
                      <p className="text-[10px] text-gray-400">
                        {tr('أطول مدة خدمة', 'Plus long')}
                      </p>
                      <p className="text-xs font-extrabold text-amber-300 mt-0.5 tabular-nums">
                        {formatDurationCompact(speed.slowest.ms, false, lang)}
                      </p>
                      <p className="text-[10px] text-gray-400 truncate mt-0.5">
                        {speed.slowest.fault.customerName}
                      </p>
                    </button>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => onOpenVisits?.('all')}
                  className="bg-navy-900/60 border border-navy-600/50 hover:border-cyan-500/40 rounded-xl p-2.5 text-start min-h-[44px] transition-colors"
                >
                  <p className="text-[10px] text-gray-400 inline-flex items-center gap-1">
                    <CalendarCheck size={11} className="text-emerald-400" />
                    {tr('المهام المنجزة بالفترة', 'Tâches terminées')}
                  </p>
                  <p className="text-xs font-extrabold text-gray-100 mt-1 tabular-nums">
                    {productivity.completedVisitsCount} / {productivity.totalVisitsCount}
                  </p>
                </button>
                <div className="bg-navy-900/60 border border-navy-600/50 rounded-xl p-2.5 text-start">
                  <p className="text-[10px] text-gray-400 inline-flex items-center gap-1">
                    <Timer size={11} className="text-cyan-400" />
                    {tr('وقت العمل الفعلي المسجّل', 'Temps effectif cumulé')}
                  </p>
                  <p className="text-xs font-extrabold text-cyan-300 mt-1 tabular-nums">
                    {productivity.totalActualWorkMs > 0
                      ? formatDurationDetailed(productivity.totalActualWorkMs, lang)
                      : '—'}
                  </p>
                </div>
              </div>
            </div>

            {/* Backlog Snapshot */}
            <div className="card p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-gray-100 flex items-center gap-2">
                  <AlertTriangle size={16} className="text-orange-400" />
                  {tr('المتراكم المعلّق وأولوية المتابعة', 'Reliquat en attente & priorités')}
                </h3>
                {onOpenFaults && (
                  <button
                    type="button"
                    onClick={() => onOpenFaults({ status: 'open' })}
                    className="text-[11px] font-bold text-cyan-300 hover:text-cyan-200 inline-flex items-center gap-0.5 min-h-[36px]"
                  >
                    {tr(`عرض الكل (${backlog.pendingCount})`, `Voir tout (${backlog.pendingCount})`)}
                    <ChevronLeft size={14} className="ltr:rotate-180" />
                  </button>
                )}
              </div>

              {backlog.pendingItems.length === 0 ? (
                <p className="text-xs text-emerald-400 py-2 text-center font-semibold">
                  {tr('لا توجد أعطال معلّقة في المتراكم حالياً', 'Aucun dérangement en attente actuellement')}
                </p>
              ) : (
                <div className="space-y-2">
                  {backlog.pendingItems.slice(0, 4).map((item) => (
                    <button
                      key={item.fault.id}
                      type="button"
                      onClick={() => setSelectedFault(item.fault)}
                      className="w-full text-start bg-navy-900/60 border border-navy-600/50 hover:border-orange-500/40 rounded-xl px-3 py-2.5 min-h-[44px] flex items-center justify-between gap-2 transition-colors"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold text-gray-100 truncate">
                          {item.fault.customerName || tr('بدون اسم', 'Sans nom')}
                        </p>
                        <p className="text-[10px] text-gray-400 mt-0.5 tabular-nums truncate">
                          {[
                            item.areaCode,
                            item.pboNumber ? `PBO ${item.pboNumber}` : '',
                            `${tr('مسجّل:', 'Signalé :')} ${formatDateOnlySlash(item.origin)}`,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </div>
                      <div className="text-end shrink-0">
                        <p
                          className={`text-xs font-extrabold tabular-nums ${
                            item.isOver7Days
                              ? 'text-rose-400'
                              : item.isOver3Days
                                ? 'text-amber-300'
                                : 'text-orange-300'
                          }`}
                        >
                          {tr('منذ', 'Depuis')} {formatDurationCompact(item.ageMs, false, lang)}
                        </p>
                        <p className="text-[10px] text-gray-500">
                          {item.isOver7Days
                            ? tr('متأخر (+7 أيام)', 'Retard (+7 j)')
                            : item.isOver3Days
                              ? tr('متأخر (+3 أيام)', 'Retard (+3 j)')
                              : t.status.pending}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setActiveTab('reports')}
              className="w-full btn-primary py-3"
            >
              <FileDown size={17} />
              {tr(
                `إصدار ومعاينة التقرير الفرنسي PDF (${pdfModel.summary.totalRows} سجل)`,
                `Générer & aperçu du rapport PDF (${pdfModel.summary.totalRows} lignes)`
              )}
            </button>
          </div>
        )}

        {/* ==================== 2. ANALYTICS TAB ==================== */}
        {activeTab === 'analytics' && (
          <div className="space-y-4">
            {/* Scope switcher for Fault/Network Analysis */}
            <div className="card p-3 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-gray-300 inline-flex items-center gap-1.5">
                <Layers size={14} className="text-cyan-400 shrink-0" />
                {tr('نطاق تحليل الأعطال', 'Périmètre d’analyse')} ({faultAnalysis.scopeFaultsCount})
              </span>
              <div className="flex items-center gap-1 bg-navy-900 p-1 rounded-xl border border-navy-600/60 shrink-0">
                <button
                  type="button"
                  onClick={() => setAnalysisScope('period')}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-colors whitespace-nowrap ${
                    analysisScope === 'period'
                      ? 'bg-cyan-500/20 text-cyan-300'
                      : 'text-gray-400 hover:text-gray-200'
                  }`}
                >
                  {tr('الفترة المحددة', 'Période')}
                </button>
                <button
                  type="button"
                  onClick={() => setAnalysisScope('all')}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-colors whitespace-nowrap ${
                    analysisScope === 'all'
                      ? 'bg-cyan-500/20 text-cyan-300'
                      : 'text-gray-400 hover:text-gray-200'
                  }`}
                >
                  {tr('كل السجل', 'Tout l’historique')}
                </button>
              </div>
            </div>

            {/* 7-day & 6-month charts */}
            <div className="card p-4">
              <h3 className="text-sm font-bold text-gray-100 mb-2 flex items-center gap-2">
                <CalendarDays size={16} className="text-cyan-400" />
                {tr('المسجّل مقابل المعالج (آخر 7 أيام)', 'Signalés vs Traités (7 derniers jours)')}
              </h3>
              <DualTrendBars data={productivity.last7DaysSeries} />
            </div>

            <div className="card p-4">
              <h3 className="text-sm font-bold text-gray-100 mb-2 flex items-center gap-2">
                <BarChart3 size={16} className="text-purple-400" />
                {tr('المسجّل مقابل المعالج (آخر 6 أشهر)', 'Signalés vs Traités (6 derniers mois)')}
              </h3>
              <DualTrendBars data={productivity.last6MonthsSeries} />
            </div>

            {/* Top Fault Types */}
            <div className="card p-4">
              <h3 className="text-sm font-bold text-gray-100 mb-3 flex items-center gap-2">
                <AlertTriangle size={16} className="text-orange-400" />
                {tr('أكثر أنواع الأعطال', 'Types les plus fréquents')}
              </h3>
              {faultAnalysis.topTypes.length === 0 ? (
                <p className="text-xs text-gray-500 py-3 text-center">
                  {tr('لا توجد بيانات في هذا النطاق', 'Aucune donnée sur cette plage')}
                </p>
              ) : (
                faultAnalysis.topTypes.map((item, i) => (
                  <BarRow
                    key={item.type}
                    label={item.type}
                    count={item.count}
                    max={faultAnalysis.topTypes[0].count}
                    color={i === 0 ? 'bg-orange-400' : 'bg-orange-400/50'}
                    onClick={onOpenFaults ? () => onOpenFaults({ faultType: item.type }) : undefined}
                  />
                ))
              )}
            </div>

            {/* Top Areas */}
            <div className="card p-4">
              <h3 className="text-sm font-bold text-gray-100 mb-3 flex items-center gap-2">
                <MapPin size={16} className="text-sky-400" />
                {tr('أكثر الأحياء تأثراً', 'Zones les plus impactées')}
              </h3>
              {faultAnalysis.topAreas.length === 0 ? (
                <p className="text-xs text-gray-500 py-3 text-center">
                  {tr('لا توجد بيانات في هذا النطاق', 'Aucune donnée sur cette plage')}
                </p>
              ) : (
                faultAnalysis.topAreas.map((item, i) => (
                  <BarRow
                    key={item.label}
                    label={item.label}
                    count={item.count}
                    max={faultAnalysis.topAreas[0].count}
                    color={i === 0 ? 'bg-sky-400' : 'bg-sky-400/50'}
                    onClick={
                      item.areaId && onOpenArea
                        ? () => onOpenArea(item.areaId!)
                        : onOpenFaults
                          ? () => onOpenFaults({ status: 'all' })
                          : undefined
                    }
                  />
                ))
              )}
            </div>

            {/* Top PBOs & Repeat PBOs */}
            <div className="card p-4 space-y-4">
              <div>
                <h3 className="text-sm font-bold text-gray-100 mb-3 flex items-center gap-2">
                  <Box size={16} className="text-purple-400" />
                  {tr('أكثر علب PBO أعطالاً', 'Boîtiers PBO les plus sollicités')}
                </h3>
                {faultAnalysis.topPbos.length === 0 ? (
                  <p className="text-xs text-gray-500 py-2 text-center">
                    {tr('لا توجد بيانات بعد', 'Aucune donnée pour le moment')}
                  </p>
                ) : (
                  faultAnalysis.topPbos.map((item, i) => (
                    <BarRow
                      key={item.label}
                      label={item.label}
                      count={item.count}
                      max={faultAnalysis.topPbos[0].count}
                      color={i === 0 ? 'bg-purple-400' : 'bg-purple-400/50'}
                      onClick={() => {
                        if (item.pboId && onOpenPbo) onOpenPbo(item.pboId);
                        else onOpenFaults?.({ pboNumber: item.pboNumber, areaId: item.areaId });
                      }}
                    />
                  ))
                )}
              </div>

              {(faultAnalysis.recurringPbos.length > 0 ||
                faultAnalysis.recurringLandlines.length > 0 ||
                faultAnalysis.recurringAreaTypes.length > 0) && (
                <div className="pt-3 border-t border-navy-700/80 space-y-2">
                  <h4 className="text-xs font-bold text-amber-300 flex items-center gap-1.5">
                    <Repeat size={14} />
                    {tr('التكرار على نفس العلبة أو الخط أو الحي', 'Récidives PBO, ligne ou zone')}
                  </h4>
                  {faultAnalysis.recurringPbos.map((item) => (
                    <button
                      key={`rpbo:${item.label}`}
                      type="button"
                      onClick={() => {
                        if (item.pboId && onOpenPbo) onOpenPbo(item.pboId);
                        else onOpenFaults?.({ pboNumber: item.pboNumber, areaId: item.areaId });
                      }}
                      className="w-full text-start bg-navy-900/60 border border-navy-600/60 hover:border-purple-400/50 rounded-xl px-3 py-2 min-h-[44px] flex items-center justify-between gap-2 transition-colors"
                    >
                      <span className="text-xs font-bold text-gray-100 truncate">
                        {tr('تكرار على', 'Récurrence sur')} {item.label}
                      </span>
                      <span className="text-xs font-extrabold text-purple-300 tabular-nums shrink-0">
                        {item.count} {tr('أعطال', 'fois')}
                      </span>
                    </button>
                  ))}
                  {faultAnalysis.recurringLandlines.map((item) => (
                    <button
                      key={`ll:${item.landline}`}
                      type="button"
                      onClick={() => onOpenFaults?.({ landline: item.landline })}
                      className="w-full text-start bg-navy-900/60 border border-navy-600/60 hover:border-amber-400/50 rounded-xl px-3 py-2 min-h-[44px] flex items-center justify-between gap-2 transition-colors"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-gray-100 truncate">
                          {item.ownerName} · <span dir="ltr" className="text-emerald-400">{item.landline}</span>
                        </p>
                        <p className="text-[10px] text-gray-400 truncate">
                          {tr('آخر عطل:', 'Dernier :')} {item.latestType}
                        </p>
                      </div>
                      <span className="text-xs font-extrabold text-amber-300 tabular-nums shrink-0">
                        {item.count} {tr('مرات', 'fois')}
                      </span>
                    </button>
                  ))}
                  {faultAnalysis.recurringAreaTypes.map((item) => (
                    <button
                      key={`rat:${item.areaId}:${item.faultType}`}
                      type="button"
                      onClick={() =>
                        onOpenFaults?.({ areaId: item.areaId, faultType: item.faultType })
                      }
                      className="w-full text-start bg-navy-900/60 border border-navy-600/60 hover:border-cyan-400/50 rounded-xl px-3 py-2 min-h-[44px] flex items-center justify-between gap-2 transition-colors"
                    >
                      <span className="text-xs font-bold text-gray-100 truncate">
                        {item.faultType} {tr('في حي', 'zone')} <span dir="ltr">{item.areaCode}</span>
                      </span>
                      <span className="text-xs font-extrabold text-cyan-300 tabular-nums shrink-0">
                        {item.count} {tr('مرات', 'fois')}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Signal dBm Analysis */}
            <div className="card p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-gray-100 flex items-center gap-2">
                  <Signal size={16} className="text-emerald-400" />
                  {tr('تحليل قياسات الإشارة (dBm)', 'Analyse des signaux (dBm)')}
                </h3>
                <span className="text-[11px] text-gray-400 tabular-nums">
                  {faultAnalysis.signalStats.count} {tr('قياس', 'mesures')}
                </span>
              </div>

              {faultAnalysis.signalStats.count === 0 ? (
                <p className="text-xs text-gray-500 py-2 text-center">
                  {tr('لا توجد قياسات dBm مسجّلة في هذا النطاق', 'Aucune mesure dBm sur cette plage')}
                </p>
              ) : (
                <>
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="bg-navy-900/60 border border-navy-600/50 rounded-xl p-2.5">
                      <p className="text-[10px] text-gray-400">{tr('المتوسط', 'Moyenne')}</p>
                      <p dir="ltr" className="text-xs font-extrabold text-cyan-300 mt-1 tabular-nums">
                        {faultAnalysis.signalStats.avgDbm} dBm
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={!faultAnalysis.signalStats.bestFault}
                      onClick={() =>
                        faultAnalysis.signalStats.bestFault &&
                        setSelectedFault(faultAnalysis.signalStats.bestFault)
                      }
                      className="bg-navy-900/60 border border-navy-600/50 hover:border-emerald-500/40 rounded-xl p-2.5 transition-colors"
                    >
                      <p className="text-[10px] text-gray-400">{tr('أقوى إشارة', 'Meilleur signal')}</p>
                      <p dir="ltr" className="text-xs font-extrabold text-emerald-400 mt-1 tabular-nums">
                        {faultAnalysis.signalStats.bestDbm} dBm
                      </p>
                    </button>
                    <button
                      type="button"
                      disabled={!faultAnalysis.signalStats.worstFault}
                      onClick={() =>
                        faultAnalysis.signalStats.worstFault &&
                        setSelectedFault(faultAnalysis.signalStats.worstFault)
                      }
                      className="bg-navy-900/60 border border-navy-600/50 hover:border-rose-500/40 rounded-xl p-2.5 transition-colors"
                    >
                      <p className="text-[10px] text-gray-400">{tr('أضعف إشارة', 'Plus faible')}</p>
                      <p dir="ltr" className="text-xs font-extrabold text-rose-400 mt-1 tabular-nums">
                        {faultAnalysis.signalStats.worstDbm} dBm
                      </p>
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-gray-400 tabular-nums">
                    <span className="text-emerald-300">
                      {tr(`جيدة (${SIGNAL_GOOD_DBM} أو أقوى):`, `Bon (${SIGNAL_GOOD_DBM} ou plus fort) :`)} {faultAnalysis.signalStats.strongCount}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="text-amber-300">
                      {tr('متوسطة:', 'Moyen :')} {faultAnalysis.signalStats.moderateCount}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="text-rose-400">
                      {tr(`ضعيفة (نحو ${SIGNAL_WORST_DBM}):`, `Faible (vers ${SIGNAL_WORST_DBM}) :`)} {faultAnalysis.signalStats.weakFaults.length}
                    </span>
                  </div>

                  {faultAnalysis.signalStats.weakFaults.length > 0 && (
                    <div className="space-y-1.5 pt-1">
                      <p className="text-[11px] font-bold text-rose-300">
                        {tr('خطوط بإشارة ضعيفة للمراجعة', 'Lignes à signal faible à vérifier')}
                      </p>
                      {faultAnalysis.signalStats.weakFaults.slice(0, 4).map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setSelectedFault(f)}
                          className="w-full text-start bg-navy-900/60 border border-navy-600/50 hover:border-rose-500/40 rounded-xl px-3 py-2 min-h-[44px] flex items-center justify-between gap-2 transition-colors"
                        >
                          <span className="text-xs font-bold text-gray-200 truncate">
                            {f.customerName} {f.pboNumber ? `· PBO ${f.pboNumber}` : ''}
                          </span>
                          <SignalBadge fault={f} compact />
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Consumed Materials Analysis */}
            <div className="card p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-gray-100 flex items-center gap-2">
                  <Package size={16} className="text-cyan-400" />
                  {tr('مواد الإصلاح المستهلكة', 'Matériels consommés')}
                </h3>
                {faultAnalysis.materialsStats.source === 'notes_only' && (
                  <span className="text-[10px] text-gray-400">
                    {tr('مستخرجة من الملاحظات والحلول', 'Extrait des notes/solutions')}
                  </span>
                )}
              </div>
              {faultAnalysis.materialsStats.entries.length === 0 ? (
                <p className="text-xs text-gray-500 py-2 text-center">
                  {tr(
                    'لا توجد مواد مستهلكة مسجّلة في ملاحظات أو حلول الأعطال ضمن هذا النطاق',
                    'Aucun matériel mentionné sur cette plage'
                  )}
                </p>
              ) : (
                <div className="space-y-1.5">
                  {faultAnalysis.materialsStats.entries.map((entry, idx) => (
                    <BarRow
                      key={entry.name}
                      label={entry.name}
                      count={entry.count}
                      max={faultAnalysis.materialsStats.entries[0].count}
                      color={idx === 0 ? 'bg-cyan-400' : 'bg-cyan-400/50'}
                      onClick={() => setSelectedFault(entry.faults[0])}
                    />
                  ))}
                </div>
              )}
            </div>

            {/* Teams & Transfers (ST / ACTEL) */}
            <div className="card p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-gray-100 flex items-center gap-2">
                  <Send size={16} className="text-sky-400" />
                  {tr('الجهات والتحويلات (ST / ACTEL)', 'Équipes & transferts (ST / ACTEL)')}
                </h3>
                <span className="text-[11px] font-bold text-sky-300 tabular-nums">
                  {faultAnalysis.transferTimeline.length} {tr('تحويل', 'transferts')}
                </span>
              </div>

              {faultAnalysis.teamStats.length === 0 ? (
                <p className="text-xs text-gray-500 py-2 text-center">
                  {tr('لا توجد عمليات تحويل إلى ST أو ACTEL في هذا النطاق', 'Aucun transfert ST ou ACTEL sur cette plage')}
                </p>
              ) : (
                <>
                  <div className="space-y-2">
                    {faultAnalysis.teamStats.map((item) => (
                      <div
                        key={item.team}
                        className="bg-navy-900/60 border border-navy-600/50 rounded-xl p-3 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => onOpenFaults?.({ transferredTeam: item.team })}
                            className="text-sm font-extrabold text-sky-300 hover:text-sky-200 inline-flex items-center gap-1"
                          >
                            <span>{item.team}</span>
                            <ChevronLeft size={14} className="ltr:rotate-180" />
                          </button>
                          <span className="text-[11px] text-gray-400 tabular-nums">
                            {tr('متوسط المعالجة:', 'Délai moy. :')}{' '}
                            {item.avgHandlingMs !== null
                              ? formatDurationCompact(item.avgHandlingMs, false, lang)
                              : tr('محوّل للجهة', 'En cours équipe')}
                          </span>
                        </div>
                        <div className="grid grid-cols-3 gap-1.5 text-center">
                          <button
                            type="button"
                            onClick={() => onOpenFaults?.({ transferredTeam: item.team })}
                            className="bg-navy-800/80 border border-navy-600/60 hover:border-cyan-500/40 rounded-lg py-1.5 px-2 transition-colors"
                          >
                            <p className="text-sm font-extrabold text-gray-100 tabular-nums">
                              {item.totalFaults}
                            </p>
                            <p className="text-[10px] text-gray-400">{tr('إجمالي المحوّلة', 'Total transférés')}</p>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onOpenFaults?.({ transferredTeam: item.team, transferredOpenOnly: true })
                            }
                            className="bg-navy-800/80 border border-navy-600/60 hover:border-sky-500/40 rounded-lg py-1.5 px-2 transition-colors"
                          >
                            <p className="text-sm font-extrabold text-sky-300 tabular-nums">
                              {item.openAtTeamFaults}
                            </p>
                            <p className="text-[10px] text-gray-400">{tr('عهدة الجهة حالياً', 'Chez équipe')}</p>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onOpenFaults?.({ transferredTeam: item.team, status: 'completed' })
                            }
                            className="bg-navy-800/80 border border-navy-600/60 hover:border-emerald-500/40 rounded-lg py-1.5 px-2 transition-colors"
                          >
                            <p className="text-sm font-extrabold text-emerald-400 tabular-nums">
                              {item.completedFaults}
                            </p>
                            <p className="text-[10px] text-gray-400">{tr('مغلق بعد العودة', 'Clôturés retour')}</p>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="space-y-1.5 pt-1">
                    {faultAnalysis.transferTimeline.slice(0, 6).map((entry) => (
                      <button
                        key={entry.key}
                        type="button"
                        onClick={() => setSelectedFault(entry.fault)}
                        className="w-full text-start bg-navy-900/60 border border-navy-600/50 hover:border-sky-500/40 rounded-xl px-3 py-2 min-h-[44px] flex items-center justify-between gap-2 transition-colors"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-bold text-gray-100 truncate">
                            <span className="text-sky-300">{entry.toTeam}</span> ·{' '}
                            {entry.fault.customerName}
                          </p>
                          <p className="text-[10px] text-gray-400 mt-0.5 tabular-nums truncate">
                            {formatDateTime(entry.transferredAt, lang)} ·{' '}
                            {formatDurationCompact(entry.durationMs, false, lang)}
                          </p>
                        </div>
                        {entry.isActive ? (
                          <span className="text-[10px] font-bold text-sky-300 shrink-0">
                            {tr(`لدى ${entry.toTeam}`, `Chez ${entry.toTeam}`)}
                          </span>
                        ) : (
                          <FaultStatusBadge status={entry.fault.status} />
                        )}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>

            {/* Full Pending Backlog Age Breakdown */}
            <div className="card p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-gray-100 flex items-center gap-2">
                  <Clock size={16} className="text-amber-400" />
                  {tr('تفاصيل المتراكم المعلّق', 'Détail du reliquat en attente')} ({backlog.pendingCount})
                </h3>
                <span className="text-[11px] text-gray-400 tabular-nums">
                  {tr('متوسط العمر:', 'Âge moy. :')}{' '}
                  {backlog.avgPendingAgeMs !== null
                    ? formatDurationCompact(backlog.avgPendingAgeMs, false, lang)
                    : '—'}
                </span>
              </div>
              {backlog.pendingItems.length === 0 ? (
                <p className="text-xs text-emerald-400 py-2 text-center">
                  {tr('لا توجد أعطال معلقة', 'Aucun dérangement en attente')}
                </p>
              ) : (
                <div className="space-y-1.5">
                  {backlog.pendingItems.map((item) => (
                    <button
                      key={item.fault.id}
                      type="button"
                      onClick={() => setSelectedFault(item.fault)}
                      className="w-full text-start bg-navy-900/60 border border-navy-600/50 hover:border-amber-400/50 rounded-xl px-3 py-2 min-h-[44px] flex items-center justify-between gap-2 transition-colors"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-gray-100 truncate">
                          {item.fault.customerName}
                        </p>
                        <p className="text-[10px] text-gray-400 tabular-nums truncate">
                          {[
                            item.areaCode,
                            item.pboNumber ? `PBO ${item.pboNumber}` : '',
                            formatDateOnlySlash(item.origin),
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </div>
                      <span
                        className={`text-[11px] font-extrabold tabular-nums shrink-0 ${
                          item.isOver7Days
                            ? 'text-rose-400'
                            : item.isOver3Days
                              ? 'text-amber-300'
                              : 'text-gray-300'
                        }`}
                      >
                        {formatDurationCompact(item.ageMs, false, lang)}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ==================== 3. FRENCH PDF REPORTS TAB ==================== */}
        {activeTab === 'reports' && (
          <div className="space-y-4">
            <div className="card p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-gray-100">
                    {tr('محرك التقارير الرسمية (بالفرنسية 100%)', 'Générateur de rapports officiels (100% Français)')}
                  </h2>
                  <p className="text-[11px] text-gray-400 mt-0.5 leading-relaxed">
                    {tr(
                      'يتضمن الأعطال المعالجة والمحوّلة إلى ST و ACTEL خلال الفترة بالإضافة إلى الأعطال المعلقة السابقة، مع عرض التواريخ فقط ودمج قياس dBm بجانب Rétabli ✓.',
                      'Inclut les dérangements rétablis, transférés (ST / ACTEL) sur la période ainsi que les dossiers en attente, avec dates seules et mesure dBm.'
                    )}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={pdfExporting}
                  onClick={() => void handleDownloadPdf()}
                  className="btn-primary py-3 w-full disabled:opacity-60"
                >
                  {pdfExporting ? <Loader2 size={17} className="animate-spin" /> : <FileDown size={17} />}
                  {pdfExporting
                    ? tr('جارٍ إنشاء وحفظ PDF...', 'Enregistrement du PDF...')
                    : tr('Télécharger PDF (تحميل PDF)', 'Télécharger PDF')}
                </button>
                <button
                  type="button"
                  onClick={handlePrintPdf}
                  className="btn-ghost py-3 w-full border border-navy-600"
                >
                  <Printer size={17} />
                  Imprimer / Sauvegarder PDF
                </button>
              </div>

              {pdfFeedback && (
                <div
                  className={`rounded-xl px-3.5 py-3 border space-y-2 ${
                    pdfFeedback.type === 'success'
                      ? 'text-emerald-200 bg-emerald-500/10 border-emerald-500/35'
                      : 'text-red-200 bg-red-500/10 border-red-500/35'
                  }`}
                >
                  <p className="text-xs font-semibold leading-relaxed">{pdfFeedback.message}</p>
                  {pdfFeedback.exportResult && (
                    <div className="text-[11px] text-gray-300 space-y-0.5 tabular-nums" dir="ltr">
                      <p className="font-bold text-gray-100 truncate">
                        {pdfFeedback.exportResult.fileName}
                      </p>
                      <p className="text-gray-400">
                        {pdfFeedback.exportResult.location} ·{' '}
                        {(pdfFeedback.exportResult.bytesWritten / 1024).toFixed(1)} KB
                      </p>
                    </div>
                  )}
                  {pdfFeedback.exportResult?.platform === 'android' &&
                    pdfFeedback.exportResult.uri && (
                      <div className="flex items-center gap-2 pt-1 flex-wrap">
                        <button
                          type="button"
                          onClick={() => void handleOpenSavedPdf()}
                          className="min-h-[36px] px-3 rounded-lg bg-emerald-500/20 border border-emerald-400/40 text-xs font-bold text-emerald-100 inline-flex items-center gap-1.5"
                        >
                          <ExternalLink size={14} />
                          <span>{tr('فتح PDF', 'Ouvrir PDF')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleShareSavedPdf()}
                          className="min-h-[36px] px-3 rounded-lg bg-navy-800 border border-navy-600 text-xs font-bold text-cyan-200 inline-flex items-center gap-1.5"
                        >
                          <Share2 size={14} />
                          <span>{tr('مشاركة PDF', 'Partager PDF')}</span>
                        </button>
                      </div>
                    )}
                </div>
              )}
            </div>

            {/* Live French A4 Preview Sheet (always 100% French LTR) */}
            <div
              dir="ltr"
              lang="fr"
              data-pdf-preview="true"
              className="bg-white text-slate-900 rounded-2xl border border-slate-300 shadow-card overflow-hidden"
            >
              <div className="bg-[#0a162a] text-white px-4 py-3.5 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="text-sm font-extrabold">{pdfModel.summary.reportTitle}</h3>
                  <p className="text-[11px] text-cyan-200 mt-0.5 truncate">
                    {pdfModel.summary.subtitle} · {pdfModel.summary.periodLabel}
                  </p>
                </div>
                <div className="text-right text-[10px] text-slate-300 shrink-0 tabular-nums">
                  <p>Généré le {pdfModel.summary.generatedDate}</p>
                  <p className="font-bold text-white mt-0.5">
                    {pdfModel.summary.totalRows} intervention(s)
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5 p-3 bg-slate-50 border-b border-slate-200 text-center">
                {[
                  { label: 'Signalés', val: pdfModel.summary.reportedInPeriodCount, cls: 'text-cyan-700' },
                  { label: 'Rétabli', val: pdfModel.summary.directCompletedCount, cls: 'text-emerald-700' },
                  { label: 'ST', val: pdfModel.summary.stCount, cls: 'text-sky-700' },
                  { label: 'ACTEL', val: pdfModel.summary.actelCount, cls: 'text-blue-700' },
                  { label: 'En attente', val: pdfModel.summary.pendingBacklogCount, cls: 'text-amber-700' },
                  { label: 'Résolution', val: `${pdfModel.summary.completionRate}%`, cls: 'text-slate-900' },
                ].map((k) => (
                  <div
                    key={k.label}
                    className="bg-white border border-slate-200 rounded-lg py-1.5 px-1"
                  >
                    <p className={`text-sm font-extrabold tabular-nums ${k.cls}`}>{k.val}</p>
                    <p className="text-[9px] font-semibold text-slate-500 truncate">{k.label}</p>
                  </div>
                ))}
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-[11px] border-collapse">
                  <thead>
                    <tr className="bg-slate-100 text-slate-700 border-b border-slate-300">
                      <th className="px-2.5 py-2 text-left font-bold whitespace-nowrap">Client</th>
                      <th className="px-2.5 py-2 text-left font-bold whitespace-nowrap">Téléphone</th>
                      <th className="px-2.5 py-2 text-left font-bold whitespace-nowrap">Mobile</th>
                      <th className="px-2.5 py-2 text-left font-bold whitespace-nowrap">Adresse</th>
                      <th className="px-2.5 py-2 text-left font-bold whitespace-nowrap">Date de signalisation</th>
                      <th className="px-2.5 py-2 text-left font-bold whitespace-nowrap">Date clôture</th>
                      <th className="px-2.5 py-2 text-left font-bold whitespace-nowrap">Résultat</th>
                      <th className="px-2.5 py-2 text-left font-bold whitespace-nowrap">Observations</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {pdfModel.rows.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="px-3 py-6 text-center text-slate-500">
                          Aucune intervention enregistrée pour cette période.
                        </td>
                      </tr>
                    ) : (
                      pdfModel.rows.map((row, idx) => {
                        const faultObj = faults.find((f) => f.id === row.faultId);
                        return (
                          <tr
                            key={row.faultId}
                            onClick={() => faultObj && setSelectedFault(faultObj)}
                            className={`cursor-pointer hover:bg-cyan-50/70 transition-colors ${
                              idx % 2 === 1 ? 'bg-slate-50/70' : 'bg-white'
                            }`}
                          >
                            <td className="px-2.5 py-2 font-semibold text-slate-900 whitespace-nowrap">
                              {row.client}
                            </td>
                            <td className="px-2.5 py-2 tabular-nums text-slate-700 whitespace-nowrap">
                              {row.telephone}
                            </td>
                            <td className="px-2.5 py-2 tabular-nums text-slate-700 whitespace-nowrap">
                              {row.mobile}
                            </td>
                            <td className="px-2.5 py-2 text-slate-700 whitespace-nowrap">
                              {row.adresse}
                            </td>
                            <td className="px-2.5 py-2 tabular-nums text-slate-700 whitespace-nowrap">
                              {row.dateSignalement}
                            </td>
                            <td className="px-2.5 py-2 tabular-nums text-slate-700 whitespace-nowrap">
                              {row.dateCloture}
                            </td>
                            <td className="px-2.5 py-2 whitespace-nowrap font-bold tabular-nums">
                              {row.outcomeKind === 'direct_completed' ? (
                                <span className="text-emerald-700">
                                  Rétabli ✓{' '}
                                  {row.signalDbmText && (
                                    <span className="text-slate-800 font-semibold">
                                      {row.signalDbmText}
                                    </span>
                                  )}
                                </span>
                              ) : row.outcomeKind === 'pending' ? (
                                <span className="text-amber-700">
                                  En attente
                                  {row.signalDbmText ? ` · ${row.signalDbmText}` : ''}
                                </span>
                              ) : (
                                <span className="text-sky-700">
                                  {row.resultatLabel}
                                  {row.signalDbmText ? ` · ${row.signalDbmText}` : ''}
                                </span>
                              )}
                            </td>
                            <td className="px-2.5 py-2 text-slate-600 max-w-[240px] truncate">
                              {row.observations}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* ==================== 4. SMART WORK MEMORY TAB ==================== */}
        {activeTab === 'memory' && (
          <div className="space-y-4">
            <div className="card p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-gray-100 flex items-center gap-2">
                  <Lightbulb size={16} className="text-emerald-400" />
                  {tr('ذاكرة العمل والخبرة الميدانية', 'Mémoire terrain & retours d’expérience')}
                </h2>
                <span className="text-[11px] text-gray-400 tabular-nums">
                  {memory.solutionRecords.length} {tr('سجل خبرة', 'fiches')}
                </span>
              </div>

              <div className="relative">
                <Search size={14} className="absolute start-3 top-1/2 -translate-y-1/2 text-gray-500" />
                <input
                  className="input !py-2.5 !ps-9 !pe-8 text-xs"
                  placeholder={tr(
                    'ابحث عن عطل، PBO، حي، حل سابق، أو dBm...',
                    'Rechercher dérangement, PBO, zone, solution, dBm...'
                  )}
                  value={solutionSearch}
                  onChange={(e) => setSolutionSearch(e.target.value)}
                />
                {solutionSearch !== '' && (
                  <button
                    type="button"
                    onClick={() => setSolutionSearch('')}
                    className="absolute end-1.5 top-1/2 -translate-y-1/2 p-1.5 rounded-md text-gray-400 hover:text-gray-100"
                    aria-label={tr('مسح البحث', 'Effacer la recherche')}
                  >
                    <X size={14} />
                  </button>
                )}
              </div>

              {/* Similar Fault Retrieval selector */}
              {faults.length > 0 && (
                <div>
                  <label className="label text-[11px] flex items-center gap-1.5">
                    <Sparkles size={12} className="text-cyan-400" />
                    {tr(
                      'استرجاع أعطال مشابهة لعطل محدد (حسب الصندوق والحي ونوع العطل)',
                      'Retrouver des cas similaires (même PBO, zone ou type)'
                    )}
                  </label>
                  <div className="flex gap-2">
                    <select
                      className="input text-xs flex-1"
                      value={referenceFaultId}
                      onChange={(e) => setReferenceFaultId(e.target.value)}
                    >
                      <option value="">{tr('— كل سجلات الذاكرة الميدانية —', '— Toute la mémoire terrain —')}</option>
                      {faults.slice(0, 60).map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.customerName}
                          {f.pboNumber ? ` · PBO ${f.pboNumber}` : ''}
                          {f.actualFaultType || f.faultType
                            ? ` · ${f.actualFaultType || f.faultType}`
                            : ''}
                        </option>
                      ))}
                    </select>
                    {referenceFaultId && (
                      <button
                        type="button"
                        onClick={() => setReferenceFaultId('')}
                        className="btn-ghost !px-3 text-xs"
                      >
                        {t.common.cancel}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Matching Solutions & Similar Faults */}
            <div className="card p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-gray-200">
                  {referenceFault
                    ? tr(
                        `الأعطال المشابهة لـ "${referenceFault.customerName}" (${memoryMatches.length})`,
                        `Cas similaires à « ${referenceFault.customerName} » (${memoryMatches.length})`
                      )
                    : tr(`نتائج الذاكرة والحلول (${memoryMatches.length})`, `Résultats et solutions (${memoryMatches.length})`)}
                </h3>
              </div>

              {memoryMatches.length === 0 ? (
                <p className="text-xs text-gray-500 py-4 text-center">
                  {referenceFault
                    ? tr('لا توجد أعطال سابقة تطابق نفس PBO أو الحي أو نوع العطل', 'Aucun cas similaire sur même PBO, zone ou type')
                    : solutionSearch
                      ? tr('لا توجد سجلات مطابقة في الذاكرة', 'Aucune fiche correspondante')
                      : tr('سجّل الحلول وقياسات الإشارة عند إكمال الأعطال لبناء ذاكرة العمل', 'Enregistrez les solutions et mesures dBm lors de la clôture')}
                </p>
              ) : (
                <div className="space-y-2">
                  {memoryMatches.slice(0, 15).map(({ fault: f, reasons }) => {
                    const { area, pbo } = resolvers.resolveFaultLinks(f);
                    const workMs = getWorkDurationMs(f);
                    const summaryText =
                      f.solution?.trim() ||
                      f.completionNotes?.trim() ||
                      f.notes?.trim() ||
                      f.description?.trim();
                    return (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setSelectedFault(f)}
                        className="w-full text-start bg-navy-900/60 border border-navy-600/50 hover:border-emerald-500/40 rounded-xl px-3 py-2.5 min-h-[44px] transition-colors"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-cyan-300 truncate">
                            {f.actualFaultType || f.faultType || f.customerName}
                          </span>
                          <span className="text-[10px] text-gray-500 tabular-nums shrink-0">
                            {formatDateOnlySlash(f.date)}
                          </span>
                        </div>
                        {summaryText && (
                          <p className="text-xs text-emerald-300 mt-1 line-clamp-2">{summaryText}</p>
                        )}
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px] text-gray-400">
                          <span>{f.customerName}</span>
                          {area && <span dir="ltr">· {area.code}</span>}
                          {(pbo?.number || f.pboNumber) && (
                            <span>· PBO {pbo?.number || f.pboNumber}</span>
                          )}
                          <SignalBadge fault={f} compact />
                          {workMs !== null && workMs > 0 && (
                            <span className="text-cyan-300">· {formatDurationCompact(workMs, false, lang)}</span>
                          )}
                          {reasons.length > 0 && (
                            <span className="text-amber-300">· {reasons.join(' · ')}</span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* PBO & Area Historical Memory */}
            <div className="card p-4 space-y-3">
              <h3 className="text-sm font-bold text-gray-100 flex items-center gap-2">
                <History size={16} className="text-purple-400" />
                {tr('ذاكرة الصناديق والمناطق المتكررة', 'Historique PBO & zones récurrentes')}
              </h3>

              {memory.pboPatterns.length === 0 && memory.areaPatterns.length === 0 ? (
                <p className="text-xs text-gray-500 py-3 text-center">
                  {tr(
                    'تظهر هنا أنماط الأعطال عند تكرر الأعطال على نفس الصندوق PBO أو نفس الحي',
                    'Les tendances apparaissent lors de récurrences sur un PBO ou une zone'
                  )}
                </p>
              ) : (
                <div className="space-y-2">
                  {memory.pboPatterns.slice(0, 6).map((p) => (
                    <button
                      key={p.key}
                      type="button"
                      onClick={() => {
                        if (p.pboId && onOpenPbo) onOpenPbo(p.pboId);
                        else setSelectedFault(p.latestFault);
                      }}
                      className="w-full text-start bg-navy-900/60 border border-navy-600/50 hover:border-purple-400/50 rounded-xl px-3 py-2.5 min-h-[44px] flex items-center justify-between gap-2 transition-colors"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-gray-100 truncate">{p.label}</p>
                        <p className="text-[10px] text-gray-400 mt-0.5 truncate">
                          {tr('الشائع:', 'Fréquent :')} {p.topFaultType}
                          {p.avgDbm !== null ? ` · ${tr('متوسط', 'moy.')} ${p.avgDbm} dBm` : ''}
                        </p>
                      </div>
                      <span className="text-xs font-extrabold text-purple-300 tabular-nums shrink-0">
                        {p.totalFaults} {tr('أعطال', 'cas')}
                      </span>
                    </button>
                  ))}

                  {memory.areaPatterns.slice(0, 5).map((a) => (
                    <button
                      key={a.key}
                      type="button"
                      onClick={() => {
                        if (a.areaId && onOpenArea) onOpenArea(a.areaId);
                        else setSelectedFault(a.latestFault);
                      }}
                      className="w-full text-start bg-navy-900/60 border border-navy-600/50 hover:border-sky-400/50 rounded-xl px-3 py-2.5 min-h-[44px] flex items-center justify-between gap-2 transition-colors"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-gray-100 truncate">
                          {tr('حي', 'Zone')} <span dir="ltr">{a.areaCode}</span>
                        </p>
                        <p className="text-[10px] text-gray-400 mt-0.5 truncate">
                          {tr('الأكثر تكراراً:', 'Plus fréquent :')} {a.topFaultType}
                          {a.avgDbm !== null ? ` · ${tr('متوسط', 'moy.')} ${a.avgDbm} dBm` : ''}
                        </p>
                      </div>
                      <span className="text-xs font-extrabold text-sky-300 tabular-nums shrink-0">
                        {a.totalFaults} {tr('أعطال', 'cas')}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {selectedFault && (
        <FaultDetailView
          fault={selectedFault}
          onClose={() => setSelectedFault(null)}
          onOpenArea={onOpenArea}
          onOpenPbo={onOpenPbo}
          onOpenLine={(target) => {
            setSelectedFault(null);
            setSelectedLine(target);
          }}
          onCreateFaultForLine={
            onOpenFaults
              ? (prefill) => {
                  setSelectedFault(null);
                  onOpenFaults({ openCreate: true, prefill });
                }
              : undefined
          }
          onOpenFaultsByType={onOpenFaults ? (tVal) => onOpenFaults({ faultType: tVal }) : undefined}
          onOpenFaultsByStatus={onOpenFaults ? (s) => onOpenFaults({ status: s }) : undefined}
          onOpenFault={(f) => setSelectedFault(f)}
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
          onCreateFaultForLine={
            onOpenFaults
              ? (prefill) => {
                  setSelectedLine(null);
                  onOpenFaults({ openCreate: true, prefill });
                }
              : undefined
          }
        />
      )}
      {overdueModalOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={tr('الأعطال المنتظرة أكثر من المتوسط', 'Dérangements dépassant la moyenne')}
        >
          <div
            className="absolute inset-0 bg-black/75 backdrop-blur-sm"
            onClick={() => setOverdueModalOpen(false)}
          />
          <div className="relative z-10 bg-navy-850 border border-navy-600/80 rounded-3xl w-full max-w-md max-h-[82dvh] flex flex-col overflow-hidden shadow-2xl animate-scale-in">
            <div className="flex items-center justify-between px-5 pt-4 pb-3 border-b border-navy-700/80">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-gray-100">
                  {tr('الأعطال المنتظرة أكثر من المتوسط', 'En attente > moyenne')} ({waitStats.overdueFaults.length})
                </h3>
                <p className="text-[11px] text-gray-400 mt-0.5 tabular-nums">
                  {waitStats.isDefault
                    ? tr(
                        `مرتبة من الأقدم · المتوسط الافتراضي: ${waitStats.avgWaitDays} أيام`,
                        `Du plus ancien · Moyenne par défaut : ${waitStats.avgWaitDays} j`
                      )
                    : tr(
                        `مرتبة من الأقدم · المتوسط الحالي: ${waitStats.avgWaitDays} يوم`,
                        `Du plus ancien · Moyenne actuelle : ${waitStats.avgWaitDays} j`
                      )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOverdueModalOpen(false)}
                className="p-2 rounded-xl bg-navy-800 text-gray-400 hover:text-gray-100"
                aria-label={t.common.close}
              >
                <X size={17} />
              </button>
            </div>
            <div className="p-4 overflow-y-auto space-y-2">
              {waitStats.overdueFaults.length === 0 ? (
                <p className="text-xs text-emerald-400 text-center py-6 font-semibold">
                  {tr('لا توجد أعطال منتظرة تجاوزت المتوسط حالياً', 'Aucun dérangement ne dépasse la moyenne')}
                </p>
              ) : (
                waitStats.overdueFaults.map(({ fault: f, origin, waitMs }) => {
                  const style = getWaitDateColorStyle(f, waitStats.avgWaitMs);
                  const { area, pbo } = resolvers.resolveFaultLinks(f);
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => {
                        setOverdueModalOpen(false);
                        setSelectedFault(f);
                      }}
                      className="w-full text-start bg-navy-900/70 border border-navy-600/60 hover:border-rose-400/50 rounded-xl px-3 py-2.5 flex items-center justify-between gap-2 transition-colors"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold text-gray-100 truncate">
                          {f.customerName || tr('بدون اسم', 'Sans nom')}
                        </p>
                        <p className="text-[10px] text-gray-400 truncate mt-0.5 tabular-nums">
                          {[
                            area?.code || f.address,
                            pbo?.number || f.pboNumber ? `PBO ${pbo?.number || f.pboNumber}` : '',
                            f.phone2,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </div>
                      <div className="text-end shrink-0 space-y-1">
                        <span
                          className="inline-block text-[10px] font-bold rounded-md px-1.5 py-0.5 border tabular-nums"
                          style={
                            style
                              ? {
                                  color: style.textColor,
                                  backgroundColor: style.bgColor,
                                  borderColor: style.borderColor,
                                }
                              : undefined
                          }
                        >
                          {formatDateOnlySlash(origin)}
                        </span>
                        <p className="text-[10px] font-extrabold text-gray-200 tabular-nums">
                          {formatDurationCompact(waitMs, false, lang)}
                        </p>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
