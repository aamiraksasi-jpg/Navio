import { useState, useMemo, useEffect } from 'react';
import {
  Network,
  Plus,
  Pencil,
  Trash2,
  ChevronLeft,
  Box,
  Phone,
  Wrench,
  Search,
  MapPin,
  X,
  GitMerge,
  Check,
  SlidersHorizontal,
  CheckCircle2,
  AlertTriangle,
  EyeOff,
  Map as MapIcon,
  Upload,
  Undo2,
  History,
} from 'lucide-react';
import { useData } from '../context/DataContext';
import { useLanguage } from '../context/LanguageContext';
import { formatShortDateLocalized } from '../lib/i18n';
import { saveArea, deleteArea, savePbo, deletePbo } from '../lib/repo';
import {
  deleteMergeRuleAndRestore,
  formatEntitySourceLabel,
  mergeAreasManual,
  mergePbosManual,
  type AreaMergePboDecision,
} from '../lib/areaPboMerge';
import {
  detectOrganizationWarnings,
  saveIgnoredSuggestions,
} from '../lib/areaPboRules';
import { createRecordResolvers, normalizePhone } from '../lib/smartSearch';
import { getActiveTransfer } from '../lib/timeTracking';
import type { Customer, EntitySource, Fault, IgnoredSuggestion } from '../lib/types';
import { CallButton } from '../components/CallButton';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { FormShell } from '../components/FormShell';
import {
  EditSuggestionModal,
  IgnoredSuggestionsScreen,
  MergeEntitiesModal,
  MergeRulesScreen,
  OrganizationWarningsCard,
  type OrganizationSuggestionItem,
} from '../components/MergeModals';
import { PageHeader } from '../components/PageHeader';
import { FaultDetailView, LineHistoryView, type LineTarget } from '../components/RecordDetailSheets';
import { EmptyState, FaultStatusBadge, LoadingState } from '../components/StatusBadge';
import { PboImportModal } from '../components/PboImportModal';
import { ImportHistoryScreen } from '../components/ImportHistoryScreen';
import {
  SuggestionBulbButton,
  SuggestionsPanelModal,
} from '../components/SuggestionBulbModal';
import {
  deleteSuggestRuleOnly,
  findSuggestionsForCandidate,
} from '../lib/pboSuggestions';
import {
  loadImportHistory,
  loadLastImportUndo,
  PBO_IMPORT_HISTORY_EVENT,
  PBO_IMPORT_UNDO_EVENT,
  undoLastPboImport,
  type PboImportUndoSnapshot,
} from '../lib/pboImport';
import type { FaultsFilter } from './FaultsPage';

interface LinkedLineItem {
  key: string;
  ownerName: string;
  landline: string;
  mobile: string;
  pboNumber?: string;
  faultCount: number;
  legacyCustomer?: Customer | null;
}

