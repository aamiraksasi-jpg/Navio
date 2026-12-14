import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Copy,
  Eraser,
  FileJson,
  FileSpreadsheet,
  FolderOpen,
  GitMerge,
  Plus,
  ScanLine,
  ShieldAlert,
  Trash2,
  Wrench,
} from 'lucide-react';
import { useData } from '../context/DataContext';
import { useLanguage } from '../context/LanguageContext';
import { saveFault, saveScanSheet, today, uid } from '../lib/repo';
import {
  analyzeSheetDuplicates,
  buildFaultTimestampFromScan,
  CHATGPT_FORMAT_EXAMPLE,
  computeSheetMetrics,
  getChatGptPromptTemplate,
  isValidLandline,
  isValidMobile,
  normalizeLandline,
  normalizeMobile,
  normalizeMobilesList,
  parseNavioScanJson,
} from '../lib/navioScan';
import { formatDateTime } from '../lib/timeTracking';
import type { Fault, ScanRecord, ScanSheet, ScanSheetStatus } from '../lib/types';
import { CallButton } from '../components/CallButton';
import { PageHeader } from '../components/PageHeader';
import { FaultDetailView, LineHistoryView, type LineTarget } from '../components/RecordDetailSheets';
import { EmptyState, FaultStatusBadge } from '../components/StatusBadge';
import type { FaultsFilter } from './FaultsPage';
import { FaultFormPage } from './FaultFormPage';

type ScanViewMode = 'paste' | 'review';
type SheetListFilter = 'active' | 'archived';

function SheetStatusBadge({ status }: { status: ScanSheetStatus }) {
  const { tr } = useLanguage();
  const metaMap: Record<ScanSheetStatus, { label: string; badgeClass: string }> = {
    under_review: {
      label: tr('قيد المراجعة', 'En révision'),
      badgeClass: 'bg-amber-500/15 border-amber-500/35 text-amber-300',
    },
    in_followup: {
      label: tr('قيد متابعة المهام', 'En suivi'),
      badgeClass: 'bg-sky-500/15 border-sky-500/35 text-sky-300',
    },
    completed: {
      label: tr('مكتمل', 'Terminée'),
      badgeClass: 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300',
    },
    archived: {
      label: tr('مؤرشف', 'Archivée'),
      badgeClass: 'bg-slate-500/15 border-slate-500/35 text-slate-300',
    },
  };
  const meta = metaMap[status];
  return (
    <span
      className={`text-[10px] font-bold px-2 py-0.5 rounded-lg border whitespace-nowrap ${meta.badgeClass}`}
    >
      {meta.label}
    </span>
  );
}

