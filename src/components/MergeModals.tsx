import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Box,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  EyeOff,
  GitMerge,
  Network,
  Pencil,
  RotateCcw,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { formatShortDateLocalized } from '../lib/i18n';
import {
  findAreaMergePboCollisions,
  type AreaMergePboDecision,
} from '../lib/areaPboMerge';
import type {
  DuplicatePboSameAreaWarning,
  OrganizationWarnings,
  SimilarAreasWarning,
} from '../lib/areaPboRules';
import type { Area, IgnoredSuggestion, MergeRule, MergeRuleDecision, MergeRuleMode, Pbo } from '../lib/types';
import { deleteSuggestRuleOnly, updateMergeRuleEntry } from '../lib/pboSuggestions';
import { ConfirmDialog } from './ConfirmDialog';
import { FormShell } from './FormShell';

export type OrganizationSuggestionItem = DuplicatePboSameAreaWarning | SimilarAreasWarning;

// ---------- Organization Suggestions Card (2 allowed types, 4 actions each) ----------

export function OrganizationWarningsCard({
  warnings,
  onAcceptSuggestion,
  onEditSuggestion,
  onSkipSuggestion,
  onIgnoreSuggestion,
  onOpenAreas,
  ignoredCount = 0,
  onOpenIgnored,
  defaultExpanded = false,
}: {
  warnings: OrganizationWarnings;
  onAcceptSuggestion?: (item: OrganizationSuggestionItem) => void;
  onEditSuggestion?: (item: OrganizationSuggestionItem) => void;
  onSkipSuggestion?: (key: string) => void;
  onIgnoreSuggestion?: (item: OrganizationSuggestionItem) => void;
  onOpenAreas?: () => void;
  ignoredCount?: number;
  onOpenIgnored?: () => void;
  defaultExpanded?: boolean;
}) {
  const { tr } = useLanguage();
  const [expanded, setExpanded] = useState(defaultExpanded);

  // Hide the card completely when zero active suggestions remain
  if (warnings.totalCount === 0) return null;

  const renderActions = (item: OrganizationSuggestionItem) => {
    if (!onAcceptSuggestion && !onEditSuggestion && !onSkipSuggestion && !onIgnoreSuggestion) {
      return null;
    }
    return (
      <div className="flex items-center gap-1.5 flex-wrap pt-1">
        {onAcceptSuggestion && (
          <button
            type="button"
            onClick={() => onAcceptSuggestion(item)}
            className="text-[11px] font-bold px-2.5 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-200 hover:bg-emerald-500/25 inline-flex items-center gap-1"
          >
            <Check size={12} />
            <span>{tr('قبول', 'Accepter')}</span>
          </button>
        )}
        {onEditSuggestion && (
          <button
            type="button"
            onClick={() => onEditSuggestion(item)}
            className="text-[11px] font-bold px-2.5 py-1.5 rounded-lg bg-cyan-500/15 border border-cyan-500/40 text-cyan-200 hover:bg-cyan-500/25 inline-flex items-center gap-1"
          >
            <Pencil size={11} />
            <span>{tr('تعديل', 'Modifier')}</span>
          </button>
        )}
        {onSkipSuggestion && (
          <button
            type="button"
            onClick={() => onSkipSuggestion(item.key)}
            className="text-[11px] font-bold px-2.5 py-1.5 rounded-lg bg-navy-800 border border-navy-600/80 text-gray-200 hover:bg-navy-700 inline-flex items-center gap-1"
          >
            <Clock size={11} />
            <span>{tr('تخطي', 'Passer')}</span>
          </button>
        )}
        {onIgnoreSuggestion && (
          <button
            type="button"
            onClick={() => onIgnoreSuggestion(item)}
            className="text-[11px] font-bold px-2.5 py-1.5 rounded-lg bg-rose-500/10 border border-rose-500/35 text-rose-200 hover:bg-rose-500/20 inline-flex items-center gap-1"
          >
            <EyeOff size={11} />
            <span>{tr('تجاهل', 'Ignorer')}</span>
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="card border-amber-500/35 bg-amber-500/[0.05] overflow-hidden mb-3">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full p-3.5 flex items-center justify-between gap-2 text-start"
      >
        <div className="flex items-center gap-2 min-w-0">
          <AlertTriangle size={16} className="text-amber-300 shrink-0" />
          <div className="min-w-0">
            <p className="text-xs font-extrabold text-amber-200 truncate">
              {tr(
                `تنبيهات تنظيم الأحياء وPBO (${warnings.totalCount})`,
                `Alertes d'organisation Zones & PBO (${warnings.totalCount})`
              )}
            </p>
            <p className="text-[10px] text-amber-200/75 truncate">
              {tr(
                'اقتراحات للمراجعة — لا يتم أي دمج تلقائي بدون تأكيدك',
                'Suggestions à vérifier — aucune fusion automatique'
              )}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {expanded ? (
            <ChevronUp size={16} className="text-amber-300" />
          ) : (
            <ChevronDown size={16} className="text-amber-300" />
          )}
        </div>
      </button>

      {expanded && (
        <div className="px-3.5 pb-3.5 space-y-2 border-t border-amber-500/20 pt-2.5">
          {/* 1) Similar area names */}
          {warnings.similarAreas.map((w) => (
            <div
              key={w.key}
              className="bg-navy-900/75 border border-purple-500/25 rounded-xl p-2.5 space-y-1.5"
            >
              <p className="text-[11px] font-bold text-purple-200">
                {tr(
                  'أحياء بأسماء متقاربة — اقتراح دمج:',
                  'Zones aux noms similaires — suggestion de fusion :'
                )}
              </p>
              <p className="text-xs text-gray-100 font-bold" dir="ltr">
                {w.areas[0].code}  ↔  {w.areas[1].code}
              </p>
              {renderActions(w)}
            </div>
          ))}

          {/* 2) Exact duplicate PBO number inside the SAME area */}
          {warnings.duplicatePbosSameArea.map((w) => (
            <div
              key={w.key}
              className="bg-navy-900/75 border border-amber-500/25 rounded-xl p-2.5 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-[11px] font-bold text-amber-200">
                  {tr(
                    'علب PBO بنفس الرقم تماماً داخل الحي نفسه:',
                    'Boîtiers PBO de même numéro dans la même zone :'
                  )}
                </span>
                <span dir="ltr" className="text-[10px] font-bold text-cyan-300">
                  {w.area.code}
                </span>
              </div>
              <p className="text-xs text-gray-100 font-bold" dir="ltr">
                {w.pbos.map((p) => `PBO ${p.number}`).join('  ↔  ')}
              </p>
              {renderActions(w)}
            </div>
          ))}

          <div className="flex items-center justify-between gap-2 flex-wrap pt-0.5">
            {onOpenAreas && (
              <button
                type="button"
                onClick={onOpenAreas}
                className="text-[11px] font-bold text-cyan-300 hover:text-cyan-200 inline-flex items-center gap-1"
              >
                <Network size={12} />
                <span>{tr('فتح شاشة الأحياء لدمج أو إدارة القواعد', 'Ouvrir Zones pour fusionner')}</span>
              </button>
            )}
            {onOpenIgnored && ignoredCount > 0 && (
              <button
                type="button"
                onClick={onOpenIgnored}
                className="text-[11px] font-bold text-gray-300 hover:text-cyan-200 inline-flex items-center gap-1"
              >
                <EyeOff size={12} />
                <span>
                  {tr(
                    `الاقتراحات المتجاهلة (${ignoredCount})`,
                    `Suggestions ignorées (${ignoredCount})`
                  )}
                </span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------- Manual Merge Confirmation Modal (with explicit PBO collision choices) ----------

export function MergeEntitiesModal({
  open,
  kind,
  items,
  initialTargetId,
  areaById,
  allAreas,
  allPbos,
  busy,
  onConfirm,
  onClose,
}: {
  open: boolean;
  kind: 'area' | 'pbo';
  items: { id: string; label: string; subtitle?: string }[];
  initialTargetId?: string;
  areaById?: Map<string, Area>;
  allAreas?: Area[];
  allPbos?: Pbo[];
  busy?: boolean;
  onConfirm: (targetId: string, pboDecisions?: Record<string, AreaMergePboDecision>) => void;
  onClose: () => void;
}) {
  const { tr } = useLanguage();
  const [targetId, setTargetId] = useState<string>(() => initialTargetId ?? items[0]?.id ?? '');
  const [decisionsByTarget, setDecisionsByTarget] = useState<
    Record<string, Record<string, AreaMergePboDecision>>
  >({});

  // Keep targetId valid whenever items change
  const fallbackTarget =
    initialTargetId && items.some((i) => i.id === initialTargetId)
      ? initialTargetId
      : items[0]?.id ?? '';
  const effectiveTargetId = items.some((i) => i.id === targetId) ? targetId : fallbackTarget;
  const targetItem = items.find((i) => i.id === effectiveTargetId);
  const oldItems = items.filter((i) => i.id !== effectiveTargetId);

  const crossAreaPboConflict = useMemo(() => {
    if (kind !== 'pbo' || !allPbos) return false;
    const areaIds = new Set(
      items
        .map((it) => allPbos.find((p) => p.id === it.id)?.areaId)
        .filter((id): id is string => Boolean(id))
    );
    return areaIds.size > 1;
  }, [kind, items, allPbos]);

  const pboCollisions = useMemo(() => {
    if (kind !== 'area' || !allAreas || !allPbos || !effectiveTargetId) return [];
    const sourceIds = items.map((i) => i.id).filter((id) => id !== effectiveTargetId);
    return findAreaMergePboCollisions(sourceIds, effectiveTargetId, allPbos, allAreas);
  }, [kind, items, effectiveTargetId, allAreas, allPbos]);

  const currentDecisions = decisionsByTarget[effectiveTargetId] ?? {};
  const allCollisionsDecided = pboCollisions.every(
    (c) => currentDecisions[c.sourcePbo.id] === 'merge' || currentDecisions[c.sourcePbo.id] === 'separate'
  );

  const setCollisionDecision = (sourcePboId: string, decision: AreaMergePboDecision) => {
    setDecisionsByTarget((prev) => ({
      ...prev,
      [effectiveTargetId]: {
        ...(prev[effectiveTargetId] ?? {}),
        [sourcePboId]: decision,
      },
    }));
  };

  if (!open || items.length < 2) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-3"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-navy-850 border border-navy-600/80 rounded-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2 px-4 py-3.5 border-b border-navy-600/60">
          <div className="flex items-center gap-2">
            <GitMerge size={18} className="text-cyan-400" />
            <h3 className="text-sm font-extrabold text-gray-100">
              {kind === 'area'
                ? tr('دمج الأحياء المحددة', 'Fusionner les zones sélectionnées')
                : tr('دمج علب PBO المحددة', 'Fusionner les PBO sélectionnés')}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-gray-400 hover:text-gray-100 hover:bg-navy-700"
            aria-label={tr('إغلاق', 'Fermer')}
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-4 space-y-3.5 max-h-[72vh] overflow-y-auto">
          {crossAreaPboConflict && (
            <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-3 flex items-start gap-2">
              <AlertTriangle size={16} className="text-red-300 shrink-0 mt-0.5" />
              <p className="text-xs font-bold text-red-200">
                {tr(
                  'لا يمكن دمج علب من أحياء مختلفة',
                  'Impossible de fusionner des PBO de zones différentes'
                )}
              </p>
            </div>
          )}

          <p className="text-xs text-gray-300 leading-relaxed">
            {kind === 'area'
              ? tr(
                  'اختر الاسم الباقي الذي ستُنقل إليه علب PBO والسجلات المرتبطة. ستُحفظ قاعدة دمج لكل اسم قديم مع الاحتفاظ بالاسم الأصلي لإمكانية التراجع.',
                  'Choisissez la zone conservée. Tous les PBO et dossiers seront transférés et une règle réversible sera enregistrée.'
                )
              : tr(
                  'اختر علبة PBO الباقية التي ستُنقل إليها الخطوط والأعطال المرتبطة. ستُحفظ قاعدة دمج لكل رقم قديم مع إمكانية التراجع.',
                  'Choisissez le PBO conservé. Toutes les lignes et dérangements liés seront transférés et une règle réversible sera enregistrée.'
                )}
          </p>

          <div className="space-y-1.5">
            <label className="label !mb-1">
              {tr('الاسم الباقي (الهدف):', 'Nom conservé (cible) :')}
            </label>
            {items.map((item) => {
              const isSelected = item.id === effectiveTargetId;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTargetId(item.id)}
                  className={`w-full text-start flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border transition-colors ${
                    isSelected
                      ? 'bg-cyan-500/15 border-cyan-400/60 text-cyan-200'
                      : 'bg-navy-900/60 border-navy-600/60 text-gray-200 hover:border-navy-500'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {kind === 'area' ? (
                      <Network size={15} className={isSelected ? 'text-cyan-300' : 'text-gray-400'} />
                    ) : (
                      <Box size={15} className={isSelected ? 'text-cyan-300' : 'text-purple-400'} />
                    )}
                    <div className="min-w-0">
                      <p className="text-sm font-bold truncate" dir="ltr">
                        {item.label}
                      </p>
                      {item.subtitle && (
                        <p className="text-[10px] text-gray-400 truncate">{item.subtitle}</p>
                      )}
                    </div>
                  </div>
                  <div
                    className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${
                      isSelected
                        ? 'bg-cyan-500 border-cyan-400 navio-on-accent'
                        : 'border-navy-500 bg-navy-800 text-transparent'
                    }`}
                  >
                    <Check size={12} strokeWidth={3} />
                  </div>
                </button>
              );
            })}
          </div>

          {/* Explicit per-PBO collision decisions before area merge */}
          {kind === 'area' && pboCollisions.length > 0 && (
            <div className="bg-amber-500/[0.06] border border-amber-500/40 rounded-xl p-3 space-y-2.5">
              <div className="flex items-start gap-2">
                <AlertTriangle size={15} className="text-amber-300 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <p className="text-xs font-extrabold text-amber-200">
                    {tr(
                      `علب PBO ستصبح بنفس الرقم داخل الحي الباقي (${pboCollisions.length})`,
                      `PBO portant le même numéro dans la zone cible (${pboCollisions.length})`
                    )}
                  </p>
                  <p className="text-[10px] text-amber-200/80 leading-relaxed">
                    {tr(
                      'اختر قرارك لكل علبة قبل التأكيد. لن تُدمج أي علبة بدون اختيارك، وإذا أبقيتها منفصلة فلن تُحذف أي بيانات.',
                      'Choisissez pour chaque PBO avant de confirmer. Aucune fusion automatique ni perte de données.'
                    )}
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                {pboCollisions.map((col) => {
                  const decision = currentDecisions[col.sourcePbo.id];
                  return (
                    <div
                      key={col.key}
                      className="bg-navy-900/80 border border-navy-600/70 rounded-xl p-2.5 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="text-xs font-extrabold text-gray-100" dir="ltr">
                          PBO {col.numberLabel}
                        </span>
                        <span className="text-[10px] text-gray-400" dir="ltr">
                          {col.sourceAreaCode} ↔ {col.targetAreaCode}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => setCollisionDecision(col.sourcePbo.id, 'merge')}
                          className={`text-[11px] font-bold py-1.5 px-2 rounded-lg border transition-colors ${
                            decision === 'merge'
                              ? 'bg-emerald-500/20 border-emerald-400/70 text-emerald-200'
                              : 'bg-navy-800 border-navy-600/70 text-gray-300 hover:border-emerald-500/40'
                          }`}
                        >
                          {tr('دمجها', 'Fusionner')}
                        </button>
                        <button
                          type="button"
                          onClick={() => setCollisionDecision(col.sourcePbo.id, 'separate')}
                          className={`text-[11px] font-bold py-1.5 px-2 rounded-lg border transition-colors ${
                            decision === 'separate'
                              ? 'bg-sky-500/20 border-sky-400/70 text-sky-200'
                              : 'bg-navy-800 border-navy-600/70 text-gray-300 hover:border-sky-500/40'
                          }`}
                        >
                          {tr('إبقاؤها منفصلة', 'Garder séparés')}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {targetItem && oldItems.length > 0 && (
            <div className="bg-navy-900/70 border border-navy-600/60 rounded-xl p-3 space-y-1.5">
              <p className="text-[10px] font-bold text-gray-400">
                {tr('قواعد الدمج التي ستُحفظ:', 'Règles de fusion enregistrées :')}
              </p>
              {oldItems.map((old) => (
                <div
                  key={old.id}
                  className="flex items-center gap-2 text-xs font-bold text-gray-200 flex-wrap"
                  dir="ltr"
                >
                  <span className="text-amber-300">{old.label}</span>
                  <ArrowLeft size={13} className="text-cyan-400 rotate-180" />
                  <span className="text-emerald-300">{targetItem.label}</span>
                </div>
              ))}
              {areaById && kind === 'pbo' && (
                <p className="text-[10px] text-gray-500 pt-0.5">
                  {tr(
                    'ستُطبّق هذه القاعدة تلقائياً عند الاستيرادات القادمة دون سؤال.',
                    "Cette règle s'appliquera automatiquement aux prochains imports."
                  )}
                </p>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 p-4 border-t border-navy-600/60 bg-navy-900/40">
          <button
            type="button"
            disabled={busy || !effectiveTargetId || crossAreaPboConflict || !allCollisionsDecided}
            onClick={() =>
              onConfirm(
                effectiveTargetId,
                pboCollisions.length > 0 ? currentDecisions : undefined
              )
            }
            className="btn-primary flex-1 disabled:opacity-45"
          >
            <GitMerge size={15} />
            <span>
              {busy ? tr('جارٍ الدمج...', 'Fusion...') : tr('تأكيد الدمج', 'Confirmer la fusion')}
            </span>
          </button>
          <button type="button" disabled={busy} onClick={onClose} className="btn-ghost">
            {tr('إلغاء', 'Annuler')}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------- Edit Suggestion Modal (change items or surviving target before merge) ----------

export function EditSuggestionModal({
  open,
  suggestion,
  areas,
  pbos,
  onProceed,
  onClose,
}: {
  open: boolean;
  suggestion: OrganizationSuggestionItem | null;
  areas: Area[];
  pbos: Pbo[];
  onProceed: (payload: {
    kind: 'area' | 'pbo';
    ids: string[];
    targetId: string;
  }) => void;
  onClose: () => void;
}) {
  const { tr } = useLanguage();
  const isArea = suggestion?.kind === 'similar_areas';

  const candidates = useMemo(() => {
    if (!suggestion) return [];
    if (suggestion.kind === 'similar_areas') {
      return areas.map((a) => ({ id: a.id, label: a.code }));
    }
    return pbos
      .filter((p) => p.areaId === suggestion.area.id)
      .map((p) => ({ id: p.id, label: `PBO ${p.number}` }));
  }, [suggestion, areas, pbos]);

  const initialFirst = suggestion
    ? suggestion.kind === 'similar_areas'
      ? suggestion.areas[0].id
      : suggestion.pbos[0]?.id ?? ''
    : '';
  const initialSecond = suggestion
    ? suggestion.kind === 'similar_areas'
      ? suggestion.areas[1].id
      : suggestion.pbos[1]?.id ?? ''
    : '';

  const [firstId, setFirstId] = useState(initialFirst);
  const [secondId, setSecondId] = useState(initialSecond);
  const [targetSide, setTargetSide] = useState<'first' | 'second'>('first');

  if (!open || !suggestion) return null;

  const effectiveFirst = candidates.some((c) => c.id === firstId) ? firstId : initialFirst;
  const effectiveSecond = candidates.some((c) => c.id === secondId) ? secondId : initialSecond;
  const sameSelected = !effectiveFirst || !effectiveSecond || effectiveFirst === effectiveSecond;
  const targetId = targetSide === 'first' ? effectiveFirst : effectiveSecond;
  const firstLabel = candidates.find((c) => c.id === effectiveFirst)?.label ?? '';
  const secondLabel = candidates.find((c) => c.id === effectiveSecond)?.label ?? '';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-3"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-navy-850 border border-navy-600/80 rounded-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2 px-4 py-3.5 border-b border-navy-600/60">
          <div className="flex items-center gap-2">
            <Pencil size={17} className="text-cyan-400" />
            <h3 className="text-sm font-extrabold text-gray-100">
              {isArea
                ? tr('تعديل اقتراح دمج الحيين', 'Modifier la fusion des zones')
                : tr('تعديل اقتراح دمج العلبتين', 'Modifier la fusion des PBO')}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-gray-400 hover:text-gray-100 hover:bg-navy-700"
            aria-label={tr('إغلاق', 'Fermer')}
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-4 space-y-3.5">
          {!isArea && (
            <p className="text-[11px] text-cyan-300 font-bold" dir="ltr">
              {suggestion.area.code} — {tr('العلب من نفس الحي فقط', 'PBO de la même zone uniquement')}
            </p>
          )}

          <div>
            <label className="label">{tr('العنصر الأول', 'Premier élément')}</label>
            <select
              dir="ltr"
              value={effectiveFirst}
              onChange={(e) => setFirstId(e.target.value)}
              className="input text-left"
            >
              {candidates.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="label">{tr('العنصر الثاني', 'Deuxième élément')}</label>
            <select
              dir="ltr"
              value={effectiveSecond}
              onChange={(e) => setSecondId(e.target.value)}
              className="input text-left"
            >
              {candidates.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>

          {sameSelected && (
            <p className="text-[11px] font-bold text-amber-300">
              {tr('اختر عنصرين مختلفين للمتابعة.', 'Choisissez deux éléments différents.')}
            </p>
          )}

          <div>
            <label className="label">{tr('الاسم الباقي بعد الدمج', 'Élément conservé')}</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setTargetSide('first')}
                className={`px-3 py-2 rounded-xl border text-xs font-bold truncate ${
                  targetSide === 'first'
                    ? 'bg-cyan-500/20 border-cyan-400/70 text-cyan-200'
                    : 'bg-navy-900 border-navy-600/70 text-gray-300'
                }`}
                dir="ltr"
              >
                {firstLabel || '—'}
              </button>
              <button
                type="button"
                onClick={() => setTargetSide('second')}
                className={`px-3 py-2 rounded-xl border text-xs font-bold truncate ${
                  targetSide === 'second'
                    ? 'bg-cyan-500/20 border-cyan-400/70 text-cyan-200'
                    : 'bg-navy-900 border-navy-600/70 text-gray-300'
                }`}
                dir="ltr"
              >
                {secondLabel || '—'}
              </button>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 p-4 border-t border-navy-600/60 bg-navy-900/40">
          <button
            type="button"
            disabled={sameSelected}
            onClick={() =>
              onProceed({
                kind: isArea ? 'area' : 'pbo',
                ids: [effectiveFirst, effectiveSecond],
                targetId,
              })
            }
            className="btn-primary flex-1 disabled:opacity-45"
          >
            <GitMerge size={15} />
            <span>{tr('متابعة إلى التأكيد', 'Continuer vers confirmation')}</span>
          </button>
          <button type="button" onClick={onClose} className="btn-ghost">
            {tr('إلغاء', 'Annuler')}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------- «الاقتراحات المتجاهلة» Screen ----------

export function IgnoredSuggestionsScreen({
  items,
  onRestore,
  onClose,
}: {
  items: IgnoredSuggestion[];
  onRestore: (key: string) => void;
  onClose: () => void;
}) {
  const { lang, tr } = useLanguage();

  const sorted = useMemo(
    () => [...items].sort((a, b) => b.ignoredAt - a.ignoredAt),
    [items]
  );

  return (
    <FormShell
      title={tr('الاقتراحات المتجاهلة', 'Suggestions ignorées')}
      onClose={onClose}
      actions={
        <button type="button" onClick={onClose} className="btn-ghost w-full">
          {tr('رجوع', 'Retour')}
        </button>
      }
    >
      <p className="text-xs text-gray-400 leading-relaxed">
        {tr(
          'هذه الاقتراحات مخفية نهائياً ولن تظهر مجدداً حتى لو تكرر الاستيراد. اضغط «استعادة» لإعادة عرض أي اقتراح إذا بقي سببه قائماً.',
          'Ces suggestions sont masquées définitivement. Cliquez sur « Restaurer » pour les réafficher si la cause existe toujours.'
        )}
      </p>

      {sorted.length === 0 ? (
        <div className="card p-6 text-center space-y-2">
          <EyeOff size={26} className="text-gray-600 mx-auto" />
          <p className="text-sm font-bold text-gray-300">
            {tr('لا توجد اقتراحات متجاهلة', 'Aucune suggestion ignorée')}
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {sorted.map((item) => (
            <div key={item.key} className="card p-3.5 flex items-center justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span
                    className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md border ${
                      item.kind === 'similar_areas'
                        ? 'bg-purple-500/15 border-purple-500/35 text-purple-200'
                        : item.kind === 'similar_pbo_pair'
                          ? 'bg-cyan-500/15 border-cyan-500/35 text-cyan-200'
                          : item.kind === 'proximity_pbo'
                            ? 'bg-sky-500/15 border-sky-500/35 text-sky-200'
                            : 'bg-amber-500/15 border-amber-500/35 text-amber-200'
                    }`}
                  >
                    {item.kind === 'similar_areas'
                      ? tr('أحياء متقاربة', 'Zones similaires')
                      : item.kind === 'similar_pbo_pair'
                        ? tr('تشابه PBO', 'PBO similaire')
                        : item.kind === 'proximity_pbo'
                          ? tr('قرب < 15 م', 'Proximité < 15 m')
                          : tr('PBO مكرر', 'PBO en doublon')}
                  </span>
                  {item.areaCode && item.kind !== 'similar_areas' && (
                    <span dir="ltr" className="text-[10px] font-semibold text-cyan-300">
                      {item.areaCode}
                    </span>
                  )}
                  <span className="text-[10px] text-gray-500 tabular-nums">
                    {formatShortDateLocalized(item.ignoredAt, lang)}
                  </span>
                </div>
                <p className="text-sm font-extrabold text-gray-100 truncate" dir="ltr">
                  {item.itemLabels.join('  ↔  ')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onRestore(item.key)}
                className="px-2.5 py-1.5 rounded-lg bg-cyan-500/15 border border-cyan-500/40 text-cyan-200 hover:bg-cyan-500/25 text-[11px] font-bold inline-flex items-center gap-1 shrink-0"
              >
                <RotateCcw size={12} />
                <span>{tr('استعادة', 'Restaurer')}</span>
              </button>
            </div>
          ))}
        </div>
      )}
    </FormShell>
  );
}

// ---------- «قواعد الدمج» Screen ----------

export function MergeRulesScreen({
  rules,
  areas,
  pbos,
  onDeleteRule,
  onRulesChanged,
  onClose,
}: {
  rules: MergeRule[];
  areas: Area[];
  pbos: Pbo[];
  onDeleteRule: (ruleId: string) => Promise<void>;
  onRulesChanged?: () => Promise<void> | void;
  onClose: () => void;
}) {
  const { lang, tr } = useLanguage();
  const [filter, setFilter] = useState<'all' | 'area' | 'pbo' | 'suggest'>('all');
  const [pendingDelete, setPendingDelete] = useState<MergeRule | null>(null);
  const [editingRule, setEditingRule] = useState<MergeRule | null>(null);
  const [editOldName, setEditOldName] = useState('');
  const [editTargetName, setEditTargetName] = useState('');
  const [editAreaCode, setEditAreaCode] = useState('');
  const [editMode, setEditMode] = useState<MergeRuleMode>('suggest');
  const [editDecision, setEditDecision] = useState<MergeRuleDecision>('merge');
  const [busyId, setBusyId] = useState<string | null>(null);

  const areaById = useMemo(() => new Map(areas.map((a) => [a.id, a])), [areas]);
  const pboById = useMemo(() => new Map(pbos.map((p) => [p.id, p])), [pbos]);

  const filteredRules = useMemo(() => {
    const sorted = [...rules].sort((a, b) => b.createdAt - a.createdAt);
    if (filter === 'all') return sorted;
    if (filter === 'suggest') return sorted.filter((r) => r.mode === 'suggest');
    return sorted.filter((r) => r.kind === filter);
  }, [rules, filter]);

  const areaRulesCount = rules.filter((r) => r.kind === 'area').length;
  const pboRulesCount = rules.filter((r) => r.kind === 'pbo').length;
  const suggestRulesCount = rules.filter((r) => r.mode === 'suggest').length;

  const decisionLabel = (d?: MergeRuleDecision) => {
    if (d === 'merge') return tr('دمج', 'Fusion');
    if (d === 'rename') return tr('تعديل', 'Renommer');
    if (d === 'new_box') return tr('صندوق جديد', 'Nouveau PBO');
    if (d === 'ignore') return tr('تجاهل', 'Ignorer');
    return null;
  };

  const openEditRule = (rule: MergeRule) => {
    setEditingRule(rule);
    setEditOldName(rule.oldName);
    setEditTargetName(rule.targetName);
    setEditAreaCode(rule.areaCode ?? '');
    setEditMode(rule.mode === 'suggest' ? 'suggest' : 'auto');
    setEditDecision(rule.decision ?? 'merge');
  };

  const handleSaveRuleEdit = async () => {
    if (!editingRule || !editOldName.trim() || !editTargetName.trim()) return;
    setBusyId(editingRule.id);
    try {
      updateMergeRuleEntry(editingRule.id, {
        oldName: editOldName,
        targetName: editTargetName,
        mode: editMode,
        decision: editDecision,
        ...(editingRule.kind === 'pbo' ? { areaCode: editAreaCode } : {}),
      });
      await onRulesChanged?.();
      setEditingRule(null);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <FormShell
      title={tr('قواعد الدمج والتسمية', 'Règles de fusion et nommage')}
      onClose={onClose}
      actions={
        <button type="button" onClick={onClose} className="btn-ghost w-full">
          {tr('رجوع', 'Retour')}
        </button>
      }
    >
      <p className="text-xs text-gray-400 leading-relaxed">
        {tr(
          'قواعد التسمية تظهر كاقتراح جاهز فقط ولا تُطبّق بصمت. أما قواعد الدمج القديمة فيؤدي حذفها إلى فصل الاسم القديم وإعادة سجلاته.',
          'Les règles de nommage sont proposées sans application automatique. Supprimer une ancienne règle de fusion restaure ses données.'
        )}
      </p>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
        {(
          [
            { key: 'all', label: tr(`الكل (${rules.length})`, `Tout (${rules.length})`) },
            { key: 'suggest', label: tr(`قواعد التسمية (${suggestRulesCount})`, `Nommage (${suggestRulesCount})`) },
            { key: 'area', label: tr(`الأحياء (${areaRulesCount})`, `Zones (${areaRulesCount})`) },
            { key: 'pbo', label: tr(`PBO (${pboRulesCount})`, `PBO (${pboRulesCount})`) },
          ] as const
        ).map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setFilter(tab.key)}
            className={`text-[11px] font-bold py-2 px-2 rounded-xl border transition-colors truncate ${
              filter === tab.key
                ? tab.key === 'suggest'
                  ? 'bg-[#39FF14]/15 border-[#39FF14]/60 text-[#39FF14]'
                  : 'bg-cyan-500/20 border-cyan-500/50 text-cyan-300'
                : 'bg-navy-800/70 border-navy-600/60 text-gray-400'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {filteredRules.length === 0 ? (
        <div className="card p-6 text-center space-y-2">
          <GitMerge size={26} className="text-gray-600 mx-auto" />
          <p className="text-sm font-bold text-gray-300">
            {tr('لا توجد قواعد محفوظة', 'Aucune règle enregistrée')}
          </p>
          <p className="text-xs text-gray-500">
            {tr(
              'عند دمج حيين أو تذكّر قرار من شاشة الاقتراحات ستظهر القاعدة هنا.',
              'Les fusions manuelles et décisions mémorisées apparaîtront ici.'
            )}
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {filteredRules.map((rule) => {
            const isSuggest = rule.mode === 'suggest';
            const liveTargetName = isSuggest
              ? rule.targetName
              : rule.kind === 'area'
                ? areaById.get(rule.targetId)?.code ?? rule.targetName
                : pboById.get(rule.targetId)?.number ?? rule.targetName;
            const areaLabel = rule.areaCode ?? (rule.areaId ? areaById.get(rule.areaId)?.code : undefined);
            const decLabel = decisionLabel(rule.decision);

            return (
              <div
                key={rule.id}
                className={`card p-3.5 space-y-2 ${isSuggest ? 'border-[#39FF14]/30' : ''}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md border ${
                          rule.kind === 'area'
                            ? 'bg-cyan-500/15 border-cyan-500/35 text-cyan-300'
                            : 'bg-purple-500/15 border-purple-500/35 text-purple-300'
                        }`}
                      >
                        {rule.kind === 'area' ? tr('حي', 'Zone') : 'PBO'}
                      </span>
                      <span
                        className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md border ${
                          isSuggest
                            ? 'bg-[#39FF14]/15 border-[#39FF14]/50 text-[#39FF14]'
                            : 'bg-amber-500/15 border-amber-500/35 text-amber-200'
                        }`}
                      >
                        {isSuggest
                          ? tr('اقتراح جاهز فقط', 'Suggestion seule')
                          : tr('تلقائي', 'Auto')}
                      </span>
                      {decLabel && (
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md border bg-navy-900 border-navy-600/70 text-gray-200">
                          {decLabel}
                        </span>
                      )}
                      {areaLabel && rule.kind === 'pbo' && (
                        <span dir="ltr" className="text-[10px] font-semibold text-gray-400">
                          {areaLabel}
                        </span>
                      )}
                      <span className="text-[10px] text-gray-500 tabular-nums">
                        {formatShortDateLocalized(rule.createdAt, lang)}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 text-sm font-extrabold flex-wrap" dir="ltr">
                      <span className="text-amber-300">
                        {rule.kind === 'pbo' ? `PBO ${rule.oldName}` : rule.oldName}
                      </span>
                      <ArrowLeft size={14} className="text-cyan-400 rotate-180" />
                      <span className="text-emerald-300">
                        {rule.kind === 'pbo' ? `PBO ${liveTargetName}` : liveTargetName}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-1.5 pt-1">
                  <button
                    type="button"
                    disabled={busyId === rule.id}
                    onClick={() => openEditRule(rule)}
                    className="px-2.5 py-1.5 rounded-lg bg-cyan-500/10 border border-cyan-500/35 text-cyan-200 hover:bg-cyan-500/20 text-[11px] font-bold inline-flex items-center gap-1"
                  >
                    <Pencil size={12} />
                    <span>{tr('تعديل', 'Modifier')}</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyId === rule.id}
                    onClick={() => setPendingDelete(rule)}
                    className="px-2.5 py-1.5 rounded-lg bg-red-500/10 border border-red-500/30 text-red-300 hover:bg-red-500/20 text-[11px] font-bold inline-flex items-center gap-1 shrink-0"
                  >
                    {busyId === rule.id ? (
                      <Undo2 size={13} className="animate-spin" />
                    ) : (
                      <Trash2 size={13} />
                    )}
                    <span>
                      {isSuggest ? tr('حذف', 'Supprimer') : tr('حذف وتراجع', 'Supprimer')}
                    </span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Inline Edit Rule Modal */}
      {editingRule && (
        <div
          className="fixed inset-0 z-[110] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-3"
          onClick={() => setEditingRule(null)}
        >
          <div
            className="w-full max-w-md bg-navy-850 border border-navy-600/80 rounded-2xl shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-navy-600/60">
              <h3 className="text-sm font-extrabold text-gray-100">
                {tr('تعديل القاعدة', 'Modifier la règle')}
              </h3>
              <button
                type="button"
                onClick={() => setEditingRule(null)}
                className="p-1 rounded-lg text-gray-400 hover:text-gray-100 hover:bg-navy-700"
              >
                <X size={17} />
              </button>
            </div>
            <div className="p-4 space-y-3">
              <div>
                <label className="label">{tr('الاسم القديم / الوارد', 'Ancien nom')}</label>
                <input
                  dir="ltr"
                  className="input text-left"
                  value={editOldName}
                  onChange={(e) => setEditOldName(e.target.value)}
                />
              </div>
              <div>
                <label className="label">{tr('الاسم المقترح / الهدف', 'Nom cible')}</label>
                <input
                  dir="ltr"
                  className="input text-left"
                  value={editTargetName}
                  onChange={(e) => setEditTargetName(e.target.value)}
                />
              </div>
              {editingRule.kind === 'pbo' && (
                <div>
                  <label className="label">{tr('الحي (اختياري)', 'Zone (optionnel)')}</label>
                  <input
                    dir="ltr"
                    className="input text-left"
                    value={editAreaCode}
                    onChange={(e) => setEditAreaCode(e.target.value)}
                  />
                </div>
              )}
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="label">{tr('طريقة التطبيق', 'Mode')}</label>
                  <select
                    className="input"
                    value={editMode}
                    onChange={(e) => setEditMode(e.target.value as MergeRuleMode)}
                  >
                    <option value="suggest">{tr('اقتراح جاهز فقط', 'Suggestion seule')}</option>
                    <option value="auto">{tr('تلقائي', 'Auto')}</option>
                  </select>
                </div>
                <div>
                  <label className="label">{tr('القرار', 'Décision')}</label>
                  <select
                    className="input"
                    value={editDecision}
                    onChange={(e) => setEditDecision(e.target.value as MergeRuleDecision)}
                  >
                    <option value="merge">{tr('دمج', 'Fusion')}</option>
                    <option value="rename">{tr('تعديل', 'Renommer')}</option>
                    <option value="new_box">{tr('صندوق جديد', 'Nouveau PBO')}</option>
                    <option value="ignore">{tr('تجاهل', 'Ignorer')}</option>
                  </select>
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2 p-4 border-t border-navy-600/60 bg-navy-900/40">
              <button
                type="button"
                disabled={busyId === editingRule.id || !editOldName.trim() || !editTargetName.trim()}
                onClick={() => void handleSaveRuleEdit()}
                className="btn-primary flex-1 disabled:opacity-45"
              >
                <Check size={15} />
                <span>{tr('حفظ التعديل', 'Enregistrer')}</span>
              </button>
              <button
                type="button"
                onClick={() => setEditingRule(null)}
                className="btn-ghost"
              >
                {tr('إلغاء', 'Annuler')}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title={
          pendingDelete?.mode === 'suggest'
            ? tr('حذف قاعدة التسمية', 'Supprimer la règle de nommage')
            : tr('حذف قاعدة الدمج والتراجع', 'Supprimer la règle et annuler')
        }
        message={
          pendingDelete?.mode === 'suggest'
            ? tr(
                `سيتم حذف قاعدة التسمية «${pendingDelete.oldName} ← ${pendingDelete.targetName}» دون المساس بالصناديق الموجودة.`,
                `La règle « ${pendingDelete.oldName} → ${pendingDelete.targetName} » sera supprimée sans modifier les PBO existants.`
              )
            : pendingDelete?.kind === 'area'
              ? tr(
                  `سيتم فصل الحي «${pendingDelete.oldName}» عن «${pendingDelete.targetName}» وإعادة علب PBO والسجلات الأصلية إليه.`,
                  `La zone « ${pendingDelete.oldName} » sera séparée de « ${pendingDelete.targetName} » avec restauration de ses PBO et dossiers d'origine.`
                )
              : tr(
                  `سيتم فصل PBO ${pendingDelete?.oldName} عن PBO ${pendingDelete?.targetName} وإعادة السجلات الأصلية إليه.`,
                  `Le PBO ${pendingDelete?.oldName} sera séparé de PBO ${pendingDelete?.targetName} avec restauration de ses dossiers d'origine.`
                )
        }
        onConfirm={async () => {
          if (!pendingDelete) return;
          const target = pendingDelete;
          setPendingDelete(null);
          setBusyId(target.id);
          try {
            if (target.mode === 'suggest') {
              deleteSuggestRuleOnly(target.id);
              await onRulesChanged?.();
            } else {
              await onDeleteRule(target.id);
            }
          } finally {
            setBusyId(null);
          }
        }}
        onCancel={() => setPendingDelete(null)}
      />
    </FormShell>
  );
}
