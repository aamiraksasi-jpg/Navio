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
  Eye,
  FileJson,
  FileSpreadsheet,
  FolderOpen,
  GitMerge,
  Image as ImageIcon,
  MapPin,
  Plus,
  RefreshCw,
  ScanLine,
  ShieldAlert,
  Sparkles,
  Trash2,
  Wrench,
} from 'lucide-react';
import { useData } from '../context/DataContext';
import { useLanguage } from '../context/LanguageContext';
import { copyTextToClipboard } from '../lib/clipboard';
import { listAreas, listPbos, saveFault, saveScanSheet, today, uid } from '../lib/repo';
import {
  analyzeSheetDuplicates,
  buildFaultTimestampFromScan,
  buildMergedFaultPatch,
  buildStrictNavioScanJson,
  CHATGPT_FORMAT_EXAMPLE,
  computeSheetMetrics,
  formatScanTableHeaders,
  getChatGptPromptTemplate,
  isValidLandline,
  isValidMobile,
  normalizeLandline,
  normalizeMobile,
  normalizeMobilesList,
  parseNavioScanJson,
  planExistingFaultMerge,
} from '../lib/navioScan';
import { formatDateTime } from '../lib/timeTracking';
import type {
  Fault,
  IgnoredSuggestion,
  ScanFieldMeta,
  ScanNormalizedBBox,
  ScanRecord,
  ScanSemanticFieldKey,
  ScanSheet,
  ScanSheetStatus,
} from '../lib/types';
import { CallButton } from '../components/CallButton';
import { OrganizationWarningsCard } from '../components/MergeModals';
import { NavioAiScanSection, type AiScanImageItem } from '../components/NavioAiScanSection';
import { FieldStatusTag, ScanImageInspector } from '../components/ScanFieldHelpers';
import { enrichAndProvisionScanRecords, ensureLinksForFaultSave } from '../lib/areaPboMerge';
import {
  detectOrganizationWarnings,
  resolveAreaThroughRules,
  resolvePboThroughRules,
  saveIgnoredSuggestions,
} from '../lib/areaPboRules';
import { PageHeader } from '../components/PageHeader';
import { FaultDetailView, LineHistoryView, type LineTarget } from '../components/RecordDetailSheets';
import { EmptyState, FaultStatusBadge } from '../components/StatusBadge';
import type { FaultsFilter } from './FaultsPage';
import { FaultFormPage } from './FaultFormPage';