export function ScanPage({
  initialSheetId,
  targetNonce,
  onBack,
  onOpenArea,
  onOpenPbo,
  onOpenFaults,
}: {
  initialSheetId?: string | null;
  targetNonce?: number;
  onBack?: () => void;
  onOpenArea?: (areaId: string) => void;
  onOpenPbo?: (pboId: string) => void;
  onOpenFaults?: (filter: FaultsFilter) => void;
}) {
  const { scanSheets, faults, refresh } = useData();
  const { lang, t, tr } = useLanguage();

  const [viewMode, setViewMode] = useState<ScanViewMode>(() =>
    initialSheetId ? 'review' : 'paste'
  );
  const [activeSheetId, setActiveSheetId] = useState<string | null>(
    initialSheetId ?? null
  );
  const [sheetListFilter, setSheetListFilter] = useState<SheetListFilter>('active');

  // Paste Data state
  const [pasteText, setPasteText] = useState('');
  const [parseError, setParseError] = useState<string | null>(null);
  const [showFormatGuide, setShowFormatGuide] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  // Imported Data Review state
  const [draftRecords, setDraftRecords] = useState<ScanRecord[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [reviewBanner, setReviewBanner] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  // Linked fault drill-down from inside Imported Data Review
  const [selectedFault, setSelectedFault] = useState<Fault | null>(null);
  const [selectedLine, setSelectedLine] = useState<LineTarget | null>(null);
  const [editingFault, setEditingFault] = useState<Fault | null>(null);
  const [prefillFault, setPrefillFault] = useState<Partial<Fault> | null>(null);
  const [faultFormOpen, setFaultFormOpen] = useState(false);

  const syncedSheetKeyRef = useRef<string>('');
  const promptTemplate = useMemo(() => getChatGptPromptTemplate(lang), [lang]);

  useEffect(() => {
    if (initialSheetId) {
      setActiveSheetId(initialSheetId);
      setViewMode('review');
      setReviewBanner(null);
    } else if (targetNonce !== undefined) {
      setViewMode('paste');
    }
  }, [initialSheetId, targetNonce]);

  const activeSheet = useMemo(
    () => (activeSheetId ? scanSheets.find((s) => s.id === activeSheetId) ?? null : null),
    [scanSheets, activeSheetId]
  );

  useEffect(() => {
    if (!activeSheet) {
      syncedSheetKeyRef.current = '';
      setDraftRecords([]);
      return;
    }
    const prevKey = syncedSheetKeyRef.current;
    const nextKey = `${activeSheet.id}:${activeSheet.updatedAt}`;
    if (prevKey !== nextKey) {
      syncedSheetKeyRef.current = nextKey;
      setDraftRecords(activeSheet.records.map((r) => ({ ...r, mobiles: [...r.mobiles] })));
      if (!prevKey.startsWith(`${activeSheet.id}:`)) {
        setSelectedIds(
          new Set(
            activeSheet.records
              .filter((r) => !r.mergedIntoId && !r.approvedFaultId && !r.ignored)
              .map((r) => r.id)
          )
        );
      }
    }
  }, [activeSheet]);

  const draftSheet = useMemo<ScanSheet | null>(
    () => (activeSheet ? { ...activeSheet, records: draftRecords } : null),
    [activeSheet, draftRecords]
  );

  const activeSheetMetrics = useMemo(
    () => (draftSheet ? computeSheetMetrics(draftSheet, faults, lang) : null),
    [draftSheet, faults, lang]
  );

  const duplicateAnalysis = useMemo(
    () =>
      draftSheet
        ? analyzeSheetDuplicates(draftSheet.records, faults)
        : {
            groups: [],
            duplicateRecordIds: new Set<string>(),
            existingFaultsByLandline: new Map<string, Fault[]>(),
          },
    [draftSheet, faults]
  );

  const faultById = useMemo(
    () => new Map(faults.map((f) => [f.id, f])),
    [faults]
  );

  const sheetsWithMetrics = useMemo(
    () =>
      scanSheets.map((sheet) => ({
        sheet,
        metrics: computeSheetMetrics(sheet, faults, lang),
      })),
    [scanSheets, faults, lang]
  );

  const visibleSheets = useMemo(
    () =>
      sheetsWithMetrics.filter(({ metrics }) =>
        sheetListFilter === 'archived'
          ? metrics.effectiveStatus === 'archived'
          : metrics.effectiveStatus !== 'archived'
      ),
    [sheetsWithMetrics, sheetListFilter]
  );

  const activeSheetsCount = useMemo(
    () =>
      sheetsWithMetrics.filter(({ metrics }) => metrics.effectiveStatus !== 'archived')
        .length,
    [sheetsWithMetrics]
  );
  const archivedSheetsCount = sheetsWithMetrics.length - activeSheetsCount;

  const persistRecords = async (
    sheet: ScanSheet,
    nextRecords: ScanRecord[],
    explicitStatus?: ScanSheetStatus
  ) => {
    const candidateSheet: ScanSheet = {
      ...sheet,
      records: nextRecords,
      status: explicitStatus ?? sheet.status,
    };
    const nextMetrics = computeSheetMetrics(candidateSheet, faults, lang);
    const saved = await saveScanSheet({
      ...candidateSheet,
      status: explicitStatus === 'archived' ? 'archived' : nextMetrics.effectiveStatus,
      ...(explicitStatus === 'archived'
        ? { archivedAt: sheet.archivedAt ?? Date.now() }
        : {}),
    });
    syncedSheetKeyRef.current = `${saved.id}:${saved.updatedAt}`;
    await refresh();
    return saved;
  };

  const openSheetForReview = (sheet: ScanSheet) => {
    setActiveSheetId(sheet.id);
    setDraftRecords(sheet.records.map((r) => ({ ...r, mobiles: [...r.mobiles] })));
    syncedSheetKeyRef.current = `${sheet.id}:${sheet.updatedAt}`;
    setSelectedIds(
      new Set(
        sheet.records
          .filter((r) => !r.mergedIntoId && !r.approvedFaultId && !r.ignored)
          .map((r) => r.id)
      )
    );
    setReviewBanner(null);
    setViewMode('review');
    window.scrollTo({ top: 0 });
  };

  const handleReadAndImport = async () => {
    setParseError(null);
    const result = parseNavioScanJson(pasteText, today(), lang);
    if (!result.ok) {
      setParseError(result.error);
      return;
    }

    setBusy(true);
    try {
      const now = Date.now();
      const created = await saveScanSheet({
        id: uid(),
        title: result.scanDate,
        scanDate: result.scanDate,
        status: 'under_review',
        records: result.records,
        createdAt: now,
        updatedAt: now,
      });
      await refresh();
      setPasteText('');
      openSheetForReview(created);
    } finally {
      setBusy(false);
    }
  };

  const handleCopyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(promptTemplate);
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 2000);
    } catch {
      setCopiedPrompt(false);
    }
  };

  const updateDraftRecord = (
    recordId: string,
    updater: (r: ScanRecord) => ScanRecord,
    persistImmediately = false
  ) => {
    setDraftRecords((prev) => {
      const next = prev.map((r) => (r.id === recordId ? updater(r) : r));
      if (persistImmediately && activeSheet) {
        void persistRecords(activeSheet, next);
      }
      return next;
    });
  };

  const handleBlurSave = () => {
    if (!activeSheet) return;
    void persistRecords(activeSheet, draftRecords);
  };

  const handleMergeDuplicateGroup = async (
    groupRecords: ScanRecord[],
    mergedMobiles: string[]
  ) => {
    if (!activeSheet || groupRecords.length < 2) return;
    setBusy(true);
    setReviewBanner(null);
    try {
      const primary = groupRecords.find((r) => Boolean(r.approvedFaultId)) ?? groupRecords[0];
      const dupIds = new Set(
        groupRecords.filter((r) => r.id !== primary.id).map((r) => r.id)
      );

      const nextRecords = draftRecords.map((r) => {
        if (r.id === primary.id) {
          return { ...r, mobiles: mergedMobiles };
        }
        if (dupIds.has(r.id)) {
          return { ...r, mergedIntoId: primary.id };
        }
        return r;
      });

      setDraftRecords(nextRecords);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const id of dupIds) next.delete(id);
        if (!primary.approvedFaultId && !primary.ignored) {
          next.add(primary.id);
        }
        return next;
      });

      await persistRecords(activeSheet, nextRecords);
      setReviewBanner({
        type: 'success',
        text: tr(
          `تم دمج ${dupIds.size + 1} سجلات للخط ${primary.landline} والاحتفاظ بجميع أرقام الجوال (${mergedMobiles.length}).`,
          `${dupIds.size + 1} fiches fusionnées pour le fixe ${primary.landline} (${mergedMobiles.length} mobiles conservés).`
        ),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleApproveSelected = async () => {
    if (!activeSheet || !activeSheetMetrics) return;
    setReviewBanner(null);

    const targets = draftRecords.filter(
      (r) => !r.mergedIntoId && !r.approvedFaultId && !r.ignored && selectedIds.has(r.id)
    );
    if (targets.length === 0) {
      setReviewBanner({
        type: 'error',
        text: tr(
          'حدد سجلاً واحداً على الأقل لاعتماده وتحويله إلى عطل في NAVIO.',
          'Sélectionnez au moins une fiche à valider.'
        ),
      });
      return;
    }

    const normalizedById = new Map<string, ScanRecord>();
    const invalidRows: string[] = [];

    draftRecords.forEach((r, idx) => {
      if (!targets.some((target) => target.id === r.id)) return;
      const landline = normalizeLandline(r.landline);
      const mobiles = normalizeMobilesList(r.mobiles);
      const dateOk = /^\d{4}-\d{2}-\d{2}$/.test(r.date.trim());
      if (!isValidLandline(landline)) {
        invalidRows.push(
          tr(
            `سجل #${idx + 1}: الهاتف الثابت يجب أن يكون 9 أرقام يبدأ بـ 0`,
            `Fiche #${idx + 1} : le fixe doit comporter 9 chiffres commençant par 0`
          )
        );
      } else if (!dateOk) {
        invalidRows.push(
          tr(
            `سجل #${idx + 1}: يرجى إدخال تاريخ كامل قبل الاعتماد`,
            `Fiche #${idx + 1} : veuillez saisir une date complète`
          )
        );
      } else {
        normalizedById.set(r.id, {
          ...r,
          landline,
          mobiles,
          name: r.name.trim(),
          address: r.address.trim(),
          incompleteDate: false,
        });
      }
    });

    if (invalidRows.length > 0) {
      setReviewBanner({
        type: 'error',
        text: tr(
          `تعذر الاعتماد — يرجى تصحيح: ${invalidRows[0]}`,
          `Validation impossible — corrigez : ${invalidRows[0]}`
        ),
      });
      return;
    }

    setBusy(true);
    try {
      const createdByRecordId = new Map<string, Fault>();
      const baseNow = Date.now();

      for (const target of targets) {
        const clean = normalizedById.get(target.id)!;
        const primaryMobile = clean.mobiles[0] ?? '';
        const extraPhones = clean.mobiles.slice(1);
        const created = await saveFault({
          customerId: clean.landline,
          customerName: clean.name || clean.landline,
          address: clean.address,
          phone: primaryMobile,
          phone2: clean.landline,
          ...(extraPhones.length > 0 ? { extraPhones } : {}),
          pboNumber: '',
          faultType: '',
          description: '',
          notes: '',
          photos: [],
          status: 'pending',
          date: buildFaultTimestampFromScan(clean.date, clean.time, baseNow),
          scanSheetId: activeSheet.id,
          scanRecordId: clean.id,
        });
        createdByRecordId.set(clean.id, created);
      }

      const approvedAt = Date.now();
      const nextRecords = draftRecords.map((r) => {
        const clean = normalizedById.get(r.id);
        const created = createdByRecordId.get(r.id);
        if (!clean || !created) return r;
        return {
          ...clean,
          approvedFaultId: created.id,
          approvedAt,
        };
      });

      setDraftRecords(nextRecords);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const id of createdByRecordId.keys()) next.delete(id);
        return next;
      });

      await persistRecords(activeSheet, nextRecords);
      setReviewBanner({
        type: 'success',
        text: tr(
          `تم اعتماد ${createdByRecordId.size} سجل وإنشاء الأعطال في NAVIO بنجاح.`,
          `${createdByRecordId.size} fiche(s) validée(s) et ajoutée(s) aux dérangements.`
        ),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleArchiveSheet = async () => {
    if (!activeSheet || !activeSheetMetrics || !activeSheetMetrics.canArchive) return;
    setBusy(true);
    setReviewBanner(null);
    try {
      await persistRecords(activeSheet, draftRecords, 'archived');
      setReviewBanner({
        type: 'success',
        text: tr(
          'تم نقل الملف إلى أرشيف NAVIO SCAN مع الاحتفاظ بجميع السجلات والأعطال المرتبطة.',
          'Feuille archivée dans NAVIO SCAN avec toutes ses fiches et dérangements liés.'
        ),
      });
    } finally {
      setBusy(false);
    }
  };

  const isArchived = activeSheetMetrics?.effectiveStatus === 'archived';
  const unreviewedCount = activeSheetMetrics?.unreviewedRecords.length ?? 0;
  const selectedUnreviewedCount = useMemo(
    () =>
      draftRecords.filter(
        (r) => !r.mergedIntoId && !r.approvedFaultId && !r.ignored && selectedIds.has(r.id)
      ).length,
    [draftRecords, selectedIds]
  );

  if (faultFormOpen) {
    return (
      <FaultFormPage
        initial={editingFault}
        prefill={prefillFault}
        onClose={() => {
          setFaultFormOpen(false);
          setEditingFault(null);
          setPrefillFault(null);
        }}
        onSaved={async () => {
          setFaultFormOpen(false);
          setEditingFault(null);
          setPrefillFault(null);
          await refresh();
        }}
      />
    );
  }

  return (
    <div className="animate-fade-up">
      <PageHeader
        title="NAVIO SCAN"
        subtitle={
          viewMode === 'review' && activeSheet
            ? tr(`Imported Data Review · ورقة ${activeSheet.title}`, `Imported Data Review · Feuille ${activeSheet.title}`)
            : tr(
                'استقبال ومراجعة بيانات الأعطال المستخرجة عبر ChatGPT',
                'Importer et réviser les fiches extraites via ChatGPT'
              )
        }
        icon={ScanLine}
        action={
          viewMode === 'review' ? (
            <button
              type="button"
              onClick={() => {
                handleBlurSave();
                setViewMode('paste');
              }}
              className="btn-ghost !px-3 text-xs"
            >
              <ChevronRight size={15} className="ltr:rotate-180" />
              Paste Data
            </button>
          ) : onBack ? (
            <button type="button" onClick={onBack} className="btn-ghost !px-3 text-xs">
              <ChevronRight size={15} className="ltr:rotate-180" />
              {t.common.back}
            </button>
          ) : undefined
        }
      />

      {/* Primary Two-Interface Switcher */}
      <div className="grid grid-cols-2 gap-2 mb-4">
        <button
          type="button"
          onClick={() => {
            if (viewMode === 'review') handleBlurSave();
            setViewMode('paste');
          }}
          className={`rounded-xl py-2.5 px-3 text-xs font-extrabold border flex items-center justify-center gap-1.5 transition-all ${
            viewMode === 'paste'
              ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-300 shadow-sm'
              : 'bg-navy-800 border-navy-600/60 text-gray-400 hover:text-gray-200'
          }`}
        >
          <FileJson size={15} />
          <span>Paste Data</span>
        </button>

        <button
          type="button"
          disabled={!activeSheet && sheetsWithMetrics.length === 0}
          onClick={() => {
            if (activeSheet) {
              setViewMode('review');
            } else if (sheetsWithMetrics.length > 0) {
              openSheetForReview(sheetsWithMetrics[0].sheet);
            }
          }}
          className={`rounded-xl py-2.5 px-3 text-xs font-extrabold border flex items-center justify-center gap-1.5 transition-all disabled:opacity-45 ${
            viewMode === 'review'
              ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-300 shadow-sm'
              : 'bg-navy-800 border-navy-600/60 text-gray-400 hover:text-gray-200'
          }`}
        >
          <ClipboardCheck size={15} />
          <span>Imported Data Review</span>
        </button>
      </div>

      {/* VIEW 1: PASTE DATA & SAVED SHEETS LIST */}
      {viewMode === 'paste' && (
        <div className="space-y-4">
          <div className="card p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-gray-100">
                  {tr('لصق البيانات المنظمة (Paste Data)', 'Coller les données structurées (Paste Data)')}
                </h2>
                <p className="text-[11px] text-gray-400 mt-0.5">
                  {tr(
                    'الصق ناتج ChatGPT بصيغة NAVIO_SCAN JSON ليتم التحقق منه وإنشاء ملف مراجعة مستقل.',
                    'Collez le JSON NAVIO_SCAN généré par ChatGPT pour vérification et révision.'
                  )}
                </p>
              </div>
            </div>

            {parseError && (
              <div className="rounded-xl p-3 bg-red-500/10 border border-red-500/35 flex items-start gap-2.5">
                <ShieldAlert size={17} className="text-red-400 shrink-0 mt-0.5" />
                <p className="text-xs text-red-200 leading-relaxed">{parseError}</p>
              </div>
            )}

            <textarea
              dir="ltr"
              value={pasteText}
              onChange={(e) => {
                setPasteText(e.target.value);
                if (parseError) setParseError(null);
              }}
              placeholder={CHATGPT_FORMAT_EXAMPLE}
              className="input min-h-[220px] font-mono text-xs leading-relaxed resize-y text-left"
              spellCheck={false}
            />

            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={handleReadAndImport}
                className="btn-primary col-span-2"
              >
                <ScanLine size={16} />
                <span>Read & Import</span>
              </button>
              <button
                type="button"
                disabled={busy || (!pasteText && !parseError)}
                onClick={() => {
                  setPasteText('');
                  setParseError(null);
                }}
                className="btn-ghost"
              >
                <Eraser size={15} />
                <span>Clear</span>
              </button>
            </div>

            {/* Collapsible ChatGPT Schema / Prompt Helper */}
            <div className="pt-1">
              <button
                type="button"
                onClick={() => setShowFormatGuide((v) => !v)}
                className="w-full rounded-xl px-3 py-2 bg-navy-900/60 border border-navy-600/60 text-xs font-bold text-gray-300 hover:border-cyan-500/40 flex items-center justify-between transition-colors"
              >
                <span className="inline-flex items-center gap-1.5">
                  <FileJson size={14} className="text-cyan-400" />
                  {tr('صيغة JSON وأمر الاستخراج لـ ChatGPT', 'Format JSON & prompt ChatGPT')}
                </span>
                <ChevronDown
                  size={15}
                  className={`transition-transform ${showFormatGuide ? 'rotate-180' : ''}`}
                />
              </button>

              {showFormatGuide && (
                <div className="mt-2 bg-navy-900/70 border border-navy-600/60 rounded-xl p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[11px] font-bold text-cyan-300">
                      {tr(
                        'أمر جاهز للنسخ وإرساله مع صورة الجدول إلى ChatGPT:',
                        'Prompt prêt à copier avec la photo du tableau dans ChatGPT :'
                      )}
                    </p>
                    <button
                      type="button"
                      onClick={handleCopyPrompt}
                      className="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-cyan-500/15 border border-cyan-500/35 text-cyan-300 hover:bg-cyan-500/25 inline-flex items-center gap-1 shrink-0"
                    >
                      {copiedPrompt ? <Check size={12} /> : <Copy size={12} />}
                      {copiedPrompt ? tr('تم النسخ', 'Copié') : tr('نسخ الأمر', 'Copier')}
                    </button>
                  </div>
                  <pre className="text-[11px] text-gray-300 bg-navy-850 border border-navy-700 rounded-lg p-2.5 whitespace-pre-wrap leading-relaxed">
                    {promptTemplate}
                  </pre>
                </div>
              )}
            </div>
          </div>

          {/* Persistent Independent Sheet Files & Archive */}
          <div className="card p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <FolderOpen size={16} className="text-cyan-400" />
                <h2 className="text-sm font-bold text-gray-100">
                  {tr('ملفات الأوراق المحفوظة', 'Feuilles importées')}
                </h2>
              </div>

              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => setSheetListFilter('active')}
                  className={`text-[11px] font-bold px-2.5 py-1 rounded-lg border transition-colors ${
                    sheetListFilter === 'active'
                      ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-300'
                      : 'bg-navy-900/60 border-navy-600/60 text-gray-400'
                  }`}
                >
                  {tr('النشطة', 'Actives')} ({activeSheetsCount})
                </button>
                <button
                  type="button"
                  onClick={() => setSheetListFilter('archived')}
                  className={`text-[11px] font-bold px-2.5 py-1 rounded-lg border transition-colors ${
                    sheetListFilter === 'archived'
                      ? 'bg-slate-500/20 border-slate-400/50 text-slate-200'
                      : 'bg-navy-900/60 border-navy-600/60 text-gray-400'
                  }`}
                >
                  {tr('الأرشيف', 'Archives')} ({archivedSheetsCount})
                </button>
              </div>
            </div>

            {visibleSheets.length === 0 ? (
              <EmptyState
                icon={<FileSpreadsheet size={24} />}
                title={
                  sheetListFilter === 'archived'
                    ? tr('الأرشيف فارغ حالياً', 'Aucune archive')
                    : tr('لا توجد أوراق محفوظة بعد', 'Aucune feuille importée')
                }
                subtitle={
                  sheetListFilter === 'archived'
                    ? tr('تظهر هنا الأوراق المكتملة التي تم نقلها إلى الأرشيف.', 'Les feuilles clôturées archivées apparaîtront ici.')
                    : tr('الصق بيانات JSON واضغط Read & Import لإنشاء ملف ورقة مستقل.', 'Collez le JSON puis cliquez sur Read & Import.')
                }
              />
            ) : (
              <div className="space-y-2">
                {visibleSheets.map(({ sheet, metrics }) => (
                  <button
                    key={sheet.id}
                    type="button"
                    onClick={() => openSheetForReview(sheet)}
                    className="w-full text-start bg-navy-900/60 border border-navy-600/60 hover:border-cyan-500/40 rounded-xl p-3 flex items-center justify-between gap-2.5 active:scale-[0.99] transition-all"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-extrabold text-gray-100">
                          {tr('ورقة', 'Feuille')} {sheet.title}
                        </span>
                        <SheetStatusBadge status={metrics.effectiveStatus} />
                      </div>
                      <p className="text-[11px] text-gray-400">
                        {tr(
                          `إجمالي ${metrics.activeRecords.length} · معتمد ${metrics.approvedRecords.length} · متبقي للمراجعة ${metrics.unreviewedRecords.length}`,
                          `Total ${metrics.activeRecords.length} · Validées ${metrics.approvedRecords.length} · À revoir ${metrics.unreviewedRecords.length}`
                        )}
                      </p>
                      {metrics.linkedFaults.length > 0 && (
                        <p className="text-[10px] text-cyan-300/90">
                          {tr(
                            `المهام المرتبطة: مكتمل ${metrics.completedLinkedFaultsCount} من ${metrics.linkedFaults.length}`,
                            `Suivi lié : ${metrics.completedLinkedFaultsCount} / ${metrics.linkedFaults.length} rétablis`
                          )}
                        </p>
                      )}
                      <p className="text-[10px] text-gray-500 tabular-nums">
                        {formatDateTime(sheet.createdAt, lang)}
                      </p>
                    </div>
                    <ChevronLeft size={16} className="text-gray-500 shrink-0 ltr:rotate-180" />
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* VIEW 2: IMPORTED DATA REVIEW */}
      {viewMode === 'review' && activeSheet && activeSheetMetrics && (
        <div className="space-y-3.5">
          {/* Sheet Summary & Archive Lifecycle Card */}
          <div className="card p-4 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-sm font-extrabold text-gray-100">
                    {tr('ورقة', 'Feuille')} {activeSheet.title}
                  </h2>
                  <SheetStatusBadge status={activeSheetMetrics.effectiveStatus} />
                </div>
                <p className="text-[11px] text-gray-500 tabular-nums mt-0.5">
                  {tr('تاريخ الاستيراد:', 'Importée le :')} {formatDateTime(activeSheet.createdAt, lang)}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="bg-navy-900/60 border border-navy-600/50 rounded-xl p-2">
                <p className="text-sm font-extrabold text-gray-100 tabular-nums">
                  {activeSheetMetrics.activeRecords.length}
                </p>
                <p className="text-[10px] text-gray-400">{tr('إجمالي السجلات', 'Total fiches')}</p>
              </div>
              <div className="bg-navy-900/60 border border-navy-600/50 rounded-xl p-2">
                <p className="text-sm font-extrabold text-emerald-400 tabular-nums">
                  {activeSheetMetrics.approvedRecords.length}
                </p>
                <p className="text-[10px] text-gray-400">{tr('معتمد كعطل', 'Validées')}</p>
              </div>
              <div className="bg-navy-900/60 border border-navy-600/50 rounded-xl p-2">
                <p className="text-sm font-extrabold text-amber-300 tabular-nums">
                  {unreviewedCount}
                </p>
                <p className="text-[10px] text-gray-400">{tr('قيد المراجعة', 'À revoir')}</p>
              </div>
            </div>

            {activeSheetMetrics.linkedFaults.length > 0 && (
              <div className="bg-cyan-500/[0.06] border border-cyan-500/25 rounded-xl px-3 py-2 flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-cyan-300">
                  {tr(
                    `تقدم المهام المرتبطة: مكتمل ${activeSheetMetrics.completedLinkedFaultsCount} من ${activeSheetMetrics.linkedFaults.length}`,
                    `Avancement : ${activeSheetMetrics.completedLinkedFaultsCount} / ${activeSheetMetrics.linkedFaults.length} rétablis`
                  )}
                </span>
                {activeSheetMetrics.openLinkedFaultsCount === 0 ? (
                  <span className="text-[10px] font-bold text-emerald-300">
                    {tr('الكل مكتمل', 'Tout terminé')}
                  </span>
                ) : (
                  <span className="text-[10px] text-amber-300">
                    {tr(`${activeSheetMetrics.openLinkedFaultsCount} قيد المتابعة`, `${activeSheetMetrics.openLinkedFaultsCount} en suivi`)}
                  </span>
                )}
              </div>
            )}

            {/* Archive Action / Rule */}
            {isArchived ? (
              <div className="bg-slate-500/10 border border-slate-500/30 rounded-xl px-3 py-2.5 flex items-center gap-2">
                <Archive size={15} className="text-slate-300 shrink-0" />
                <p className="text-[11px] text-slate-300">
                  {tr(
                    'هذا الملف مؤرشف داخل NAVIO SCAN وجميع سجلاته والأعطال المرتبطة محفوظة.',
                    'Cette feuille est archivée dans NAVIO SCAN avec toutes ses données conservées.'
                  )}
                </p>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2 pt-1 flex-wrap">
                <p className="text-[11px] text-gray-400">{activeSheetMetrics.archiveReason}</p>
                <button
                  type="button"
                  disabled={busy || !activeSheetMetrics.canArchive}
                  onClick={handleArchiveSheet}
                  className="text-xs font-bold px-3 py-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/15 text-cyan-300 hover:bg-cyan-500/25 disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-1.5 transition-all"
                >
                  <Archive size={13} />
                  <span>{tr('نقل إلى الأرشيف', 'Archiver')}</span>
                </button>
              </div>
            )}
          </div>

          {reviewBanner && (
            <div
              className={`card p-3.5 flex items-start gap-2.5 ${
                reviewBanner.type === 'success'
                  ? 'border-emerald-500/40 bg-emerald-500/[0.06]'
                  : 'border-red-500/40 bg-red-500/[0.06]'
              }`}
            >
              {reviewBanner.type === 'success' ? (
                <CheckCircle2 size={17} className="text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle size={17} className="text-red-400 shrink-0 mt-0.5" />
              )}
              <p className="text-xs text-gray-100 leading-relaxed">{reviewBanner.text}</p>
            </div>
          )}

          {/* Duplicate Landline Analysis & Manual Merge */}
          {duplicateAnalysis.groups.length > 0 && !isArchived && (
            <div className="card p-4 border-amber-500/35 bg-amber-500/[0.05] space-y-2.5">
              <p className="text-xs font-extrabold text-amber-300 flex items-center gap-1.5">
                <AlertTriangle size={14} />
                {tr(
                  `تنبيه تكرار الهاتف الثابت داخل الورقة (${duplicateAnalysis.groups.length})`,
                  `Doublons de numéro fixe dans la feuille (${duplicateAnalysis.groups.length})`
                )}
              </p>

              {duplicateAnalysis.groups.map((grp) => {
                const hasMismatch = grp.nameDiffers || grp.addressDiffers;
                return (
                  <div
                    key={grp.landline}
                    className="bg-navy-900/70 border border-amber-500/30 rounded-xl p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span dir="ltr" className="text-xs font-extrabold text-emerald-400 tabular-nums">
                        {grp.landline}
                      </span>
                      <span className="text-[10px] font-bold text-amber-300">
                        {tr(`مكرر في ${grp.records.length} سجلات`, `Répété dans ${grp.records.length} fiches`)}
                      </span>
                    </div>

                    {hasMismatch ? (
                      <div className="space-y-1 text-[11px] text-amber-200">
                        <p className="font-bold">
                          {tr(
                            'يوجد اختلاف في الاسم أو العنوان — لن يتم الدمج تلقائياً، راجع السجلات يدوياً:',
                            'Nom ou adresse différents — fusion manuelle requise après vérification :'
                          )}
                        </p>
                        {grp.nameDiffers && (
                          <p className="text-gray-300">
                            {tr('الأسماء:', 'Noms :')} {grp.distinctNames.join(' / ')}
                          </p>
                        )}
                        {grp.addressDiffers && (
                          <p className="text-gray-300">
                            {tr('العناوين:', 'Adresses :')} {grp.distinctAddresses.join(' / ')}
                          </p>
                        )}
                      </div>
                    ) : (
                      <p className="text-[11px] text-gray-300">
                        {grp.mobilesDiffer
                          ? tr(
                              'تكرر الهاتف الثابت مع أرقام جوال مختلفة — يحتمل أنه عطل واحد ويمكنك دمجه يدوياً مع الاحتفاظ بكل أرقام الجوال.',
                              'Même fixe avec plusieurs mobiles — vous pouvez fusionner manuellement en conservant tous les mobiles.'
                            )
                          : tr(
                              'تكرر السجل بنفس الهاتف الثابت والاسم — يمكنك دمجه في سجل واحد.',
                              'Fiche dupliquée avec même fixe et nom — vous pouvez les fusionner.'
                            )}
                      </p>
                    )}

                    {grp.mergedMobilesPreview.length > 0 && (
                      <p className="text-[10px] text-sky-300" dir="ltr">
                        {tr('أرقام الجوال بعد الدمج:', 'Mobiles fusionnés :')} {grp.mergedMobilesPreview.join(' · ')}
                      </p>
                    )}

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        handleMergeDuplicateGroup(grp.records, grp.mergedMobilesPreview)
                      }
                      className="text-xs font-bold px-3 py-1.5 rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-200 hover:bg-amber-500/25 inline-flex items-center gap-1.5 transition-colors"
                    >
                      <GitMerge size={13} />
                      <span>
                        {hasMismatch
                          ? tr('دمج يدوي بعد المراجعة (الاحتفاظ بكل الجوالات)', 'Fusionner manuellement (garder mobiles)')
                          : tr('دمج أرقام الجوال في سجل واحد', 'Fusionner en une seule fiche')}
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Selection Controls */}
          {!isArchived && unreviewedCount > 0 && (
            <div className="flex items-center justify-between gap-2 px-1">
              <span className="text-xs font-bold text-gray-300">
                {tr(
                  `المحدد للاعتماد: ${selectedUnreviewedCount} من ${unreviewedCount}`,
                  `Sélectionnées : ${selectedUnreviewedCount} / ${unreviewedCount}`
                )}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setSelectedIds(
                      new Set(
                        draftRecords
                          .filter((r) => !r.mergedIntoId && !r.approvedFaultId && !r.ignored)
                          .map((r) => r.id)
                      )
                    )
                  }
                  className="text-[11px] font-bold text-cyan-400 hover:text-cyan-300"
                >
                  {tr('تحديد الكل', 'Tout sélectionner')}
                </button>
                <span className="text-gray-600">·</span>
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set())}
                  className="text-[11px] font-bold text-gray-400 hover:text-gray-200"
                >
                  {tr('إلغاء التحديد', 'Désélectionner')}
                </button>
              </div>
            </div>
          )}

          {/* Editable Review Records */}
          <div className="space-y-3">
            {draftRecords.map((rec, idx) => {
              if (rec.mergedIntoId) return null;

              const approvedFault = rec.approvedFaultId
                ? faultById.get(rec.approvedFaultId)
                : undefined;
              const isApproved = Boolean(rec.approvedFaultId);
              const isIgnored = Boolean(rec.ignored && !isApproved);
              const locked = isArchived || isApproved;
              const isSelected = selectedIds.has(rec.id);

              const normLandline = normalizeLandline(rec.landline);
              const landlineOk = isValidLandline(normLandline);
              const dateOk = /^\d{4}-\d{2}-\d{2}$/.test(rec.date.trim());
              const isDuplicateInSheet = duplicateAnalysis.duplicateRecordIds.has(rec.id);
              const existingOnLine = normLandline
                ? (duplicateAnalysis.existingFaultsByLandline.get(normLandline) ?? []).filter(
                    (f) => f.id !== rec.approvedFaultId
                  )
                : [];

              return (
                <div
                  key={rec.id}
                  className={`card p-3.5 space-y-3 ${
                    isApproved
                      ? 'border-emerald-500/35 bg-emerald-500/[0.03]'
                      : isIgnored
                        ? 'opacity-65 border-navy-600/40'
                        : isSelected
                          ? 'border-cyan-500/45'
                          : ''
                  }`}
                >
                  {/* Record Top Bar */}
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2">
                      {!locked && !isIgnored && (
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(rec.id)) next.delete(rec.id);
                              else next.add(rec.id);
                              return next;
                            })
                          }
                          aria-label={tr(`تحديد السجل ${idx + 1}`, `Sélectionner fiche ${idx + 1}`)}
                          className={`w-5 h-5 rounded-md border flex items-center justify-center transition-colors ${
                            isSelected
                              ? 'bg-cyan-500 border-cyan-400 text-navy-900'
                              : 'bg-navy-900 border-navy-500 text-transparent'
                          }`}
                        >
                          <Check size={13} strokeWidth={3} />
                        </button>
                      )}
                      <span className="text-xs font-extrabold text-gray-200">
                        {tr(`سجل #${idx + 1}`, `Fiche #${idx + 1}`)}
                      </span>
                      {isDuplicateInSheet && !isApproved && !isIgnored && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/35 text-amber-300">
                          {tr('ثابت مكرر', 'Fixe en doublon')}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      {isApproved ? (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/35 text-emerald-300">
                          {tr('معتمد كعطل', 'Validée')}
                        </span>
                      ) : isIgnored ? (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-slate-500/15 border border-slate-500/35 text-slate-300">
                          {tr('تم التجاهل', 'Ignorée')}
                        </span>
                      ) : (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/35 text-amber-300">
                          {tr('بانتظار الاعتماد', 'En attente')}
                        </span>
                      )}
                    </div>
                  </div>

                  {!locked && !isIgnored && (rec.incompleteDate || !dateOk) && (
                    <div className="flex items-center justify-between gap-2 bg-amber-500/10 border border-amber-500/30 rounded-xl px-3 py-2">
                      <span className="text-[11px] font-bold text-amber-300">
                        {tr(
                          'التاريخ ناقص في الورقة — لم يتم التخمين، أدخله يدوياً',
                          'Date incomplète — saisissez-la manuellement'
                        )}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          updateDraftRecord(
                            rec.id,
                            (cur) => ({ ...cur, date: today(), incompleteDate: false }),
                            true
                          )
                        }
                        className="text-[10px] font-bold px-2 py-1 rounded-lg bg-amber-500/20 border border-amber-400/40 text-amber-200 shrink-0"
                      >
                        {tr('تاريخ اليوم', "Aujourd'hui")}
                      </button>
                    </div>
                  )}

                  {existingOnLine.length > 0 && (
                    <div className="flex items-center justify-between gap-2 bg-sky-500/10 border border-sky-500/30 rounded-xl px-3 py-2">
                      <span className="text-[11px] text-sky-200">
                        {tr(
                          `يوجد ${existingOnLine.length} عطل مسجل مسبقاً في NAVIO لهذا الثابت`,
                          `${existingOnLine.length} dérangement(s) déjà enregistré(s) pour ce fixe`
                        )}
                      </span>
                      {onOpenFaults && (
                        <button
                          type="button"
                          onClick={() => onOpenFaults({ landline: normLandline })}
                          className="text-[11px] font-bold text-cyan-300 hover:text-cyan-200 shrink-0"
                        >
                          {tr('عرض', 'Voir')}
                        </button>
                      )}
                    </div>
                  )}

                  {/* Editable Core Fields */}
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="label">{tr('تاريخ العطل', 'Date de signalisation')}</label>
                      <input
                        type="date"
                        disabled={locked}
                        value={rec.date}
                        onChange={(e) =>
                          updateDraftRecord(rec.id, (cur) => ({
                            ...cur,
                            date: e.target.value,
                            incompleteDate: !e.target.value,
                          }))
                        }
                        onBlur={handleBlurSave}
                        className="input text-xs"
                      />
                    </div>
                    <div>
                      <label className="label">{tr('الساعة (اختياري)', 'Heure (optionnel)')}</label>
                      <input
                        type="time"
                        disabled={locked}
                        value={rec.time ?? ''}
                        onChange={(e) =>
                          updateDraftRecord(rec.id, (cur) => ({
                            ...cur,
                            time: e.target.value || null,
                          }))
                        }
                        onBlur={handleBlurSave}
                        className="input text-xs"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="label">
                      {tr('رقم الهاتف الثابت * (9 أرقام مع الصفر الأول)', 'Téléphone fixe * (9 chiffres avec 0 initial)')}
                    </label>
                    <input
                      type="tel"
                      dir="ltr"
                      disabled={locked}
                      value={rec.landline}
                      onChange={(e) =>
                        updateDraftRecord(rec.id, (cur) => ({
                          ...cur,
                          landline: e.target.value,
                        }))
                      }
                      onBlur={() => {
                        setDraftRecords((prev) => {
                          const next = prev.map((cur) =>
                            cur.id === rec.id
                              ? { ...cur, landline: normalizeLandline(cur.landline) }
                              : cur
                          );
                          if (activeSheet) void persistRecords(activeSheet, next);
                          return next;
                        });
                      }}
                      className={`input text-xs tabular-nums rtl:text-right ltr:text-left ${
                        !landlineOk && !isIgnored ? 'border-red-500/50' : ''
                      }`}
                    />
                    {!landlineOk && !isIgnored && (
                      <p className="text-[10px] text-red-400 mt-1">
                        {tr(
                          'يجب أن يتكون الهاتف الثابت من 9 أرقام ويبدأ بـ 0',
                          'Le téléphone fixe doit comporter 9 chiffres et commencer par 0'
                        )}
                      </p>
                    )}
                  </div>

                  <div>
                    <label className="label">{tr('اسم صاحب الخط', "Nom de l'abonné")}</label>
                    <input
                      type="text"
                      disabled={locked}
                      value={rec.name}
                      onChange={(e) =>
                        updateDraftRecord(rec.id, (cur) => ({
                          ...cur,
                          name: e.target.value,
                        }))
                      }
                      onBlur={handleBlurSave}
                      className="input text-xs"
                    />
                  </div>

                  <div>
                    <label className="label">{tr('العنوان (اختياري — يُنقل حرفياً)', 'Adresse (optionnel — copiée littéralement)')}</label>
                    <input
                      type="text"
                      disabled={locked}
                      value={rec.address}
                      onChange={(e) =>
                        updateDraftRecord(rec.id, (cur) => ({
                          ...cur,
                          address: e.target.value,
                        }))
                      }
                      onBlur={handleBlurSave}
                      placeholder={tr('بدون عنوان', 'Sans adresse')}
                      className="input text-xs"
                    />
                  </div>

                  {/* Multiple Mobiles Support */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="label !mb-0">
                        {tr('أرقام الهاتف المحمول', 'Mobiles')} ({rec.mobiles.length})
                      </label>
                      {!locked && (
                        <button
                          type="button"
                          onClick={() =>
                            updateDraftRecord(rec.id, (cur) => ({
                              ...cur,
                              mobiles: [...cur.mobiles, ''],
                            }))
                          }
                          className="text-[11px] font-bold text-cyan-400 hover:text-cyan-300 inline-flex items-center gap-1"
                        >
                          <Plus size={12} />
                          <span>{tr('إضافة جوال', 'Ajouter mobile')}</span>
                        </button>
                      )}
                    </div>

                    {rec.mobiles.length === 0 ? (
                      <p className="text-[11px] text-gray-500">
                        {tr('لا يوجد رقم جوال مرفق', 'Aucun numéro mobile')}
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        {rec.mobiles.map((mob, mIdx) => {
                          const normM = normalizeMobile(mob);
                          const validM = mob.trim() === '' || isValidMobile(normM);
                          return (
                            <div key={`${rec.id}-m-${mIdx}`} className="space-y-0.5">
                              <div className="flex items-center gap-1.5">
                                <input
                                  type="tel"
                                  dir="ltr"
                                  disabled={locked}
                                  value={mob}
                                  onChange={(e) =>
                                    updateDraftRecord(rec.id, (cur) => {
                                      const nextMobiles = [...cur.mobiles];
                                      nextMobiles[mIdx] = e.target.value;
                                      return { ...cur, mobiles: nextMobiles };
                                    })
                                  }
                                  onBlur={() => {
                                    setDraftRecords((prev) => {
                                      const next = prev.map((cur) => {
                                        if (cur.id !== rec.id) return cur;
                                        const nextMobiles = cur.mobiles
                                          .map((x) => normalizeMobile(x))
                                          .filter(Boolean);
                                        return { ...cur, mobiles: nextMobiles };
                                      });
                                      if (activeSheet) void persistRecords(activeSheet, next);
                                      return next;
                                    });
                                  }}
                                  placeholder="06XXXXXXXX"
                                  className={`input flex-1 text-xs tabular-nums rtl:text-right ltr:text-left ${
                                    !validM ? 'border-amber-500/60' : ''
                                  }`}
                                />
                                {isValidMobile(normM) && (
                                  <CallButton number={normM} label={rec.name} />
                                )}
                                {!locked && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateDraftRecord(
                                        rec.id,
                                        (cur) => ({
                                          ...cur,
                                          mobiles: cur.mobiles.filter((_, i) => i !== mIdx),
                                        }),
                                        true
                                      )
                                    }
                                    className="p-2 rounded-xl bg-navy-700/70 text-red-400 hover:bg-navy-600 transition-colors"
                                    aria-label={tr('حذف رقم الجوال', 'Supprimer le mobile')}
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                )}
                              </div>
                              {!validM && (
                                <p className="text-[10px] text-amber-300">
                                  {tr(
                                    'رقم الجوال يجب أن يتكون من 10 أرقام ويبدأ بـ 0',
                                    'Le mobile doit comporter 10 chiffres et commencer par 0'
                                  )}
                                </p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Linked Approved Fault OR Ignore Toggle */}
                  {isApproved ? (
                    <div className="bg-navy-900/70 border border-emerald-500/25 rounded-xl p-2.5 flex items-center justify-between gap-2">
                      {approvedFault ? (
                        <>
                          <div className="min-w-0 flex items-center gap-2">
                            <Wrench size={14} className="text-emerald-400 shrink-0" />
                            <FaultStatusBadge status={approvedFault.status} />
                          </div>
                          <button
                            type="button"
                            onClick={() => setSelectedFault(approvedFault)}
                            className="text-xs font-bold text-cyan-300 hover:text-cyan-200 inline-flex items-center gap-1"
                          >
                            <span>{tr('متابعة العطل', 'Voir le dérangement')}</span>
                            <ChevronLeft size={14} className="ltr:rotate-180" />
                          </button>
                        </>
                      ) : (
                        <span className="text-[11px] text-gray-400">
                          {tr(
                            'تم اعتماد السجل (العطل المرتبط غير موجود حالياً)',
                            'Fiche validée (dérangement lié introuvable)'
                          )}
                        </span>
                      )}
                    </div>
                  ) : (
                    !isArchived && (
                      <div className="flex justify-end pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            const nextIgnored = !isIgnored;
                            setSelectedIds((prev) => {
                              const next = new Set(prev);
                              if (nextIgnored) next.delete(rec.id);
                              else next.add(rec.id);
                              return next;
                            });
                            updateDraftRecord(
                              rec.id,
                              (cur) => ({ ...cur, ignored: nextIgnored }),
                              true
                            );
                          }}
                          className="text-[11px] font-bold text-gray-400 hover:text-gray-200"
                        >
                          {isIgnored
                            ? tr('إرجاع السجل للمراجعة', 'Réintégrer à la révision')
                            : tr('تجاهل هذا السجل', 'Ignorer cette fiche')}
                        </button>
                      </div>
                    )
                  )}
                </div>
              );
            })}
          </div>

          {/* Sticky Approval Action Bar */}
          {!isArchived && unreviewedCount > 0 && (
            <div className="sticky bottom-24 z-10 card p-3 border-cyan-500/40 bg-navy-850/95 backdrop-blur-md shadow-2xl">
              <button
                type="button"
                disabled={busy || selectedUnreviewedCount === 0}
                onClick={handleApproveSelected}
                className="w-full btn-primary py-3 disabled:opacity-45"
              >
                <CheckCircle2 size={17} />
                <span>
                  {busy
                    ? tr('جارٍ اعتماد السجلات...', 'Validation en cours...')
                    : tr(
                        `اعتماد المحدد (${selectedUnreviewedCount}) وإنشاء أعطال NAVIO`,
                        `Valider la sélection (${selectedUnreviewedCount}) et créer les fiches`
                      )}
                </span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Linked Fault & Line History Modals */}
      {selectedFault && (
        <FaultDetailView
          fault={selectedFault}
          onClose={() => setSelectedFault(null)}
          onEdit={(f) => {
            setSelectedFault(null);
            setEditingFault(f);
            setPrefillFault(null);
            setFaultFormOpen(true);
          }}
          onCreateFaultForLine={(prefill) => {
            setSelectedFault(null);
            setEditingFault(null);
            setPrefillFault(prefill);
            setFaultFormOpen(true);
          }}
          onOpenLine={(target) => {
            setSelectedFault(null);
            setSelectedLine(target);
          }}
          onOpenArea={onOpenArea}
          onOpenPbo={onOpenPbo}
          onOpenFault={(f) => setSelectedFault(f)}
          onOpenScanSheet={(sheetId) => {
            setSelectedFault(null);
            const target = scanSheets.find((s) => s.id === sheetId);
            if (target) openSheetForReview(target);
          }}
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
            setEditingFault(null);
            setPrefillFault(prefill);
            setFaultFormOpen(true);
          }}
        />
      )}
    </div>
  );
}
