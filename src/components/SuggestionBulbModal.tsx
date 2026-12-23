import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Check,
  Edit3,
  EyeOff,
  GitMerge,
  Lightbulb,
  PlusSquare,
  Sparkles,
  Undo2,
  Wrench,
  X,
} from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { getLocationStatusDisplay, hasPboLocation } from '../lib/pboLocation';
import {
  buildDefaultMergeSelection,
  formatSuggestionReasonLabel,
  ignorePboSuggestion,
  rememberNamingRule,
  type FieldSourceChoice,
  type MergeFieldSelection,
  type PboSimilaritySuggestion,
} from '../lib/pboSuggestions';
import type { MergeRuleDecision, PboLocationStatus } from '../lib/types';

export interface ResolvedMergePayload {
  areaCode: string;
  areaId?: string;
  pboNumber: string;
  lat?: number;
  lng?: number;
  capacity: number;
  locationStatus?: PboLocationStatus;
  locationNote: string;
  rememberRule: boolean;
}

export interface SuggestionEditPayload {
  areaCode: string;
  pboNumber: string;
  capacity?: number;
  locationStatus?: PboLocationStatus;
  locationNote?: string;
  rememberRule: boolean;
}

export type SuggestionActionMode = 'none' | 'merge' | 'edit' | 'new_box';

export function SuggestionBulbButton({
  count,
  onClick,
  size = 'sm',
  title,
}: {
  count: number;
  onClick: () => void;
  size?: 'xs' | 'sm' | 'md';
  title?: string;
}) {
  const { tr } = useLanguage();
  const active = count > 0;
  const dims =
    size === 'xs'
      ? 'h-7 px-2 text-[10px] rounded-lg gap-1'
      : size === 'md'
        ? 'h-9 px-3 text-xs rounded-xl gap-1.5'
        : 'h-8 px-2.5 text-[11px] rounded-xl gap-1';
  const iconSize = size === 'xs' ? 13 : size === 'md' ? 16 : 14;

  return (
    <button
      type="button"
      onClick={onClick}
      title={
        title ??
        (active
          ? tr(`توجد ${count} اقتراحات تشابه`, `${count} suggestion(s)`)
          : tr('لا توجد اقتراحات تشابه', 'Aucune suggestion'))
      }
      aria-label={
        active
          ? tr(`اقتراحات التشابه (${count})`, `Suggestions (${count})`)
          : tr('لا توجد اقتراحات تشابه', 'Aucune suggestion')
      }
      className={`inline-flex items-center justify-center border font-extrabold transition-all shrink-0 ${dims} ${
        active
          ? 'bg-[#39FF14]/15 border-[#39FF14]/70 text-[#39FF14] shadow-[0_0_12px_rgba(57,255,20,0.3)] hover:bg-[#39FF14]/25'
          : 'bg-navy-800/80 border-navy-600/70 text-gray-500 hover:text-gray-300'
      }`}
    >
      <Lightbulb size={iconSize} className={active ? 'drop-shadow-[0_0_4px_rgba(57,255,20,0.85)]' : ''} />
      <span className="tabular-nums">{count}</span>
    </button>
  );
}

function resolveFieldValue(
  choice: FieldSourceChoice,
  existingVal: string,
  incomingVal: string,
  customVal: string
): string {
  if (choice === 'existing') return existingVal;
  if (choice === 'incoming') return incomingVal;
  return customVal;
}

