import { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckCircle2,
  FileSpreadsheet,
  Lock,
  Search,
  TriangleAlert,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import type { Area, Pbo } from '../lib/types';
import { getLocationStatusDisplay } from '../lib/pboLocation';
import {
  ALL_CSV_FIELDS,
  autoMapCsvHeaders,
  buildDraftRowsFromCsv,
  detectImportFileFormat,
  evaluateImportRows,
  executePboImport,
  loadLastImportUndo,
  parseCsvTable,
  parseGeoJsonDraftRows,
  parseKmlDraftRows,
  REQUIRED_CSV_FIELDS,
  undoLastPboImport,
  type CsvColumnMapping,
  type CsvImportField,
  type ExecutePboImportResult,
  type ImportDraftRow,
  type ImportRowKind,
  type ParsedCsvTable,
} from '../lib/pboImport';
import { useData } from '../context/DataContext';
import { useLanguage } from '../context/LanguageContext';
import {
  findSuggestionsForCandidate,
  rememberNamingRule,
  type PboSimilaritySuggestion,
} from '../lib/pboSuggestions';
import type { MergeRuleDecision } from '../lib/types';
import {
  SuggestionBulbButton,
  SuggestionsPanelModal,
  type ResolvedMergePayload,
  type SuggestionEditPayload,
} from './SuggestionBulbModal';

interface PboImportModalProps {
  open: boolean;
  areas: Area[];
  pbos: Pbo[];
  onClose: () => void;
  onImported: (result: ExecutePboImportResult) => Promise<void> | void;
  onUndone?: (summaryText: string) => Promise<void> | void;
}

type Step = 'pick' | 'map' | 'preview';
type PreviewFilter = 'all' | ImportRowKind | 'new_area';

const FIELD_LABELS: Record<CsvImportField, { ar: string; fr: string; required?: boolean }> = {
  area: { ar: 'الحي (area)', fr: 'Zone (area)', required: true },
  pbo: { ar: 'رقم PBO (pbo)', fr: 'N° PBO (pbo)', required: true },
  lat: { ar: 'خط العرض (lat)', fr: 'Latitude (lat)', required: true },
  lng: { ar: 'خط الطول (lng)', fr: 'Longitude (lng)', required: true },
  status: { ar: 'الحالة (status)', fr: 'Statut (status)' },
  accuracy: { ar: 'الدقة (accuracy)', fr: 'Précision (accuracy)' },
  ports: { ar: 'المنافذ (ports)', fr: 'Ports (ports)' },
  note: { ar: 'الملاحظة (note)', fr: 'Note (note)' },
  plan_site: { ar: 'plan_site', fr: 'plan_site' },
  plan_x_pt: { ar: 'plan_x_pt', fr: 'plan_x_pt' },
  plan_y_pt: { ar: 'plan_y_pt', fr: 'plan_y_pt' },
};

export function PboImportModal({
  open,
  areas,
  pbos,
  onClose,
  onImported,
  onUndone,
}: PboImportModalProps) {
  const { lang, tr } = useLanguage();
  const { mergeRules, ignoredSuggestions, refresh } = useData();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [step, setStep] = useState<Step>('pick');
  const [fileName, setFileName] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [busy, setBusy] = useState(false);

  // CSV mapping state
  const [csvTable, setCsvTable] = useState<ParsedCsvTable | null>(null);
  const [csvMapping, setCsvMapping] = useState<CsvColumnMapping>({});

  // Draft & preview state
  const [draftRows, setDraftRows] = useState<ImportDraftRow[]>([]);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<PreviewFilter>('all');
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [selectedRowIds, setSelectedRowIds] = useState<Set<string>>(() => new Set());
  const [replaceRowIds, setReplaceRowIds] = useState<Set<string>>(() => new Set());
  const [approvedNewAreaKeys, setApprovedNewAreaKeys] = useState<Set<string>>(() => new Set());

  // Lightbulb suggestions state (never auto-merges or writes DB before confirm)
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [focusedSuggestionRowId, setFocusedSuggestionRowId] = useState<string | null>(null);
  const [highlightedRowId, setHighlightedRowId] = useState<string | null>(null);
  const [draftUndo, setDraftUndo] = useState<{
    label: string;
    draftRows: ImportDraftRow[];
    replaceRowIds: string[];
  } | null>(null);

  const lastUndo = useMemo(() => (open ? loadLastImportUndo() : null), [open]);

  const evaluated = useMemo(
    () => evaluateImportRows(draftRows, areas, pbos),
    [draftRows, areas, pbos]
  );

  const { rowSuggestionsMap, allPreviewSuggestions } = useMemo(() => {
    const map = new Map<string, PboSimilaritySuggestion[]>();
    const all: PboSimilaritySuggestion[] = [];
    if (step !== 'preview') return { rowSuggestionsMap: map, allPreviewSuggestions: all };

    for (const item of evaluated) {
      if (item.kind === 'rejected') continue;
      const list = findSuggestionsForCandidate(
        {
          id: item.row.id,
          areaCode: item.row.area,
          areaId: item.matchedArea?.id,
          pboNumber: item.row.pbo,
          lat: item.lat,
          lng: item.lng,
          accuracy: item.row.accuracy,
          capacity: item.row.ports,
          locationNote: item.row.note,
          locationStatus: item.row.status,
        },
        areas,
        pbos,
        mergeRules,
        ignoredSuggestions
      );
      if (list.length > 0) {
        map.set(item.row.id, list);
        all.push(...list);
      }
    }
    return { rowSuggestionsMap: map, allPreviewSuggestions: all };
  }, [step, evaluated, areas, pbos, mergeRules, ignoredSuggestions]);

  const activeSuggestions = useMemo(() => {
    if (focusedSuggestionRowId) {
      return rowSuggestionsMap.get(focusedSuggestionRowId) ?? [];
    }
    return allPreviewSuggestions;
  }, [focusedSuggestionRowId, rowSuggestionsMap, allPreviewSuggestions]);

  const counts = useMemo(() => {
    let created = 0;
    let linkExisting = 0;
    let conflict = 0;
    let rejected = 0;
    const newAreas = new Map<string, { key: string; label: string; count: number }>();

    for (const item of evaluated) {
      if (item.kind === 'new') created++;
      else if (item.kind === 'link_existing') linkExisting++;
      else if (item.kind === 'conflict') conflict++;
      else rejected++;

      if (item.isNewArea && item.kind !== 'rejected' && item.areaKey) {
        const cur = newAreas.get(item.areaKey);
        if (cur) cur.count++;
        else newAreas.set(item.areaKey, { key: item.areaKey, label: item.row.area.trim(), count: 1 });
      }
    }

    return {
      newCount: created,
      linkCount: linkExisting,
      conflictCount: conflict,
      rejectedCount: rejected,
      newAreas: [...newAreas.values()],
    };
  }, [evaluated]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return evaluated.filter((item) => {
      if (filter === 'new_area') {
        if (!item.isNewArea || item.kind === 'rejected') return false;
      } else if (filter !== 'all' && item.kind !== filter) {
        return false;
      }
      if (!q) return true;
      return (
        item.row.area.toLowerCase().includes(q) ||
        item.row.pbo.toLowerCase().includes(q) ||
        item.row.note.toLowerCase().includes(q) ||
        (item.reason ?? '').toLowerCase().includes(q)
      );
    });
  }, [evaluated, filter, search]);

  const planSummary = useMemo(() => {
    let willCreate = 0;
    let willLink = 0;
    let willReplace = 0;
    for (const item of evaluated) {
      if (item.kind === 'rejected') continue;
      if (selectedOnly && !selectedRowIds.has(item.row.id)) continue;
      if (item.isNewArea && !approvedNewAreaKeys.has(item.areaKey)) continue;
      if (item.kind === 'new') willCreate++;
      else if (item.kind === 'link_existing') willLink++;
      else if (item.kind === 'conflict' && !item.blockedMeasuredOverwrite && replaceRowIds.has(item.row.id)) {
        willReplace++;
      }
    }
    return {
      willCreate,
      willLink,
      willReplace,
      total: willCreate + willLink + willReplace,
    };
  }, [evaluated, selectedOnly, selectedRowIds, approvedNewAreaKeys, replaceRowIds]);

  if (!open) return null;

  const resetAndClose = () => {
    setStep('pick');
    setFileName('');
    setErrorMsg('');
    setBusy(false);
    setCsvTable(null);
    setCsvMapping({});
    setDraftRows([]);
    setSearch('');
    setFilter('all');
    setSelectedOnly(false);
    setSelectedRowIds(new Set());
    setReplaceRowIds(new Set());
    setApprovedNewAreaKeys(new Set());
    setSuggestionsOpen(false);
    setFocusedSuggestionRowId(null);
    setHighlightedRowId(null);
    setDraftUndo(null);
    onClose();
  };

  const enterPreview = (rows: ImportDraftRow[]) => {
    setDraftRows(rows);
    setSelectedRowIds(new Set(rows.map((r) => r.id)));
    setReplaceRowIds(new Set());
    setApprovedNewAreaKeys(new Set());
    setSelectedOnly(false);
    setFilter('all');
    setSearch('');
    setErrorMsg('');
    setSuggestionsOpen(false);
    setFocusedSuggestionRowId(null);
    setHighlightedRowId(null);
    setDraftUndo(null);
    setStep('preview');
  };

  const handleFileChange = async (file: File | null) => {
    if (!file) return;
    setErrorMsg('');
    setBusy(true);
    try {
      const text = await file.text();
      const format = detectImportFileFormat(file.name, text);
      if (!format) {
        setErrorMsg(tr('الملف فارغ أو بصيغة غير مدعومة.', 'Fichier vide ou format non pris en charge.'));
        return;
      }
      setFileName(file.name);

      if (format === 'csv') {
        const table = parseCsvTable(text);
        if (table.headers.length === 0 || table.rows.length === 0) {
          setErrorMsg(tr('ملف CSV لا يحتوي على صفوف بيانات.', 'Le fichier CSV ne contient aucune ligne.'));
          return;
        }
        const { mapping, needsMapping } = autoMapCsvHeaders(table.headers);
        setCsvTable(table);
        setCsvMapping(mapping);
        if (needsMapping) {
          setStep('map');
          return;
        }
        enterPreview(buildDraftRowsFromCsv(table, mapping));
        return;
      }

      if (format === 'kml') {
        const rows = parseKmlDraftRows(text);
        if (rows.length === 0) {
          setErrorMsg(tr('لم يُعثر على نقاط (Placemark) في ملف KML.', 'Aucun point trouvé dans le KML.'));
          return;
        }
        enterPreview(rows);
        return;
      }

      const rows = parseGeoJsonDraftRows(text);
      if (rows.length === 0) {
        setErrorMsg(tr('لم يُعثر على عناصر في ملف GeoJSON.', 'Aucune entité trouvée dans le GeoJSON.'));
        return;
      }
      enterPreview(rows);
    } catch (err) {
      setErrorMsg(
        (err instanceof Error && err.message) ||
          tr('تعذّر قراءة الملف. تأكد من ترميز UTF-8 وصيغة الملف.', 'Impossible de lire le fichier.')
      );
    } finally {
      setBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleApplyCsvMapping = () => {
    if (!csvTable) return;
    const missing = REQUIRED_CSV_FIELDS.filter((f) => typeof csvMapping[f] !== 'number');
    if (missing.length > 0) {
      setErrorMsg(
        tr('اربط جميع الأعمدة المطلوبة (area, pbo, lat, lng) أولاً.', 'Associez tous les champs requis.')
      );
      return;
    }
    enterPreview(buildDraftRowsFromCsv(csvTable, csvMapping));
  };

  const updateRow = (id: string, patch: Partial<ImportDraftRow>) => {
    setDraftRows((cur) => cur.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const toggleSelectAllVisible = (checked: boolean) => {
    setSelectedRowIds((prev) => {
      const next = new Set(prev);
      for (const item of filteredItems) {
        if (item.kind === 'rejected') continue;
        if (checked) next.add(item.row.id);
        else next.delete(item.row.id);
      }
      return next;
    });
  };

  const handleConfirmImport = async () => {
    if (busy || planSummary.total === 0) return;
    setBusy(true);
    setErrorMsg('');
    try {
      const result = await executePboImport({
        evaluated,
        approvedNewAreaKeys,
        selectedOnly,
        selectedRowIds,
        replaceRowIds,
        fileName: fileName || undefined,
      });
      await onImported(result);
      resetAndClose();
    } catch (err) {
      setErrorMsg(
        (err instanceof Error && err.message) ||
          tr('حدث خطأ أثناء تنفيذ الاستيراد.', "Erreur lors de l'import.")
      );
      setBusy(false);
    }
  };

  const handleUndo = async () => {
    if (busy || !lastUndo) return;
    setBusy(true);
    setErrorMsg('');
    try {
      const res = await undoLastPboImport();
      if (res && onUndone) {
        await onUndone(
          tr(
            `تم التراجع عن آخر استيراد (استعادة ${res.restoredPbos} صندوق، حذف ${res.removedPbos} جديد${res.removedAreas > 0 ? ` و${res.removedAreas} حي فارغ` : ''}).`,
            `Dernier import annulé (${res.restoredPbos} restaurés, ${res.removedPbos} supprimés).`
          )
        );
      }
      resetAndClose();
    } catch {
      setErrorMsg(tr('تعذّر التراجع عن آخر استيراد.', "Impossible d'annuler le dernier import."));
      setBusy(false);
    }
  };

  const canConfirmMapping = REQUIRED_CSV_FIELDS.every((f) => typeof csvMapping[f] === 'number');

  const handleApplySuggestionMerge = (
    s: PboSimilaritySuggestion,
    payload: ResolvedMergePayload
  ) => {
    const rowId = s.candidate.id;
    setDraftUndo({
      label: tr(`تم دمج اقتراح السطر`, 'Suggestion fusionnée'),
      draftRows,
      replaceRowIds: [...replaceRowIds],
    });
    updateRow(rowId, {
      area: payload.areaCode,
      pbo: payload.pboNumber,
      ...(payload.lat !== undefined ? { latRaw: String(payload.lat) } : {}),
      ...(payload.lng !== undefined ? { lngRaw: String(payload.lng) } : {}),
      ports: payload.capacity,
      ...(payload.locationStatus ? { status: payload.locationStatus } : {}),
      note: payload.locationNote,
    });
    if (s.targetPbo) {
      setReplaceRowIds((prev) => {
        const next = new Set(prev);
        next.add(rowId);
        return next;
      });
    }
    if (payload.rememberRule) {
      void refresh();
    }
  };

  const handleApplySuggestionEdit = (
    s: PboSimilaritySuggestion,
    payload: SuggestionEditPayload
  ) => {
    const rowId = s.candidate.id;
    setDraftUndo({
      label: tr(`تم تعديل السطر وفق الاقتراح`, 'Ligne modifiée'),
      draftRows,
      replaceRowIds: [...replaceRowIds],
    });
    updateRow(rowId, {
      area: payload.areaCode,
      pbo: payload.pboNumber,
      ...(payload.capacity !== undefined ? { ports: payload.capacity } : {}),
      ...(payload.locationStatus ? { status: payload.locationStatus } : {}),
      ...(payload.locationNote !== undefined ? { note: payload.locationNote } : {}),
    });
    if (payload.rememberRule) {
      void refresh();
    }
  };

  const handleApplySuggestionNewBox = (
    s: PboSimilaritySuggestion,
    rememberRule: boolean
  ) => {
    setReplaceRowIds((prev) => {
      const next = new Set(prev);
      next.delete(s.candidate.id);
      return next;
    });
    if (rememberRule) {
      void refresh();
    }
  };

  const handleApplySimilarBatch = (
    action: MergeRuleDecision,
    primary: PboSimilaritySuggestion,
    matched: PboSimilaritySuggestion[],
    rememberRule: boolean
  ) => {
    const targets = [primary, ...matched];
    setDraftUndo({
      label: tr(
        `تطبيق جماعي على ${targets.length} سطر`,
        `Application groupée (${targets.length})`
      ),
      draftRows,
      replaceRowIds: [...replaceRowIds],
    });
    if (action === 'rename') {
      const targetRowIds = new Set(targets.map((t) => t.candidate.id));
      setDraftRows((cur) =>
        cur.map((r) => (targetRowIds.has(r.id) ? { ...r, area: primary.targetArea.code } : r))
      );
      if (rememberRule && primary.candidate.areaCode.trim()) {
        rememberNamingRule({
          kind: 'area',
          oldName: primary.candidate.areaCode.trim(),
          targetId: primary.targetArea.id,
          targetName: primary.targetArea.code,
          decision: 'rename',
        });
      }
    } else if (action === 'new_box') {
      setReplaceRowIds((prev) => {
        const next = new Set(prev);
        for (const t of targets) next.delete(t.candidate.id);
        return next;
      });
    }
    if (rememberRule) {
      void refresh();
    }
  };

  const handleUndoDraftChange = () => {
    if (!draftUndo) return;
    setDraftRows(draftUndo.draftRows);
    setReplaceRowIds(new Set(draftUndo.replaceRowIds));
    setDraftUndo(null);
  };

  const content = (
    <div
      className="fixed inset-0 z-[90] bg-navy-950 flex flex-col"
      role="dialog"
      aria-modal="true"
      aria-label={tr('استيراد مواقع الصناديق', 'Importer les positions PBO')}
    >
      {/* Header */}
      <div className="shrink-0 bg-navy-900 border-b border-navy-700/70 px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm font-extrabold text-gray-100 truncate">
            {tr('استيراد مواقع الصناديق', 'Importer les positions PBO')}
          </h2>
          <p className="text-[11px] text-gray-400 truncate">
            {step === 'pick'
              ? tr('CSV · KML · GeoJSON — يعمل دون إنترنت', 'CSV · KML · GeoJSON — Hors ligne')
              : step === 'map'
                ? tr(`ربط أعمدة: ${fileName}`, `Correspondance : ${fileName}`)
                : tr(`معاينة قبل الحفظ: ${fileName} (${draftRows.length} سطر)`, `Aperçu : ${fileName} (${draftRows.length})`)}
          </p>
        </div>
        <button
          type="button"
          onClick={resetAndClose}
          aria-label={tr('إغلاق', 'Fermer')}
          className="w-9 h-9 rounded-xl bg-navy-800 border border-navy-600/70 text-gray-300 flex items-center justify-center shrink-0"
        >
          <X size={17} />
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {errorMsg && (
          <div className="rounded-xl bg-red-500/10 border border-red-500/40 px-3 py-2.5 text-xs text-red-200 flex items-start gap-2">
            <TriangleAlert size={15} className="shrink-0 mt-0.5 text-red-400" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* STEP 1: FILE PICKER */}
        {step === 'pick' && (
          <div className="max-w-md mx-auto space-y-4 pt-3">
            <div className="rounded-2xl bg-navy-900 border border-dashed border-cyan-500/45 p-6 text-center space-y-3">
              <div className="w-14 h-14 rounded-2xl bg-cyan-500/15 border border-cyan-400/35 text-cyan-300 mx-auto flex items-center justify-center">
                <FileSpreadsheet size={28} />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-extrabold text-gray-100">
                  {tr('اختر ملفاً من ذاكرة الهاتف', 'Choisir un fichier local')}
                </p>
                <p className="text-[11px] text-gray-400 leading-relaxed">
                  {tr(
                    'يدعم CSV (ترميز UTF-8 مع BOM أو بدونه) وKML (الاسم: "الحي PBO الرقم") وGeoJSON. لا يُحفظ شيء قبل شاشة المعاينة.',
                    'CSV (UTF-8), KML ("Zone PBO N°") et GeoJSON. Rien n’est enregistré avant confirmation.'
                  )}
                </p>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.kml,.geojson,.json,text/csv,application/vnd.google-earth.kml+xml,application/geo+json,application/json"
                className="hidden"
                onChange={(e) => void handleFileChange(e.target.files?.[0] ?? null)}
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => fileInputRef.current?.click()}
                className="btn-primary w-full py-3"
              >
                <Upload size={16} />
                <span>{busy ? tr('جارٍ القراءة...', 'Lecture...') : tr('اختيار ملف', 'Choisir un fichier')}</span>
              </button>
            </div>

            <div className="rounded-2xl bg-navy-900/70 border border-navy-700/70 p-3.5 text-[11px] text-gray-300 space-y-1.5 leading-relaxed">
              <p className="font-bold text-cyan-300">
                {tr('أعمدة CSV المدعومة:', 'Colonnes CSV prises en charge :')}
              </p>
              <p dir="ltr" className="font-mono text-[10.5px] text-gray-200 break-words">
                area, pbo, lat, lng, status
              </p>
              <p className="text-gray-400">
                {tr('اختيارية:', 'Optionnelles :')}{' '}
                <span dir="ltr" className="font-mono text-[10px]">
                  accuracy, ports, note, plan_site, plan_x_pt, plan_y_pt
                </span>
              </p>
              <p className="text-gray-400">
                {tr(
                  'إن اختلفت أسماء الأعمدة فستظهر لك شاشة لربط كل عمود بحقله.',
                  'Si les en-têtes diffèrent, un écran de correspondance s’ouvrira.'
                )}
              </p>
            </div>

            {lastUndo && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleUndo()}
                className="w-full min-h-[42px] rounded-xl bg-amber-500/15 border border-amber-400/45 text-amber-200 text-xs font-bold inline-flex items-center justify-center gap-2"
              >
                <Undo2 size={15} />
                <span>
                  {tr(
                    `تراجع عن آخر استيراد (${lastUndo.summary.created + lastUndo.summary.linked + lastUndo.summary.replaced} صندوق)`,
                    `Annuler le dernier import (${lastUndo.summary.created + lastUndo.summary.linked + lastUndo.summary.replaced})`
                  )}
                </span>
              </button>
            )}
          </div>
        )}

        {/* STEP 2: CSV COLUMN MAPPING */}
        {step === 'map' && csvTable && (
          <div className="max-w-md mx-auto space-y-3">
            <div className="rounded-xl bg-amber-500/10 border border-amber-400/40 px-3 py-2.5 text-xs text-amber-200 leading-relaxed">
              {tr(
                'تختلف أسماء أعمدة ملف CSV عن الأسماء القياسية. اربط كل حقل بالعمود المناسب من الملف ثم اضغط "معاينة البيانات".',
                'Les colonnes CSV diffèrent du format standard. Associez chaque champ puis ouvrez l’aperçu.'
              )}
            </div>

            <div className="space-y-2">
              {ALL_CSV_FIELDS.map((field) => {
                const meta = FIELD_LABELS[field];
                const selectedIdx = typeof csvMapping[field] === 'number' ? csvMapping[field] : -1;
                return (
                  <div
                    key={field}
                    className="rounded-xl bg-navy-900 border border-navy-700/80 px-3 py-2.5 flex items-center justify-between gap-3"
                  >
                    <label className="text-xs font-bold text-gray-200 shrink-0">
                      {lang === 'fr' ? meta.fr : meta.ar}
                      {meta.required && <span className="text-red-400 ms-1">*</span>}
                    </label>
                    <select
                      value={selectedIdx}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setCsvMapping((prev) => {
                          const next = { ...prev };
                          if (val >= 0) next[field] = val;
                          else delete next[field];
                          return next;
                        });
                      }}
                      className="min-w-0 max-w-[55%] rounded-lg bg-navy-800 border border-navy-600 px-2.5 py-1.5 text-xs text-gray-100"
                    >
                      <option value={-1}>{tr('— غير مربوط —', '— Ignorer —')}</option>
                      {csvTable.headers.map((h, idx) => (
                        <option key={`${h}-${idx}`} value={idx}>
                          {h || `Col ${idx + 1}`}
                          {csvTable.rows[0]?.[idx] ? ` (${csvTable.rows[0][idx].slice(0, 14)})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                );
              })}
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setStep('pick')}
                className="btn-ghost flex-1"
              >
                {tr('تغيير الملف', 'Autre fichier')}
              </button>
              <button
                type="button"
                disabled={!canConfirmMapping}
                onClick={handleApplyCsvMapping}
                className="btn-primary flex-1 disabled:opacity-45"
              >
                {tr('معاينة البيانات', 'Aperçu')}
              </button>
            </div>
          </div>
        )}

        {/* STEP 3: MANDATORY PREVIEW */}
        {step === 'preview' && (
          <div className="space-y-3 pb-4">
            {/* Counts Summary */}
            <div className="grid grid-cols-4 gap-1.5">
              {(
                [
                  { id: 'new', label: tr('جديد', 'Nouveau'), count: counts.newCount, cls: 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10' },
                  { id: 'link_existing', label: tr('سيُربط', 'À lier'), count: counts.linkCount, cls: 'text-cyan-300 border-cyan-500/40 bg-cyan-500/10' },
                  { id: 'conflict', label: tr('له موقع', 'Existant'), count: counts.conflictCount, cls: 'text-amber-300 border-amber-500/40 bg-amber-500/10' },
                  { id: 'rejected', label: tr('مرفوض', 'Rejeté'), count: counts.rejectedCount, cls: 'text-red-300 border-red-500/40 bg-red-500/10' },
                ] as Array<{ id: PreviewFilter; label: string; count: number; cls: string }>
              ).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setFilter((cur) => (cur === c.id ? 'all' : c.id))}
                  className={`rounded-xl border p-2 text-center transition-all ${c.cls} ${
                    filter === c.id ? 'ring-2 ring-white/40' : 'opacity-90'
                  }`}
                >
                  <p className="text-base font-extrabold tabular-nums leading-tight">{c.count}</p>
                  <p className="text-[10px] font-bold mt-0.5 truncate">{c.label}</p>
                </button>
              ))}
            </div>

            {/* Suggestions bulb header bar */}
            <div className="flex items-center justify-between gap-2 rounded-xl bg-navy-900 border border-navy-700/80 px-3 py-2">
              <div className="min-w-0">
                <p className="text-[11px] font-bold text-gray-200 truncate">
                  {allPreviewSuggestions.length > 0
                    ? tr(
                        `توجد ${allPreviewSuggestions.length} اقتراحات تشابه للمراجعة`,
                        `${allPreviewSuggestions.length} suggestion(s) à vérifier`
                      )
                    : tr('لا توجد اقتراحات تشابه حالياً', 'Aucune suggestion de similarité')}
                </p>
                <p className="text-[10px] text-gray-500 truncate">
                  {tr('لا يُدمج أي صندوق تلقائياً أبداً', 'Aucune fusion automatique')}
                </p>
              </div>
              <SuggestionBulbButton
                count={allPreviewSuggestions.length}
                size="md"
                onClick={() => {
                  setFocusedSuggestionRowId(null);
                  setSuggestionsOpen(true);
                }}
              />
            </div>

            {draftUndo && (
              <div className="rounded-xl bg-amber-500/10 border border-amber-400/45 px-3 py-2 flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-amber-200 truncate">{draftUndo.label}</span>
                <button
                  type="button"
                  onClick={handleUndoDraftChange}
                  className="px-2.5 py-1 rounded-lg bg-amber-500/20 border border-amber-400/60 text-amber-100 text-[11px] font-bold inline-flex items-center gap-1 shrink-0"
                >
                  <Undo2 size={12} />
                  <span>{tr('تراجع', 'Annuler')}</span>
                </button>
              </div>
            )}

            {/* New Areas Approval (NEVER created silently) */}
            {counts.newAreas.length > 0 && (
              <div className="rounded-2xl bg-purple-500/10 border border-purple-400/40 p-3 space-y-2">
                <p className="text-xs font-extrabold text-purple-200">
                  {tr(
                    `أحياء غير موجودة (${counts.newAreas.length}) — لن يُنشأ أي حي دون موافقتك:`,
                    `Nouvelles zones (${counts.newAreas.length}) — validation requise :`
                  )}
                </p>
                <div className="flex flex-wrap gap-2">
                  {counts.newAreas.map((na) => {
                    const checked = approvedNewAreaKeys.has(na.key);
                    return (
                      <label
                        key={na.key}
                        className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11px] font-bold cursor-pointer ${
                          checked
                            ? 'bg-purple-500/25 border-purple-300/70 text-purple-100'
                            : 'bg-navy-900/80 border-purple-400/35 text-gray-300'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            setApprovedNewAreaKeys((prev) => {
                              const next = new Set(prev);
                              if (e.target.checked) next.add(na.key);
                              else next.delete(na.key);
                              return next;
                            });
                          }}
                          className="accent-purple-400"
                        />
                        <span dir="ltr">{na.label}</span>
                        <span className="text-[10px] opacity-75">({na.count})</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Search, filter & selected-only controls */}
            <div className="space-y-2">
              <div className="relative">
                <Search size={15} className="absolute start-3 top-1/2 -translate-y-1/2 text-gray-500" />
                <input
                  className="w-full rounded-xl bg-navy-900 border border-navy-600/80 ps-9 pe-8 py-2 text-xs text-gray-100 placeholder:text-gray-500"
                  placeholder={tr('بحث بالحي أو رقم PBO أو الملاحظة...', 'Rechercher zone, PBO, note...')}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    className="absolute end-2 top-1/2 -translate-y-1/2 text-gray-400 p-1"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                  {(
                    [
                      { id: 'all', label: tr('الكل', 'Tout') },
                      { id: 'new_area', label: tr('أحياء جديدة', 'Nouvelles zones') },
                    ] as Array<{ id: PreviewFilter; label: string }>
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setFilter((cur) => (cur === f.id ? 'all' : f.id))}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold whitespace-nowrap ${
                        filter === f.id
                          ? 'bg-cyan-500/20 border-cyan-400/60 text-cyan-200'
                          : 'bg-navy-900 border-navy-700 text-gray-400'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                  {filter !== 'all' && filter !== 'new_area' && (
                    <button
                      type="button"
                      onClick={() => setFilter('all')}
                      className="px-2 py-1 rounded-lg bg-navy-800 border border-navy-600 text-[10px] font-bold text-gray-300"
                    >
                      {tr('إظهار الكل', 'Voir tout')}
                    </button>
                  )}
                </div>

                <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-gray-200 cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={selectedOnly}
                    onChange={(e) => setSelectedOnly(e.target.checked)}
                    className="accent-cyan-400"
                  />
                  <span>{tr('استيراد المحدّد فقط', 'Sélection uniquement')}</span>
                </label>
              </div>

              {selectedOnly && (
                <div className="flex items-center gap-2 text-[11px]">
                  <button
                    type="button"
                    onClick={() => toggleSelectAllVisible(true)}
                    className="text-cyan-300 font-bold"
                  >
                    {tr('تحديد الظاهر', 'Tout cocher')}
                  </button>
                  <span className="text-gray-600">·</span>
                  <button
                    type="button"
                    onClick={() => toggleSelectAllVisible(false)}
                    className="text-gray-400 font-bold"
                  >
                    {tr('إلغاء تحديد الظاهر', 'Tout décocher')}
                  </button>
                </div>
              )}
            </div>

            {/* Editable Row List */}
            {filteredItems.length === 0 ? (
              <p className="text-xs text-gray-500 text-center py-8">
                {tr('لا توجد أسطر مطابقة.', 'Aucune ligne correspondante.')}
              </p>
            ) : (
              <div className="space-y-2.5">
                {filteredItems.map((item) => {
                  const statusMeta = getLocationStatusDisplay(item.row.status, lang);
                  const existingStatusMeta = item.matchedPbo
                    ? getLocationStatusDisplay(item.matchedPbo.locationStatus, lang)
                    : null;
                  const isChecked = selectedRowIds.has(item.row.id);
                  const isReplacing = replaceRowIds.has(item.row.id);
                  const unapprovedNewArea =
                    item.isNewArea && item.kind !== 'rejected' && !approvedNewAreaKeys.has(item.areaKey);

                  const kindBadge =
                    item.kind === 'new'
                      ? { text: tr('جديد', 'Nouveau'), cls: 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300' }
                      : item.kind === 'link_existing'
                        ? { text: tr('موجود بلا موقع — سيُربط', 'À lier'), cls: 'bg-cyan-500/15 border-cyan-500/40 text-cyan-300' }
                        : item.kind === 'conflict'
                          ? { text: tr('موجود وله موقع', 'A déjà position'), cls: 'bg-amber-500/15 border-amber-500/40 text-amber-300' }
                          : { text: tr('مرفوض', 'Rejeté'), cls: 'bg-red-500/15 border-red-500/40 text-red-300' };

                  const rowSuggestions = rowSuggestionsMap.get(item.row.id) ?? [];
                  const isHighlighted = highlightedRowId === item.row.id;

                  return (
                    <div
                      key={item.row.id}
                      className={`rounded-2xl bg-navy-900 border p-3 space-y-2 transition-all ${
                        isHighlighted
                          ? 'border-[#39FF14]/80 ring-2 ring-[#39FF14]/35'
                          : item.kind === 'rejected'
                            ? 'border-red-500/35'
                            : item.kind === 'conflict'
                              ? 'border-amber-500/35'
                              : item.kind === 'link_existing'
                                ? 'border-cyan-500/35'
                                : 'border-navy-700/80'
                      }`}
                    >
                      {/* Row Top Bar */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                          {selectedOnly && item.kind !== 'rejected' && (
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={(e) => {
                                setSelectedRowIds((prev) => {
                                  const next = new Set(prev);
                                  if (e.target.checked) next.add(item.row.id);
                                  else next.delete(item.row.id);
                                  return next;
                                });
                              }}
                              className="accent-cyan-400 me-0.5"
                            />
                          )}
                          <span className="text-[10px] font-mono text-gray-500">#{item.row.rowIndex}</span>
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${kindBadge.cls}`}>
                            {kindBadge.text}
                          </span>
                          {item.isNewArea && item.kind !== 'rejected' && (
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${
                                unapprovedNewArea
                                  ? 'bg-purple-500/15 border-purple-400/50 text-purple-200'
                                  : 'bg-purple-500/25 border-purple-300/60 text-purple-100'
                              }`}
                            >
                              {unapprovedNewArea
                                ? tr('حي جديد (يحتاج موافقة)', 'Nouvelle zone')
                                : tr('حي جديد (موافق عليه)', 'Zone approuvée')}
                            </span>
                          )}
                          {statusMeta && (
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${statusMeta.className}`}>
                              {statusMeta.label}
                            </span>
                          )}
                        </div>
                        {item.kind !== 'rejected' && (
                          <SuggestionBulbButton
                            count={rowSuggestions.length}
                            size="xs"
                            onClick={() => {
                              setFocusedSuggestionRowId(item.row.id);
                              setSuggestionsOpen(true);
                            }}
                          />
                        )}
                      </div>

                      {item.reason && (
                        <p className="text-[11px] font-semibold text-red-300 flex items-center gap-1.5">
                          <TriangleAlert size={13} className="shrink-0" />
                          <span>{item.reason}</span>
                        </p>
                      )}

                      {/* Unconditionally editable fields */}
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <div className="flex items-center justify-between gap-1 mb-0.5">
                            <label className="block text-[10px] text-gray-400">{tr('الحي', 'Zone')}</label>
                            {item.kind !== 'rejected' && rowSuggestions.some((s) => s.reasons.includes('similar_area') || s.reasons.includes('same_number_similar_area')) && (
                              <SuggestionBulbButton
                                count={rowSuggestions.filter((s) => s.reasons.includes('similar_area') || s.reasons.includes('same_number_similar_area')).length}
                                size="xs"
                                onClick={() => {
                                  setFocusedSuggestionRowId(item.row.id);
                                  setSuggestionsOpen(true);
                                }}
                              />
                            )}
                          </div>
                          <input
                            type="text"
                            dir="ltr"
                            value={item.row.area}
                            onChange={(e) => {
                              setHighlightedRowId(null);
                              updateRow(item.row.id, { area: e.target.value });
                            }}
                            className="w-full rounded-lg bg-navy-800 border border-navy-600 px-2 py-1.5 text-xs text-gray-100"
                          />
                        </div>
                        <div>
                          <div className="flex items-center justify-between gap-1 mb-0.5">
                            <label className="block text-[10px] text-gray-400">{tr('رقم PBO', 'N° PBO')}</label>
                            {item.kind !== 'rejected' && rowSuggestions.length > 0 && (
                              <SuggestionBulbButton
                                count={rowSuggestions.length}
                                size="xs"
                                onClick={() => {
                                  setFocusedSuggestionRowId(item.row.id);
                                  setSuggestionsOpen(true);
                                }}
                              />
                            )}
                          </div>
                          <input
                            type="text"
                            dir="ltr"
                            value={item.row.pbo}
                            onChange={(e) => {
                              setHighlightedRowId(null);
                              updateRow(item.row.id, { pbo: e.target.value });
                            }}
                            className="w-full rounded-lg bg-navy-800 border border-navy-600 px-2 py-1.5 text-xs text-gray-100"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-gray-400 mb-0.5">lat</label>
                          <input
                            type="text"
                            dir="ltr"
                            value={item.row.latRaw}
                            onChange={(e) => updateRow(item.row.id, { latRaw: e.target.value })}
                            className="w-full rounded-lg bg-navy-800 border border-navy-600 px-2 py-1.5 text-xs font-mono text-gray-100"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-gray-400 mb-0.5">lng</label>
                          <input
                            type="text"
                            dir="ltr"
                            value={item.row.lngRaw}
                            onChange={(e) => updateRow(item.row.id, { lngRaw: e.target.value })}
                            className="w-full rounded-lg bg-navy-800 border border-navy-600 px-2 py-1.5 text-xs font-mono text-gray-100"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-gray-400 mb-0.5">{tr('المنافذ', 'Ports')}</label>
                          <select
                            value={item.row.ports ?? ''}
                            onChange={(e) =>
                              updateRow(item.row.id, {
                                ports: e.target.value ? Number(e.target.value) : undefined,
                              })
                            }
                            className="w-full rounded-lg bg-navy-800 border border-navy-600 px-2 py-1.5 text-xs text-gray-100"
                          >
                            <option value="">{tr('افتراضي / الحالي', 'Actuel / 8')}</option>
                            <option value="8">8</option>
                            <option value="16">16</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[10px] text-gray-400 mb-0.5">{tr('الملاحظة', 'Note')}</label>
                          <input
                            type="text"
                            value={item.row.note}
                            onChange={(e) => updateRow(item.row.id, { note: e.target.value })}
                            placeholder={tr('اختياري', 'Optionnel')}
                            className="w-full rounded-lg bg-navy-800 border border-navy-600 px-2 py-1.5 text-xs text-gray-100"
                          />
                        </div>
                      </div>

                      {/* Conflict overwrite control (default: NO overwrite; measured NEVER overwritten by estimated) */}
                      {item.kind === 'conflict' && item.matchedPbo && (
                        <div className="rounded-xl bg-navy-850 border border-amber-500/30 p-2.5 space-y-1.5">
                          <div className="flex items-center justify-between gap-2 text-[10.5px] text-gray-300 flex-wrap">
                            <span>
                              {tr('الموقع الحالي:', 'Actuel :')}{' '}
                              <span dir="ltr" className="font-mono text-gray-100">
                                {item.matchedPbo.lat?.toFixed(6)}, {item.matchedPbo.lng?.toFixed(6)}
                              </span>
                            </span>
                            {existingStatusMeta && (
                              <span className={`px-1.5 py-0.5 rounded border text-[9.5px] font-bold ${existingStatusMeta.className}`}>
                                {existingStatusMeta.label}
                              </span>
                            )}
                          </div>
                          {item.blockedMeasuredOverwrite ? (
                            <div className="flex items-center gap-1.5 text-[11px] font-bold text-emerald-300">
                              <Lock size={12} />
                              <span>
                                {tr(
                                  'محمي: موقع مقاس لا يستبدله تقديري أبداً.',
                                  'Protégé : une position mesurée ne peut pas être remplacée par estimée.'
                                )}
                              </span>
                            </div>
                          ) : (
                            <label className="inline-flex items-center gap-2 text-[11px] font-bold text-amber-200 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={isReplacing}
                                onChange={(e) => {
                                  setReplaceRowIds((prev) => {
                                    const next = new Set(prev);
                                    if (e.target.checked) next.add(item.row.id);
                                    else next.delete(item.row.id);
                                    return next;
                                  });
                                }}
                                className="accent-amber-400"
                              />
                              <span>{tr('استبدال الموقع الحالي بهذا الموقع', 'Remplacer la position actuelle')}</span>
                            </label>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Footer confirmation bar (Preview step only) */}
      {step === 'preview' && (
        <div className="shrink-0 bg-navy-900 border-t border-navy-700/80 px-4 pt-3 pb-[max(0.9rem,env(safe-area-inset-bottom))] space-y-2">
          <p className="text-[11px] text-gray-300 text-center tabular-nums">
            {tr(
              `سيُحفظ الآن: ${planSummary.willCreate} جديد · ${planSummary.willLink} ربط · ${planSummary.willReplace} استبدال`,
              `À enregistrer : ${planSummary.willCreate} nouveaux · ${planSummary.willLink} liés · ${planSummary.willReplace} remplacés`
            )}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={resetAndClose}
              className="btn-ghost flex-1"
            >
              {tr('إلغاء', 'Annuler')}
            </button>
            <button
              type="button"
              disabled={busy || planSummary.total === 0}
              onClick={() => void handleConfirmImport()}
              className="btn-primary flex-1 disabled:opacity-45"
            >
              <CheckCircle2 size={16} />
              <span>
                {busy
                  ? tr('جارٍ الاستيراد...', 'Import...')
                  : tr(`تأكيد الاستيراد (${planSummary.total})`, `Confirmer (${planSummary.total})`)}
              </span>
            </button>
          </div>
        </div>
      )}
      <SuggestionsPanelModal
        open={suggestionsOpen}
        title={tr('اقتراحات تشابه ملف الاستيراد', 'Suggestions d’import')}
        suggestions={activeSuggestions}
        onClose={() => setSuggestionsOpen(false)}
        onApplyMerge={handleApplySuggestionMerge}
        onApplyEdit={handleApplySuggestionEdit}
        onApplyNewBox={handleApplySuggestionNewBox}
        onManualEdit={(s) => {
          setSuggestionsOpen(false);
          setHighlightedRowId(s.candidate.id);
        }}
        onIgnored={() => {
          void refresh();
        }}
        onApplySimilarBatch={handleApplySimilarBatch}
        lastBatchUndoLabel={draftUndo?.label ?? null}
        onUndoLastBatch={handleUndoDraftChange}
      />
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}
