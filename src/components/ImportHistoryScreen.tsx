import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  CheckSquare,
  FileSpreadsheet,
  History,
  Pencil,
  Search,
  Square,
  TriangleAlert,
  Undo2,
  X,
} from 'lucide-react';
import { useData } from '../context/DataContext';
import { useLanguage } from '../context/LanguageContext';
import { formatShortDateLocalized } from '../lib/i18n';
import {
  loadImportHistory,
  PBO_IMPORT_HISTORY_EVENT,
  undoImportBatch,
  undoImportBatchEntry,
  type PboImportBatch,
  type PboImportBatchEntry,
} from '../lib/pboImport';
import {
  getLocationStatusDisplay,
  hasPboLocation,
  parseCoordinatesInput,
} from '../lib/pboLocation';
import {
  bulkUpdatePbosUnconditional,
  saveArea,
  updatePboUnconditional,
} from '../lib/repo';
import {
  findSuggestionsForCandidate,
  type PboSimilaritySuggestion,
} from '../lib/pboSuggestions';
import type { Pbo, PboLocationStatus } from '../lib/types';
import { bulkPut } from '../lib/db';
import { ConfirmDialog } from './ConfirmDialog';
import {
  SuggestionBulbButton,
  SuggestionsPanelModal,
  type ResolvedMergePayload,
  type SuggestionEditPayload,
} from './SuggestionBulbModal';

interface ImportHistoryScreenProps {
  open: boolean;
  onClose: () => void;
  onDataChanged: () => Promise<void>;
}

type StatusFilter = 'all' | 'measured' | 'estimated' | 'estimated_low' | 'none';