type ScanViewMode = 'paste' | 'ai' | 'review';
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
  const { scanSheets, faults, areas, pbos, neighborhoods, mergeRules, ignoredSuggestions, refresh } = useData();
  const { lang, t, tr } = useLanguage();
  const [skippedWarningKeys, setSkippedWarningKeys] = useState<Set<string>>(() => new Set());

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

  // Session inspection images & active bbox highlight for Imported Data Review
  const [inspectionMediaBySheet, setInspectionMediaBySheet] = useState<
    Record<string, Record<number, { url: string; name: string }>>
  >({});
  const [activeReviewImgIdx, setActiveReviewImgIdx] = useState(0);
  const [reviewHighlight, setReviewHighlight] = useState<{
    recordId: string;
    field: ScanSemanticFieldKey;
    imageIndex: number;
    bbox?: ScanNormalizedBBox;
    label: string;
    status?: ScanFieldMeta['status'];
  } | null>(null);

  // Linked fault drill-down from inside Imported Data Review
  const [selectedFault, setSelectedFault] = useState<Fault | null>(null);
  const [selectedLine, setSelectedLine] = useState<LineTarget | null>(null);
  const [editingFault, setEditingFault] = useState<Fault | null>(null);
  const [prefillFault, setPrefillFault] = useState<Partial<Fault> | null>(null);
  const [faultFormOpen, setFaultFormOpen] = useState(false);

  // Lifted NAVIO AI SCAN state so switching tabs preserves uploaded images & AI results
  const [aiImages, setAiImages] = useState<AiScanImageItem[]>([]);
  const [aiSelectedIds, setAiSelectedIds] = useState<Set<string>>(new Set());

  const syncedSheetKeyRef = useRef<string>('');
  const draftRecordsRef = useRef<ScanRecord[]>([]);
  const inspectorCardRef = useRef<HTMLDivElement | null>(null);
  const ownedInspectionUrlsRef = useRef<Set<string>>(new Set());
  const aiImagesRef = useRef<AiScanImageItem[]>([]);
  const promptTemplate = useMemo(() => getChatGptPromptTemplate(lang), [lang]);

  useEffect(() => {
    draftRecordsRef.current = draftRecords;
  }, [draftRecords]);

  useEffect(() => {
    aiImagesRef.current = aiImages;
  }, [aiImages]);

  useEffect(() => {
    const urls = ownedInspectionUrlsRef.current;
    return () => {
      for (const url of urls) {
        URL.revokeObjectURL(url);
      }
      urls.clear();
      for (const img of aiImagesRef.current) {
        URL.revokeObjectURL(img.previewUrl);
      }
    };
  }, []);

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
      draftRecordsRef.current = [];
      setDraftRecords([]);
      return;
    }
    const prevKey = syncedSheetKeyRef.current;
    const nextKey = `${activeSheet.id}:${activeSheet.updatedAt}`;
    if (prevKey !== nextKey) {
      syncedSheetKeyRef.current = nextKey;
      const cloned = activeSheet.records.map((r) => ({ ...r, mobiles: [...r.mobiles] }));
      draftRecordsRef.current = cloned;
      setDraftRecords(cloned);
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

  const sheetOrgWarnings = useMemo(() => {
    const areaIds = new Set<string>();
    for (const r of draftRecords) {
      if (r.mergedIntoId) continue;
      if (r.areaId) areaIds.add(r.areaId);
      else if (r.areaCode?.trim()) {
        const res = resolveAreaThroughRules(r.areaCode, areas, mergeRules);
        if (res.area) areaIds.add(res.area.id);
      }
    }
    if (areaIds.size === 0) {
      return {
        duplicatePbosSameArea: [],
        similarAreas: [],
        totalCount: 0,
      };
    }
    return detectOrganizationWarnings(areas, pbos, areaIds, ignoredSuggestions, skippedWarningKeys);
  }, [draftRecords, areas, pbos, mergeRules, ignoredSuggestions, skippedWarningKeys]);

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
    const cloned = sheet.records.map((r) => ({
      ...r,
      mobiles: [...r.mobiles],
      fieldMeta: r.fieldMeta ? { ...r.fieldMeta } : undefined,
    }));
    draftRecordsRef.current = cloned;
    setDraftRecords(cloned);
    syncedSheetKeyRef.current = `${sheet.id}:${sheet.updatedAt}`;
    setSelectedIds(
      new Set(
        sheet.records
          .filter((r) => !r.mergedIntoId && !r.approvedFaultId && !r.ignored)
          .map((r) => r.id)
      )
    );
    setReviewBanner(null);
    setReviewHighlight(null);
    setActiveReviewImgIdx(0);
    setViewMode('review');
    window.scrollTo({ top: 0 });
  };

  const buildImportEnrichBanner = (stats: {
    createdAreasCount: number;
    createdPbosCount: number;
    appliedRulesCount: number;
    reviewFlaggedCount: number;
  }) => {
    const parts: string[] = [];
    if (stats.createdAreasCount > 0) {
      parts.push(
        tr(
          `إنشاء ${stats.createdAreasCount} حي جديد`,
          `${stats.createdAreasCount} nouvelle(s) zone(s) créée(s)`
        )
      );
    }
    if (stats.createdPbosCount > 0) {
      parts.push(
        tr(
          `إضافة ${stats.createdPbosCount} علبة PBO`,
          `${stats.createdPbosCount} nouveau(x) PBO ajouté(s)`
        )
      );
    }
    if (stats.appliedRulesCount > 0) {
      parts.push(
        tr(
          `تطبيق ${stats.appliedRulesCount} قاعدة دمج`,
          `${stats.appliedRulesCount} règle(s) de fusion appliquée(s)`
        )
      );
    }
    if (stats.reviewFlaggedCount > 0) {
      parts.push(
        tr(
          `${stats.reviewFlaggedCount} سجل بحاجة لمراجعة الحي`,
          `${stats.reviewFlaggedCount} fiche(s) à vérifier (zone)`
        )
      );
    }
    if (parts.length === 0) return null;
    return {
      type: 'success' as const,
      text: tr('الاستخراج التلقائي: ', 'Extraction auto : ') + parts.join(' · '),
    };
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
      const sheetId = uid();
      const enriched = await enrichAndProvisionScanRecords(
        result.records,
        areas,
        pbos,
        mergeRules,
        { sheetId, sheetDate: result.scanDate }
      );
      const now = Date.now();
      const created = await saveScanSheet({
        id: sheetId,
        title: result.scanDate,
        scanDate: result.scanDate,
        status: 'under_review',
        records: enriched.records,
        createdAt: now,
        updatedAt: now,
      });
      await refresh();
      setPasteText('');
      openSheetForReview(created);
      const banner = buildImportEnrichBanner(enriched);
      if (banner) setReviewBanner(banner);
    } catch {
      setParseError(
        tr(
          'تعذر حفظ ورقة البيانات في التخزين المحلي.',
          'Impossible d’enregistrer la feuille dans le stockage local.'
        )
      );
    } finally {
      setBusy(false);
    }
  };

  const handleImportFromAi = async (
    records: ScanRecord[],
    scanDate: string,
    inspectionBlobs: Record<number, { blob: Blob; name: string }>
  ) => {
    const sheetId = uid();
    const enriched = await enrichAndProvisionScanRecords(
      records,
      areas,
      pbos,
      mergeRules,
      { sheetId, sheetDate: scanDate }
    );
    const now = Date.now();
    const created = await saveScanSheet({
      id: sheetId,
      title: `${scanDate} · AI SCAN`,
      scanDate,
      status: 'under_review',
      records: enriched.records,
      createdAt: now,
      updatedAt: now,
    });
    const mediaMap: Record<number, { url: string; name: string }> = {};
    for (const [k, item] of Object.entries(inspectionBlobs)) {
      const url = URL.createObjectURL(item.blob);
      ownedInspectionUrlsRef.current.add(url);
      mediaMap[Number(k)] = { url, name: item.name };
    }
    if (Object.keys(mediaMap).length > 0) {
      setInspectionMediaBySheet((prev) => ({
        ...prev,
        [created.id]: mediaMap,
      }));
    }
    await refresh();
    openSheetForReview(created);
    const banner = buildImportEnrichBanner(enriched);
    if (banner) setReviewBanner(banner);
  };

  const handleCopyPrompt = async () => {
    const res = await copyTextToClipboard(promptTemplate, lang);
    setCopiedPrompt(res.ok);
    if (res.ok) setTimeout(() => setCopiedPrompt(false), 2000);
  };

  const matchAreaRecord = (areaCode?: string) => {
    if (!areaCode?.trim()) return undefined;
    return resolveAreaThroughRules(areaCode, areas, mergeRules).area;
  };

  const matchPboRecord = (pboNumber?: string, areaId?: string) => {
    if (!pboNumber?.trim()) return undefined;
    const areaObj = areaId ? areas.find((a) => a.id === areaId) : undefined;
    const candidates = areaObj ? [{ areaId: areaObj.id, areaCode: areaObj.code }] : [];
    return resolvePboThroughRules(pboNumber, candidates, pbos, mergeRules).pbo;
  };

  const withEditedFieldMeta = (
    cur: ScanRecord,
    field: ScanSemanticFieldKey
  ): ScanRecord['fieldMeta'] => {
    const prev = cur.fieldMeta?.[field];
    if (!cur.fieldMeta && !prev) return cur.fieldMeta;
    return {
      ...cur.fieldMeta,
      [field]: {
        ...prev,
        status: 'corrected',
        reason: undefined,
      },
    };
  };

  const formatRecordRowTsv = (rec: ScanRecord): string =>
    [
      rec.date,
      rec.landline,
      rec.name,
      rec.areaCode ?? '',
      rec.address,
      rec.pboNumber ?? '',
      rec.mobiles.join(' / '),
      rec.notes ?? '',
    ].join('\t');

  const handleCopyReviewTable = async (rowsToCopy: ScanRecord[], label: string) => {
    if (rowsToCopy.length === 0) {
      setReviewBanner({
        type: 'error',
        text: tr('لا توجد سجلات محددة للنسخ.', 'Aucune fiche sélectionnée à copier.'),
      });
      return;
    }
    const headers = formatScanTableHeaders(lang).join('\t');
    const body = rowsToCopy.map((r) => formatRecordRowTsv(r)).join('\n');
    const res = await copyTextToClipboard(`${headers}\n${body}`, lang);
    setReviewBanner({
      type: res.ok ? 'success' : 'error',
      text: res.ok
        ? tr(`تم نسخ ${label} (${rowsToCopy.length}) إلى الحافظة.`, `${label} (${rowsToCopy.length}) copiée(s).`)
        : res.error || tr('تعذر النسخ إلى الحافظة.', 'Impossible de copier.'),
    });
  };

  const handleCopyReviewJson = async (rowsToCopy: ScanRecord[]) => {
    if (rowsToCopy.length === 0) {
      setReviewBanner({
        type: 'error',
        text: tr('لا توجد سجلات محددة للنسخ.', 'Aucune fiche sélectionnée à copier.'),
      });
      return;
    }
    const res = await copyTextToClipboard(buildStrictNavioScanJson(rowsToCopy), lang);
    setReviewBanner({
      type: res.ok ? 'success' : 'error',
      text: res.ok
        ? tr(
            `تم نسخ ${rowsToCopy.length} سجل بصيغة NAVIO_SCAN JSON.`,
            `${rowsToCopy.length} fiche(s) copiée(s) en JSON NAVIO_SCAN.`
          )
        : res.error || tr('تعذر النسخ إلى الحافظة.', 'Impossible de copier.'),
    });
  };

  const inspectRecordField = (
    rec: ScanRecord,
    field: ScanSemanticFieldKey,
    label: string
  ) => {
    const meta = rec.fieldMeta?.[field];
    const targetIdx = meta?.sourceImageIndex ?? rec.sourceImageIndex ?? 0;
    const sheetMedia = activeSheet ? inspectionMediaBySheet[activeSheet.id] : undefined;
    if (sheetMedia?.[targetIdx]) {
      setActiveReviewImgIdx(targetIdx);
    }
    setReviewHighlight({
      recordId: rec.id,
      field,
      imageIndex: targetIdx,
      bbox: meta?.bbox,
      label,
      status: meta?.status,
    });
    inspectorCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const updateDraftRecord = (
    recordId: string,
    updater: (r: ScanRecord) => ScanRecord,
    persistImmediately = false
  ) => {
    const next = draftRecordsRef.current.map((r) => (r.id === recordId ? updater(r) : r));
    draftRecordsRef.current = next;
    setDraftRecords(next);
    if (persistImmediately && activeSheet) {
      void persistRecords(activeSheet, next).catch((err) => {
        console.error('Failed to persist scan sheet changes:', err);
      });
    }
  };

  const handleBlurSave = () => {
    if (!activeSheet) return;
    void persistRecords(activeSheet, draftRecordsRef.current).catch((err) => {
      console.error('Failed to persist scan sheet on blur:', err);
    });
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

      const nextRecords = draftRecordsRef.current.map((r) => {
        if (r.id === primary.id) {
          return { ...r, mobiles: mergedMobiles };
        }
        if (dupIds.has(r.id)) {
          return { ...r, mergedIntoId: primary.id };
        }
        return r;
      });

      draftRecordsRef.current = nextRecords;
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
    } catch {
      setReviewBanner({
        type: 'error',
        text: tr('تعذر حفظ الدمج، حاول مرة أخرى.', 'Impossible d’enregistrer la fusion.'),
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
      const invalidMobile = mobiles.find((m) => !isValidMobile(m));
      const dateOk = /^\d{4}-\d{2}-\d{2}$/.test(r.date.trim());
      const unconfirmedLandlineZero = r.fieldMeta?.landline?.status === 'reconstructed';
      const unconfirmedMobileZero = r.fieldMeta?.mobiles?.status === 'reconstructed';
      if (!isValidLandline(landline)) {
        invalidRows.push(
          tr(
            `سجل #${idx + 1}: الهاتف الثابت يجب أن يكون 9 أرقام يبدأ بـ 0`,
            `Fiche #${idx + 1} : le fixe doit comporter 9 chiffres commençant par 0`
          )
        );
      } else if (unconfirmedLandlineZero) {
        invalidRows.push(
          tr(
            `سجل #${idx + 1}: أكّد الصفر الأول المستكمل للهاتف الثابت قبل الاعتماد`,
            `Fiche #${idx + 1} : confirmez le 0 initial reconstruit du fixe`
          )
        );
      } else if (invalidMobile) {
        invalidRows.push(
          tr(
            `سجل #${idx + 1}: رقم الجوال (${invalidMobile}) يجب أن يكون 10 أرقام يبدأ بـ 0`,
            `Fiche #${idx + 1} : mobile invalide (${invalidMobile}) — 10 chiffres requis`
          )
        );
      } else if (unconfirmedMobileZero) {
        invalidRows.push(
          tr(
            `سجل #${idx + 1}: أكّد الصفر الأول المستكمل لرقم الجوال قبل الاعتماد`,
            `Fiche #${idx + 1} : confirmez le 0 initial reconstruit du mobile`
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
        const matchedArea = r.areaId
          ? areas.find((a) => a.id === r.areaId)
          : matchAreaRecord(r.areaCode);
        const matchedPbo = r.pboId
          ? pbos.find((p) => p.id === r.pboId)
          : matchPboRecord(r.pboNumber, matchedArea?.id);

        normalizedById.set(r.id, {
          ...r,
          landline,
          mobiles,
          name: r.name.trim(),
          address: r.address.trim(),
          areaCode: (r.areaCode ?? matchedArea?.code ?? '').trim() || undefined,
          areaId: matchedArea?.id,
          pboNumber: (r.pboNumber ?? matchedPbo?.number ?? '').trim() || undefined,
          pboId: matchedPbo?.id,
          notes: r.notes?.trim() || undefined,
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
      let mergedCount = 0;
      let createdCount = 0;
      let addedMobilesCount = 0;
      let metadataWarningCount = 0;

      // Track live faults by landline so multiple records inside same batch also merge cleanly
      const liveFaultByLandline = new Map<string, Fault>();
      for (const f of faults) {
        const ll = normalizeLandline(f.phone2);
        if (!ll) continue;
        const current = liveFaultByLandline.get(ll);
        if (!current) {
          liveFaultByLandline.set(ll, f);
        } else {
          // Prefer open fault first, otherwise newest by date
          const curOpen = current.status !== 'completed';
          const candOpen = f.status !== 'completed';
          if ((candOpen && !curOpen) || (candOpen === curOpen && f.date > current.date)) {
            liveFaultByLandline.set(ll, f);
          }
        }
      }

      const sourceMeta = { sheetId: activeSheet.id, sheetDate: activeSheet.scanDate };
      const resolvedCleanById = new Map<string, ScanRecord>();

      for (const target of targets) {
        const clean = normalizedById.get(target.id)!;
        const [latestAreas, latestPbos] = await Promise.all([listAreas(), listPbos()]);
        const links = await ensureLinksForFaultSave({
          address: clean.address,
          areaId: clean.areaId,
          pboId: clean.pboId,
          pboNumber: clean.pboNumber,
          landline: clean.landline,
          explicitAreaSelection: clean.fieldMeta?.area?.status === 'corrected' && Boolean(clean.areaId),
          explicitPboSelection: clean.fieldMeta?.pbo?.status === 'corrected',
          existingAreas: latestAreas,
          existingPbos: latestPbos,
          rules: mergeRules,
          sourceMeta,
        });

        const linkedClean: ScanRecord = {
          ...clean,
          areaId: links.areaId,
          pboId: links.pboId,
          pboNumber: links.pboNumber || undefined,
          originalAreaId: clean.originalAreaId ?? links.originalAreaId,
          originalAreaCode: clean.originalAreaCode ?? links.originalAreaCode,
          originalPboId: clean.originalPboId ?? links.originalPboId,
          originalPboNumber: clean.originalPboNumber ?? links.originalPboNumber,
        };
        resolvedCleanById.set(clean.id, linkedClean);

        const existingFault = liveFaultByLandline.get(linkedClean.landline);

        if (existingFault) {
          const plan = planExistingFaultMerge(
            existingFault,
            linkedClean.name,
            linkedClean.address,
            linkedClean.mobiles
          );
          if (plan.nameDiffers || plan.addressDiffers) {
            metadataWarningCount += 1;
          }
          let savedFault = existingFault;
          const needAreaPatch = Boolean(links.areaId && !existingFault.areaId);
          const needPboPatch = Boolean(links.pboId && !existingFault.pboId);
          if (plan.missingMobiles.length > 0 || needAreaPatch || needPboPatch) {
            const basePatch =
              plan.missingMobiles.length > 0
                ? buildMergedFaultPatch(existingFault, plan.missingMobiles)
                : existingFault;
            savedFault = await saveFault({
              ...basePatch,
              ...(needAreaPatch ? { areaId: links.areaId } : {}),
              ...(needPboPatch ? { pboId: links.pboId, pboNumber: basePatch.pboNumber || links.pboNumber } : {}),
            });
            addedMobilesCount += plan.missingMobiles.length;
          }
          liveFaultByLandline.set(linkedClean.landline, savedFault);
          createdByRecordId.set(linkedClean.id, savedFault);
          mergedCount += 1;
        } else {
          const primaryMobile = linkedClean.mobiles[0] ?? '';
          const extraPhones = linkedClean.mobiles.slice(1);
          const created = await saveFault({
            customerId: linkedClean.landline,
            customerName: linkedClean.name || linkedClean.landline,
            address: linkedClean.address,
            phone: primaryMobile,
            phone2: linkedClean.landline,
            ...(extraPhones.length > 0 ? { extraPhones } : {}),
            ...(linkedClean.areaId ? { areaId: linkedClean.areaId } : {}),
            ...(linkedClean.pboId ? { pboId: linkedClean.pboId } : {}),
            ...(linkedClean.originalAreaId ? { originalAreaId: linkedClean.originalAreaId } : {}),
            ...(linkedClean.originalAreaCode ? { originalAreaCode: linkedClean.originalAreaCode } : {}),
            ...(linkedClean.originalPboId ? { originalPboId: linkedClean.originalPboId } : {}),
            ...(linkedClean.originalPboNumber ? { originalPboNumber: linkedClean.originalPboNumber } : {}),
            pboNumber: linkedClean.pboNumber ?? '',
            faultType: '',
            description: '',
            notes: linkedClean.notes ?? '',
            photos: [],
            status: 'pending',
            date: buildFaultTimestampFromScan(linkedClean.date, linkedClean.time, baseNow),
            scanSheetId: activeSheet.id,
            scanRecordId: linkedClean.id,
          });
          liveFaultByLandline.set(linkedClean.landline, created);
          createdByRecordId.set(linkedClean.id, created);
          createdCount += 1;
        }
      }

      const approvedAt = Date.now();
      const nextRecords = draftRecords.map((r) => {
        const clean = resolvedCleanById.get(r.id) ?? normalizedById.get(r.id);
        const created = createdByRecordId.get(r.id);
        if (!clean || !created) return r;
        return {
          ...clean,
          approvedFaultId: created.id,
          approvedAt,
        };
      });

      draftRecordsRef.current = nextRecords;
      setDraftRecords(nextRecords);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const id of createdByRecordId.keys()) next.delete(id);
        return next;
      });

      await persistRecords(activeSheet, nextRecords);

      const parts: string[] = [];
      if (createdCount > 0) {
        parts.push(
          tr(`إنشاء ${createdCount} عطل جديد`, `${createdCount} nouveau(x) dérangement(s) créé(s)`)
        );
      }
      if (mergedCount > 0) {
        parts.push(
          tr(
            `دمج ${mergedCount} سجل على خطوط ثابتة موجودة (إضافة ${addedMobilesCount} رقم جوال ناقص مع حفظ الاسم والعنوان الأصليين)`,
            `${mergedCount} fusionné(s) sur fixe(s) existant(s) (+${addedMobilesCount} mobile(s) manquant(s))`
          )
        );
      }
      if (metadataWarningCount > 0) {
        parts.push(
          tr(
            `تنبيه: ${metadataWarningCount} سجل اختلف فيه الاسم أو العنوان ولم يُستبدل تلقائياً`,
            `Attention : ${metadataWarningCount} fiche(s) avec nom/adresse différent(s) non écrasé(s)`
          )
        );
      }

      setReviewBanner({
        type: 'success',
        text: parts.join(' · '),
      });
    } catch {
      setReviewBanner({
        type: 'error',
        text: tr(
          'حدث خطأ أثناء حفظ الأعطال المعتمدة. تأكد من مساحة التخزين وحاول مجدداً.',
          'Erreur lors de l’enregistrement des dérangements validés.'
        ),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleMergeRecordIntoExistingFault = async (
    rec: ScanRecord,
    targetFault: Fault
  ) => {
    if (!activeSheet || busy) return;
    const plan = planExistingFaultMerge(
      targetFault,
      rec.name,
      rec.address,
      normalizeMobilesList(rec.mobiles)
    );
    setBusy(true);
    setReviewBanner(null);
    try {
      const [latestAreas, latestPbos] = await Promise.all([listAreas(), listPbos()]);
      const links = await ensureLinksForFaultSave({
        address: rec.address.trim(),
        areaId: rec.areaId,
        pboId: rec.pboId,
        pboNumber: rec.pboNumber,
        landline: normalizeLandline(rec.landline),
        explicitAreaSelection: rec.fieldMeta?.area?.status === 'corrected' && Boolean(rec.areaId),
        explicitPboSelection: rec.fieldMeta?.pbo?.status === 'corrected',
        existingAreas: latestAreas,
        existingPbos: latestPbos,
        rules: mergeRules,
        sourceMeta: { sheetId: activeSheet.id, sheetDate: activeSheet.scanDate },
      });

      const needAreaPatch = Boolean(links.areaId && !targetFault.areaId);
      const needPboPatch = Boolean(links.pboId && !targetFault.pboId);
      const basePatch =
        plan.missingMobiles.length > 0
          ? buildMergedFaultPatch(targetFault, plan.missingMobiles)
          : targetFault;
      const savedFault =
        plan.missingMobiles.length > 0 || needAreaPatch || needPboPatch
          ? await saveFault({
              ...basePatch,
              ...(needAreaPatch ? { areaId: links.areaId } : {}),
              ...(needPboPatch ? { pboId: links.pboId, pboNumber: basePatch.pboNumber || links.pboNumber } : {}),
            })
          : targetFault;

      const approvedAt = Date.now();
      const nextRecords = draftRecordsRef.current.map((r) =>
        r.id === rec.id
          ? {
              ...r,
              landline: normalizeLandline(r.landline),
              mobiles: normalizeMobilesList(r.mobiles),
              ...(links.areaId ? { areaId: links.areaId } : {}),
              ...(links.pboId ? { pboId: links.pboId, pboNumber: links.pboNumber || r.pboNumber } : {}),
              approvedFaultId: savedFault.id,
              approvedAt,
            }
          : r
      );
      draftRecordsRef.current = nextRecords;
      setDraftRecords(nextRecords);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(rec.id);
        return next;
      });
      await persistRecords(activeSheet, nextRecords);

      setReviewBanner({
        type: 'success',
        text:
          plan.missingMobiles.length > 0
            ? tr(
                `تمت إضافة ${plan.missingMobiles.length} رقم جوال مفقود إلى العطل الموجود للخط ${normalizeLandline(rec.landline)} مع الاحتفاظ بالأرقام والبيانات السابقة.`,
                `${plan.missingMobiles.length} mobile(s) manquant(s) ajouté(s) au dérangement existant (${normalizeLandline(rec.landline)}).`
              )
            : tr(
                `تم ربط السجل بالعطل الموجود للخط ${normalizeLandline(rec.landline)} بدون إنشاء تكرار.`,
                `Fiche liée au dérangement existant (${normalizeLandline(rec.landline)}) sans doublon.`
              ),
      });
    } catch {
      setReviewBanner({
        type: 'error',
        text: tr('تعذر تحديث العطل الموجود.', 'Impossible de mettre à jour le dérangement existant.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateSeparateFaultForRecord = async (rec: ScanRecord) => {
    if (!activeSheet || busy) return;
    const landline = normalizeLandline(rec.landline);
    const mobiles = normalizeMobilesList(rec.mobiles);
    if (!isValidLandline(landline)) {
      setReviewBanner({
        type: 'error',
        text: tr('الهاتف الثابت غير مكتمل (9 أرقام تبدأ بـ 0).', 'Fixe invalide (9 chiffres).'),
      });
      return;
    }
    const invalidMob = mobiles.find((m) => !isValidMobile(m));
    if (invalidMob) {
      setReviewBanner({
        type: 'error',
        text: tr(`رقم الجوال غير صالح (${invalidMob}).`, `Mobile invalide (${invalidMob}).`),
      });
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(rec.date.trim())) {
      setReviewBanner({
        type: 'error',
        text: tr('يرجى إدخال التاريخ كاملاً أولاً.', 'Veuillez saisir une date complète.'),
      });
      return;
    }

    setBusy(true);
    setReviewBanner(null);
    try {
      const [latestAreas, latestPbos] = await Promise.all([listAreas(), listPbos()]);
      const links = await ensureLinksForFaultSave({
        address: rec.address.trim(),
        areaId: rec.areaId,
        pboId: rec.pboId,
        pboNumber: rec.pboNumber,
        landline,
        explicitAreaSelection: rec.fieldMeta?.area?.status === 'corrected' && Boolean(rec.areaId),
        explicitPboSelection: rec.fieldMeta?.pbo?.status === 'corrected',
        existingAreas: latestAreas,
        existingPbos: latestPbos,
        rules: mergeRules,
        sourceMeta: { sheetId: activeSheet.id, sheetDate: activeSheet.scanDate },
      });

      const created = await saveFault({
        customerId: landline,
        customerName: rec.name.trim() || landline,
        address: rec.address.trim(),
        phone: mobiles[0] ?? '',
        phone2: landline,
        ...(mobiles.length > 1 ? { extraPhones: mobiles.slice(1) } : {}),
        ...(links.areaId ? { areaId: links.areaId } : {}),
        ...(links.pboId ? { pboId: links.pboId } : {}),
        ...(rec.originalAreaId || links.originalAreaId
          ? { originalAreaId: rec.originalAreaId ?? links.originalAreaId }
          : {}),
        ...(rec.originalAreaCode || links.originalAreaCode
          ? { originalAreaCode: rec.originalAreaCode ?? links.originalAreaCode }
          : {}),
        ...(rec.originalPboId || links.originalPboId
          ? { originalPboId: rec.originalPboId ?? links.originalPboId }
          : {}),
        ...(rec.originalPboNumber || links.originalPboNumber
          ? { originalPboNumber: rec.originalPboNumber ?? links.originalPboNumber }
          : {}),
        pboNumber: links.pboNumber,
        faultType: '',
        description: '',
        notes: rec.notes?.trim() ?? '',
        photos: [],
        status: 'pending',
        date: buildFaultTimestampFromScan(rec.date, rec.time, Date.now()),
        scanSheetId: activeSheet.id,
        scanRecordId: rec.id,
      });

      const approvedAt = Date.now();
      const nextRecords = draftRecordsRef.current.map((r) =>
        r.id === rec.id
          ? {
              ...r,
              landline,
              mobiles,
              ...(links.areaId ? { areaId: links.areaId } : {}),
              ...(links.pboId ? { pboId: links.pboId, pboNumber: links.pboNumber } : {}),
              approvedFaultId: created.id,
              approvedAt,
            }
          : r
      );
      draftRecordsRef.current = nextRecords;
      setDraftRecords(nextRecords);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(rec.id);
        return next;
      });
      await persistRecords(activeSheet, nextRecords);
      setReviewBanner({
        type: 'success',
        text: tr('تم إنشاء عطل منفصل جديد في NAVIO.', 'Nouveau dérangement séparé créé.'),
      });
    } catch {
      setReviewBanner({
        type: 'error',
        text: tr('حدث خطأ أثناء إنشاء العطل.', 'Erreur lors de la création.'),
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
      await persistRecords(activeSheet, draftRecordsRef.current, 'archived');
      setReviewBanner({
        type: 'success',
        text: tr(
          'تم نقل الملف إلى أرشيف NAVIO SCAN مع الاحتفاظ بجميع السجلات والأعطال المرتبطة.',
          'Feuille archivée dans NAVIO SCAN avec toutes ses fiches et dérangements liés.'
        ),
      });
    } catch {
      setReviewBanner({
        type: 'error',
        text: tr('تعذر أرشفة الملف حالياً.', 'Impossible d’archiver la feuille.'),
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
            : viewMode === 'ai'
              ? tr(
                  'قراءة صور وجداول الأعطال بالذكاء الاصطناعي المجاني (NAVIO AI SCAN)',
                  'Analyse intelligente gratuite des documents (NAVIO AI SCAN)'
                )
              : tr(
                  'استقبال ومراجعة بيانات الأعطال عبر NAVIO AI SCAN أو Paste Data',
                  'Importer et réviser les fiches via NAVIO AI SCAN ou Paste Data'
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

      {/* Primary Interface Switcher */}
      <div className="grid grid-cols-3 gap-2 mb-4">
        <button
          type="button"
          onClick={() => {
            if (viewMode === 'review') handleBlurSave();
            setViewMode('paste');
          }}
          className={`rounded-xl min-h-[44px] py-2 px-2 text-[11px] leading-tight font-extrabold border flex items-center justify-center gap-1.5 text-center transition-all ${
            viewMode === 'paste'
              ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-300 shadow-sm'
              : 'bg-navy-800 border-navy-600/60 text-gray-400 hover:text-gray-200'
          }`}
        >
          <FileJson size={14} className="shrink-0" />
          <span>Paste Data</span>
        </button>

        <button
          type="button"
          onClick={() => {
            if (viewMode === 'review') handleBlurSave();
            setViewMode('ai');
          }}
          className={`rounded-xl min-h-[44px] py-2 px-2 text-[11px] leading-tight font-extrabold border flex items-center justify-center gap-1.5 text-center transition-all ${
            viewMode === 'ai'
              ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-300 shadow-sm'
              : 'bg-navy-800 border-navy-600/60 text-gray-400 hover:text-gray-200'
          }`}
        >
          <Sparkles size={14} className="shrink-0" />
          <span>NAVIO AI SCAN</span>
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
          className={`rounded-xl min-h-[44px] py-2 px-2 text-[11px] leading-tight font-extrabold border flex items-center justify-center gap-1.5 text-center transition-all disabled:opacity-45 ${
            viewMode === 'review'
              ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-300 shadow-sm'
              : 'bg-navy-800 border-navy-600/60 text-gray-400 hover:text-gray-200'
          }`}
        >
          <ClipboardCheck size={14} className="shrink-0" />
          <span>Imported Data Review</span>
        </button>
      </div>

      {/* VIEW 0: NAVIO AI SCAN (FREE GEMINI AI DOCUMENT RECOGNITION) */}
      {viewMode === 'ai' && (
        <NavioAiScanSection
          images={aiImages}
          setImages={setAiImages}
          selectedRecordIds={aiSelectedIds}
          setSelectedRecordIds={setAiSelectedIds}
          onImportToReview={handleImportFromAi}
          onOpenPasteMode={() => {
            setViewMode('paste');
            window.scrollTo({ top: 0 });
          }}
        />
      )}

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
                  <pre
                    dir="ltr"
                    className="text-[11px] text-gray-300 bg-navy-850 border border-navy-700 rounded-lg p-2.5 whitespace-pre-wrap leading-relaxed text-left [unicode-bidi:plaintext]"
                  >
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
      {viewMode === 'review' && activeSheet && activeSheetMetrics && (() => {
        const sheetMedia = inspectionMediaBySheet[activeSheet.id] ?? {};
        const sheetMediaKeys = Object.keys(sheetMedia)
          .map((k) => Number(k))
          .sort((a, b) => a - b);
        const currentMedia =
          sheetMedia[activeReviewImgIdx] ??
          (sheetMediaKeys.length > 0 ? sheetMedia[sheetMediaKeys[0]] : undefined);
        const activeRecordsForCopy = draftRecords.filter(
          (r) => !r.mergedIntoId && !r.ignored
        );
        const selectedRecordsForCopy = draftRecords.filter(
          (r) => !r.mergedIntoId && !r.ignored && selectedIds.has(r.id)
        );

        return (
        <div className="space-y-3.5">
          {/* Shared Area & PBO datalists for fast field auto-completion */}
          <datalist id="navio-scan-areas-list">
            {areas.map((a) => (
              <option key={a.id} value={a.code} />
            ))}
            {neighborhoods.map((n) => (
              <option key={n.id} value={n.name} />
            ))}
          </datalist>
          <datalist id="navio-scan-pbos-list">
            {pbos.map((p) => (
              <option key={p.id} value={p.number} />
            ))}
          </datalist>

          {/* Sheet Summary & Archive Lifecycle Card */}
          <div className="card p-4 space-y-3">
            <div className="flex items-start justify-between gap-2 flex-wrap">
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

              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => setViewMode('ai')}
                  className="text-[11px] font-bold px-2.5 py-1.5 rounded-lg bg-navy-900 border border-navy-600/70 text-cyan-300 hover:border-cyan-500/40 inline-flex items-center gap-1"
                >
                  <RefreshCw size={12} />
                  <span>{tr('NAVIO AI SCAN / إعادة التحليل', 'NAVIO AI SCAN')}</span>
                </button>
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

            {/* Table & JSON Copy Actions */}
            {activeRecordsForCopy.length > 0 && (
              <div className="flex items-center gap-2 flex-wrap pt-0.5">
                <button
                  type="button"
                  onClick={() =>
                    handleCopyReviewTable(
                      selectedRecordsForCopy,
                      tr('الصفوف المحددة', 'lignes sélectionnées')
                    )
                  }
                  disabled={selectedRecordsForCopy.length === 0}
                  className="text-[11px] font-bold px-2.5 py-1.5 rounded-lg bg-navy-900/80 border border-navy-600/70 text-gray-200 hover:border-cyan-500/40 disabled:opacity-40 inline-flex items-center gap-1"
                >
                  <Copy size={12} className="text-cyan-400" />
                  <span>
                    {tr('نسخ المحدد كجدول', 'Copier sélection')} ({selectedRecordsForCopy.length})
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    handleCopyReviewTable(
                      activeRecordsForCopy,
                      tr('الجدول كاملاً', 'tableau complet')
                    )
                  }
                  className="text-[11px] font-bold px-2.5 py-1.5 rounded-lg bg-navy-900/80 border border-navy-600/70 text-gray-200 hover:border-cyan-500/40 inline-flex items-center gap-1"
                >
                  <FileSpreadsheet size={12} className="text-cyan-400" />
                  <span>{tr('نسخ كل السجلات كجدول', 'Copier tout le tableau')}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    handleCopyReviewJson(
                      selectedRecordsForCopy.length > 0
                        ? selectedRecordsForCopy
                        : activeRecordsForCopy
                    )
                  }
                  className="text-[11px] font-bold px-2.5 py-1.5 rounded-lg bg-navy-900/80 border border-navy-600/70 text-cyan-300 hover:border-cyan-500/40 inline-flex items-center gap-1"
                >
                  <FileJson size={12} />
                  <span>Copy JSON</span>
                </button>
              </div>
            )}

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

          {/* Session Source Image Inspector (when imported from IMAGE SCAN) */}
          {currentMedia && (
            <div ref={inspectorCardRef} className="card p-3.5 space-y-2.5 border-cyan-500/30">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs font-extrabold text-cyan-300 inline-flex items-center gap-1.5">
                  <ImageIcon size={14} />
                  {tr('فحص الصورة الأصلية وتحديد مواضع الحقول', 'Inspection de l’image source')}
                </span>
                {sheetMediaKeys.length > 1 && (
                  <div className="flex items-center gap-1 flex-wrap">
                    {sheetMediaKeys.map((imgIdx) => (
                      <button
                        key={imgIdx}
                        type="button"
                        onClick={() => setActiveReviewImgIdx(imgIdx)}
                        className={`text-[11px] font-bold px-2 py-1 rounded-lg border ${
                          activeReviewImgIdx === imgIdx
                            ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
                            : 'bg-navy-900 border-navy-600 text-gray-400'
                        }`}
                      >
                        {tr(`صورة ${imgIdx + 1}`, `Image ${imgIdx + 1}`)}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <ScanImageInspector
                imageUrl={currentMedia.url}
                imageName={currentMedia.name}
                highlightBox={
                  reviewHighlight && reviewHighlight.imageIndex === activeReviewImgIdx
                    ? reviewHighlight.bbox
                    : undefined
                }
                highlightLabel={
                  reviewHighlight && reviewHighlight.imageIndex === activeReviewImgIdx
                    ? reviewHighlight.label
                    : undefined
                }
                highlightStatus={
                  reviewHighlight && reviewHighlight.imageIndex === activeReviewImgIdx
                    ? reviewHighlight.status
                    : undefined
                }
                onClearHighlight={() => setReviewHighlight(null)}
              />
            </div>
          )}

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

          {/* Area & PBO organization suggestions (only 2 allowed types) */}
          {!isArchived && sheetOrgWarnings.totalCount > 0 && (
            <OrganizationWarningsCard
              warnings={sheetOrgWarnings}
              onSkipSuggestion={(key) =>
                setSkippedWarningKeys((prev) => {
                  const next = new Set(prev);
                  next.add(key);
                  return next;
                })
              }
              onIgnoreSuggestion={(item) => {
                const record: IgnoredSuggestion = {
                  key: item.key,
                  kind: item.kind,
                  itemIds: [...item.itemIds].sort(),
                  itemKeys: [...item.itemKeys].sort(),
                  itemLabels: [...item.itemLabels],
                  ...(item.kind === 'duplicate_pbo_same_area'
                    ? { areaId: item.area.id, areaCode: item.area.code }
                    : {}),
                  ignoredAt: Date.now(),
                };
                saveIgnoredSuggestions([
                  ...ignoredSuggestions.filter((ig) => ig.key !== record.key),
                  record,
                ]);
              }}
              onOpenAreas={
                onOpenArea
                  ? () => {
                      const firstAreaId =
                        sheetOrgWarnings.similarAreas[0]?.areas[0]?.id ??
                        sheetOrgWarnings.duplicatePbosSameArea[0]?.area.id ??
                        areas[0]?.id;
                      if (firstAreaId) onOpenArea(firstAreaId);
                    }
                  : undefined
              }
            />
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

              const matchedArea = rec.areaId
                ? areas.find((a) => a.id === rec.areaId)
                : matchAreaRecord(rec.areaCode);
              const matchedPbo = rec.pboId
                ? pbos.find((p) => p.id === rec.pboId)
                : matchPboRecord(rec.pboNumber, matchedArea?.id);

              const renderFieldHeader = (
                field: ScanSemanticFieldKey,
                label: string,
                copyVal?: string
              ) => {
                const meta = rec.fieldMeta?.[field];
                const hasRegion = Boolean(meta?.bbox && currentMedia);
                return (
                  <div className="flex items-center justify-between gap-1.5 mb-1 flex-wrap">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="label !mb-0">{label}</span>
                      {meta && <FieldStatusTag status={meta.status} />}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {hasRegion && (
                        <button
                          type="button"
                          onClick={() => inspectRecordField(rec, field, label)}
                          className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-navy-900 border border-navy-600/60 text-cyan-300 hover:border-cyan-400/50 inline-flex items-center gap-1"
                        >
                          <Eye size={10} />
                          <span>{tr('في الصورة', 'Image')}</span>
                        </button>
                      )}
                      {copyVal && (
                        <button
                          type="button"
                          onClick={async () => {
                            const res = await copyTextToClipboard(copyVal, lang);
                            setReviewBanner({
                              type: res.ok ? 'success' : 'error',
                              text: res.ok
                                ? tr(`تم نسخ «${label}»`, `« ${label} » copié`)
                                : res.error || tr('تعذر النسخ', 'Copie échouée'),
                            });
                          }}
                          className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-navy-900 border border-navy-600/60 text-gray-300 hover:text-cyan-300 inline-flex items-center gap-1"
                          aria-label={tr(`نسخ ${label}`, `Copier ${label}`)}
                        >
                          <Copy size={10} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              };

              const renderOriginalHint = (field: ScanSemanticFieldKey, curVal: string) => {
                const orig = rec.fieldMeta?.[field]?.originalText?.trim();
                if (!orig || orig === curVal.trim()) return null;
                return (
                  <p className="text-[10px] text-gray-400 mt-0.5 truncate">
                    {tr('القيمة الأصلية قبل التعديل:', 'Valeur brute extraite :')}{' '}
                    <span dir="auto">{orig}</span>
                  </p>
                );
              };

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
                    <div className="flex items-center gap-2 flex-wrap">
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
                              ? 'bg-cyan-500 border-cyan-400 navio-on-accent'
                              : 'bg-navy-900 border-navy-500 text-transparent'
                          }`}
                        >
                          <Check size={13} strokeWidth={3} />
                        </button>
                      )}
                      <span className="text-xs font-extrabold text-gray-200">
                        {tr(`سجل #${idx + 1}`, `Fiche #${idx + 1}`)}
                      </span>
                      {typeof rec.ocrConfidence === 'number' && (
                        <span className="text-[10px] text-gray-400 tabular-nums">
                          · {rec.ocrConfidence}%
                        </span>
                      )}
                      {isDuplicateInSheet && !isApproved && !isIgnored && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/35 text-amber-300">
                          {tr('ثابت مكرر', 'Fixe en doublon')}
                        </span>
                      )}
                      {(rec.needsAreaReview ||
                        rec.incompleteDate ||
                        Object.values(rec.fieldMeta ?? {}).some((m) => m?.status === 'ambiguous')) &&
                        !isApproved &&
                        !isIgnored && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/40 text-amber-200 inline-flex items-center gap-1">
                          <AlertTriangle size={10} />
                          {tr('للمراجعة', 'À vérifier')}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await copyTextToClipboard(formatRecordRowTsv(rec), lang);
                          setReviewBanner({
                            type: res.ok ? 'success' : 'error',
                            text: res.ok
                              ? tr(`تم نسخ سجل #${idx + 1} كاملاً`, `Fiche #${idx + 1} copiée`)
                              : res.error || tr('تعذر النسخ', 'Copie échouée'),
                          });
                        }}
                        className="text-[10px] font-bold px-2 py-1 rounded-md bg-navy-900 border border-navy-600/60 text-gray-300 hover:border-cyan-500/40 inline-flex items-center gap-1"
                      >
                        <Copy size={11} className="text-cyan-400" />
                        <span>{tr('نسخ الصف', 'Copier')}</span>
                      </button>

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
                            (cur) => ({
                              ...cur,
                              date: today(),
                              incompleteDate: false,
                              fieldMeta: withEditedFieldMeta(cur, 'date'),
                            }),
                            true
                          )
                        }
                        className="text-[10px] font-bold px-2 py-1 rounded-lg bg-amber-500/20 border border-amber-400/40 text-amber-200 shrink-0"
                      >
                        {tr('تاريخ اليوم', "Aujourd'hui")}
                      </button>
                    </div>
                  )}

                  {existingOnLine.length > 0 && (() => {
                    const primaryExisting =
                      existingOnLine.find((f) => f.status !== 'completed') ??
                      [...existingOnLine].sort((a, b) => b.date - a.date)[0];
                    const mergePlan = planExistingFaultMerge(
                      primaryExisting,
                      rec.name,
                      rec.address,
                      normalizeMobilesList(rec.mobiles)
                    );
                    return (
                      <div className="bg-sky-500/10 border border-sky-500/35 rounded-xl p-3 space-y-2">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className="text-[11px] font-extrabold text-sky-200 inline-flex items-center gap-1.5">
                            <GitMerge size={13} className="text-sky-300" />
                            {tr(
                              `الهاتف الثابت مسجل مسبقاً في NAVIO (${existingOnLine.length})`,
                              `Fixe déjà enregistré dans NAVIO (${existingOnLine.length})`
                            )}
                          </span>
                          <div className="flex items-center gap-2">
                            <FaultStatusBadge status={primaryExisting.status} />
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
                        </div>

                        <div className="text-[11px] text-gray-300 space-y-0.5">
                          <p>
                            {tr('المشترك الحالي:', 'Abonné existant :')}{' '}
                            <span className="font-bold text-gray-100">{primaryExisting.customerName}</span>
                          </p>
                          {primaryExisting.address && (
                            <p className="text-gray-400">
                              {tr('العنوان الحالي:', 'Adresse actuelle :')} {primaryExisting.address}
                            </p>
                          )}
                          <p dir="ltr" className="text-gray-300 tabular-nums rtl:text-right ltr:text-left">
                            {tr('أرقام الجوال الحالية:', 'Mobiles actuels :')}{' '}
                            {mergePlan.existingMobiles.length > 0
                              ? mergePlan.existingMobiles.join(' · ')
                              : tr('لا يوجد', 'Aucun')}
                          </p>
                          {mergePlan.missingMobiles.length > 0 ? (
                            <p dir="ltr" className="text-emerald-300 font-bold tabular-nums rtl:text-right ltr:text-left">
                              {tr('أرقام جديدة مفقودة ستُضاف فقط:', 'Nouveaux mobiles à ajouter uniquement :')}{' '}
                              {mergePlan.missingMobiles.join(' · ')}
                            </p>
                          ) : (
                            <p className="text-emerald-300">
                              {tr(
                                'جميع أرقام الجوال في السجل موجودة مسبقاً على هذا الخط.',
                                'Tous les mobiles sont déjà présents sur cette fiche.'
                              )}
                            </p>
                          )}
                        </div>

                        {(mergePlan.nameDiffers || mergePlan.addressDiffers) && (
                          <div className="bg-amber-500/15 border border-amber-500/40 rounded-lg px-2.5 py-2 text-[11px] text-amber-200">
                            {tr(
                              'تنبيه: الاسم أو العنوان يختلف عن السجل الموجود في NAVIO — لن يتم استبدالهما تلقائياً حفاظاً على بياناتك.',
                              'Attention : le nom ou l’adresse diffère du dossier existant — ils ne seront pas écrasés automatiquement.'
                            )}
                          </div>
                        )}

                        {!locked && !isIgnored && (
                          <div className="flex items-center gap-2 flex-wrap pt-0.5">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                handleMergeRecordIntoExistingFault(rec, primaryExisting)
                              }
                              className="text-[11px] font-bold px-2.5 py-1.5 rounded-lg bg-sky-500/20 border border-sky-400/50 text-sky-100 hover:bg-sky-500/30 inline-flex items-center gap-1"
                            >
                              <GitMerge size={12} />
                              <span>
                                {mergePlan.missingMobiles.length > 0
                                  ? tr(
                                      `إضافة (${mergePlan.missingMobiles.length}) جوال للعطل الموجود`,
                                      `Ajouter ${mergePlan.missingMobiles.length} mobile(s) manquant(s)`
                                    )
                                  : tr('ربط بالعطل الموجود بدون تكرار', 'Lier sans doublon')}
                              </span>
                            </button>

                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleCreateSeparateFaultForRecord(rec)}
                              className="text-[11px] font-bold px-2.5 py-1.5 rounded-lg bg-navy-900 border border-navy-600 text-gray-300 hover:border-cyan-500/40"
                            >
                              {tr('إنشاء عطل جديد منفصل', 'Créer un nouveau dérangement')}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* Editable Core Fields */}
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      {renderFieldHeader('date', tr('تاريخ العطل', 'Date'), rec.date)}
                      <input
                        type="date"
                        disabled={locked}
                        value={rec.date}
                        onFocus={() =>
                          rec.fieldMeta?.date?.bbox &&
                          inspectRecordField(rec, 'date', tr('التاريخ', 'Date'))
                        }
                        onChange={(e) =>
                          updateDraftRecord(rec.id, (cur) => ({
                            ...cur,
                            date: e.target.value,
                            incompleteDate: !e.target.value,
                            fieldMeta: withEditedFieldMeta(cur, 'date'),
                          }))
                        }
                        onBlur={handleBlurSave}
                        className="input text-xs"
                      />
                      {renderOriginalHint('date', rec.date)}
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
                    {renderFieldHeader(
                      'landline',
                      tr('رقم الهاتف الثابت * (9 أرقام مع الصفر الأول)', 'Téléphone fixe * (9 chiffres)'),
                      rec.landline
                    )}
                    <div className="flex items-center gap-1.5">
                      <input
                        type="tel"
                        dir="ltr"
                        disabled={locked}
                        value={rec.landline}
                        onFocus={() =>
                          rec.fieldMeta?.landline?.bbox &&
                          inspectRecordField(rec, 'landline', tr('الثابت', 'Fixe'))
                        }
                        onChange={(e) =>
                          updateDraftRecord(rec.id, (cur) => ({
                            ...cur,
                            landline: e.target.value,
                            fieldMeta: withEditedFieldMeta(cur, 'landline'),
                          }))
                        }
                        onBlur={() => {
                          updateDraftRecord(
                            rec.id,
                            (cur) => ({
                              ...cur,
                              landline: normalizeLandline(cur.landline),
                            }),
                            true
                          );
                        }}
                        className={`input flex-1 text-xs tabular-nums rtl:text-right ltr:text-left ${
                          !landlineOk && !isIgnored ? 'border-red-500/50' : ''
                        }`}
                      />
                      {!locked && rec.fieldMeta?.landline?.status === 'reconstructed' && (
                        <button
                          type="button"
                          onClick={() =>
                            updateDraftRecord(
                              rec.id,
                              (cur) => ({
                                ...cur,
                                fieldMeta: withEditedFieldMeta(cur, 'landline'),
                              }),
                              true
                            )
                          }
                          className="text-[11px] font-bold px-2.5 py-2 rounded-xl bg-amber-500/20 border border-amber-400/50 text-amber-200 hover:bg-amber-500/30 inline-flex items-center gap-1 shrink-0"
                        >
                          <Sparkles size={12} />
                          <span>{tr('تأكيد 0', 'Confirmer 0')}</span>
                        </button>
                      )}
                    </div>
                    {renderOriginalHint('landline', rec.landline)}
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
                    {renderFieldHeader('name', tr('اسم صاحب الخط', "Nom de l'abonné"), rec.name)}
                    <input
                      type="text"
                      disabled={locked}
                      value={rec.name}
                      onFocus={() =>
                        rec.fieldMeta?.name?.bbox &&
                        inspectRecordField(rec, 'name', tr('اسم المشترك', 'Abonné'))
                      }
                      onChange={(e) =>
                        updateDraftRecord(rec.id, (cur) => ({
                          ...cur,
                          name: e.target.value,
                          fieldMeta: withEditedFieldMeta(cur, 'name'),
                        }))
                      }
                      onBlur={handleBlurSave}
                      className={`input text-xs ${
                        rec.fieldMeta?.name?.status === 'ambiguous' ? 'border-amber-500/50' : ''
                      }`}
                    />
                    {renderOriginalHint('name', rec.name)}
                    {!rec.name.trim() && !isIgnored && (
                      <p className="text-[10px] text-amber-300 mt-0.5">
                        {tr(
                          'تنبيه: اسم المشترك فارغ (سيُستخدم رقم الثابت مؤقتاً إن بقي فارغاً).',
                          "Nom vide (le numéro fixe sera utilisé si laissé vide)."
                        )}
                      </p>
                    )}
                  </div>

                  {/* Semantic Zone & PBO Row */}
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      {renderFieldHeader(
                        'area',
                        tr('الحي / المنطقة', 'Zone / Quartier'),
                        rec.areaCode ?? ''
                      )}
                      <input
                        type="text"
                        list="navio-scan-areas-list"
                        disabled={locked}
                        value={rec.areaCode ?? ''}
                        onFocus={() =>
                          rec.fieldMeta?.area?.bbox &&
                          inspectRecordField(rec, 'area', tr('الحي / المنطقة', 'Zone'))
                        }
                        onChange={(e) => {
                          const val = e.target.value;
                          const matched = matchAreaRecord(val);
                          updateDraftRecord(rec.id, (cur) => ({
                            ...cur,
                            areaCode: val,
                            areaId: matched?.id,
                            needsAreaReview: false,
                            fieldMeta: withEditedFieldMeta(cur, 'area'),
                          }));
                        }}
                        onBlur={handleBlurSave}
                        placeholder={tr('رمز Zone أو الحي', 'Code zone')}
                        className={`input text-xs ${
                          rec.needsAreaReview && !isIgnored ? 'border-amber-500/50' : ''
                        }`}
                      />
                      {rec.areaCode?.trim() && (
                        <p className="text-[10px] mt-0.5 text-gray-400 inline-flex items-center gap-1">
                          <MapPin size={10} className={matchedArea ? 'text-emerald-400' : 'text-amber-300'} />
                          {matchedArea
                            ? tr(`مطابق لـ Zone ${matchedArea.code}`, `Zone ${matchedArea.code} liée`)
                            : tr('غير مسجل في Areas بعد', 'Non référencé dans Zones')}
                        </p>
                      )}
                      {rec.originalAreaCode && rec.originalAreaCode.trim() !== (rec.areaCode ?? '').trim() && (
                        <p className="text-[10px] text-cyan-300/80 mt-0.5 truncate">
                          {tr('أُعيد توجيهه من:', 'Redirigé depuis :')} <span dir="ltr">{rec.originalAreaCode}</span>
                        </p>
                      )}
                    </div>

                    <div>
                      {renderFieldHeader('pbo', 'PBO', rec.pboNumber ?? '')}
                      <input
                        type="text"
                        dir="ltr"
                        list="navio-scan-pbos-list"
                        disabled={locked}
                        value={rec.pboNumber ?? ''}
                        onFocus={() =>
                          rec.fieldMeta?.pbo?.bbox &&
                          inspectRecordField(rec, 'pbo', 'PBO')
                        }
                        onChange={(e) => {
                          const val = e.target.value;
                          const matched = matchPboRecord(val, matchedArea?.id);
                          updateDraftRecord(rec.id, (cur) => ({
                            ...cur,
                            pboNumber: val,
                            pboId: matched?.id,
                            fieldMeta: withEditedFieldMeta(cur, 'pbo'),
                          }));
                        }}
                        onBlur={handleBlurSave}
                        placeholder="PBO..."
                        className="input text-xs"
                      />
                      {rec.pboNumber?.trim() && (
                        <p className="text-[10px] mt-0.5 text-gray-400">
                          {matchedPbo
                            ? tr(`مطابق لـ ${matchedPbo.number}`, `Lié à ${matchedPbo.number}`)
                            : tr('مرجع PBO غير موجود في القاعدة', 'PBO non enregistré')}
                        </p>
                      )}
                      {rec.originalPboNumber && rec.originalPboNumber.trim() !== (rec.pboNumber ?? '').trim() && (
                        <p className="text-[10px] text-cyan-300/80 mt-0.5 truncate">
                          {tr('أُعيد توجيهه من:', 'Redirigé depuis :')} <span dir="ltr">PBO {rec.originalPboNumber}</span>
                        </p>
                      )}
                    </div>
                  </div>

                  <div>
                    {renderFieldHeader(
                      'address',
                      tr('العنوان (حرفياً)', 'Adresse'),
                      rec.address
                    )}
                    <input
                      type="text"
                      disabled={locked}
                      value={rec.address}
                      onFocus={() =>
                        rec.fieldMeta?.address?.bbox &&
                        inspectRecordField(rec, 'address', tr('العنوان', 'Adresse'))
                      }
                      onChange={(e) =>
                        updateDraftRecord(rec.id, (cur) => ({
                          ...cur,
                          address: e.target.value,
                          fieldMeta: withEditedFieldMeta(cur, 'address'),
                        }))
                      }
                      onBlur={handleBlurSave}
                      placeholder={tr('بدون عنوان', 'Sans adresse')}
                      className="input text-xs"
                    />
                    {renderOriginalHint('address', rec.address)}
                  </div>

                  {/* Multiple Mobiles Support */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1.5">
                        <label className="label !mb-0">
                          {tr('أرقام الهاتف المحمول', 'Mobiles')} ({rec.mobiles.length})
                        </label>
                        {rec.fieldMeta?.mobiles && (
                          <FieldStatusTag status={rec.fieldMeta.mobiles.status} />
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        {rec.fieldMeta?.mobiles?.bbox && currentMedia && (
                          <button
                            type="button"
                            onClick={() =>
                              inspectRecordField(rec, 'mobiles', tr('الجوال', 'Mobiles'))
                            }
                            className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-navy-900 border border-navy-600/60 text-cyan-300 hover:border-cyan-400/50 inline-flex items-center gap-1"
                          >
                            <Eye size={10} />
                            <span>{tr('في الصورة', 'Image')}</span>
                          </button>
                        )}
                        {!locked && rec.fieldMeta?.mobiles?.status === 'reconstructed' && (
                          <button
                            type="button"
                            onClick={() =>
                              updateDraftRecord(
                                rec.id,
                                (cur) => ({
                                  ...cur,
                                  fieldMeta: withEditedFieldMeta(cur, 'mobiles'),
                                }),
                                true
                              )
                            }
                            className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/50 text-amber-200 inline-flex items-center gap-1"
                          >
                            <Sparkles size={10} />
                            <span>{tr('تأكيد 0', 'Confirmer 0')}</span>
                          </button>
                        )}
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
                                  onFocus={() =>
                                    rec.fieldMeta?.mobiles?.bbox &&
                                    inspectRecordField(rec, 'mobiles', tr('الجوال', 'Mobiles'))
                                  }
                                  onChange={(e) =>
                                    updateDraftRecord(rec.id, (cur) => {
                                      const nextMobiles = [...cur.mobiles];
                                      nextMobiles[mIdx] = e.target.value;
                                      return {
                                        ...cur,
                                        mobiles: nextMobiles,
                                        fieldMeta: withEditedFieldMeta(cur, 'mobiles'),
                                      };
                                    })
                                  }
                                  onBlur={() => {
                                    updateDraftRecord(
                                      rec.id,
                                      (cur) => ({
                                        ...cur,
                                        mobiles: cur.mobiles
                                          .map((x) => normalizeMobile(x))
                                          .filter(Boolean),
                                      }),
                                      true
                                    );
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
                                          fieldMeta: withEditedFieldMeta(cur, 'mobiles'),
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
                    {renderOriginalHint('mobiles', rec.mobiles.join(' / '))}
                  </div>

                  {/* Additional Notes (if present or editable) */}
                  {(Boolean(rec.notes) || Boolean(rec.fieldMeta) || !locked) && (
                    <div>
                      {renderFieldHeader(
                        'notes',
                        tr('ملاحظات إضافية (اختياري)', 'Notes additionnelles'),
                        rec.notes ?? ''
                      )}
                      <input
                        type="text"
                        disabled={locked}
                        value={rec.notes ?? ''}
                        onFocus={() =>
                          rec.fieldMeta?.notes?.bbox &&
                          inspectRecordField(rec, 'notes', tr('ملاحظات', 'Notes'))
                        }
                        onChange={(e) =>
                          updateDraftRecord(rec.id, (cur) => ({
                            ...cur,
                            notes: e.target.value,
                            fieldMeta: withEditedFieldMeta(cur, 'notes'),
                          }))
                        }
                        onBlur={handleBlurSave}
                        placeholder={tr('أي ملاحظات مستخرجة من الورقة...', 'Notes éventuelles...')}
                        className="input text-xs"
                      />
                    </div>
                  )}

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
        );
      })()}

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