export function SuggestionsPanelModal({
  open,
  title,
  suggestions,
  onClose,
  onApplyMerge,
  onApplyEdit,
  onApplyNewBox,
  onManualEdit,
  onIgnored,
  onApplySimilarBatch,
  lastBatchUndoLabel,
  onUndoLastBatch,
}: {
  open: boolean;
  title?: string;
  suggestions: PboSimilaritySuggestion[];
  onClose: () => void;
  onApplyMerge: (
    suggestion: PboSimilaritySuggestion,
    payload: ResolvedMergePayload
  ) => Promise<void> | void;
  onApplyEdit: (
    suggestion: PboSimilaritySuggestion,
    payload: SuggestionEditPayload
  ) => Promise<void> | void;
  onApplyNewBox: (
    suggestion: PboSimilaritySuggestion,
    rememberRule: boolean
  ) => Promise<void> | void;
  onManualEdit: (suggestion: PboSimilaritySuggestion) => void;
  onIgnored?: (suggestion: PboSimilaritySuggestion) => void;
  onApplySimilarBatch?: (
    action: MergeRuleDecision,
    primary: PboSimilaritySuggestion,
    matched: PboSimilaritySuggestion[],
    rememberRule: boolean
  ) => Promise<void> | void;
  lastBatchUndoLabel?: string | null;
  onUndoLastBatch?: () => Promise<void> | void;
}) {
  const { lang, tr } = useLanguage();
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [mode, setMode] = useState<SuggestionActionMode>('none');
  const [mergeSel, setMergeSel] = useState<MergeFieldSelection | null>(null);
  const [editDraft, setEditDraft] = useState<{
    areaCode: string;
    pboNumber: string;
    capacity: string;
    locationStatus: string;
    locationNote: string;
  } | null>(null);
  const [rememberRule, setRememberRule] = useState(true);
  const [busy, setBusy] = useState(false);

  // Batch preview state for "طبّق على المتشابهات المماثلة"
  const [batchPreview, setBatchPreview] = useState<{
    action: MergeRuleDecision;
    primary: PboSimilaritySuggestion;
    candidates: PboSimilaritySuggestion[];
    checkedKeys: Set<string>;
  } | null>(null);

  const groupedPatternCounts = useMemo(() => {
    const map = new Map<string, PboSimilaritySuggestion[]>();
    for (const s of suggestions) {
      const list = map.get(s.patternKey) ?? [];
      list.push(s);
      map.set(s.patternKey, list);
    }
    return map;
  }, [suggestions]);

  if (!open) return null;

  const openCardAction = (s: PboSimilaritySuggestion, nextMode: SuggestionActionMode) => {
    setActiveKey(s.key);
    setMode(nextMode);
    setRememberRule(true);
    setBatchPreview(null);
    if (nextMode === 'merge') {
      setMergeSel(buildDefaultMergeSelection(s));
    } else if (nextMode === 'edit') {
      setEditDraft({
        areaCode: s.targetArea.code,
        pboNumber: s.candidate.pboNumber || s.targetPbo?.number || '',
        capacity: String(s.candidate.capacity ?? s.targetPbo?.capacity ?? 8),
        locationStatus: s.candidate.locationStatus ?? s.targetPbo?.locationStatus ?? '',
        locationNote: s.candidate.locationNote ?? s.targetPbo?.locationNote ?? '',
      });
    }
  };

  const resetActive = () => {
    setActiveKey(null);
    setMode('none');
    setMergeSel(null);
    setEditDraft(null);
  };

  const saveRuleIfChecked = (s: PboSimilaritySuggestion, decision: MergeRuleDecision, targetName?: string) => {
    if (!rememberRule) return;
    const isAreaOnly = s.kind === 'similar_areas' || s.reasons.includes('similar_area');
    if (isAreaOnly && s.candidate.areaCode.trim()) {
      rememberNamingRule({
        kind: 'area',
        oldName: s.candidate.areaCode.trim(),
        targetId: s.targetArea.id,
        targetName: targetName?.trim() || s.targetArea.code,
        decision,
      });
    }
    if (s.targetPbo && s.candidate.pboNumber.trim()) {
      rememberNamingRule({
        kind: 'pbo',
        oldName: s.candidate.pboNumber.trim(),
        targetId: s.targetPbo.id,
        targetName: targetName?.trim() || s.targetPbo.number,
        areaId: s.targetArea.id,
        areaCode: s.targetArea.code,
        decision,
      });
    }
  };

  const handleConfirmMerge = async (s: PboSimilaritySuggestion) => {
    if (!mergeSel || busy) return;
    setBusy(true);
    try {
      const existing = s.targetPbo;
      const cand = s.candidate;
      const areaCode = resolveFieldValue(
        mergeSel.areaSource,
        s.targetArea.code,
        cand.areaCode,
        mergeSel.areaCustom
      ).trim();
      const pboNumber = resolveFieldValue(
        mergeSel.numberSource,
        existing?.number ?? '',
        cand.pboNumber,
        mergeSel.numberCustom
      ).trim();

      let lat: number | undefined;
      let lng: number | undefined;
      if (mergeSel.locationSource === 'existing' && existing && hasPboLocation(existing)) {
        lat = existing.lat;
        lng = existing.lng;
      } else if (mergeSel.locationSource === 'incoming' && cand.lat !== undefined && cand.lng !== undefined) {
        lat = cand.lat;
        lng = cand.lng;
      } else if (mergeSel.locationSource === 'custom') {
        const pLat = Number(mergeSel.locationCustomLat.trim());
        const pLng = Number(mergeSel.locationCustomLng.trim());
        if (Number.isFinite(pLat) && Number.isFinite(pLng)) {
          lat = pLat;
          lng = pLng;
        }
      }

      const capStr = resolveFieldValue(
        mergeSel.capacitySource,
        String(existing?.capacity ?? 8),
        String(cand.capacity ?? 8),
        String(mergeSel.capacityCustom)
      );
      const capacity = Number(capStr) === 16 ? 16 : 8;

      const statusRaw = resolveFieldValue(
        mergeSel.statusSource,
        existing?.locationStatus ?? '',
        cand.locationStatus ?? '',
        mergeSel.statusCustom
      );
      const locationStatus =
        statusRaw === 'measured' || statusRaw === 'estimated' || statusRaw === 'estimated_low'
          ? statusRaw
          : undefined;

      const locationNote = resolveFieldValue(
        mergeSel.noteSource,
        existing?.locationNote ?? '',
        cand.locationNote ?? '',
        mergeSel.noteCustom
      ).trim();

      await onApplyMerge(s, {
        areaCode: areaCode || s.targetArea.code,
        ...(mergeSel.areaSource === 'existing' ? { areaId: s.targetArea.id } : {}),
        pboNumber: pboNumber || existing?.number || cand.pboNumber,
        lat,
        lng,
        capacity,
        locationStatus,
        locationNote,
        rememberRule,
      });
      saveRuleIfChecked(s, 'merge', s.targetPbo?.number ?? s.targetArea.code);
      resetActive();
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmEdit = async (s: PboSimilaritySuggestion) => {
    if (!editDraft || busy) return;
    setBusy(true);
    try {
      const cap = editDraft.capacity === '16' ? 16 : editDraft.capacity === '8' ? 8 : undefined;
      const st =
        editDraft.locationStatus === 'measured' ||
        editDraft.locationStatus === 'estimated' ||
        editDraft.locationStatus === 'estimated_low'
          ? editDraft.locationStatus
          : undefined;
      await onApplyEdit(s, {
        areaCode: editDraft.areaCode.trim() || s.targetArea.code,
        pboNumber: editDraft.pboNumber.trim() || s.candidate.pboNumber,
        capacity: cap,
        locationStatus: st,
        locationNote: editDraft.locationNote.trim(),
        rememberRule,
      });
      saveRuleIfChecked(s, 'rename', editDraft.areaCode.trim() || s.targetArea.code);
      resetActive();
    } finally {
      setBusy(false);
    }
  };

  const handleIgnore = (s: PboSimilaritySuggestion) => {
    ignorePboSuggestion(s);
    if (rememberRule) {
      saveRuleIfChecked(s, 'ignore');
    }
    onIgnored?.(s);
    resetActive();
  };

  const handleNewBox = async (s: PboSimilaritySuggestion) => {
    if (busy) return;
    setBusy(true);
    try {
      await onApplyNewBox(s, rememberRule);
      saveRuleIfChecked(s, 'new_box');
      resetActive();
    } finally {
      setBusy(false);
    }
  };

  const openBatchPreview = (action: MergeRuleDecision, primary: PboSimilaritySuggestion) => {
    const similar = (groupedPatternCounts.get(primary.patternKey) ?? []).filter(
      (item) => item.key !== primary.key
    );
    if (similar.length === 0) return;
    setBatchPreview({
      action,
      primary,
      candidates: similar,
      checkedKeys: new Set(similar.map((x) => x.key)),
    });
  };

  const handleConfirmBatch = async () => {
    if (!batchPreview || !onApplySimilarBatch || busy) return;
    const selected = batchPreview.candidates.filter((c) => batchPreview.checkedKeys.has(c.key));
    if (selected.length === 0) {
      setBatchPreview(null);
      return;
    }
    setBusy(true);
    try {
      await onApplySimilarBatch(batchPreview.action, batchPreview.primary, selected, rememberRule);
      setBatchPreview(null);
      resetActive();
    } finally {
      setBusy(false);
    }
  };

  const renderChoiceRow = (
    label: string,
    existingText: string,
    incomingText: string,
    source: FieldSourceChoice,
    onSource: (v: FieldSourceChoice) => void,
    customInput: React.ReactNode
  ) => (
    <div className="rounded-xl bg-navy-950/70 border border-navy-700/80 p-2.5 space-y-2">
      <p className="text-[10.5px] font-bold text-cyan-300">{label}</p>
      <div className="grid grid-cols-3 gap-1">
        {(
          [
            { id: 'existing', label: tr('ما عندي', 'Existant'), sub: existingText || '—' },
            { id: 'incoming', label: tr('ما في الملف', 'Fichier'), sub: incomingText || '—' },
            { id: 'custom', label: tr('أكتب أنا', 'Saisir'), sub: tr('قيمة يدوية', 'Manuel') },
          ] as Array<{ id: FieldSourceChoice; label: string; sub: string }>
        ).map((opt) => (
          <button
            key={opt.id}
            type="button"
            onClick={() => onSource(opt.id)}
            className={`rounded-lg border px-1.5 py-1.5 text-center transition-colors ${
              source === opt.id
                ? 'bg-[#39FF14]/15 border-[#39FF14]/70 text-[#39FF14]'
                : 'bg-navy-900 border-navy-700 text-gray-300'
            }`}
          >
            <p className="text-[10px] font-extrabold leading-tight">{opt.label}</p>
            <p dir="ltr" className="text-[9.5px] opacity-80 truncate mt-0.5">
              {opt.sub}
            </p>
          </button>
        ))}
      </div>
      {source === 'custom' && customInput}
    </div>
  );

  const modal = (
    <div
      className="fixed inset-0 z-[105] bg-navy-950 flex flex-col"
      role="dialog"
      aria-modal="true"
      aria-label={title ?? tr('اقتراحات التشابه', 'Suggestions de similarité')}
    >
      {/* Header */}
      <div className="shrink-0 bg-navy-900 border-b border-navy-700/80 px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${
              suggestions.length > 0
                ? 'bg-[#39FF14]/15 border-[#39FF14]/65 text-[#39FF14]'
                : 'bg-navy-800 border-navy-600 text-gray-500'
            }`}
          >
            <Lightbulb size={18} />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-extrabold text-gray-100 truncate">
              {title ?? tr('اقتراحات التشابه', 'Suggestions de similarité')}
            </h2>
            <p className="text-[11px] text-gray-400 truncate">
              {tr(
                `${suggestions.length} اقتراح — لا دمج تلقائي أبداً`,
                `${suggestions.length} suggestion(s) — aucune fusion auto`
              )}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={tr('إغلاق', 'Fermer')}
          className="w-9 h-9 rounded-xl bg-navy-800 border border-navy-600/70 text-gray-300 flex items-center justify-center shrink-0"
        >
          <X size={17} />
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3 pb-10">
        {lastBatchUndoLabel && onUndoLastBatch && (
          <div className="rounded-xl bg-amber-500/10 border border-amber-400/45 px-3 py-2 flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-amber-200 truncate">{lastBatchUndoLabel}</span>
            <button
              type="button"
              onClick={() => void onUndoLastBatch()}
              className="px-2.5 py-1 rounded-lg bg-amber-500/20 border border-amber-400/60 text-amber-100 text-[11px] font-bold inline-flex items-center gap-1 shrink-0"
            >
              <Undo2 size={12} />
              <span>{tr('تراجع', 'Annuler')}</span>
            </button>
          </div>
        )}

        {/* Preview Modal for "طبّق على المتشابهات المماثلة" */}
        {batchPreview && (
          <div className="rounded-2xl bg-purple-950/50 border border-purple-400/60 p-3.5 space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-0.5">
                <p className="text-xs font-extrabold text-purple-200 flex items-center gap-1.5">
                  <Sparkles size={14} />
                  <span>
                    {tr(
                      `معاينة ما سيتأثر (${batchPreview.checkedKeys.size} من ${batchPreview.candidates.length})`,
                      `Aperçu des éléments affectés (${batchPreview.checkedKeys.size}/${batchPreview.candidates.length})`
                    )}
                  </span>
                </p>
                <p className="text-[10.5px] text-purple-200/80">
                  {tr(
                    'ألغِ تحديد أي عنصر لا تريد تطبيق القرار عليه. يمكنك التراجع بعد التنفيذ.',
                    'Décochez ce que vous souhaitez exclure. Annulable après application.'
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBatchPreview(null)}
                className="p-1 text-gray-400 hover:text-gray-200"
              >
                <X size={15} />
              </button>
            </div>
            <div className="space-y-1.5 max-h-52 overflow-y-auto">
              {batchPreview.candidates.map((cand) => {
                const checked = batchPreview.checkedKeys.has(cand.key);
                return (
                  <label
                    key={cand.key}
                    className="flex items-center gap-2 rounded-xl bg-navy-900/90 border border-purple-400/30 px-2.5 py-2 text-[11px] cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        setBatchPreview((prev) => {
                          if (!prev) return null;
                          const next = new Set(prev.checkedKeys);
                          if (e.target.checked) next.add(cand.key);
                          else next.delete(cand.key);
                          return { ...prev, checkedKeys: next };
                        });
                      }}
                      className="accent-purple-400"
                    />
                    <span dir="ltr" className="font-bold text-gray-100 truncate">
                      {cand.itemLabels.join('  ↔  ')}
                    </span>
                  </label>
                );
              })}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy || batchPreview.checkedKeys.size === 0}
                onClick={() => void handleConfirmBatch()}
                className="flex-1 h-9 rounded-xl bg-purple-500/25 border border-purple-300/70 text-purple-100 text-xs font-extrabold disabled:opacity-45"
              >
                {tr(
                  `تأكيد التطبيق (${batchPreview.checkedKeys.size})`,
                  `Confirmer (${batchPreview.checkedKeys.size})`
                )}
              </button>
              <button
                type="button"
                onClick={() => setBatchPreview(null)}
                className="h-9 px-3 rounded-xl bg-navy-800 border border-navy-600 text-gray-300 text-xs font-bold"
              >
                {tr('إلغاء', 'Annuler')}
              </button>
            </div>
          </div>
        )}

        {suggestions.length === 0 ? (
          <div className="rounded-2xl bg-navy-900 border border-navy-700/80 p-8 text-center space-y-2">
            <Lightbulb size={28} className="text-gray-600 mx-auto" />
            <p className="text-sm font-bold text-gray-300">
              {tr('لا توجد اقتراحات تشابه حالياً', 'Aucune suggestion détectée')}
            </p>
            <p className="text-xs text-gray-500 leading-relaxed">
              {tr(
                'المصباح يضيء بالأخضر الفسفوري عند وجود حي متقارب الاسم، أو موقع أقل من 15 م، أو قاعدة تسمية محفوظة.',
                'L’ampoule s’allume en vert fluo en cas de zone similaire, proximité < 15 m ou règle.'
              )}
            </p>
          </div>
        ) : (
          suggestions.map((s) => {
            const isExpanded = activeKey === s.key;
            const existing = s.targetPbo;
            const cand = s.candidate;
            const existingStatus = existing ? getLocationStatusDisplay(existing.locationStatus, lang) : null;
            const incomingStatus = getLocationStatusDisplay(cand.locationStatus, lang);
            const similarBatchCount = (groupedPatternCounts.get(s.patternKey)?.length ?? 1) - 1;

            // Strict rule: for 299 vs 299-1 (likelyDifferent), "دمج" is NEVER the first option!
            const actionButtons: Array<{
              id: 'merge' | 'edit' | 'ignore' | 'manual' | 'new_box';
              label: string;
              icon: React.ReactNode;
              className: string;
              onClick: () => void;
            }> = s.likelyDifferent
              ? [
                  {
                    id: 'new_box',
                    label: tr('صندوق جديد', 'Nouveau PBO'),
                    icon: <PlusSquare size={12} />,
                    className: 'bg-emerald-500/20 border-emerald-400/60 text-emerald-200',
                    onClick: () => openCardAction(s, 'new_box'),
                  },
                  {
                    id: 'edit',
                    label: tr('تعديل', 'Modifier'),
                    icon: <Edit3 size={12} />,
                    className: 'bg-cyan-500/15 border-cyan-400/50 text-cyan-200',
                    onClick: () => openCardAction(s, 'edit'),
                  },
                  {
                    id: 'ignore',
                    label: tr('تجاهل', 'Ignorer'),
                    icon: <EyeOff size={12} />,
                    className: 'bg-rose-500/10 border-rose-400/40 text-rose-200',
                    onClick: () => handleIgnore(s),
                  },
                  {
                    id: 'manual',
                    label: tr('تعديل يدوي', 'Édition manuelle'),
                    icon: <Wrench size={12} />,
                    className: 'bg-navy-800 border-navy-600 text-gray-200',
                    onClick: () => onManualEdit(s),
                  },
                  {
                    id: 'merge',
                    label: tr('دمج (غير مستحسن)', 'Fusionner'),
                    icon: <GitMerge size={12} />,
                    className: 'bg-amber-500/10 border-amber-400/40 text-amber-200',
                    onClick: () => openCardAction(s, 'merge'),
                  },
                ]
              : [
                  {
                    id: 'merge',
                    label: tr('دمج', 'Fusionner'),
                    icon: <GitMerge size={12} />,
                    className: 'bg-[#39FF14]/15 border-[#39FF14]/55 text-[#39FF14]',
                    onClick: () => openCardAction(s, 'merge'),
                  },
                  {
                    id: 'edit',
                    label: tr('تعديل', 'Modifier'),
                    icon: <Edit3 size={12} />,
                    className: 'bg-cyan-500/15 border-cyan-400/50 text-cyan-200',
                    onClick: () => openCardAction(s, 'edit'),
                  },
                  {
                    id: 'ignore',
                    label: tr('تجاهل', 'Ignorer'),
                    icon: <EyeOff size={12} />,
                    className: 'bg-rose-500/10 border-rose-400/40 text-rose-200',
                    onClick: () => handleIgnore(s),
                  },
                  {
                    id: 'manual',
                    label: tr('تعديل يدوي', 'Édition manuelle'),
                    icon: <Wrench size={12} />,
                    className: 'bg-navy-800 border-navy-600 text-gray-200',
                    onClick: () => onManualEdit(s),
                  },
                  {
                    id: 'new_box',
                    label: tr('صندوق جديد', 'Nouveau PBO'),
                    icon: <PlusSquare size={12} />,
                    className: 'bg-emerald-500/15 border-emerald-400/45 text-emerald-200',
                    onClick: () => openCardAction(s, 'new_box'),
                  },
                ];

            return (
              <div
                key={s.key}
                className={`rounded-2xl bg-navy-900 border p-3.5 space-y-2.5 ${
                  s.likelyDifferent
                    ? 'border-amber-400/55'
                    : s.matchedRule
                      ? 'border-[#39FF14]/55'
                      : 'border-navy-700/90'
                }`}
              >
                {/* Badges */}
                <div className="flex items-center gap-1.5 flex-wrap">
                  {s.likelyDifferent && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border bg-amber-500/20 border-amber-400/60 text-amber-200 text-[10px] font-extrabold">
                      <AlertTriangle size={11} />
                      <span>{tr('غالباً مختلفان', 'Probablement différents')}</span>
                    </span>
                  )}
                  {s.reasons.map((r) => (
                    <span
                      key={r}
                      className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${
                        r === 'saved_naming_rule'
                          ? 'bg-[#39FF14]/15 border-[#39FF14]/55 text-[#39FF14]'
                          : r === 'proximity'
                            ? 'bg-sky-500/15 border-sky-400/45 text-sky-200'
                            : 'bg-purple-500/15 border-purple-400/45 text-purple-200'
                      }`}
                    >
                      {formatSuggestionReasonLabel(r, s.distanceMeters, lang)}
                    </span>
                  ))}
                </div>

                {s.matchedRule && (
                  <p className="text-[11px] font-bold text-[#39FF14] bg-[#39FF14]/10 border border-[#39FF14]/30 rounded-xl px-2.5 py-1.5">
                    {tr(
                      `اقتراح جاهز من قاعدة تسمية: «${s.matchedRule.oldName}» ← «${s.matchedRule.targetName}»`,
                      `Suggestion prête : « ${s.matchedRule.oldName} » → « ${s.matchedRule.targetName} »`
                    )}
                  </p>
                )}

                {/* Side-by-side comparison */}
                <div className="grid grid-cols-2 gap-2 text-[11px]">
                  <div className="rounded-xl bg-navy-950/80 border border-navy-700/80 p-2.5 space-y-1">
                    <p className="text-[10px] font-bold text-gray-400">{tr('ما عندي (الحالي)', 'Existant')}</p>
                    <p dir="ltr" className="text-xs font-extrabold text-gray-100 truncate">
                      {s.targetArea.code}
                      {existing ? ` · PBO ${existing.number}` : ''}
                    </p>
                    {existing && (
                      <>
                        <p className="text-[10px] text-gray-400 tabular-nums">
                          {existing.capacity} {tr('منفذ', 'ports')}
                          {existingStatus ? ` · ${existingStatus.label}` : ''}
                        </p>
                        {hasPboLocation(existing) && (
                          <p dir="ltr" className="text-[9.5px] font-mono text-gray-400 truncate">
                            {existing.lat?.toFixed(5)}, {existing.lng?.toFixed(5)}
                          </p>
                        )}
                        {existing.locationNote && (
                          <p className="text-[10px] text-amber-200/80 line-clamp-2">{existing.locationNote}</p>
                        )}
                      </>
                    )}
                  </div>

                  <div className="rounded-xl bg-navy-950/80 border border-cyan-500/30 p-2.5 space-y-1">
                    <p className="text-[10px] font-bold text-cyan-300">{tr('الوارد / الجديد', 'Entrant')}</p>
                    <p dir="ltr" className="text-xs font-extrabold text-gray-100 truncate">
                      {cand.areaCode || '—'}
                      {cand.pboNumber ? ` · PBO ${cand.pboNumber}` : ''}
                    </p>
                    <p className="text-[10px] text-gray-400 tabular-nums">
                      {cand.capacity ? `${cand.capacity} ${tr('منفذ', 'ports')}` : tr('منافذ: —', 'Ports: —')}
                      {incomingStatus ? ` · ${incomingStatus.label}` : ''}
                    </p>
                    {cand.lat !== undefined && cand.lng !== undefined && (
                      <p dir="ltr" className="text-[9.5px] font-mono text-gray-400 truncate">
                        {cand.lat.toFixed(5)}, {cand.lng.toFixed(5)}
                      </p>
                    )}
                    {cand.locationNote && (
                      <p className="text-[10px] text-amber-200/80 line-clamp-2">{cand.locationNote}</p>
                    )}
                  </div>
                </div>

                {/* 5 Options */}
                <div className="flex flex-wrap gap-1.5">
                  {actionButtons.map((btn) => (
                    <button
                      key={btn.id}
                      type="button"
                      onClick={btn.onClick}
                      className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 transition-colors ${btn.className}`}
                    >
                      {btn.icon}
                      <span>{btn.label}</span>
                    </button>
                  ))}
                </div>

                {/* Apply to similar button (opens preview FIRST) */}
                {similarBatchCount > 0 && onApplySimilarBatch && (
                  <button
                    type="button"
                    onClick={() =>
                      openBatchPreview(s.likelyDifferent ? 'new_box' : 'rename', s)
                    }
                    className="w-full h-8 rounded-xl bg-purple-500/15 border border-purple-400/45 text-purple-200 text-[11px] font-bold inline-flex items-center justify-center gap-1.5"
                  >
                    <Sparkles size={13} />
                    <span>
                      {tr(
                        `طبّق على المتشابهات المماثلة (${similarBatchCount} أخرى)`,
                        `Appliquer aux similaires (${similarBatchCount})`
                      )}
                    </span>
                  </button>
                )}

                {/* Merge per-field picker */}
                {isExpanded && mode === 'merge' && mergeSel && (
                  <div className="pt-2 border-t border-navy-700/80 space-y-2">
                    <p className="text-[11px] font-extrabold text-[#39FF14]">
                      {tr('اختر لكل حقل: ما عندي / ما في الملف / أكتب أنا', 'Choisir chaque champ :')}
                    </p>

                    {renderChoiceRow(
                      tr('الحي', 'Zone'),
                      s.targetArea.code,
                      cand.areaCode,
                      mergeSel.areaSource,
                      (v) => setMergeSel((cur) => (cur ? { ...cur, areaSource: v } : cur)),
                      <input
                        type="text"
                        dir="ltr"
                        value={mergeSel.areaCustom}
                        onChange={(e) =>
                          setMergeSel((cur) => (cur ? { ...cur, areaCustom: e.target.value } : cur))
                        }
                        className="w-full rounded-lg bg-navy-800 border border-navy-600 px-2 py-1.5 text-xs text-gray-100"
                      />
                    )}

                    {renderChoiceRow(
                      tr('رقم PBO', 'N° PBO'),
                      existing?.number ?? '',
                      cand.pboNumber,
                      mergeSel.numberSource,
                      (v) => setMergeSel((cur) => (cur ? { ...cur, numberSource: v } : cur)),
                      <input
                        type="text"
                        dir="ltr"
                        value={mergeSel.numberCustom}
                        onChange={(e) =>
                          setMergeSel((cur) => (cur ? { ...cur, numberCustom: e.target.value } : cur))
                        }
                        className="w-full rounded-lg bg-navy-800 border border-navy-600 px-2 py-1.5 text-xs text-gray-100"
                      />
                    )}

                    {renderChoiceRow(
                      tr('الموقع (lat, lng)', 'Position'),
                      existing && hasPboLocation(existing)
                        ? `${existing.lat?.toFixed(5)}, ${existing.lng?.toFixed(5)}`
                        : '—',
                      cand.lat !== undefined && cand.lng !== undefined
                        ? `${cand.lat.toFixed(5)}, ${cand.lng.toFixed(5)}`
                        : '—',
                      mergeSel.locationSource,
                      (v) => setMergeSel((cur) => (cur ? { ...cur, locationSource: v } : cur)),
                      <div className="grid grid-cols-2 gap-1.5">
                        <input
                          type="text"
                          dir="ltr"
                          placeholder="lat"
                          value={mergeSel.locationCustomLat}
                          onChange={(e) =>
                            setMergeSel((cur) =>
                              cur ? { ...cur, locationCustomLat: e.target.value } : cur
                            )
                          }
                          className="rounded-lg bg-navy-800 border border-navy-600 px-2 py-1.5 text-xs font-mono text-gray-100"
                        />
                        <input
                          type="text"
                          dir="ltr"
                          placeholder="lng"
                          value={mergeSel.locationCustomLng}
                          onChange={(e) =>
                            setMergeSel((cur) =>
                              cur ? { ...cur, locationCustomLng: e.target.value } : cur
                            )
                          }
                          className="rounded-lg bg-navy-800 border border-navy-600 px-2 py-1.5 text-xs font-mono text-gray-100"
                        />
                      </div>
                    )}

                    {renderChoiceRow(
                      tr('المنافذ', 'Ports'),
                      existing ? String(existing.capacity) : '8',
                      cand.capacity ? String(cand.capacity) : '—',
                      mergeSel.capacitySource,
                      (v) => setMergeSel((cur) => (cur ? { ...cur, capacitySource: v } : cur)),
                      <select
                        value={mergeSel.capacityCustom}
                        onChange={(e) =>
                          setMergeSel((cur) =>
                            cur ? { ...cur, capacityCustom: Number(e.target.value) } : cur
                          )
                        }
                        className="w-full rounded-lg bg-navy-800 border border-navy-600 px-2 py-1.5 text-xs text-gray-100"
                      >
                        <option value={8}>8</option>
                        <option value={16}>16</option>
                      </select>
                    )}

                    {renderChoiceRow(
                      tr('الحالة', 'Statut'),
                      existingStatus?.label ?? '—',
                      incomingStatus?.label ?? '—',
                      mergeSel.statusSource,
                      (v) => setMergeSel((cur) => (cur ? { ...cur, statusSource: v } : cur)),
                      <select
                        value={mergeSel.statusCustom}
                        onChange={(e) =>
                          setMergeSel((cur) =>
                            cur
                              ? { ...cur, statusCustom: e.target.value as PboLocationStatus | '' }
                              : cur
                          )
                        }
                        className="w-full rounded-lg bg-navy-800 border border-navy-600 px-2 py-1.5 text-xs text-gray-100"
                      >
                        <option value="">{tr('بلا حالة', 'Aucun')}</option>
                        <option value="measured">{tr('مقاس', 'Mesuré')}</option>
                        <option value="estimated">{tr('تقديري', 'Estimé')}</option>
                        <option value="estimated_low">{tr('تقديري ضعيف', 'Estimé faible')}</option>
                      </select>
                    )}

                    {renderChoiceRow(
                      tr('الملاحظة', 'Note'),
                      existing?.locationNote ?? '—',
                      cand.locationNote ?? '—',
                      mergeSel.noteSource,
                      (v) => setMergeSel((cur) => (cur ? { ...cur, noteSource: v } : cur)),
                      <input
                        type="text"
                        value={mergeSel.noteCustom}
                        onChange={(e) =>
                          setMergeSel((cur) => (cur ? { ...cur, noteCustom: e.target.value } : cur))
                        }
                        className="w-full rounded-lg bg-navy-800 border border-navy-600 px-2 py-1.5 text-xs text-gray-100"
                      />
                    )}

                    <label className="flex items-center gap-2 text-[11px] font-bold text-gray-200 cursor-pointer pt-1">
                      <input
                        type="checkbox"
                        checked={rememberRule}
                        onChange={(e) => setRememberRule(e.target.checked)}
                        className="accent-[#39FF14]"
                      />
                      <span>
                        {tr(
                          'تذكّر القرار كقاعدة تسمية (تُعرض كاقتراح جاهز ولا تُطبّق تلقائياً)',
                          'Mémoriser comme règle de suggestion (jamais appliquée automatiquement)'
                        )}
                      </span>
                    </label>

                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleConfirmMerge(s)}
                        className="flex-1 h-9 rounded-xl bg-[#39FF14]/20 border border-[#39FF14]/65 text-[#39FF14] text-xs font-extrabold inline-flex items-center justify-center gap-1"
                      >
                        <Check size={14} />
                        <span>{tr('تأكيد الدمج', 'Confirmer fusion')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={resetActive}
                        className="h-9 px-3 rounded-xl bg-navy-800 border border-navy-600 text-gray-300 text-xs font-bold"
                      >
                        {tr('إلغاء', 'Annuler')}
                      </button>
                    </div>
                  </div>
                )}

                {/* Quick Edit */}
                {isExpanded && mode === 'edit' && editDraft && (
                  <div className="pt-2 border-t border-navy-700/80 space-y-2">
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] text-gray-400 mb-0.5">{tr('الحي', 'Zone')}</label>
                        <input
                          type="text"
                          dir="ltr"
                          value={editDraft.areaCode}
                          onChange={(e) =>
                            setEditDraft((d) => (d ? { ...d, areaCode: e.target.value } : d))
                          }
                          className="w-full rounded-lg bg-navy-800 border border-navy-600 px-2 py-1.5 text-xs text-gray-100"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-gray-400 mb-0.5">{tr('رقم PBO', 'N° PBO')}</label>
                        <input
                          type="text"
                          dir="ltr"
                          value={editDraft.pboNumber}
                          onChange={(e) =>
                            setEditDraft((d) => (d ? { ...d, pboNumber: e.target.value } : d))
                          }
                          className="w-full rounded-lg bg-navy-800 border border-navy-600 px-2 py-1.5 text-xs text-gray-100"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-gray-400 mb-0.5">{tr('المنافذ', 'Ports')}</label>
                        <select
                          value={editDraft.capacity}
                          onChange={(e) =>
                            setEditDraft((d) => (d ? { ...d, capacity: e.target.value } : d))
                          }
                          className="w-full rounded-lg bg-navy-800 border border-navy-600 px-2 py-1.5 text-xs text-gray-100"
                        >
                          <option value="8">8</option>
                          <option value="16">16</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] text-gray-400 mb-0.5">{tr('الحالة', 'Statut')}</label>
                        <select
                          value={editDraft.locationStatus}
                          onChange={(e) =>
                            setEditDraft((d) => (d ? { ...d, locationStatus: e.target.value } : d))
                          }
                          className="w-full rounded-lg bg-navy-800 border border-navy-600 px-2 py-1.5 text-xs text-gray-100"
                        >
                          <option value="">{tr('بلا حالة', 'Aucun')}</option>
                          <option value="measured">{tr('مقاس', 'Mesuré')}</option>
                          <option value="estimated">{tr('تقديري', 'Estimé')}</option>
                          <option value="estimated_low">{tr('تقديري ضعيف', 'Estimé faible')}</option>
                        </select>
                      </div>
                    </div>
                    <div>
                      <label className="block text-[10px] text-gray-400 mb-0.5">{tr('الملاحظة', 'Note')}</label>
                      <input
                        type="text"
                        value={editDraft.locationNote}
                        onChange={(e) =>
                          setEditDraft((d) => (d ? { ...d, locationNote: e.target.value } : d))
                        }
                        className="w-full rounded-lg bg-navy-800 border border-navy-600 px-2 py-1.5 text-xs text-gray-100"
                      />
                    </div>
                    <label className="flex items-center gap-2 text-[11px] font-bold text-gray-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={rememberRule}
                        onChange={(e) => setRememberRule(e.target.checked)}
                        className="accent-cyan-400"
                      />
                      <span>
                        {tr(
                          'تذكّر كقاعدة تسمية (اقتراح جاهز فقط)',
                          'Mémoriser comme règle de suggestion'
                        )}
                      </span>
                    </label>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleConfirmEdit(s)}
                        className="flex-1 h-9 rounded-xl bg-cyan-500/20 border border-cyan-400/60 text-cyan-200 text-xs font-extrabold"
                      >
                        {tr('تطبيق التعديل', 'Appliquer')}
                      </button>
                      <button
                        type="button"
                        onClick={resetActive}
                        className="h-9 px-3 rounded-xl bg-navy-800 border border-navy-600 text-gray-300 text-xs font-bold"
                      >
                        {tr('إلغاء', 'Annuler')}
                      </button>
                    </div>
                  </div>
                )}

                {/* Confirm New Box */}
                {isExpanded && mode === 'new_box' && (
                  <div className="pt-2 border-t border-navy-700/80 space-y-2">
                    <p className="text-[11px] text-emerald-200">
                      {tr(
                        'سيتم الإبقاء عليه كصندوق جديد منفصل دون أي دمج.',
                        'Sera conservé comme nouveau PBO séparé.'
                      )}
                    </p>
                    <label className="flex items-center gap-2 text-[11px] font-bold text-gray-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={rememberRule}
                        onChange={(e) => setRememberRule(e.target.checked)}
                        className="accent-emerald-400"
                      />
                      <span>
                        {tr(
                          'تذكّر هذا القرار كقاعدة تسمية (اقتراح جاهز فقط)',
                          'Mémoriser comme règle de suggestion'
                        )}
                      </span>
                    </label>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleNewBox(s)}
                        className="flex-1 h-9 rounded-xl bg-emerald-500/20 border border-emerald-400/60 text-emerald-200 text-xs font-extrabold"
                      >
                        {tr('تأكيد كصندوق جديد', 'Confirmer nouveau')}
                      </button>
                      <button
                        type="button"
                        onClick={resetActive}
                        className="h-9 px-3 rounded-xl bg-navy-800 border border-navy-600 text-gray-300 text-xs font-bold"
                      >
                        {tr('إلغاء', 'Annuler')}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modal, document.body) : modal;
}