export function ImportHistoryScreen({
  open,
  onClose,
  onDataChanged,
}: ImportHistoryScreenProps) {
  const { areas, pbos, mergeRules, ignoredSuggestions } = useData();
  const { lang, tr } = useLanguage();

  const [batches, setBatches] = useState<PboImportBatch[]>(() => loadImportHistory());
  const [selectedBatchId, setSelectedBatchId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Batch detail filters
  const [search, setSearch] = useState('');
  const [areaFilter, setAreaFilter] = useState('all');
  const [numberFilter, setNumberFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  // Bulk selection state
  const [bulkMode, setBulkMode] = useState(false);
  const [selectedEntryIds, setSelectedEntryIds] = useState<Set<string>>(() => new Set());
  const [bulkAreaId, setBulkAreaId] = useState('');
  const [bulkStatus, setBulkStatus] = useState<string>('');

  // Unconditional edit modal state
  const [editingEntry, setEditingEntry] = useState<{
    entry: PboImportBatchEntry;
    livePbo: Pbo;
  } | null>(null);
  const [editAreaId, setEditAreaId] = useState('');
  const [editNumber, setEditNumber] = useState('');
  const [editCoordsText, setEditCoordsText] = useState('');
  const [editCapacity, setEditCapacity] = useState<8 | 16>(8);
  const [editStatus, setEditStatus] = useState<string>('');
  const [editNote, setEditNote] = useState('');
  const [editError, setEditError] = useState('');

  // Undo confirmation dialog
  const [confirmUndoBatch, setConfirmUndoBatch] = useState<PboImportBatch | null>(null);
  const [confirmUndoEntry, setConfirmUndoEntry] = useState<{
    batchId: string;
    entry: PboImportBatchEntry;
  } | null>(null);

  // Suggestions modal state
  const [suggestionsModal, setSuggestionsModal] = useState<{
    title: string;
    suggestions: PboSimilaritySuggestion[];
  } | null>(null);
  const [batchUndoSnapshot, setBatchUndoSnapshot] = useState<{
    label: string;
    previousPbos: Pbo[];
  } | null>(null);

  useEffect(() => {
    const sync = () => setBatches(loadImportHistory());
    window.addEventListener(PBO_IMPORT_HISTORY_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(PBO_IMPORT_HISTORY_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  useEffect(() => {
    if (open) setBatches(loadImportHistory());
  }, [open]);

  const areaById = useMemo(() => new Map(areas.map((a) => [a.id, a])), [areas]);
  const pboById = useMemo(() => new Map(pbos.map((p) => [p.id, p])), [pbos]);

  const activeBatch = useMemo(
    () => (selectedBatchId ? batches.find((b) => b.id === selectedBatchId) ?? null : null),
    [batches, selectedBatchId]
  );

  // Resolve live PBO snapshot (or fallback to importedSnapshot if already deleted/undone)
  const batchRows = useMemo(() => {
    if (!activeBatch) return [];
    return activeBatch.entries.map((entry) => {
      const livePbo = pboById.get(entry.pboId);
      const displayPbo = livePbo ?? entry.importedSnapshot;
      const areaObj = areaById.get(displayPbo.areaId);
      const areaCode = areaObj?.code ?? entry.areaCodeAtImport;
      const suggestions =
        entry.undone || !livePbo
          ? []
          : findSuggestionsForCandidate(
              {
                id: entry.id,
                existingPboId: livePbo.id,
                areaId: livePbo.areaId,
                areaCode,
                pboNumber: livePbo.number,
                lat: livePbo.lat,
                lng: livePbo.lng,
                accuracy: livePbo.locationAccuracy,
                capacity: livePbo.capacity,
                locationNote: livePbo.locationNote,
                locationStatus: livePbo.locationStatus,
              },
              areas,
              pbos,
              mergeRules,
              ignoredSuggestions
            );
      return {
        entry,
        livePbo,
        displayPbo,
        areaCode,
        suggestions,
      };
    });
  }, [activeBatch, pboById, areaById, areas, pbos, mergeRules, ignoredSuggestions]);

  const batchAreas = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of batchRows) {
      if (r.displayPbo.areaId) map.set(r.displayPbo.areaId, r.areaCode || '—');
    }
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1], 'en'));
  }, [batchRows]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const numQ = numberFilter.trim().toLowerCase();
    return batchRows.filter((r) => {
      if (areaFilter !== 'all' && r.displayPbo.areaId !== areaFilter) return false;
      if (numQ && !r.displayPbo.number.toLowerCase().includes(numQ)) return false;
      if (statusFilter === 'none') {
        if (r.displayPbo.locationStatus) return false;
      } else if (statusFilter !== 'all') {
        if (r.displayPbo.locationStatus !== statusFilter) return false;
      }
      if (!q) return true;
      return (
        r.areaCode.toLowerCase().includes(q) ||
        r.displayPbo.number.toLowerCase().includes(q) ||
        (r.displayPbo.locationNote ?? '').toLowerCase().includes(q)
      );
    });
  }, [batchRows, areaFilter, numberFilter, statusFilter, search]);

  const allBatchSuggestions = useMemo(() => {
    const all: PboSimilaritySuggestion[] = [];
    for (const r of batchRows) {
      all.push(...r.suggestions);
    }
    return all;
  }, [batchRows]);

  if (!open) return null;

  const openEditModal = (entry: PboImportBatchEntry, livePbo: Pbo) => {
    setEditingEntry({ entry, livePbo });
    setEditAreaId(livePbo.areaId);
    setEditNumber(livePbo.number);
    setEditCoordsText(
      hasPboLocation(livePbo) ? `${livePbo.lat?.toFixed(6)}, ${livePbo.lng?.toFixed(6)}` : ''
    );
    setEditCapacity(livePbo.capacity === 16 ? 16 : 8);
    setEditStatus(livePbo.locationStatus ?? '');
    setEditNote(livePbo.locationNote ?? '');
    setEditError('');
  };

  const handleSaveEdit = async () => {
    if (!editingEntry || busy) return;
    if (!editNumber.trim()) {
      setEditError(tr('رقم PBO مطلوب.', 'Numéro PBO requis.'));
      return;
    }
    let lat: number | null | undefined;
    let lng: number | null | undefined;
    const coordTrim = editCoordsText.trim();
    if (!coordTrim) {
      lat = null;
      lng = null;
    } else {
      const parsed = parseCoordinatesInput(coordTrim);
      if (!parsed.ok) {
        setEditError(
          tr(
            'صيغة الإحداثيات غير صحيحة (اكتب lat, lng أو الصق رابط Google Maps كاملاً).',
            'Coordonnées invalides.'
          )
        );
        return;
      }
      lat = parsed.lat;
      lng = parsed.lng;
    }

    setBusy(true);
    setEditError('');
    try {
      await updatePboUnconditional(editingEntry.livePbo.id, {
        areaId: editAreaId || editingEntry.livePbo.areaId,
        number: editNumber.trim(),
        capacity: editCapacity,
        lat,
        lng,
        locationNote: editNote.trim() || null,
        locationStatus:
          editStatus === 'measured' ||
          editStatus === 'estimated' ||
          editStatus === 'estimated_low'
            ? (editStatus as PboLocationStatus)
            : null,
      });
      await onDataChanged();
      setEditingEntry(null);
      setBanner({
        type: 'success',
        text: tr(`تم تحديث PBO ${editNumber.trim()} بنجاح.`, `PBO ${editNumber.trim()} mis à jour.`),
      });
    } catch {
      setEditError(tr('تعذّر حفظ التعديلات.', 'Erreur lors de la sauvegarde.'));
    } finally {
      setBusy(false);
    }
  };

  const handleApplyBulkUpdate = async () => {
    if (busy || selectedEntryIds.size === 0) return;
    if (!bulkAreaId && !bulkStatus) {
      setBanner({
        type: 'error',
        text: tr('اختر حياً أو حالة للتعديل الجماعي.', 'Choisissez une zone ou un statut.'),
      });
      return;
    }
    const targetPboIds = batchRows
      .filter((r) => selectedEntryIds.has(r.entry.id) && r.livePbo && !r.entry.undone)
      .map((r) => r.livePbo!.id);
    if (targetPboIds.length === 0) return;

    setBusy(true);
    try {
      await bulkUpdatePbosUnconditional(targetPboIds, {
        ...(bulkAreaId ? { areaId: bulkAreaId } : {}),
        ...(bulkStatus === '__clear__'
          ? { locationStatus: null }
          : bulkStatus
            ? { locationStatus: bulkStatus as PboLocationStatus }
            : {}),
      });
      await onDataChanged();
      setBanner({
        type: 'success',
        text: tr(
          `تم تعديل ${targetPboIds.length} صندوق جماعياً.`,
          `${targetPboIds.length} PBO mis à jour.`
        ),
      });
      setSelectedEntryIds(new Set());
      setBulkAreaId('');
      setBulkStatus('');
      setBulkMode(false);
    } catch {
      setBanner({
        type: 'error',
        text: tr('تعذّر تنفيذ التعديل الجماعي.', 'Échec de la mise à jour groupée.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleUndoWholeBatch = async (batch: PboImportBatch) => {
    setConfirmUndoBatch(null);
    setBusy(true);
    try {
      const res = await undoImportBatch(batch.id);
      setBatches(loadImportHistory());
      await onDataChanged();
      if (res) {
        setBanner({
          type: 'success',
          text: tr(
            `تم التراجع عن عملية «${batch.fileName}» (استعادة ${res.restoredPbos}، حذف ${res.removedPbos}${res.removedAreas > 0 ? ` و${res.removedAreas} حي فارغ` : ''}).`,
            `Import « ${batch.fileName} » annulé (${res.restoredPbos} restaurés, ${res.removedPbos} supprimés).`
          ),
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleUndoSingleEntry = async (batchId: string, entry: PboImportBatchEntry) => {
    setConfirmUndoEntry(null);
    setBusy(true);
    try {
      const res = await undoImportBatchEntry(batchId, entry.id);
      setBatches(loadImportHistory());
      await onDataChanged();
      if (res) {
        setBanner({
          type: 'success',
          text: tr(
            `تم التراجع عن الصندوق PBO ${entry.pboNumberAtImport}.`,
            `PBO ${entry.pboNumberAtImport} annulé.`
          ),
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSuggestionMerge = async (
    s: PboSimilaritySuggestion,
    payload: ResolvedMergePayload
  ) => {
    const srcId = s.candidate.existingPboId;
    if (!srcId) return;
    let targetAreaId = payload.areaId;
    if (!targetAreaId) {
      const existingArea = areas.find(
        (a) => a.code.trim().toLowerCase() === payload.areaCode.trim().toLowerCase()
      );
      if (existingArea) targetAreaId = existingArea.id;
      else {
        const created = await saveArea(payload.areaCode.trim(), undefined, { source: 'manual' });
        targetAreaId = created.id;
      }
    }
    const targetPboId = s.targetPbo?.id ?? srcId;
    await updatePboUnconditional(targetPboId, {
      areaId: targetAreaId,
      number: payload.pboNumber,
      capacity: payload.capacity,
      ...(payload.lat !== undefined && payload.lng !== undefined
        ? { lat: payload.lat, lng: payload.lng }
        : {}),
      locationStatus: payload.locationStatus ?? null,
      locationNote: payload.locationNote || null,
    });
    await onDataChanged();
    setBanner({
      type: 'success',
      text: tr(`تم تحديث ودمج القيم على PBO ${payload.pboNumber}.`, `Fusion appliquée sur PBO ${payload.pboNumber}.`),
    });
    setSuggestionsModal(null);
  };

  const handleSuggestionEdit = async (
    s: PboSimilaritySuggestion,
    payload: SuggestionEditPayload
  ) => {
    const srcId = s.candidate.existingPboId;
    if (!srcId) return;
    let targetAreaId = s.targetArea.id;
    const matchArea = areas.find(
      (a) => a.code.trim().toLowerCase() === payload.areaCode.trim().toLowerCase()
    );
    if (matchArea) targetAreaId = matchArea.id;
    else {
      const created = await saveArea(payload.areaCode.trim(), undefined, { source: 'manual' });
      targetAreaId = created.id;
    }
    await updatePboUnconditional(srcId, {
      areaId: targetAreaId,
      number: payload.pboNumber,
      ...(payload.capacity ? { capacity: payload.capacity } : {}),
      ...(payload.locationStatus ? { locationStatus: payload.locationStatus } : {}),
      ...(payload.locationNote !== undefined ? { locationNote: payload.locationNote || null } : {}),
    });
    await onDataChanged();
    setBanner({
      type: 'success',
      text: tr(`تم تعديل الصندوق إلى ${payload.areaCode} PBO ${payload.pboNumber}.`, `PBO mis à jour.`),
    });
    setSuggestionsModal(null);
  };

  const handleApplySimilarBatch = async (
    action: string,
    primary: PboSimilaritySuggestion,
    matched: PboSimilaritySuggestion[]
  ) => {
    const allTargets = [primary, ...matched]
      .map((item) => (item.candidate.existingPboId ? pboById.get(item.candidate.existingPboId) : undefined))
      .filter((p): p is Pbo => Boolean(p));
    if (allTargets.length === 0) return;

    const prevSnaps = allTargets.map((p) => ({ ...p }));
    if (action === 'rename') {
      await bulkUpdatePbosUnconditional(
        allTargets.map((p) => p.id),
        { areaId: primary.targetArea.id }
      );
      setBatchUndoSnapshot({
        label: tr(
          `تم نقل ${allTargets.length} صندوق إلى ${primary.targetArea.code}`,
          `${allTargets.length} PBO déplacés vers ${primary.targetArea.code}`
        ),
        previousPbos: prevSnaps,
      });
      await onDataChanged();
    }
  };

  const handleUndoBatchApply = async () => {
    if (!batchUndoSnapshot) return;
    await bulkPut('pbos', batchUndoSnapshot.previousPbos);
    setBatchUndoSnapshot(null);
    await onDataChanged();
    setBanner({
      type: 'success',
      text: tr('تم التراجع عن التطبيق الجماعي.', 'Application groupée annulée.'),
    });
  };

  const content = (
    <div
      className="fixed inset-0 z-[85] bg-navy-950 flex flex-col"
      role="dialog"
      aria-modal="true"
      aria-label={tr('سجل الاستيراد', "Historique d'import")}
    >
      {/* Header */}
      <div className="shrink-0 bg-navy-900 border-b border-navy-700/80 px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => {
              if (activeBatch) {
                setSelectedBatchId(null);
                setBulkMode(false);
                setSelectedEntryIds(new Set());
              } else {
                onClose();
              }
            }}
            aria-label={tr('رجوع', 'Retour')}
            className="w-9 h-9 rounded-xl bg-navy-800 border border-navy-600/70 text-gray-200 flex items-center justify-center shrink-0"
          >
            <ArrowRight size={17} className="ltr:rotate-180" />
          </button>
          <div className="min-w-0">
            <h2 className="text-sm font-extrabold text-gray-100 truncate">
              {activeBatch ? activeBatch.fileName : tr('سجل الاستيراد', "Historique d'import")}
            </h2>
            <p className="text-[11px] text-gray-400 truncate">
              {activeBatch
                ? `${formatShortDateLocalized(activeBatch.importedAt, lang)} · ${activeBatch.entries.length} ${tr('صندوق', 'PBO')}`
                : tr(`${batches.length} عملية استيراد`, `${batches.length} import(s)`)}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {activeBatch && (
            <SuggestionBulbButton
              count={allBatchSuggestions.length}
              onClick={() =>
                setSuggestionsModal({
                  title: tr(
                    `اقتراحات التشابه — ${activeBatch.fileName}`,
                    `Suggestions — ${activeBatch.fileName}`
                  ),
                  suggestions: allBatchSuggestions,
                })
              }
            />
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label={tr('إغلاق', 'Fermer')}
            className="w-9 h-9 rounded-xl bg-navy-800 border border-navy-600/70 text-gray-300 flex items-center justify-center"
          >
            <X size={17} />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3 pb-10">
        {banner && (
          <div
            className={`rounded-xl border px-3 py-2.5 text-xs flex items-start gap-2 ${
              banner.type === 'success'
                ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-200'
                : 'bg-red-500/10 border-red-500/40 text-red-200'
            }`}
          >
            {banner.type === 'success' ? (
              <CheckCircle2 size={15} className="shrink-0 mt-0.5" />
            ) : (
              <TriangleAlert size={15} className="shrink-0 mt-0.5" />
            )}
            <span className="flex-1">{banner.text}</span>
            <button type="button" onClick={() => setBanner(null)} className="text-gray-400">
              <X size={14} />
            </button>
          </div>
        )}

        {/* VIEW 1: BATCH LIST */}
        {!activeBatch && (
          <>
            {batches.length === 0 ? (
              <div className="rounded-2xl bg-navy-900 border border-navy-700/80 p-8 text-center space-y-2">
                <History size={28} className="text-gray-600 mx-auto" />
                <p className="text-sm font-bold text-gray-300">
                  {tr('لا توجد عمليات استيراد مسجّلة بعد', "Aucun import enregistré")}
                </p>
                <p className="text-xs text-gray-500">
                  {tr(
                    'عند استيراد ملف CSV أو KML أو GeoJSON ستظهر كل عملية هنا مع إمكانية التعديل أو التراجع عن أي صندوق أو عن العملية كلها.',
                    'Chaque import CSV/KML/GeoJSON apparaîtra ici avec édition et annulation.'
                  )}
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {batches.map((b) => {
                  const activeCount = b.entries.filter((e) => !e.undone).length;
                  const allUndone = activeCount === 0;
                  return (
                    <div
                      key={b.id}
                      className={`rounded-2xl bg-navy-900 border p-3.5 space-y-2.5 ${
                        allUndone ? 'border-navy-700/60 opacity-70' : 'border-navy-600/80'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedBatchId(b.id);
                          setSearch('');
                          setAreaFilter('all');
                          setNumberFilter('');
                          setStatusFilter('all');
                          setBulkMode(false);
                          setSelectedEntryIds(new Set());
                        }}
                        className="w-full text-start flex items-start justify-between gap-2.5"
                      >
                        <div className="flex items-start gap-2.5 min-w-0">
                          <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 flex items-center justify-center shrink-0">
                            <FileSpreadsheet size={18} />
                          </div>
                          <div className="min-w-0 space-y-0.5">
                            <p className="text-sm font-extrabold text-gray-100 truncate">
                              {b.fileName}
                            </p>
                            <p className="text-[11px] text-gray-400 tabular-nums">
                              {formatShortDateLocalized(b.importedAt, lang)} ·{' '}
                              {b.entries.length} {tr('صندوق', 'PBO')}
                            </p>
                            <p className="text-[10.5px] text-gray-400 tabular-nums">
                              {tr(
                                `جديد: ${b.summary.created} · ربط: ${b.summary.linked} · استبدال: ${b.summary.replaced}`,
                                `Nouveaux : ${b.summary.created} · Liés : ${b.summary.linked} · Rempl. : ${b.summary.replaced}`
                              )}
                            </p>
                          </div>
                        </div>
                        {allUndone ? (
                          <span className="px-2 py-0.5 rounded-md bg-rose-500/15 border border-rose-500/35 text-rose-300 text-[10px] font-bold shrink-0">
                            {tr('تم التراجع', 'Annulé')}
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-md bg-cyan-500/15 border border-cyan-500/35 text-cyan-200 text-[10px] font-bold shrink-0 tabular-nums">
                            {activeCount} / {b.entries.length}
                          </span>
                        )}
                      </button>

                      {!allUndone && (
                        <div className="flex items-center gap-2 pt-1 border-t border-navy-700/60">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedBatchId(b.id);
                              setBulkMode(false);
                              setSelectedEntryIds(new Set());
                            }}
                            className="flex-1 h-8 rounded-lg bg-navy-800 border border-navy-600 text-gray-100 text-[11px] font-bold"
                          >
                            {tr('عرض الصناديق', 'Voir les PBO')}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setConfirmUndoBatch(b)}
                            className="h-8 px-3 rounded-lg bg-amber-500/15 border border-amber-400/45 text-amber-200 text-[11px] font-bold inline-flex items-center gap-1"
                          >
                            <Undo2 size={12} />
                            <span>{tr('تراجع عن العملية', 'Tout annuler')}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}

        {/* VIEW 2: BATCH BOXES LIST */}
        {activeBatch && (
          <div className="space-y-3">
            {/* Batch action bar */}
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => {
                  setBulkMode((v) => !v);
                  setSelectedEntryIds(new Set());
                }}
                className={`flex-1 h-9 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 ${
                  bulkMode
                    ? 'bg-cyan-500/20 border-cyan-400/65 text-cyan-200'
                    : 'bg-navy-900 border-navy-600/80 text-gray-200'
                }`}
              >
                <CheckSquare size={14} />
                <span>{bulkMode ? tr('إلغاء التحديد الجماعي', 'Annuler sélection') : tr('تعديل جماعي', 'Édition groupée')}</span>
              </button>
              {activeBatch.entries.some((e) => !e.undone) && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmUndoBatch(activeBatch)}
                  className="h-9 px-3 rounded-xl bg-amber-500/15 border border-amber-400/50 text-amber-200 text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Undo2 size={14} />
                  <span>{tr('تراجع عن الكل', 'Annuler lot')}</span>
                </button>
              )}
            </div>

            {/* Bulk Edit Controls */}
            {bulkMode && (
              <div className="rounded-2xl bg-cyan-950/35 border border-cyan-500/45 p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-extrabold text-cyan-200">
                    {tr(`محدّد: ${selectedEntryIds.size}`, `Sélectionnés : ${selectedEntryIds.size}`)}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedEntryIds(
                          new Set(
                            filteredRows
                              .filter((r) => r.livePbo && !r.entry.undone)
                              .map((r) => r.entry.id)
                          )
                        )
                      }
                      className="text-cyan-300 font-bold"
                    >
                      {tr('تحديد الظاهر', 'Tout cocher')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedEntryIds(new Set())}
                      className="text-gray-400 font-bold"
                    >
                      {tr('مسح', 'Effacer')}
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={bulkAreaId}
                    onChange={(e) => setBulkAreaId(e.target.value)}
                    className="rounded-xl bg-navy-900 border border-navy-600 px-2.5 py-2 text-xs text-gray-100"
                  >
                    <option value="">{tr('— نقل لحي آخر —', '— Déplacer zone —')}</option>
                    {areas.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.code}
                      </option>
                    ))}
                  </select>
                  <select
                    value={bulkStatus}
                    onChange={(e) => setBulkStatus(e.target.value)}
                    className="rounded-xl bg-navy-900 border border-navy-600 px-2.5 py-2 text-xs text-gray-100"
                  >
                    <option value="">{tr('— تغيير الحالة —', '— Changer statut —')}</option>
                    <option value="measured">{tr('مقاس', 'Mesuré')}</option>
                    <option value="estimated">{tr('تقديري', 'Estimé')}</option>
                    <option value="estimated_low">{tr('تقديري ضعيف', 'Estimé faible')}</option>
                    <option value="__clear__">{tr('مسح الحالة', 'Effacer statut')}</option>
                  </select>
                </div>
                <button
                  type="button"
                  disabled={busy || selectedEntryIds.size === 0 || (!bulkAreaId && !bulkStatus)}
                  onClick={() => void handleApplyBulkUpdate()}
                  className="w-full h-9 rounded-xl bg-cyan-500/25 border border-cyan-300/70 text-cyan-100 text-xs font-extrabold disabled:opacity-45"
                >
                  {tr(`تطبيق على المحدّد (${selectedEntryIds.size})`, `Appliquer (${selectedEntryIds.size})`)}
                </button>
              </div>
            )}

            {/* Search & Filters (Area, Number, Status) */}
            <div className="space-y-2">
              <div className="relative">
                <Search size={15} className="absolute start-3 top-1/2 -translate-y-1/2 text-gray-500" />
                <input
                  className="w-full rounded-xl bg-navy-900 border border-navy-600/80 ps-9 pe-8 py-2 text-xs text-gray-100 placeholder:text-gray-500"
                  placeholder={tr('بحث عام بالحي أو الرقم أو الملاحظة...', 'Rechercher...')}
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

              <div className="grid grid-cols-3 gap-1.5">
                <select
                  value={areaFilter}
                  onChange={(e) => setAreaFilter(e.target.value)}
                  className="rounded-xl bg-navy-900 border border-navy-700 px-2 py-1.5 text-[11px] text-gray-100"
                >
                  <option value="all">{tr('كل الأحياء', 'Toutes zones')}</option>
                  {batchAreas.map(([id, code]) => (
                    <option key={id} value={id}>
                      {code}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  dir="ltr"
                  value={numberFilter}
                  onChange={(e) => setNumberFilter(e.target.value)}
                  placeholder={tr('رقم PBO...', 'N° PBO...')}
                  className="rounded-xl bg-navy-900 border border-navy-700 px-2 py-1.5 text-[11px] text-gray-100 placeholder:text-gray-500"
                />
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
                  className="rounded-xl bg-navy-900 border border-navy-700 px-2 py-1.5 text-[11px] text-gray-100"
                >
                  <option value="all">{tr('كل الحالات', 'Tous statuts')}</option>
                  <option value="measured">{tr('مقاس', 'Mesuré')}</option>
                  <option value="estimated">{tr('تقديري', 'Estimé')}</option>
                  <option value="estimated_low">{tr('تقديري ضعيف', 'Estimé faible')}</option>
                  <option value="none">{tr('بلا حالة', 'Sans statut')}</option>
                </select>
              </div>
            </div>

            {/* Boxes List */}
            {filteredRows.length === 0 ? (
              <p className="text-xs text-gray-500 text-center py-8">
                {tr('لا توجد صناديق مطابقة للبحث/التصفية.', 'Aucun PBO correspondant.')}
              </p>
            ) : (
              <div className="space-y-2">
                {filteredRows.map(({ entry, livePbo, displayPbo, areaCode, suggestions }) => {
                  const statusMeta = getLocationStatusDisplay(displayPbo.locationStatus, lang);
                  const isChecked = selectedEntryIds.has(entry.id);
                  const actionLabel =
                    entry.action === 'created'
                      ? tr('جديد', 'Nouveau')
                      : entry.action === 'linked'
                        ? tr('رُبط', 'Lié')
                        : tr('استُبدل', 'Remplacé');
                  return (
                    <div
                      key={entry.id}
                      className={`rounded-2xl bg-navy-900 border p-3 space-y-2 ${
                        entry.undone
                          ? 'border-navy-700/60 opacity-60'
                          : isChecked
                            ? 'border-cyan-400/70 bg-cyan-500/[0.05]'
                            : 'border-navy-700/80'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2 min-w-0">
                          {bulkMode && !entry.undone && livePbo && (
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedEntryIds((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(entry.id)) next.delete(entry.id);
                                  else next.add(entry.id);
                                  return next;
                                });
                              }}
                              className="mt-0.5 text-cyan-300 shrink-0"
                            >
                              {isChecked ? <CheckSquare size={17} /> : <Square size={17} />}
                            </button>
                          )}
                          <div className="min-w-0 space-y-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span dir="ltr" className="text-sm font-extrabold text-gray-100">
                                {areaCode} · PBO {displayPbo.number}
                              </span>
                              <span className="px-1.5 py-0.5 rounded bg-navy-800 border border-navy-600 text-[9.5px] font-bold text-gray-300">
                                {actionLabel}
                              </span>
                              {statusMeta && (
                                <span
                                  className={`px-1.5 py-0.5 rounded border text-[9.5px] font-bold ${statusMeta.className}`}
                                >
                                  {statusMeta.label}
                                </span>
                              )}
                              {entry.undone && (
                                <span className="px-1.5 py-0.5 rounded bg-rose-500/15 border border-rose-500/35 text-rose-300 text-[9.5px] font-bold">
                                  {tr('تم التراجع', 'Annulé')}
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-gray-400 tabular-nums">
                              {displayPbo.capacity} {tr('منفذ', 'ports')}
                              {hasPboLocation(displayPbo)
                                ? ` · ${displayPbo.lat?.toFixed(5)}, ${displayPbo.lng?.toFixed(5)}`
                                : ` · ${tr('بلا موقع', 'Sans GPS')}`}
                            </p>
                            {displayPbo.locationNote && (
                              <p className="text-[11px] text-amber-200/90 line-clamp-2">
                                {displayPbo.locationNote}
                              </p>
                            )}
                          </div>
                        </div>

                        {!entry.undone && livePbo && (
                          <SuggestionBulbButton
                            size="xs"
                            count={suggestions.length}
                            onClick={() =>
                              setSuggestionsModal({
                                title: `${areaCode} · PBO ${livePbo.number}`,
                                suggestions,
                              })
                            }
                          />
                        )}
                      </div>

                      {!entry.undone && livePbo && (
                        <div className="flex items-center gap-1.5 pt-1 border-t border-navy-700/60">
                          <button
                            type="button"
                            onClick={() => openEditModal(entry, livePbo)}
                            className="flex-1 h-8 rounded-lg bg-navy-800 border border-navy-600 text-gray-100 text-[11px] font-bold inline-flex items-center justify-center gap-1"
                          >
                            <Pencil size={12} />
                            <span>{tr('تعديل', 'Modifier')}</span>
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              setConfirmUndoEntry({ batchId: activeBatch.id, entry })
                            }
                            className="h-8 px-3 rounded-lg bg-amber-500/15 border border-amber-400/45 text-amber-200 text-[11px] font-bold inline-flex items-center justify-center gap-1"
                          >
                            <Undo2 size={12} />
                            <span>{tr('تراجع', 'Annuler')}</span>
                          </button>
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

      {/* Unconditional Single Box Edit Modal */}
      {editingEntry && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="absolute inset-0 bg-black/75 backdrop-blur-sm" onClick={() => setEditingEntry(null)} />
          <div className="relative z-10 w-full max-w-sm rounded-3xl bg-navy-850 border border-navy-600/80 p-5 shadow-2xl space-y-3 max-h-[88vh] overflow-y-auto">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-extrabold text-gray-100">
                {tr('تعديل الصندوق (بلا شروط)', 'Modifier PBO (libre)')}
              </p>
              <button
                type="button"
                onClick={() => setEditingEntry(null)}
                className="w-8 h-8 rounded-xl bg-navy-700 text-gray-400 flex items-center justify-center"
              >
                <X size={16} />
              </button>
            </div>

            <div>
              <label className="block text-[11px] text-gray-300 font-semibold mb-1">{tr('الحي', 'Zone')}</label>
              <select
                value={editAreaId}
                onChange={(e) => setEditAreaId(e.target.value)}
                className="w-full rounded-xl bg-navy-900 border border-navy-600 px-3 py-2 text-xs text-gray-100"
              >
                {areas.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] text-gray-300 font-semibold mb-1">{tr('رقم PBO', 'N° PBO')}</label>
              <input
                type="text"
                dir="ltr"
                value={editNumber}
                onChange={(e) => setEditNumber(e.target.value)}
                className="w-full rounded-xl bg-navy-900 border border-navy-600 px-3 py-2 text-xs text-gray-100"
              />
            </div>

            <div>
              <label className="block text-[11px] text-gray-300 font-semibold mb-1">
                {tr('الموقع (lat, lng أو رابط Google Maps)', 'Position')}
              </label>
              <input
                type="text"
                dir="ltr"
                value={editCoordsText}
                onChange={(e) => setEditCoordsText(e.target.value)}
                placeholder="34.112340, 2.104560"
                className="w-full rounded-xl bg-navy-900 border border-navy-600 px-3 py-2 text-xs font-mono text-gray-100"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] text-gray-300 font-semibold mb-1">{tr('المنافذ', 'Ports')}</label>
                <select
                  value={editCapacity}
                  onChange={(e) => setEditCapacity(Number(e.target.value) === 16 ? 16 : 8)}
                  className="w-full rounded-xl bg-navy-900 border border-navy-600 px-3 py-2 text-xs text-gray-100"
                >
                  <option value={8}>8</option>
                  <option value={16}>16</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-gray-300 font-semibold mb-1">{tr('الحالة', 'Statut')}</label>
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value)}
                  className="w-full rounded-xl bg-navy-900 border border-navy-600 px-3 py-2 text-xs text-gray-100"
                >
                  <option value="">{tr('بلا حالة', 'Aucun')}</option>
                  <option value="measured">{tr('مقاس', 'Mesuré')}</option>
                  <option value="estimated">{tr('تقديري', 'Estimé')}</option>
                  <option value="estimated_low">{tr('تقديري ضعيف', 'Estimé faible')}</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-gray-300 font-semibold mb-1">{tr('الملاحظة', 'Note')}</label>
              <textarea
                rows={2}
                value={editNote}
                onChange={(e) => setEditNote(e.target.value)}
                className="w-full rounded-xl bg-navy-900 border border-navy-600 px-3 py-2 text-xs text-gray-100 resize-none"
              />
            </div>

            {editError && (
              <p className="text-[11px] text-red-300 bg-red-500/10 border border-red-400/40 rounded-xl px-3 py-2">
                {editError}
              </p>
            )}

            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSaveEdit()}
              className="w-full min-h-[42px] rounded-xl bg-cyan-500/20 border border-cyan-400/65 text-cyan-200 text-xs font-extrabold inline-flex items-center justify-center gap-1.5"
            >
              <Check size={15} />
              <span>{tr('حفظ التعديلات', 'Enregistrer')}</span>
            </button>
          </div>
        </div>
      )}

      {/* Undo Confirmations */}
      <ConfirmDialog
        open={Boolean(confirmUndoBatch)}
        title={tr('التراجع عن عملية الاستيراد كاملة', "Annuler tout l'import")}
        message={tr(
          `سيتم التراجع عن جميع صناديق الملف «${confirmUndoBatch?.fileName ?? ''}» (حذف الجديد واستعادة المعدّل).`,
          `Tous les PBO du fichier « ${confirmUndoBatch?.fileName ?? ''} » seront annulés.`
        )}
        onConfirm={() => {
          if (confirmUndoBatch) void handleUndoWholeBatch(confirmUndoBatch);
        }}
        onCancel={() => setConfirmUndoBatch(null)}
      />

      <ConfirmDialog
        open={Boolean(confirmUndoEntry)}
        title={tr('التراجع عن صندوق واحد', 'Annuler ce PBO')}
        message={tr(
          `سيتم التراجع عن الصندوق PBO ${confirmUndoEntry?.entry.pboNumberAtImport ?? ''} فقط.`,
          `Seul PBO ${confirmUndoEntry?.entry.pboNumberAtImport ?? ''} sera annulé.`
        )}
        onConfirm={() => {
          if (confirmUndoEntry) {
            void handleUndoSingleEntry(confirmUndoEntry.batchId, confirmUndoEntry.entry);
          }
        }}
        onCancel={() => setConfirmUndoEntry(null)}
      />

      {/* Suggestions Panel */}
      <SuggestionsPanelModal
        open={Boolean(suggestionsModal)}
        title={suggestionsModal?.title}
        suggestions={suggestionsModal?.suggestions ?? []}
        onClose={() => setSuggestionsModal(null)}
        onApplyMerge={handleSuggestionMerge}
        onApplyEdit={handleSuggestionEdit}
        onApplyNewBox={async () => {
          setSuggestionsModal(null);
        }}
        onManualEdit={(s) => {
          const target = s.candidate.existingPboId
            ? pboById.get(s.candidate.existingPboId)
            : undefined;
          const row = activeBatch?.entries.find((e) => e.pboId === s.candidate.existingPboId);
          setSuggestionsModal(null);
          if (target && row) openEditModal(row, target);
        }}
        onIgnored={() => {
          setBanner({
            type: 'success',
            text: tr('تم تجاهل الاقتراح وإضافته لقائمة «الاقتراحات المتجاهلة».', 'Suggestion ignorée.'),
          });
          setSuggestionsModal(null);
        }}
        onApplySimilarBatch={(action, primary, matched) =>
          handleApplySimilarBatch(action, primary, matched)
        }
        lastBatchUndoLabel={batchUndoSnapshot?.label ?? null}
        onUndoLastBatch={handleUndoBatchApply}
      />
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}