function EntitySourceBadge({
  source,
  sourceSheetDate,
}: {
  source?: EntitySource;
  sourceSheetDate?: string;
}) {
  const { tr } = useLanguage();
  const isImport = source === 'scan_import';
  return (
    <span
      className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-md border inline-flex items-center whitespace-nowrap ${
        isImport
          ? 'bg-cyan-500/10 border-cyan-500/25 text-cyan-300/90'
          : 'bg-slate-500/10 border-slate-500/25 text-gray-400'
      }`}
    >
      {formatEntitySourceLabel({ source, sourceSheetDate }, tr)}
    </span>
  );
}

// ---------- Area form (full-screen) ----------
function AreaFormPage({
  initial,
  onClose,
  onSaved,
}: {
  initial?: { id: string; code: string } | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t, tr } = useLanguage();
  const { areas, pbos, mergeRules, ignoredSuggestions, refresh } = useData();
  const [code, setCode] = useState(initial?.code ?? '');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [bulbOpen, setBulbOpen] = useState(false);

  const areaSuggestions = useMemo(() => {
    if (!code.trim()) return [];
    return findSuggestionsForCandidate(
      {
        id: initial?.id ?? 'new-area-form',
        areaCode: code,
        areaId: initial?.id,
        pboNumber: '',
      },
      areas,
      pbos,
      mergeRules,
      ignoredSuggestions
    );
  }, [code, initial?.id, areas, pbos, mergeRules, ignoredSuggestions]);

  const submit = async () => {
    if (!code.trim()) {
      setError(tr('اختصار الحي مطلوب', 'Code zone requis'));
      return;
    }
    setSaving(true);
    try {
      await saveArea(code, initial?.id);
      onSaved();
    } catch (e) {
      if ((e as Error).message === 'duplicate') {
        setError(tr('هذا الاختصار مستعمل مسبقاً', 'Ce code existe déjà'));
      } else {
        setError(tr('تعذر الحفظ', "Impossible d'enregistrer"));
      }
      setSaving(false);
    }
  };

  return (
    <FormShell
      title={initial ? tr('تعديل الحي', 'Modifier la zone') : tr('إضافة حي جديد', 'Nouvelle zone')}
      onClose={onClose}
      actions={
        <>
          <button type="button" onClick={submit} disabled={saving} className="btn-primary flex-1">
            {saving ? t.common.saving : t.common.save}
          </button>
          <button type="button" onClick={onClose} className="btn-ghost flex-1">{t.common.cancel}</button>
        </>
      }
    >
      <div>
        <div className="flex items-center justify-between gap-2 mb-1">
          <label className="label !mb-0">{tr('اختصار الحي *', 'Code zone *')}</label>
          <SuggestionBulbButton
            count={areaSuggestions.length}
            size="xs"
            onClick={() => setBulbOpen(true)}
          />
        </div>
        <input
          className="input rtl:text-right ltr:text-left"
          dir="ltr"
          value={code}
          onChange={(e) => {
            setCode(e.target.value);
            setError('');
          }}
          placeholder="ZSD / MAD / IND..."
          autoFocus
        />
        {error && <p className="text-[11px] text-red-400 mt-1">{error}</p>}
        <p className="text-[11px] text-gray-500 mt-2 leading-relaxed">
          {tr(
            'الاختصار هو الاسم المستعمل في العمل، مثال: ZSD، MAD، GAD1.',
            'Le code utilisé sur le terrain, ex : ZSD, MAD, GAD1.'
          )}
        </p>
      </div>
      <SuggestionsPanelModal
        open={bulbOpen}
        title={tr('اقتراحات تشابه اسم الحي', 'Suggestions de zone')}
        suggestions={areaSuggestions}
        onClose={() => setBulbOpen(false)}
        onApplyMerge={(_, payload) => {
          setCode(payload.areaCode);
          setBulbOpen(false);
          if (payload.rememberRule) void refresh();
        }}
        onApplyEdit={(_, payload) => {
          setCode(payload.areaCode);
          setBulbOpen(false);
          if (payload.rememberRule) void refresh();
        }}
        onApplyNewBox={(_, rememberRule) => {
          setBulbOpen(false);
          if (rememberRule) void refresh();
        }}
        onManualEdit={() => setBulbOpen(false)}
        onIgnored={() => void refresh()}
      />
    </FormShell>
  );
}

// ---------- PBO form (full-screen) ----------
function PboFormPage({
  areaId,
  areaCode,
  initial,
  onClose,
  onSaved,
}: {
  areaId: string;
  areaCode: string;
  initial?: { id: string; number: string; capacity: number } | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t, tr } = useLanguage();
  const { areas, pbos, mergeRules, ignoredSuggestions, refresh } = useData();
  const [number, setNumber] = useState(initial?.number ?? '');
  const [capacity, setCapacity] = useState<number>(initial?.capacity ?? 8);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [bulbOpen, setBulbOpen] = useState(false);

  const pboSuggestions = useMemo(() => {
    if (!number.trim() && !areaCode.trim()) return [];
    return findSuggestionsForCandidate(
      {
        id: initial?.id ?? 'new-pbo-form',
        areaCode,
        areaId,
        pboNumber: number,
        capacity,
        existingPboId: initial?.id,
      },
      areas,
      pbos,
      mergeRules,
      ignoredSuggestions
    );
  }, [initial?.id, areaCode, areaId, number, capacity, areas, pbos, mergeRules, ignoredSuggestions]);

  const submit = async () => {
    if (!number.trim()) {
      setError(tr('رقم PBO مطلوب', 'Numéro PBO requis'));
      return;
    }
    setSaving(true);
    try {
      await savePbo(areaId, number, capacity, initial?.id);
      onSaved();
    } catch (e) {
      if ((e as Error).message === 'duplicate') {
        setError(tr('هذا الرقم مسجل مسبقاً في نفس الحي', 'Ce numéro existe déjà dans cette zone'));
      } else {
        setError(tr('تعذر الحفظ', "Impossible d'enregistrer"));
      }
      setSaving(false);
    }
  };

  return (
    <FormShell
      title={initial ? tr(`تعديل PBO ${initial.number}`, `Modifier PBO ${initial.number}`) : tr(`إضافة PBO في ${areaCode}`, `Ajouter PBO dans ${areaCode}`)}
      onClose={onClose}
      actions={
        <>
          <button type="button" onClick={submit} disabled={saving} className="btn-primary flex-1">
            {saving ? t.common.saving : t.common.save}
          </button>
          <button type="button" onClick={onClose} className="btn-ghost flex-1">{t.common.cancel}</button>
        </>
      }
    >
      <div>
        <div className="flex items-center justify-between gap-2 mb-1">
          <label className="label !mb-0">{t.common.area}</label>
          <SuggestionBulbButton
            count={pboSuggestions.length}
            size="xs"
            onClick={() => setBulbOpen(true)}
          />
        </div>
        <input className="input bg-navy-900/50" value={areaCode} disabled />
      </div>
      <div>
        <div className="flex items-center justify-between gap-2 mb-1">
          <label className="label !mb-0">{tr('رقم PBO *', 'N° PBO *')}</label>
          <SuggestionBulbButton
            count={pboSuggestions.length}
            size="xs"
            onClick={() => setBulbOpen(true)}
          />
        </div>
        <input
          className="input"
          inputMode="numeric"
          value={number}
          onChange={(e) => {
            setNumber(e.target.value);
            setError('');
          }}
          placeholder={tr('مثال: 56', 'Ex : 56')}
        />
        {error && <p className="text-[11px] text-red-400 mt-1">{error}</p>}
      </div>
      <div>
        <label className="label">{tr('السعة (عدد المنافذ)', 'Capacité (ports)')}</label>
        <div className="grid grid-cols-2 gap-2">
          {[8, 16].map((cap) => (
            <button
              key={cap}
              type="button"
              onClick={() => setCapacity(cap)}
              className={`text-sm font-bold rounded-xl py-2.5 border transition-colors ${
                capacity === cap
                  ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-300'
                  : 'bg-navy-700/60 border-navy-600 text-gray-400'
              }`}
            >
              {cap} {tr('منفذ', 'ports')}
            </button>
          ))}
        </div>
      </div>
      <SuggestionsPanelModal
        open={bulbOpen}
        title={tr('اقتراحات تشابه PBO', 'Suggestions PBO')}
        suggestions={pboSuggestions}
        onClose={() => setBulbOpen(false)}
        onApplyMerge={(_, payload) => {
          setNumber(payload.pboNumber);
          setCapacity(payload.capacity);
          setBulbOpen(false);
          if (payload.rememberRule) void refresh();
        }}
        onApplyEdit={(_, payload) => {
          setNumber(payload.pboNumber);
          if (payload.capacity) setCapacity(payload.capacity);
          setBulbOpen(false);
          if (payload.rememberRule) void refresh();
        }}
        onApplyNewBox={(_, rememberRule) => {
          setBulbOpen(false);
          if (rememberRule) void refresh();
        }}
        onManualEdit={() => setBulbOpen(false)}
        onIgnored={() => void refresh()}
      />
    </FormShell>
  );
}

function buildLinkedLinesFromRecords(
  linkedFaults: Fault[],
  legacyCustomers: Customer[],
  getPboNumberForFault: (f: Fault) => string | undefined,
  fallbackOwnerLabel: string,
  fallbackSavedLabel: string
): LinkedLineItem[] {
  const map = new Map<string, LinkedLineItem>();
  for (const f of [...linkedFaults].sort((a, b) => b.date - a.date)) {
    const ll = normalizePhone(f.phone2);
    const mb = normalizePhone(f.phone);
    const key = ll ? `ll:${ll}` : mb ? `mb:${mb}` : `f:${f.id}`;
    const pboNum = getPboNumberForFault(f);
    const existing = map.get(key);
    if (!existing) {
      map.set(key, {
        key,
        ownerName: f.customerName || fallbackOwnerLabel,
        landline: f.phone2?.trim() || '',
        mobile: f.phone?.trim() || '',
        pboNumber: pboNum,
        faultCount: 1,
      });
    } else {
      existing.faultCount += 1;
      if (!existing.pboNumber && pboNum) existing.pboNumber = pboNum;
    }
  }
  for (const c of legacyCustomers) {
    const ll = normalizePhone(c.phone2);
    const mb = normalizePhone(c.phone);
    const key = ll ? `ll:${ll}` : mb ? `mb:${mb}` : `c:${c.id}`;
    const existing = map.get(key);
    if (existing) {
      if (!existing.legacyCustomer) existing.legacyCustomer = c;
      if (!existing.mobile && c.phone?.trim()) existing.mobile = c.phone.trim();
      if (!existing.landline && c.phone2?.trim()) existing.landline = c.phone2.trim();
    } else {
      map.set(key, {
        key,
        ownerName: c.name || fallbackSavedLabel,
        landline: c.phone2?.trim() || '',
        mobile: c.phone?.trim() || '',
        pboNumber: c.pboNumber?.trim() || undefined,
        faultCount: 0,
        legacyCustomer: c,
      });
    }
  }
  return [...map.values()];
}

// ---------- Area detail ----------
function AreaDetailPage({
  areaId,
  onClose,
  onEditArea,
  onAddPbo,
  onOpenPbo,
  onOpenLine,
  onOpenFault,
  onOpenFaultsByArea,
  onCreateFaultInArea,
  onRequestMergePbos,
}: {
  areaId: string;
  onClose: () => void;
  onEditArea: (area: { id: string; code: string }) => void;
  onAddPbo: (area: { id: string; code: string }) => void;
  onOpenPbo: (pboId: string) => void;
  onOpenLine: (target: LineTarget) => void;
  onOpenFault: (fault: Fault) => void;
  onOpenFaultsByArea?: (areaId: string) => void;
  onCreateFaultInArea?: (areaId: string) => void;
  onRequestMergePbos?: (pboIds: string[]) => void;
}) {
  const { areas, pbos, customers, faults } = useData();
  const { lang, t, tr } = useLanguage();
  const area = areas.find((a) => a.id === areaId);
  const [pboMergeMode, setPboMergeMode] = useState(false);
  const [selectedPboIds, setSelectedPboIds] = useState<Set<string>>(new Set());

  const areaPbos = useMemo(() => pbos.filter((p) => p.areaId === areaId), [pbos, areaId]);

  const resolvers = useMemo(() => createRecordResolvers(areas, pbos), [areas, pbos]);

  const linkedCustomers = useMemo(
    () =>
      customers.filter((c) => {
        const resolved = resolvers.resolveCustomerLinks(c);
        return resolved.area?.id === areaId;
      }),
    [customers, resolvers, areaId]
  );

  const linkedFaults = useMemo(
    () =>
      faults
        .filter((f) => resolvers.resolveFaultLinks(f).area?.id === areaId)
        .sort((a, b) => b.date - a.date),
    [faults, resolvers, areaId]
  );

  const pboUsedCountById = useMemo(() => {
    const lineSets = new Map<string, Set<string>>();
    const addKey = (pboId: string, key: string) => {
      let s = lineSets.get(pboId);
      if (!s) {
        s = new Set<string>();
        lineSets.set(pboId, s);
      }
      s.add(key);
    };
    for (const f of linkedFaults) {
      const pId = resolvers.resolveFaultLinks(f).pbo?.id;
      if (!pId) continue;
      const ll = normalizePhone(f.phone2);
      const mb = normalizePhone(f.phone);
      addKey(pId, ll ? `ll:${ll}` : mb ? `mb:${mb}` : `f:${f.id}`);
    }
    for (const c of linkedCustomers) {
      const pId = resolvers.resolveCustomerLinks(c).pbo?.id;
      if (!pId) continue;
      const ll = normalizePhone(c.phone2);
      const mb = normalizePhone(c.phone);
      addKey(pId, ll ? `ll:${ll}` : mb ? `mb:${mb}` : `c:${c.id}`);
    }
    const counts = new Map<string, number>();
    for (const [pId, s] of lineSets) counts.set(pId, s.size);
    return counts;
  }, [linkedFaults, linkedCustomers, resolvers]);

  const linkedLines = useMemo(
    () =>
      buildLinkedLinesFromRecords(
        linkedFaults,
        linkedCustomers,
        (f) => resolvers.resolveFaultLinks(f).pbo?.number || f.pboNumber || undefined,
        tr('صاحب خط', 'Abonné'),
        tr('سجل محفوظ', 'Fiche enregistrée')
      ),
    [linkedFaults, linkedCustomers, resolvers, tr]
  );

  if (!area) return null;

  return (
    <FormShell
      title={`${tr('الحي', 'Zone')} ${area.code}`}
      onClose={onClose}
      actions={
        <>
          {onCreateFaultInArea && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onCreateFaultInArea(area.id);
              }}
              className="btn-primary flex-1"
            >
              <Plus size={15} />
              {tr('عطل في الحي', 'Nouveau dans zone')}
            </button>
          )}
          <button
            type="button"
            onClick={() => onEditArea({ id: area.id, code: area.code })}
            className="btn-ghost flex-1"
          >
            <Pencil size={15} />
            {tr('تعديل الحي', 'Modifier')}
          </button>
          <button type="button" onClick={onClose} className="btn-ghost">{t.common.back}</button>
        </>
      }
    >
      <div className="flex items-center justify-between gap-2 flex-wrap px-1">
        <div className="flex items-center gap-2 flex-wrap min-w-0">
          <span className="text-sm font-extrabold text-gray-100" dir="ltr">
            {area.code}
          </span>
          <EntitySourceBadge source={area.source} sourceSheetDate={area.sourceSheetDate} />
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <div className="card p-3 text-center">
          <Box size={17} className="text-purple-400 mx-auto mb-1" />
          <p className="text-xl font-extrabold text-gray-100 tabular-nums">{areaPbos.length}</p>
          <p className="text-[10px] text-gray-500 mt-0.5">{tr('علبة PBO', 'Boîtiers PBO')}</p>
        </div>
        <div className="card p-3 text-center">
          <Phone size={17} className="text-cyan-400 mx-auto mb-1" />
          <p className="text-xl font-extrabold text-gray-100 tabular-nums">{linkedLines.length}</p>
          <p className="text-[10px] text-gray-500 mt-0.5">{tr('خط مسجل', 'Lignes')}</p>
        </div>
        {onOpenFaultsByArea ? (
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenFaultsByArea(area.id);
            }}
            className="card p-3 text-center hover:border-orange-500/40 active:scale-[0.98] transition-all"
          >
            <Wrench size={17} className="text-orange-400 mx-auto mb-1" />
            <p className="text-xl font-extrabold text-gray-100 tabular-nums">{linkedFaults.length}</p>
            <p className="text-[10px] text-orange-300 mt-0.5">{tr('عطل مسجل', 'Dérangements')}</p>
          </button>
        ) : (
          <div className="card p-3 text-center">
            <Wrench size={17} className="text-orange-400 mx-auto mb-1" />
            <p className="text-xl font-extrabold text-gray-100 tabular-nums">{linkedFaults.length}</p>
            <p className="text-[10px] text-gray-500 mt-0.5">{tr('عطل مسجل', 'Dérangements')}</p>
          </div>
        )}
      </div>

      <div className="card p-4">
        <div className="flex items-center justify-between gap-2 mb-2.5 flex-wrap">
          <p className="text-xs font-bold text-cyan-400">
            {tr('علب PBO في الحي', 'Boîtiers PBO de la zone')} ({areaPbos.length})
          </p>
          <div className="flex items-center gap-2">
            {areaPbos.length >= 2 && onRequestMergePbos && (
              <button
                type="button"
                onClick={() => {
                  setPboMergeMode((v) => !v);
                  setSelectedPboIds(new Set());
                }}
                className={`text-[11px] font-bold px-2 py-0.5 rounded-lg border inline-flex items-center gap-1 transition-colors ${
                  pboMergeMode
                    ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                    : 'bg-navy-900 border-navy-600/60 text-gray-300 hover:border-cyan-500/40'
                }`}
              >
                <GitMerge size={11} />
                {pboMergeMode ? tr('إلغاء الدمج', 'Annuler') : tr('دمج علب', 'Fusionner')}
              </button>
            )}
            <button
              type="button"
              onClick={() => onAddPbo({ id: area.id, code: area.code })}
              className="text-[11px] font-bold text-cyan-300 inline-flex items-center gap-1 hover:text-cyan-200"
            >
              <Plus size={13} />
              {tr('إضافة PBO', 'Ajouter PBO')}
            </button>
          </div>
        </div>
        {areaPbos.length === 0 ? (
          <p className="text-xs text-gray-500 py-2">
            {tr('لا توجد علب PBO في هذا الحي بعد.', 'Aucun PBO dans cette zone.')}
          </p>
        ) : (
          <div className="space-y-1.5">
            {areaPbos.map((p) => {
              const isSelected = selectedPboIds.has(p.id);
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    if (pboMergeMode) {
                      setSelectedPboIds((prev) => {
                        const next = new Set(prev);
                        if (next.has(p.id)) next.delete(p.id);
                        else next.add(p.id);
                        return next;
                      });
                    } else {
                      onOpenPbo(p.id);
                    }
                  }}
                  className={`w-full text-start flex items-center justify-between gap-2 rounded-xl px-3 py-2.5 active:scale-[0.99] transition-all border ${
                    pboMergeMode && isSelected
                      ? 'bg-cyan-500/15 border-cyan-400/60'
                      : 'bg-navy-900/60 border-navy-600/50 hover:border-cyan-500/40'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {pboMergeMode && (
                      <span
                        className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                          isSelected
                            ? 'bg-cyan-500 border-cyan-400 navio-on-accent'
                            : 'bg-navy-800 border-navy-500 text-transparent'
                        }`}
                      >
                        <Check size={12} strokeWidth={3} />
                      </span>
                    )}
                    <Box size={16} className="text-purple-400 shrink-0" />
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <p className="text-sm font-bold text-gray-100">PBO {p.number}</p>
                        <EntitySourceBadge source={p.source} sourceSheetDate={p.sourceSheetDate} />
                      </div>
                      <p className="text-[10px] text-gray-500 tabular-nums">
                        {tr(
                          `المنافذ المستخدمة: ${pboUsedCountById.get(p.id) ?? 0} من أصل ${p.capacity}`,
                          `Ports utilisés : ${pboUsedCountById.get(p.id) ?? 0} / ${p.capacity}`
                        )}
                      </p>
                    </div>
                  </div>
                  {!pboMergeMode && (
                    <ChevronLeft size={16} className="text-gray-500 shrink-0 ltr:rotate-180" />
                  )}
                </button>
              );
            })}
            {pboMergeMode && onRequestMergePbos && (
              <button
                type="button"
                disabled={selectedPboIds.size < 2}
                onClick={() => {
                  onRequestMergePbos([...selectedPboIds]);
                  setPboMergeMode(false);
                  setSelectedPboIds(new Set());
                }}
                className="w-full btn-primary py-2.5 mt-2 disabled:opacity-40"
              >
                <GitMerge size={15} />
                <span>
                  {tr(
                    `دمج علب PBO المحددة (${selectedPboIds.size})`,
                    `Fusionner les PBO sélectionnés (${selectedPboIds.size})`
                  )}
                </span>
              </button>
            )}
          </div>
        )}
      </div>

      <div className="card p-4">
        <div className="flex items-center justify-between mb-2.5">
          <p className="text-xs font-bold text-orange-400">
            {tr('الأعطال في هذا الحي', 'Dérangements de la zone')} ({linkedFaults.length})
          </p>
          {linkedFaults.length > 0 && onOpenFaultsByArea && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenFaultsByArea(area.id);
              }}
              className="text-[11px] font-bold text-cyan-400 hover:text-cyan-300"
            >
              {tr('عرض الكل في الأعطال', 'Voir tout')}
            </button>
          )}
        </div>
        {linkedFaults.length === 0 ? (
          <p className="text-xs text-gray-500 py-2">
            {tr('لا توجد أعطال مسجلة في هذا الحي.', 'Aucun dérangement dans cette zone.')}
          </p>
        ) : (
          <div className="space-y-1.5">
            {linkedFaults.map((f) => {
              const activeTr = getActiveTransfer(f);
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => onOpenFault(f)}
                  className="w-full text-start bg-navy-900/60 border border-navy-600/50 hover:border-cyan-500/40 rounded-xl px-3 py-2.5 flex items-center justify-between gap-2 active:scale-[0.99] transition-all"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-gray-100 truncate">{f.customerName}</span>
                      <span className="text-[10px] text-gray-500 shrink-0 tabular-nums">
                        {formatShortDateLocalized(f.date, lang)}
                      </span>
                    </div>
                    <p className="text-[11px] text-cyan-400 mt-0.5 truncate">
                      {[
                        f.actualFaultType || f.faultType,
                        typeof f.signalDbm === 'number' ? `${f.signalDbm} dBm` : '',
                        f.pboNumber ? `PBO ${f.pboNumber}` : '',
                        f.phone2,
                        activeTr ? `${tr('محوّل:', 'Transféré :')} ${activeTr.toTeam}` : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                  <FaultStatusBadge status={f.status} />
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="card p-4">
        <p className="text-xs font-bold text-cyan-400 mb-2.5">
          {tr('الخطوط وأصحابها في هذا الحي', 'Lignes et abonnés')} ({linkedLines.length})
        </p>
        {linkedLines.length === 0 ? (
          <p className="text-xs text-gray-500 py-2">
            {tr('لا توجد خطوط مسجلة في هذا الحي بعد.', 'Aucune ligne enregistrée dans cette zone.')}
          </p>
        ) : (
          <div className="space-y-1.5">
            {linkedLines.map((item) => (
              <div
                key={item.key}
                role="button"
                tabIndex={0}
                onClick={(e) => {
                  if ((e.target as HTMLElement).closest('a, button')) return;
                  onOpenLine({
                    landline: item.landline,
                    mobile: item.mobile,
                    ownerName: item.ownerName,
                    legacyCustomer: item.legacyCustomer,
                  });
                }}
                onKeyDown={(e) => {
                  if ((e.target as HTMLElement).closest('a, button')) return;
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onOpenLine({
                      landline: item.landline,
                      mobile: item.mobile,
                      ownerName: item.ownerName,
                      legacyCustomer: item.legacyCustomer,
                    });
                  }
                }}
                className="flex items-center justify-between gap-2 bg-navy-900/60 border border-navy-600/50 hover:border-cyan-500/40 rounded-xl px-3 py-2 cursor-pointer active:bg-navy-700/60 transition-colors"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-gray-100 truncate">{item.ownerName}</p>
                  <p className="text-[11px] text-gray-400 truncate">
                    {[
                      item.landline || item.mobile || '—',
                      item.pboNumber ? `PBO ${item.pboNumber}` : '',
                      item.faultCount > 0 ? tr(`${item.faultCount} أعطال`, `${item.faultCount} dérangements`) : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {(item.landline || item.mobile) && (
                    <CallButton number={item.landline || item.mobile} label={item.ownerName} />
                  )}
                  <ChevronLeft size={15} className="text-gray-500 ltr:rotate-180" />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </FormShell>
  );
}

// ---------- PBO detail ----------
function PboDetailPage({
  pboId,
  onClose,
  onOpenArea,
  onOpenLine,
  onOpenFault,
  onOpenFaultsByPbo,
  onCreateFaultInPbo,
}: {
  pboId: string;
  onClose: () => void;
  onOpenArea: (areaId: string) => void;
  onOpenLine: (target: LineTarget) => void;
  onOpenFault: (fault: Fault) => void;
  onOpenFaultsByPbo?: (pboId: string) => void;
  onCreateFaultInPbo?: (areaId: string, pboId: string, pboNumber: string) => void;
}) {
  const { pbos, areas, customers, faults } = useData();
  const { lang, t, tr } = useLanguage();
  const pbo = pbos.find((p) => p.id === pboId);
  const area = areas.find((a) => a.id === pbo?.areaId);

  const resolvers = useMemo(() => createRecordResolvers(areas, pbos), [areas, pbos]);

  const linkedCustomers = useMemo(
    () =>
      customers.filter((c) => {
        if (c.pboId === pboId) return true;
        return resolvers.resolveCustomerLinks(c).pbo?.id === pboId;
      }),
    [customers, resolvers, pboId]
  );

  const linkedFaults = useMemo(
    () =>
      faults
        .filter((f) => {
          if (f.pboId === pboId) return true;
          return resolvers.resolveFaultLinks(f).pbo?.id === pboId;
        })
        .sort((a, b) => b.date - a.date),
    [faults, resolvers, pboId]
  );

  const linkedLines = useMemo(
    () =>
      buildLinkedLinesFromRecords(
        linkedFaults,
        linkedCustomers,
        (f) => resolvers.resolveFaultLinks(f).pbo?.number || f.pboNumber || undefined,
        tr('صاحب خط', 'Abonné'),
        tr('سجل محفوظ', 'Fiche enregistrée')
      ),
    [linkedFaults, linkedCustomers, resolvers, tr]
  );

  if (!pbo) return null;

  const usedPorts = linkedLines.length;
  const capacityPct = pbo.capacity > 0 ? Math.min(100, Math.round((usedPorts / pbo.capacity) * 100)) : 0;

  return (
    <FormShell
      title={`PBO ${pbo.number}${area ? ` - ${area.code}` : ''}`}
      onClose={onClose}
      actions={
        <>
          {onCreateFaultInPbo && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onCreateFaultInPbo(pbo.areaId, pbo.id, pbo.number);
              }}
              className="btn-primary flex-1"
            >
              <Plus size={15} />
              {tr('عطل في العلبة', 'Nouveau sur ce PBO')}
            </button>
          )}
          <button type="button" onClick={onClose} className={onCreateFaultInPbo ? 'btn-ghost flex-1' : 'btn-ghost w-full'}>
            {t.common.back}
          </button>
        </>
      }
    >
      <div className="flex items-center gap-2 flex-wrap px-1">
        <span className="text-sm font-extrabold text-gray-100">PBO {pbo.number}</span>
        <EntitySourceBadge source={pbo.source} sourceSheetDate={pbo.sourceSheetDate} />
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <div className="card p-3.5 text-center">
          <Phone size={18} className="text-cyan-400 mx-auto mb-1.5" />
          <p className="text-xl font-extrabold text-gray-100 tabular-nums" dir="ltr">
            {usedPorts} / {pbo.capacity}
          </p>
          <p className="text-[11px] text-gray-400 mt-0.5">
            {tr(`المنافذ المستخدمة من أصل ${pbo.capacity}`, `Ports utilisés sur ${pbo.capacity}`)}
          </p>
        </div>
        {onOpenFaultsByPbo ? (
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenFaultsByPbo(pbo.id);
            }}
            className="card p-3.5 text-center hover:border-orange-500/40 active:scale-[0.98] transition-all"
          >
            <Wrench size={18} className="text-orange-400 mx-auto mb-1.5" />
            <p className="text-xl font-extrabold text-gray-100 tabular-nums">{linkedFaults.length}</p>
            <p className="text-[11px] text-orange-300 mt-0.5">{tr('عطل مسجل', 'Dérangements')}</p>
          </button>
        ) : (
          <div className="card p-3.5 text-center">
            <Wrench size={18} className="text-orange-400 mx-auto mb-1.5" />
            <p className="text-xl font-extrabold text-gray-100 tabular-nums">{linkedFaults.length}</p>
            <p className="text-[11px] text-gray-500 mt-0.5">{tr('عطل مسجل', 'Dérangements')}</p>
          </div>
        )}
      </div>

      <div className="card p-4">
        <p className="text-xs font-bold text-cyan-400 mb-2">{tr('تفاصيل العلبة', 'Détails du PBO')}</p>
        <div className="space-y-2 text-sm">
          <div className="flex items-center justify-between">
            <span className="text-gray-500">{t.common.area}</span>
            {area ? (
              <button
                type="button"
                onClick={() => onOpenArea(area.id)}
                className="inline-flex items-center gap-1 font-bold text-cyan-300 hover:text-cyan-200 transition-colors"
              >
                <MapPin size={13} />
                <span dir="ltr">{area.code}</span>
                <ChevronLeft size={14} className="ltr:rotate-180" />
              </button>
            ) : (
              <span className="font-bold text-gray-200">—</span>
            )}
          </div>
          <div className="flex justify-between">
            <span className="text-gray-500">{tr('رقم PBO', 'N° PBO')}</span>
            <span className="font-bold text-gray-200">{pbo.number}</span>
          </div>
          <div className="flex justify-between items-center gap-2">
            <span className="text-gray-500">{tr('المصدر', 'Source')}</span>
            <EntitySourceBadge source={pbo.source} sourceSheetDate={pbo.sourceSheetDate} />
          </div>
          <div className="pt-1 space-y-1">
            <div className="flex justify-between text-xs">
              <span className="text-gray-400">
                {tr('المنافذ المستخدمة', 'Ports utilisés')}
              </span>
              <span className="font-bold text-cyan-300 tabular-nums">
                {tr(`${usedPorts} من أصل ${pbo.capacity}`, `${usedPorts} / ${pbo.capacity}`)}
              </span>
            </div>
            <div className="h-2 rounded-full bg-navy-900 overflow-hidden border border-navy-600/60">
              <div
                className={`h-full rounded-full transition-all ${
                  usedPorts >= pbo.capacity
                    ? 'bg-red-400'
                    : capacityPct >= 75
                      ? 'bg-amber-400'
                      : 'bg-cyan-400'
                }`}
                style={{ width: `${capacityPct}%` }}
              />
            </div>
          </div>
        </div>
      </div>

      <div className="card p-4">
        <div className="flex items-center justify-between mb-2.5">
          <p className="text-xs font-bold text-orange-400">
            {tr('الأعطال في هذه العلبة', 'Dérangements dans ce PBO')} ({linkedFaults.length})
          </p>
          {linkedFaults.length > 0 && onOpenFaultsByPbo && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenFaultsByPbo(pbo.id);
              }}
              className="text-[11px] font-bold text-cyan-400 hover:text-cyan-300"
            >
              {tr('عرض الكل في الأعطال', 'Voir tout')}
            </button>
          )}
        </div>
        {linkedFaults.length === 0 ? (
          <p className="text-xs text-gray-500 py-2">
            {tr('لا توجد أعطال مسجلة على هذه العلبة.', 'Aucun dérangement sur ce PBO.')}
          </p>
        ) : (
          <div className="space-y-1.5">
            {linkedFaults.map((f) => {
              const activeTr = getActiveTransfer(f);
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => onOpenFault(f)}
                  className="w-full text-start bg-navy-900/60 border border-navy-600/50 hover:border-cyan-500/40 rounded-xl px-3 py-2.5 flex items-center justify-between gap-2 active:scale-[0.99] transition-all"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm text-gray-100 font-semibold truncate">{f.customerName}</span>
                      <span className="text-[10px] text-gray-500 shrink-0 tabular-nums">
                        {formatShortDateLocalized(f.date, lang)}
                      </span>
                    </div>
                    <p className="text-[11px] text-cyan-400 mt-0.5 truncate">
                      {[
                        f.actualFaultType || f.faultType,
                        typeof f.signalDbm === 'number' ? `${f.signalDbm} dBm` : '',
                        f.phone2,
                        activeTr ? `${tr('محوّل:', 'Transféré :')} ${activeTr.toTeam}` : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                  <FaultStatusBadge status={f.status} />
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="card p-4">
        <p className="text-xs font-bold text-cyan-400 mb-2.5">
          {tr('الخطوط المتصلة بهذه العلبة', 'Lignes connectées à ce PBO')} ({linkedLines.length})
        </p>
        {linkedLines.length === 0 ? (
          <p className="text-xs text-gray-500 py-2">
            {tr('لا توجد خطوط متصلة بهذه العلبة بعد.', 'Aucune ligne connectée à ce PBO.')}
          </p>
        ) : (
          <div className="space-y-1.5">
            {linkedLines.map((item) => (
              <div
                key={item.key}
                role="button"
                tabIndex={0}
                onClick={(e) => {
                  if ((e.target as HTMLElement).closest('a, button')) return;
                  onOpenLine({
                    landline: item.landline,
                    mobile: item.mobile,
                    ownerName: item.ownerName,
                    legacyCustomer: item.legacyCustomer,
                  });
                }}
                onKeyDown={(e) => {
                  if ((e.target as HTMLElement).closest('a, button')) return;
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onOpenLine({
                      landline: item.landline,
                      mobile: item.mobile,
                      ownerName: item.ownerName,
                      legacyCustomer: item.legacyCustomer,
                    });
                  }
                }}
                className="flex items-center justify-between gap-2 bg-navy-900/60 border border-navy-600/50 hover:border-cyan-500/40 rounded-xl px-3 py-2.5 cursor-pointer active:bg-navy-700/60 transition-colors"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm text-gray-100 font-bold truncate">{item.ownerName}</span>
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-orange-500/15 border border-orange-500/30 text-orange-300 tabular-nums shrink-0">
                      {item.faultCount === 1
                        ? tr('عطل واحد', '1 dérangement')
                        : tr(`${item.faultCount} أعطال`, `${item.faultCount} dérangements`)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5 flex-wrap text-[11px] tabular-nums">
                    {item.landline && (
                      <span dir="ltr" className="font-bold text-emerald-400">
                        {tr('ثابت:', 'Fixe:')} {item.landline}
                      </span>
                    )}
                    {item.mobile && (
                      <span dir="ltr" className="text-sky-300 font-semibold">
                        {tr('محمول:', 'Mobile:')} {item.mobile}
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {(item.landline || item.mobile) && (
                    <CallButton number={item.landline || item.mobile} label={item.ownerName} />
                  )}
                  <ChevronLeft size={15} className="text-gray-500 ltr:rotate-180" />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </FormShell>
  );
}

// ---------- Main management page ----------
export function AreasPage({
  initialAreaId,
  initialPboId,
  targetNonce,
  onOpenFaults,
  onOpenMap,
}: {
  initialAreaId?: string | null;
  initialPboId?: string | null;
  targetNonce?: number;
  onOpenFaults?: (filter: FaultsFilter) => void;
  onOpenMap?: (focusPboId?: string | null) => void;
}) {
  const { areas, pbos, faults, customers, mergeRules, ignoredSuggestions, loading, refresh } = useData();
  const { tr } = useLanguage();

  const statsResolvers = useMemo(() => createRecordResolvers(areas, pbos), [areas, pbos]);

  const { areaFaultCounts, areaLineCounts, pboUsedCounts } = useMemo(() => {
    const aFaults = new Map<string, number>();
    const aLines = new Map<string, Set<string>>();
    const pLines = new Map<string, Set<string>>();
    const addTo = (map: Map<string, Set<string>>, id: string, key: string) => {
      let s = map.get(id);
      if (!s) {
        s = new Set<string>();
        map.set(id, s);
      }
      s.add(key);
    };
    for (const f of faults) {
      const { area, pbo } = statsResolvers.resolveFaultLinks(f);
      const ll = normalizePhone(f.phone2);
      const mb = normalizePhone(f.phone);
      const lKey = ll ? `ll:${ll}` : mb ? `mb:${mb}` : `f:${f.id}`;
      if (area) {
        aFaults.set(area.id, (aFaults.get(area.id) ?? 0) + 1);
        addTo(aLines, area.id, lKey);
      }
      if (pbo) {
        addTo(pLines, pbo.id, lKey);
      }
    }
    for (const c of customers) {
      const { area, pbo } = statsResolvers.resolveCustomerLinks(c);
      const ll = normalizePhone(c.phone2);
      const mb = normalizePhone(c.phone);
      const lKey = ll ? `ll:${ll}` : mb ? `mb:${mb}` : `c:${c.id}`;
      if (area) addTo(aLines, area.id, lKey);
      if (pbo) addTo(pLines, pbo.id, lKey);
    }
    const lineCounts = new Map<string, number>();
    for (const [id, set] of aLines) lineCounts.set(id, set.size);
    const usedCounts = new Map<string, number>();
    for (const [id, set] of pLines) usedCounts.set(id, set.size);
    return { areaFaultCounts: aFaults, areaLineCounts: lineCounts, pboUsedCounts: usedCounts };
  }, [faults, customers, statsResolvers]);
  const [search, setSearch] = useState('');
  const [areaFormOpen, setAreaFormOpen] = useState(false);
  const [editingArea, setEditingArea] = useState<{ id: string; code: string } | null>(null);
  const [deletingArea, setDeletingArea] = useState<{ id: string; code: string; pboCount: number } | null>(null);
  const [openAreaId, setOpenAreaId] = useState<string | null>(null);
  const [detailAreaId, setDetailAreaId] = useState<string | null>(null);
  const [pboFormArea, setPboFormArea] = useState<{ id: string; code: string } | null>(null);
  const [editingPbo, setEditingPbo] = useState<{ id: string; number: string; capacity: number; areaId: string; areaCode: string } | null>(null);
  const [deletingPbo, setDeletingPbo] = useState<{ id: string; number: string; areaCode: string } | null>(null);
  const [detailPboId, setDetailPboId] = useState<string | null>(null);
  const [selectedLine, setSelectedLine] = useState<LineTarget | null>(null);
  const [selectedFault, setSelectedFault] = useState<Fault | null>(null);

  // Merge mode, warnings, and rules screen state
  const [areaMergeMode, setAreaMergeMode] = useState(false);
  const [selectedAreaIds, setSelectedAreaIds] = useState<Set<string>>(new Set());
  const [pboMergeAreaId, setPboMergeAreaId] = useState<string | null>(null);
  const [selectedPboIds, setSelectedPboIds] = useState<Set<string>>(new Set());
  const [mergeModal, setMergeModal] = useState<{
    kind: 'area' | 'pbo';
    ids: string[];
    initialTargetId?: string;
  } | null>(null);
  const [editingSuggestion, setEditingSuggestion] = useState<OrganizationSuggestionItem | null>(null);
  const [skippedSuggestionKeys, setSkippedSuggestionKeys] = useState<Set<string>>(() => new Set());
  const [ignoredScreenOpen, setIgnoredScreenOpen] = useState(false);
  const [mergeBusy, setMergeBusy] = useState(false);
  const [rulesScreenOpen, setRulesScreenOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyCount, setHistoryCount] = useState<number>(() => loadImportHistory().length);
  const [undoSnap, setUndoSnap] = useState<PboImportUndoSnapshot | null>(() => loadLastImportUndo());
  const [statusBanner, setStatusBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    const sync = () => {
      setUndoSnap(loadLastImportUndo());
      setHistoryCount(loadImportHistory().length);
    };
    window.addEventListener(PBO_IMPORT_UNDO_EVENT, sync);
    window.addEventListener(PBO_IMPORT_HISTORY_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(PBO_IMPORT_UNDO_EVENT, sync);
      window.removeEventListener(PBO_IMPORT_HISTORY_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  useEffect(() => {
    setSelectedLine(null);
    setSelectedFault(null);
    if (initialPboId) {
      setDetailAreaId(null);
      setDetailPboId(initialPboId);
    } else if (initialAreaId) {
      setOpenAreaId(initialAreaId);
      setDetailPboId(null);
      setDetailAreaId(initialAreaId);
    } else if (targetNonce) {
      setDetailAreaId(null);
      setDetailPboId(null);
    }
  }, [initialAreaId, initialPboId, targetNonce]);

  const areaById = useMemo(() => new Map(areas.map((a) => [a.id, a])), [areas]);
  const orgWarnings = useMemo(
    () =>
      detectOrganizationWarnings(
        areas,
        pbos,
        undefined,
        ignoredSuggestions,
        skippedSuggestionKeys
      ),
    [areas, pbos, ignoredSuggestions, skippedSuggestionKeys]
  );

  const crossAreaErrorText = tr(
    'لا يمكن دمج علب من أحياء مختلفة',
    'Impossible de fusionner des PBO de zones différentes'
  );

  const requestOpenPboMerge = (ids: string[], initialTargetId?: string) => {
    const selected = ids
      .map((id) => pbos.find((p) => p.id === id))
      .filter((p): p is NonNullable<typeof p> => Boolean(p));
    const distinctAreas = new Set(selected.map((p) => p.areaId));
    if (distinctAreas.size > 1) {
      setStatusBanner({ type: 'error', text: crossAreaErrorText });
      return;
    }
    setMergeModal({ kind: 'pbo', ids, initialTargetId });
  };

  const handleTogglePboSelection = (pboId: string) => {
    const targetPbo = pbos.find((p) => p.id === pboId);
    if (!targetPbo) return;
    setSelectedPboIds((prev) => {
      if (prev.has(pboId)) {
        const next = new Set(prev);
        next.delete(pboId);
        return next;
      }
      for (const existingId of prev) {
        const existingPbo = pbos.find((p) => p.id === existingId);
        if (existingPbo && existingPbo.areaId !== targetPbo.areaId) {
          setStatusBanner({ type: 'error', text: crossAreaErrorText });
          return prev;
        }
      }
      const next = new Set(prev);
      next.add(pboId);
      return next;
    });
  };

  const handleAcceptSuggestion = (item: OrganizationSuggestionItem) => {
    if (item.kind === 'similar_areas') {
      setMergeModal({ kind: 'area', ids: item.areas.map((a) => a.id) });
    } else {
      requestOpenPboMerge(item.pbos.map((p) => p.id));
    }
  };

  const handleSkipSuggestion = (key: string) => {
    setSkippedSuggestionKeys((prev) => {
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  };

  const handleIgnoreSuggestion = (item: OrganizationSuggestionItem) => {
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
    const next = [...ignoredSuggestions.filter((ig) => ig.key !== record.key), record];
    saveIgnoredSuggestions(next);
    setStatusBanner({
      type: 'success',
      text: tr(
        'تم تجاهل الاقتراح نهائياً. يمكنك استعادته من «الاقتراحات المتجاهلة».',
        'Suggestion ignorée définitivement. Restaurable depuis « Suggestions ignorées ».'
      ),
    });
  };

  const handleRestoreIgnoredSuggestion = (key: string) => {
    const next = ignoredSuggestions.filter((ig) => ig.key !== key);
    saveIgnoredSuggestions(next);
  };

  const mergeModalItems = useMemo(() => {
    if (!mergeModal) return [];
    if (mergeModal.kind === 'area') {
      return mergeModal.ids
        .map((id) => areaById.get(id))
        .filter((a): a is NonNullable<typeof a> => Boolean(a))
        .map((a) => ({
          id: a.id,
          label: a.code,
          subtitle: tr(
            `${pbos.filter((p) => p.areaId === a.id).length} علبة PBO`,
            `${pbos.filter((p) => p.areaId === a.id).length} PBO`
          ),
        }));
    }
    return mergeModal.ids
      .map((id) => pbos.find((p) => p.id === id))
      .filter((p): p is NonNullable<typeof p> => Boolean(p))
      .map((p) => ({
        id: p.id,
        label: `PBO ${p.number}`,
        subtitle: areaById.get(p.areaId)?.code,
      }));
  }, [mergeModal, areaById, pbos, tr]);

  const handleConfirmMerge = async (
    targetId: string,
    pboDecisions?: Record<string, AreaMergePboDecision>
  ) => {
    if (!mergeModal) return;
    setMergeBusy(true);
    setStatusBanner(null);
    try {
      if (mergeModal.kind === 'area') {
        const res = await mergeAreasManual(mergeModal.ids, targetId, pboDecisions);
        const targetArea = areaById.get(targetId);
        setStatusBanner({
          type: 'success',
          text: tr(
            `تم دمج ${res.mergedCount} حي في «${targetArea?.code ?? ''}» وحفظ قاعدة الدمج (${res.movedPbosCount} PBO، ${res.updatedFaultsCount} عطل).`,
            `${res.mergedCount} zone(s) fusionnée(s) vers « ${targetArea?.code ?? ''} » (${res.movedPbosCount} PBO, ${res.updatedFaultsCount} dérangements).`
          ),
        });
        setAreaMergeMode(false);
        setSelectedAreaIds(new Set());
      } else {
        const res = await mergePbosManual(mergeModal.ids, targetId);
        const targetPbo = pbos.find((p) => p.id === targetId);
        setStatusBanner({
          type: 'success',
          text: tr(
            `تم دمج ${res.mergedCount} علبة في PBO ${targetPbo?.number ?? ''} وحفظ قاعدة الدمج (${res.updatedFaultsCount} عطل).`,
            `${res.mergedCount} PBO fusionné(s) vers PBO ${targetPbo?.number ?? ''} (${res.updatedFaultsCount} dérangements).`
          ),
        });
        setPboMergeAreaId(null);
        setSelectedPboIds(new Set());
      }
      setMergeModal(null);
      await refresh();
    } catch (err) {
      const msg =
        err instanceof Error && err.message === 'cross-area-pbo-merge'
          ? crossAreaErrorText
          : tr('تعذر إتمام عملية الدمج.', 'Impossible de terminer la fusion.');
      setStatusBanner({
        type: 'error',
        text: msg,
      });
    } finally {
      setMergeBusy(false);
    }
  };

  const handleDeleteRule = async (ruleId: string) => {
    setStatusBanner(null);
    try {
      const targetRule = mergeRules.find((r) => r.id === ruleId);
      if (targetRule?.mode === 'suggest') {
        deleteSuggestRuleOnly(ruleId);
        await refresh();
        setStatusBanner({
          type: 'success',
          text: tr('تم حذف قاعدة التسمية.', 'Règle de nommage supprimée.'),
        });
        return;
      }
      const res = await deleteMergeRuleAndRestore(ruleId);
      await refresh();
      if (res.restored) {
        setStatusBanner({
          type: 'success',
          text: tr(
            `تم حذف قاعدة الدمج واستعادة الاسم الأصلي (${res.restoredPbosCount} PBO، ${res.restoredFaultsCount} عطل، ${res.restoredCustomersCount} عميل).`,
            `Règle supprimée et origine restaurée (${res.restoredPbosCount} PBO, ${res.restoredFaultsCount} dérangements).`
          ),
        });
      }
    } catch {
      setStatusBanner({
        type: 'error',
        text: tr('تعذر حذف قاعدة الدمج.', 'Impossible de supprimer la règle.'),
      });
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return areas;
    return areas.filter((a) => a.code.toLowerCase().includes(q));
  }, [areas, search]);

  if (ignoredScreenOpen) {
    return (
      <IgnoredSuggestionsScreen
        items={ignoredSuggestions}
        onRestore={handleRestoreIgnoredSuggestion}
        onClose={() => setIgnoredScreenOpen(false)}
      />
    );
  }

  if (rulesScreenOpen) {
    return (
      <MergeRulesScreen
        rules={mergeRules}
        areas={areas}
        pbos={pbos}
        onDeleteRule={handleDeleteRule}
        onRulesChanged={refresh}
        onClose={() => setRulesScreenOpen(false)}
      />
    );
  }

  if (areaFormOpen) {
    return (
      <AreaFormPage
        initial={editingArea}
        onClose={() => {
          setAreaFormOpen(false);
          setEditingArea(null);
        }}
        onSaved={async () => {
          setAreaFormOpen(false);
          setEditingArea(null);
          await refresh();
        }}
      />
    );
  }

  if (pboFormArea) {
    return (
      <PboFormPage
        areaId={pboFormArea.id}
        areaCode={pboFormArea.code}
        initial={editingPbo ? { id: editingPbo.id, number: editingPbo.number, capacity: editingPbo.capacity } : null}
        onClose={() => {
          setPboFormArea(null);
          setEditingPbo(null);
        }}
        onSaved={async () => {
          setPboFormArea(null);
          setEditingPbo(null);
          await refresh();
        }}
      />
    );
  }

  return (
    <>
      <div className="animate-fade-up">
        <PageHeader
          title={tr('الأحياء وعلب PBO', 'Zones & Boîtiers PBO')}
          subtitle={tr(`${areas.length} حي - ${pbos.length} علبة PBO`, `${areas.length} zones · ${pbos.length} PBO`)}
          icon={Network}
          action={
            <div className="flex items-center gap-1.5">
              {onOpenMap && (
                <button
                  type="button"
                  onClick={() => onOpenMap(null)}
                  className="btn-ghost !px-3 !min-h-[40px] border border-cyan-500/35 text-cyan-300 hover:bg-cyan-500/10"
                >
                  <MapIcon size={16} />
                  <span className="text-xs font-bold">{tr('الخريطة', 'Carte')}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setEditingArea(null);
                  setAreaFormOpen(true);
                }}
                className="btn-primary !px-3.5"
              >
                <Plus size={17} />
                <span className="text-xs">{tr('حي', 'Zone')}</span>
              </button>
            </div>
          }
        />

        <div className="relative mb-3">
          <Search size={16} className="absolute start-3.5 top-1/2 -translate-y-1/2 text-gray-500" />
          <input
            className="input !ps-10 !pe-10"
            placeholder={tr('بحث باختصار الحي...', 'Rechercher par code zone...')}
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

        {/* Merge & Rules Toolbar */}
        <div className="space-y-2 mb-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={areas.length < 2 && !areaMergeMode}
              onClick={() => {
                setAreaMergeMode((v) => !v);
                setSelectedAreaIds(new Set());
              }}
              className={`flex-1 py-2 px-3 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-45 ${
                areaMergeMode
                  ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                  : 'bg-navy-800/80 border-navy-600/70 text-gray-200 hover:border-cyan-500/40'
              }`}
            >
              <GitMerge size={14} />
              <span>{areaMergeMode ? tr('إلغاء وضع الدمج', 'Annuler fusion') : tr('دمج أحياء', 'Fusionner zones')}</span>
            </button>

            <button
              type="button"
              onClick={() => setRulesScreenOpen(true)}
              className="flex-1 py-2 px-3 rounded-xl border border-navy-600/70 bg-navy-800/80 hover:border-cyan-500/40 text-xs font-bold text-gray-200 inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              <SlidersHorizontal size={14} className="text-cyan-400" />
              <span>{tr('قواعد الدمج', 'Règles de fusion')}</span>
              {mergeRules.length > 0 && (
                <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-cyan-500/20 text-cyan-300 tabular-nums">
                  {mergeRules.length}
                </span>
              )}
            </button>
          </div>

          <div className="flex items-center justify-between gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => setIgnoredScreenOpen(true)}
              className="text-[11px] font-bold text-gray-300 hover:text-cyan-300 inline-flex items-center gap-1.5 px-1"
            >
              <EyeOff size={13} className="text-rose-300" />
              <span>
                {tr('الاقتراحات المتجاهلة', 'Suggestions ignorées')}
                {ignoredSuggestions.length > 0 ? ` (${ignoredSuggestions.length})` : ''}
              </span>
            </button>

            <div className="flex items-center gap-1.5 flex-wrap">
              {undoSnap && (
                <button
                  type="button"
                  onClick={async () => {
                    const res = await undoLastPboImport();
                    await refresh();
                    if (res) {
                      setStatusBanner({
                        type: 'success',
                        text: tr(
                          `تم التراجع عن آخر استيراد (استعادة ${res.restoredPbos} صندوق، حذف ${res.removedPbos} جديد${res.removedAreas > 0 ? ` و${res.removedAreas} حي فارغ` : ''}).`,
                          `Dernier import annulé (${res.restoredPbos} restaurés, ${res.removedPbos} supprimés).`
                        ),
                      });
                    }
                  }}
                  className="text-[11px] font-bold px-2.5 py-1.5 rounded-xl border border-amber-400/40 bg-amber-500/10 text-amber-200 inline-flex items-center gap-1"
                >
                  <Undo2 size={13} />
                  <span>{tr('تراجع عن آخر استيراد', 'Annuler import')}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setHistoryOpen(true)}
                className="text-[11px] font-bold px-2.5 py-1.5 rounded-xl border border-cyan-400/40 bg-cyan-500/10 text-cyan-200 hover:bg-cyan-500/15 inline-flex items-center gap-1"
              >
                <History size={13} />
                <span>
                  {tr('سجل الاستيراد', 'Historique')}
                  {historyCount > 0 ? ` (${historyCount})` : ''}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setImportOpen(true)}
                className="text-[11px] font-bold px-2.5 py-1.5 rounded-xl border border-emerald-400/40 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/15 inline-flex items-center gap-1"
              >
                <Upload size={13} />
                <span>{tr('استيراد من ملف', 'Importer un fichier')}</span>
              </button>
            </div>
          </div>
        </div>

        {statusBanner && (
          <div
            className={`card p-3 mb-3 flex items-start gap-2 ${
              statusBanner.type === 'success'
                ? 'border-emerald-500/40 bg-emerald-500/[0.06]'
                : 'border-red-500/40 bg-red-500/[0.06]'
            }`}
          >
            {statusBanner.type === 'success' ? (
              <CheckCircle2 size={16} className="text-emerald-400 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle size={16} className="text-red-400 shrink-0 mt-0.5" />
            )}
            <p className="text-xs text-gray-100 leading-relaxed flex-1">{statusBanner.text}</p>
            <button
              type="button"
              onClick={() => setStatusBanner(null)}
              className="text-gray-400 hover:text-gray-200"
              aria-label={tr('إغلاق', 'Fermer')}
            >
              <X size={14} />
            </button>
          </div>
        )}

        <OrganizationWarningsCard
          warnings={orgWarnings}
          onAcceptSuggestion={handleAcceptSuggestion}
          onEditSuggestion={(item) => setEditingSuggestion(item)}
          onSkipSuggestion={handleSkipSuggestion}
          onIgnoreSuggestion={handleIgnoreSuggestion}
          ignoredCount={ignoredSuggestions.length}
          onOpenIgnored={() => setIgnoredScreenOpen(true)}
        />

        {loading ? (
          <LoadingState />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={<Network size={26} />}
            title={search ? tr('لا توجد نتائج', 'Aucun résultat') : tr('لا توجد أحياء مسجلة', 'Aucune zone enregistrée')}
            subtitle={search ? tr('جرّب اختصاراً آخر', 'Essayez un autre code') : tr('اضغط زر "حي" لإضافة أول حي', 'Appuyez sur « Zone » pour ajouter')}
          />
        ) : (
          <div className="space-y-2.5">
            {filtered.map((area) => {
              const areaPbos = pbos.filter((p) => p.areaId === area.id);
              const isOpen = openAreaId === area.id;
              const isAreaSelected = selectedAreaIds.has(area.id);
              const isAreaPboMerge = pboMergeAreaId === area.id;
              return (
                <div
                  key={area.id}
                  className={`card overflow-hidden animate-fade-up ${
                    areaMergeMode && isAreaSelected ? 'border-cyan-400/60 bg-cyan-500/[0.04]' : ''
                  }`}
                >
                  <div className="flex items-center gap-2 p-3">
                    <button
                      type="button"
                      onClick={() => {
                        if (areaMergeMode) {
                          setSelectedAreaIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(area.id)) next.delete(area.id);
                            else next.add(area.id);
                            return next;
                          });
                        } else {
                          setDetailAreaId(area.id);
                        }
                      }}
                      className="flex items-center gap-3 flex-1 min-w-0 text-start hover:opacity-90 active:scale-[0.99] transition-all"
                    >
                      {areaMergeMode && (
                        <span
                          className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                            isAreaSelected
                              ? 'bg-cyan-500 border-cyan-400 navio-on-accent'
                              : 'bg-navy-900 border-navy-500 text-transparent'
                          }`}
                        >
                          <Check size={13} strokeWidth={3} />
                        </span>
                      )}
                      <div className="w-10 h-10 rounded-xl bg-cyan-500/15 text-cyan-400 flex items-center justify-center shrink-0">
                        <Network size={19} />
                      </div>
                      <div className="flex-1 min-w-0 space-y-0.5">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <p className="text-sm font-extrabold text-gray-100 rtl:text-right ltr:text-left" dir="ltr">
                            {area.code}
                          </p>
                          <EntitySourceBadge source={area.source} sourceSheetDate={area.sourceSheetDate} />
                        </div>
                        <p className="text-[11px] text-gray-500 tabular-nums">
                          {areaPbos.length} {tr('علبة PBO', 'PBO')} · {areaLineCounts.get(area.id) ?? 0} {tr('خط', 'lignes')} · {areaFaultCounts.get(area.id) ?? 0} {tr('عطل', 'dérangements')}
                        </p>
                      </div>
                    </button>
                    {!areaMergeMode && (
                      <>
                        <button
                          type="button"
                          onClick={() => setOpenAreaId(isOpen ? null : area.id)}
                          className="p-2 rounded-lg bg-navy-700/50 text-gray-400 hover:text-cyan-300 hover:bg-navy-600 transition-colors shrink-0"
                          aria-label={isOpen ? tr('طي قائمة PBO', 'Masquer les PBO') : tr('عرض علب PBO', 'Afficher les PBO')}
                        >
                          <ChevronLeft
                            size={17}
                            className={`transition-transform ${isOpen ? '-rotate-90' : 'ltr:rotate-180'}`}
                          />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingArea({ id: area.id, code: area.code });
                            setAreaFormOpen(true);
                          }}
                          className="p-2 rounded-lg bg-navy-700/70 text-cyan-400 hover:bg-navy-600 transition-colors shrink-0"
                          aria-label={tr('تعديل الحي', 'Modifier la zone')}
                        >
                          <Pencil size={15} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeletingArea({ id: area.id, code: area.code, pboCount: areaPbos.length })}
                          className="p-2 rounded-lg bg-navy-700/70 text-red-400 hover:bg-navy-600 transition-colors shrink-0"
                          aria-label={tr('حذف الحي', 'Supprimer la zone')}
                        >
                          <Trash2 size={15} />
                        </button>
                      </>
                    )}
                  </div>

                  {isOpen && !areaMergeMode && (
                    <div className="px-3 pb-3 border-t border-navy-600/50 pt-2.5">
                      <div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
                        <p className="text-[11px] font-bold text-gray-400">
                          {tr('علب التوزيع التابعة للحي', 'Boîtiers PBO de la zone')}
                        </p>
                        <div className="flex items-center gap-2">
                          {areaPbos.length >= 2 && (
                            <button
                              type="button"
                              onClick={() => {
                                setPboMergeAreaId(isAreaPboMerge ? null : area.id);
                                setSelectedPboIds(new Set());
                              }}
                              className={`text-[11px] font-bold px-2 py-0.5 rounded-lg border inline-flex items-center gap-1 transition-colors ${
                                isAreaPboMerge
                                  ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                                  : 'bg-navy-900 border-navy-600/60 text-gray-300 hover:border-cyan-500/40'
                              }`}
                            >
                              <GitMerge size={11} />
                              {isAreaPboMerge ? tr('إلغاء', 'Annuler') : tr('دمج علب', 'Fusionner')}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setPboFormArea({ id: area.id, code: area.code });
                              setEditingPbo(null);
                            }}
                            className="text-[11px] font-bold text-cyan-400 inline-flex items-center gap-1"
                          >
                            <Plus size={13} />
                            {tr('إضافة PBO', 'Ajouter PBO')}
                          </button>
                        </div>
                      </div>
                      {areaPbos.length === 0 ? (
                        <p className="text-xs text-gray-500 py-2 text-center">
                          {tr('لا توجد علب PBO في هذا الحي بعد', 'Aucun PBO dans cette zone')}
                        </p>
                      ) : (
                        <div className="space-y-1.5">
                          {areaPbos.map((p) => {
                            const isPboSelected = selectedPboIds.has(p.id);
                            return (
                              <div
                                key={p.id}
                                className={`flex items-center gap-2 rounded-xl px-3 py-2 border ${
                                  isAreaPboMerge && isPboSelected
                                    ? 'bg-cyan-500/15 border-cyan-400/60'
                                    : 'bg-navy-900/60 border-navy-600/50'
                                }`}
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (isAreaPboMerge) {
                                      handleTogglePboSelection(p.id);
                                    } else {
                                      setDetailPboId(p.id);
                                    }
                                  }}
                                  className="flex items-center gap-2.5 flex-1 min-w-0 text-start"
                                >
                                  {isAreaPboMerge && (
                                    <span
                                      className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                                        isPboSelected
                                          ? 'bg-cyan-500 border-cyan-400 navio-on-accent'
                                          : 'bg-navy-800 border-navy-500 text-transparent'
                                      }`}
                                    >
                                      <Check size={12} strokeWidth={3} />
                                    </span>
                                  )}
                                  <Box size={16} className="text-purple-400 shrink-0" />
                                  <div className="min-w-0 space-y-0.5">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <p className="text-sm font-bold text-gray-200">PBO {p.number}</p>
                                      <EntitySourceBadge source={p.source} sourceSheetDate={p.sourceSheetDate} />
                                    </div>
                                    <p className="text-[10px] text-gray-500 tabular-nums">
                                      {tr(
                                        `${pboUsedCounts.get(p.id) ?? 0} من أصل ${p.capacity} منفذ`,
                                        `${pboUsedCounts.get(p.id) ?? 0} / ${p.capacity} ports`
                                      )}
                                    </p>
                                  </div>
                                </button>
                                {!isAreaPboMerge && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingPbo({
                                          id: p.id,
                                          number: p.number,
                                          capacity: p.capacity,
                                          areaId: area.id,
                                          areaCode: area.code,
                                        });
                                        setPboFormArea({ id: area.id, code: area.code });
                                      }}
                                      className="p-1.5 text-cyan-400 hover:bg-navy-700 rounded-lg transition-colors shrink-0"
                                      aria-label={tr('تعديل PBO', 'Modifier PBO')}
                                    >
                                      <Pencil size={13} />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setDeletingPbo({ id: p.id, number: p.number, areaCode: area.code })}
                                      className="p-1.5 text-red-400 hover:bg-navy-700 rounded-lg transition-colors shrink-0"
                                      aria-label={tr('حذف PBO', 'Supprimer PBO')}
                                    >
                                      <Trash2 size={13} />
                                    </button>
                                  </>
                                )}
                              </div>
                            );
                          })}
                          {isAreaPboMerge && (
                            <button
                              type="button"
                              disabled={selectedPboIds.size < 2}
                              onClick={() => requestOpenPboMerge([...selectedPboIds])}
                              className="w-full btn-primary py-2 mt-1.5 disabled:opacity-40"
                            >
                              <GitMerge size={14} />
                              <span>
                                {tr(
                                  `دمج العلب المحددة (${selectedPboIds.size})`,
                                  `Fusionner les PBO (${selectedPboIds.size})`
                                )}
                              </span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            {areaMergeMode && (
              <div className="sticky bottom-24 z-10 card p-3 border-cyan-500/40 bg-navy-850/95 backdrop-blur-md shadow-2xl">
                <button
                  type="button"
                  disabled={selectedAreaIds.size < 2}
                  onClick={() => setMergeModal({ kind: 'area', ids: [...selectedAreaIds] })}
                  className="w-full btn-primary py-3 disabled:opacity-45"
                >
                  <GitMerge size={16} />
                  <span>
                    {tr(
                      `دمج الأحياء المحددة (${selectedAreaIds.size})`,
                      `Fusionner les zones (${selectedAreaIds.size})`
                    )}
                  </span>
                </button>
              </div>
            )}
          </div>
        )}

        <ConfirmDialog
          open={!!deletingArea}
          title={tr('حذف الحي', 'Supprimer la zone')}
          hideConfirm={Boolean(deletingArea && deletingArea.pboCount > 0)}
          message={
            deletingArea && deletingArea.pboCount > 0
              ? tr(
                  `الحي "${deletingArea.code}" يحتوي على ${deletingArea.pboCount} علبة PBO. يجب حذف أو نقل علب PBO أولاً قبل حذف الحي.`,
                  `La zone « ${deletingArea.code} » contient ${deletingArea.pboCount} PBO. Supprimez ou déplacez les PBO d'abord.`
                )
              : tr(
                  `هل أنت متأكد من حذف الحي "${deletingArea?.code}"؟`,
                  `Voulez-vous supprimer la zone « ${deletingArea?.code} » ?`
                )
          }
          onConfirm={async () => {
            if (deletingArea) await deleteArea(deletingArea.id);
            setDeletingArea(null);
            await refresh();
          }}
          onCancel={() => setDeletingArea(null)}
        />

        <ConfirmDialog
          open={!!deletingPbo}
          title={tr('حذف علبة PBO', 'Supprimer le PBO')}
          message={tr(
            `سيتم حذف العلبة PBO ${deletingPbo?.number} من الحي ${deletingPbo?.areaCode}. سجلات الأعطال المسجلة لن تُحذف وستبقى بتاريخها.`,
            `Le PBO ${deletingPbo?.number} de la zone ${deletingPbo?.areaCode} sera supprimé. Les dérangements enregistrés seront conservés.`
          )}
          onConfirm={async () => {
            if (deletingPbo) await deletePbo(deletingPbo.id);
            setDeletingPbo(null);
            await refresh();
          }}
          onCancel={() => setDeletingPbo(null)}
        />
      </div>

      {detailAreaId && (
        <AreaDetailPage
          areaId={detailAreaId}
          onClose={() => setDetailAreaId(null)}
          onEditArea={(a) => {
            setEditingArea(a);
            setAreaFormOpen(true);
          }}
          onAddPbo={(a) => {
            setPboFormArea(a);
            setEditingPbo(null);
          }}
          onOpenPbo={(pboId) => setDetailPboId(pboId)}
          onOpenLine={(target) => {
            setSelectedFault(null);
            setSelectedLine(target);
          }}
          onOpenFault={(f) => {
            setSelectedLine(null);
            setSelectedFault(f);
          }}
          onOpenFaultsByArea={onOpenFaults ? (id) => onOpenFaults({ areaId: id }) : undefined}
          onCreateFaultInArea={onOpenFaults ? (id) => onOpenFaults({ openCreate: true, prefill: { areaId: id } }) : undefined}
          onRequestMergePbos={(ids) => requestOpenPboMerge(ids)}
        />
      )}

      {detailPboId && (
        <PboDetailPage
          pboId={detailPboId}
          onClose={() => setDetailPboId(null)}
          onOpenArea={(areaId) => {
            setDetailPboId(null);
            setDetailAreaId(areaId);
          }}
          onOpenLine={(target) => {
            setSelectedFault(null);
            setSelectedLine(target);
          }}
          onOpenFault={(f) => {
            setSelectedLine(null);
            setSelectedFault(f);
          }}
          onOpenFaultsByPbo={onOpenFaults ? (id) => onOpenFaults({ pboId: id }) : undefined}
          onCreateFaultInPbo={
            onOpenFaults
              ? (areaId, pboId, pboNumber) => onOpenFaults({ openCreate: true, prefill: { areaId, pboId, pboNumber } })
              : undefined
          }
        />
      )}

      {selectedLine && (
        <LineHistoryView
          target={selectedLine}
          onClose={() => setSelectedLine(null)}
          onOpenArea={(areaId) => {
            setSelectedLine(null);
            setDetailPboId(null);
            setDetailAreaId(areaId);
          }}
          onOpenPbo={(pboId) => {
            setSelectedLine(null);
            setDetailPboId(pboId);
          }}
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

      {selectedFault && (
        <FaultDetailView
          fault={selectedFault}
          onClose={() => setSelectedFault(null)}
          onOpenArea={(areaId) => {
            setSelectedFault(null);
            setDetailPboId(null);
            setDetailAreaId(areaId);
          }}
          onOpenPbo={(pboId) => {
            setSelectedFault(null);
            setDetailPboId(pboId);
          }}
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

      <EditSuggestionModal
        key={editingSuggestion?.key ?? 'no-suggestion'}
        open={Boolean(editingSuggestion)}
        suggestion={editingSuggestion}
        areas={areas}
        pbos={pbos}
        onProceed={({ kind, ids, targetId }) => {
          setEditingSuggestion(null);
          if (kind === 'area') {
            setMergeModal({ kind: 'area', ids, initialTargetId: targetId });
          } else {
            requestOpenPboMerge(ids, targetId);
          }
        }}
        onClose={() => setEditingSuggestion(null)}
      />

      <MergeEntitiesModal
        key={
          mergeModal
            ? `${mergeModal.kind}-${mergeModal.ids.join('-')}-${mergeModal.initialTargetId ?? ''}`
            : 'no-merge'
        }
        open={Boolean(mergeModal && mergeModalItems.length >= 2)}
        kind={mergeModal?.kind ?? 'area'}
        items={mergeModalItems}
        initialTargetId={mergeModal?.initialTargetId}
        areaById={areaById}
        allAreas={areas}
        allPbos={pbos}
        busy={mergeBusy}
        onConfirm={handleConfirmMerge}
        onClose={() => setMergeModal(null)}
      />

      <PboImportModal
        open={importOpen}
        areas={areas}
        pbos={pbos}
        onClose={() => setImportOpen(false)}
        onImported={async (res) => {
          await refresh();
          setUndoSnap(loadLastImportUndo());
          setStatusBanner({
            type: 'success',
            text: tr(
              `تم الاستيراد: ${res.created} جديد، ${res.linked} رُبط بموقع، ${res.replaced} استُبدل${res.createdAreas > 0 ? ` (${res.createdAreas} حي جديد)` : ''}.`,
              `Import réussi : ${res.created} nouveaux, ${res.linked} liés, ${res.replaced} remplacés.`
            ),
          });
        }}
        onUndone={async (msg) => {
          await refresh();
          setUndoSnap(loadLastImportUndo());
          setStatusBanner({ type: 'success', text: msg });
        }}
      />

      <ImportHistoryScreen
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        onDataChanged={refresh}
      />
    </>
  );
}
