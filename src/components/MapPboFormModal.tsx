import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Check, Link2, MapPin, Plus, RefreshCw, X } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { resolvePboThroughRules } from '../lib/areaPboRules';
import {
  filterAreaSuggestions,
  findExactAreaByText,
  findExactPboInArea,
  findPboSuggestions,
} from '../lib/mapPboHelpers';
import { formatCoords, hasPboLocation } from '../lib/pboLocation';
import { findSuggestionsForCandidate } from '../lib/pboSuggestions';
import { clearPboLocation, deletePbo, saveArea, savePbo, savePboLocation } from '../lib/repo';
import type { Area, IgnoredSuggestion, MergeRule, Pbo } from '../lib/types';
import {
  SuggestionBulbButton,
  SuggestionsPanelModal,
} from './SuggestionBulbModal';

interface MapPboFormModalProps {
  open: boolean;
  editingPbo: Pbo | null;
  coords: { lat: number; lng: number } | null;
  initialAreaId?: string;
  initialAreaText?: string;
  initialNumber?: string;
  areas: Area[];
  pbos: Pbo[];
  mergeRules: MergeRule[];
  ignoredSuggestions: IgnoredSuggestion[];
  openFaultCountByPboId: Map<string, number>;
  nearestSuggestion: { area: Area; distanceMeters: number } | null;
  onClose: () => void;
  onSaved: (saved: Pbo, message: string) => Promise<void> | void;
  onDeleted: (message: string) => Promise<void> | void;
  onRefreshData: () => Promise<void> | void;
}

export function MapPboFormModal({
  open,
  editingPbo,
  coords,
  initialAreaId = '',
  initialAreaText = '',
  initialNumber = '',
  areas,
  pbos,
  mergeRules,
  ignoredSuggestions,
  openFaultCountByPboId,
  nearestSuggestion,
  onClose,
  onSaved,
  onDeleted,
  onRefreshData,
}: MapPboFormModalProps) {
  const { tr } = useLanguage();

  const [areaText, setAreaText] = useState('');
  const [selectedAreaId, setSelectedAreaId] = useState('');
  const [numberText, setNumberText] = useState('');
  const [capacity, setCapacity] = useState<8 | 16>(8);
  const [note, setNote] = useState('');
  const [formCoords, setFormCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  // Dropdown visibility
  const [areaListOpen, setAreaListOpen] = useState(false);
  const [numberListOpen, setNumberListOpen] = useState(false);

  // Explicit confirmations
  const [confirmNewAreaOpen, setConfirmNewAreaOpen] = useState(false);
  const [confirmReplaceOpen, setConfirmReplaceOpen] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState<'none' | 'location' | 'box'>('none');

  // Suggestions lightbulb modal
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);

  // Track which existing matched box we already hydrated ports/note from so user edits are preserved
  const hydratedMatchIdRef = useRef<string | null>(null);
  const areaInputRef = useRef<HTMLInputElement | null>(null);
  const numberInputRef = useRef<HTMLInputElement | null>(null);

  // Initialize fields whenever the modal opens or switches target
  useEffect(() => {
    if (!open) return;
    setError('');
    setSaving(false);
    setConfirmNewAreaOpen(false);
    setConfirmReplaceOpen(false);
    setDeleteConfirm('none');
    setAreaListOpen(false);
    setNumberListOpen(false);
    setSuggestionsOpen(false);
    setFormCoords(coords);

    if (editingPbo) {
      const areaObj = areas.find((a) => a.id === editingPbo.areaId);
      setSelectedAreaId(editingPbo.areaId);
      setAreaText(areaObj?.code ?? '');
      setNumberText(editingPbo.number);
      setCapacity(editingPbo.capacity === 16 ? 16 : 8);
      setNote(editingPbo.locationNote ?? '');
      hydratedMatchIdRef.current = editingPbo.id;
    } else {
      const preArea = initialAreaId ? areas.find((a) => a.id === initialAreaId) : undefined;
      setSelectedAreaId(preArea?.id ?? '');
      setAreaText(preArea?.code ?? initialAreaText);
      setNumberText(initialNumber);
      setCapacity(8);
      setNote('');
      hydratedMatchIdRef.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editingPbo?.id, coords?.lat, coords?.lng, initialAreaId, initialAreaText, initialNumber]);

  const trimmedArea = areaText.trim();
  const trimmedNumber = numberText.trim();

  // Resolve selected area strictly (exact selection or strict normalizeAreaKey match)
  const resolvedArea = useMemo(() => {
    if (selectedAreaId) {
      const byId = areas.find((a) => a.id === selectedAreaId);
      if (byId && byId.code.trim().toLowerCase() === trimmedArea.toLowerCase()) return byId;
    }
    return findExactAreaByText(trimmedArea, areas);
  }, [selectedAreaId, trimmedArea, areas]);

  const isNewAreaName = Boolean(!editingPbo && trimmedArea && !resolvedArea);

  const areaSuggestions = useMemo(
    () => filterAreaSuggestions(areaText, areas, 30),
    [areaText, areas]
  );

  const numberSuggestionsData = useMemo(
    () =>
      findPboSuggestions({
        area: resolvedArea,
        numberQuery: numberText,
        areas,
        pbos,
        excludePboId: editingPbo?.id,
        limit: 40,
      }),
    [resolvedArea, numberText, areas, pbos, editingPbo?.id]
  );

  // Strict exact match in the chosen area (add mode only)
  const exactExistingPbo = useMemo(() => {
    if (editingPbo) return null;
    return findExactPboInArea(resolvedArea, trimmedNumber, pbos) ?? null;
  }, [editingPbo, resolvedArea, trimmedNumber, pbos]);

  const existingHasLocation = Boolean(exactExistingPbo && hasPboLocation(exactExistingPbo));

  // Auto-hydrate ports & note from exactExistingPbo when the user selects/matches it
  useEffect(() => {
    if (!open || editingPbo) return;
    if (exactExistingPbo) {
      if (hydratedMatchIdRef.current !== exactExistingPbo.id) {
        hydratedMatchIdRef.current = exactExistingPbo.id;
        setCapacity(exactExistingPbo.capacity === 16 ? 16 : 8);
        setNote(exactExistingPbo.locationNote ?? '');
        setConfirmReplaceOpen(false);
        setConfirmNewAreaOpen(false);
        setError('');
      }
    } else if (hydratedMatchIdRef.current !== null) {
      hydratedMatchIdRef.current = null;
      setConfirmReplaceOpen(false);
    }
  }, [open, editingPbo, exactExistingPbo]);

  // Existing auto merge-rules hint (only applies rules where mode !== 'suggest')
  const mergeMatchHint = useMemo(() => {
    if (editingPbo || exactExistingPbo || !trimmedNumber || !resolvedArea) return null;
    const res = resolvePboThroughRules(
      trimmedNumber,
      [{ areaId: resolvedArea.id, areaCode: resolvedArea.code }],
      pbos,
      mergeRules
    );
    if (res.appliedRule && res.pbo) {
      return { rule: res.appliedRule, targetPbo: res.pbo };
    }
    return null;
  }, [editingPbo, exactExistingPbo, trimmedNumber, resolvedArea, pbos, mergeRules]);

  // Lightbulb suggestions using existing pboSuggestions.ts logic
  const suggestions = useMemo(() => {
    if (!open) return [];
    if (!trimmedArea && !trimmedNumber && !formCoords) return [];
    return findSuggestionsForCandidate(
      {
        id: editingPbo?.id ?? 'map-new-pbo',
        areaCode: trimmedArea,
        areaId: resolvedArea?.id,
        pboNumber: trimmedNumber,
        lat: formCoords?.lat,
        lng: formCoords?.lng,
        capacity,
        locationNote: note,
        existingPboId: editingPbo?.id ?? exactExistingPbo?.id,
      },
      areas,
      pbos,
      mergeRules,
      ignoredSuggestions
    );
  }, [
    open,
    editingPbo?.id,
    exactExistingPbo?.id,
    trimmedArea,
    trimmedNumber,
    resolvedArea?.id,
    formCoords,
    capacity,
    note,
    areas,
    pbos,
    mergeRules,
    ignoredSuggestions,
  ]);

  if (!open) return null;

  const existingOpenFaults = exactExistingPbo
    ? openFaultCountByPboId.get(exactExistingPbo.id) ?? 0
    : 0;

  const handleSelectArea = (area: Area) => {
    setSelectedAreaId(area.id);
    setAreaText(area.code);
    setAreaListOpen(false);
    setConfirmNewAreaOpen(false);
    setConfirmReplaceOpen(false);
    setError('');
  };

  const handleSelectNumberSuggestion = (pbo: Pbo, area: Area) => {
    setSelectedAreaId(area.id);
    setAreaText(area.code);
    setNumberText(pbo.number);
    setNumberListOpen(false);
    setAreaListOpen(false);
    setConfirmNewAreaOpen(false);
    setConfirmReplaceOpen(false);
    setError('');
  };

  const executeSave = async (allowCreateArea: boolean, allowReplaceLocation: boolean) => {
    if (!trimmedArea) {
      setError(tr('اكتب أو اختر الحي أولاً.', 'Saisissez ou choisissez une zone d’abord.'));
      areaInputRef.current?.focus();
      return;
    }
    if (!trimmedNumber) {
      setError(tr('رقم PBO مطلوب.', 'Numéro PBO requis.'));
      numberInputRef.current?.focus();
      return;
    }
    if (!formCoords) {
      setError(tr('الإحداثيات مفقودة.', 'Coordonnées manquantes.'));
      return;
    }

    // If user typed a brand-new area name, ALWAYS ask for confirmation first.
    if (!editingPbo && !resolvedArea && !allowCreateArea) {
      setConfirmNewAreaOpen(true);
      setError('');
      return;
    }

    // If matching existing box already has a location, ALWAYS confirm before replacing.
    if (!editingPbo && exactExistingPbo && existingHasLocation && !allowReplaceLocation) {
      setConfirmReplaceOpen(true);
      setError('');
      return;
    }

    setSaving(true);
    setError('');
    try {
      let targetAreaId = resolvedArea?.id ?? editingPbo?.areaId ?? '';
      let createdAreaCode = '';

      if (!targetAreaId) {
        try {
          const createdArea = await saveArea(trimmedArea);
          targetAreaId = createdArea.id;
          createdAreaCode = createdArea.code;
        } catch (err) {
          if ((err as Error).message === 'duplicate') {
            const existing = findExactAreaByText(trimmedArea, areas);
            if (!existing) throw err;
            targetAreaId = existing.id;
          } else {
            throw err;
          }
        }
      }

      let saved: Pbo;
      let toastMessage = '';

      if (!editingPbo && exactExistingPbo) {
        // Update existing PBO in place (never create a duplicate copy; preserve all faults & data)
        if (exactExistingPbo.capacity !== capacity) {
          await savePbo(
            exactExistingPbo.areaId,
            exactExistingPbo.number,
            capacity,
            exactExistingPbo.id
          );
        }
        saved = await savePboLocation(exactExistingPbo.id, {
          lat: formCoords.lat,
          lng: formCoords.lng,
          locationNote: note,
        });
        toastMessage = existingHasLocation
          ? tr(
              `تم استبدال موقع PBO ${saved.number} وتحديث بياناته.`,
              `Position de PBO ${saved.number} remplacée.`
            )
          : tr(
              `تم ربط الموقع بصندوق PBO ${saved.number} الموجود دون تكرار.`,
              `Position liée au PBO ${saved.number} existant.`
            );
      } else if (!editingPbo && mergeMatchHint?.targetPbo) {
        // Existing auto merge rule
        if (mergeMatchHint.targetPbo.capacity !== capacity) {
          await savePbo(
            mergeMatchHint.targetPbo.areaId,
            mergeMatchHint.targetPbo.number,
            capacity,
            mergeMatchHint.targetPbo.id
          );
        }
        saved = await savePboLocation(mergeMatchHint.targetPbo.id, {
          lat: formCoords.lat,
          lng: formCoords.lng,
          locationNote: note,
        });
        toastMessage = tr(
          `حسب قاعدة الدمج، تم تحديث موقع PBO ${saved.number}.`,
          `Selon la règle de fusion, PBO ${saved.number} a été mis à jour.`
        );
      } else {
        try {
          saved = await savePbo(
            targetAreaId,
            trimmedNumber,
            capacity,
            editingPbo?.id
          );
        } catch (err) {
          // Graceful fallback instead of rejecting with duplicate message
          if ((err as Error).message === 'duplicate') {
            const match = pbos.find(
              (p) => p.areaId === targetAreaId && p.number.trim() === trimmedNumber
            );
            if (!match) throw err;
            await savePbo(match.areaId, match.number, capacity, match.id);
            saved = match;
          } else {
            throw err;
          }
        }
        saved = await savePboLocation(saved.id, {
          lat: formCoords.lat,
          lng: formCoords.lng,
          locationNote: note,
          ...(editingPbo?.locationAccuracy !== undefined
            ? { locationAccuracy: editingPbo.locationAccuracy }
            : {}),
        });
        toastMessage = editingPbo
          ? tr(`تم تحديث PBO ${saved.number}.`, `PBO ${saved.number} mis à jour.`)
          : createdAreaCode
            ? tr(
                `تم إنشاء الحي "${createdAreaCode}" وإضافة PBO ${saved.number}.`,
                `Zone "${createdAreaCode}" créée et PBO ${saved.number} ajouté.`
              )
            : tr(`تمت إضافة PBO ${saved.number} على الخريطة.`, `PBO ${saved.number} ajouté.`);
      }

      setConfirmNewAreaOpen(false);
      setConfirmReplaceOpen(false);
      await onSaved(saved, toastMessage);
    } catch {
      setError(tr('تعذّر الحفظ. تحقق من البيانات وحاول مجدداً.', 'Impossible d’enregistrer.'));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (mode: 'location' | 'box') => {
    if (!editingPbo || saving) return;
    setSaving(true);
    try {
      if (mode === 'location') {
        await clearPboLocation(editingPbo.id);
        await onDeleted(tr('تم مسح موقع الصندوق (العلبة محفوظة).', 'Position supprimée.'));
      } else {
        await deletePbo(editingPbo.id);
        await onDeleted(tr('تم حذف صندوق PBO.', 'Boîte PBO supprimée.'));
      }
    } finally {
      setSaving(false);
      setDeleteConfirm('none');
    }
  };

  const primaryButtonLabel = (() => {
    if (saving) return tr('جارٍ الحفظ...', 'Enregistrement...');
    if (editingPbo) return tr('حفظ التعديلات', 'Enregistrer');
    if (exactExistingPbo) {
      return existingHasLocation
        ? tr('استبدال الموقع القديم', 'Remplacer la position')
        : tr('ربط الموقع بالصندوق', 'Lier la position au PBO');
    }
    return tr('حفظ الصندوق والموقع', 'Enregistrer');
  })();

  const modal = (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={editingPbo ? tr('تعديل صندوق PBO', 'Modifier PBO') : tr('إضافة صندوق PBO', 'Nouvelle boîte PBO')}
    >
      <div className="absolute inset-0 bg-black/75 backdrop-blur-sm" onClick={onClose} />
      <div className="relative z-10 w-full max-w-sm max-h-[90vh] overflow-y-auto rounded-3xl bg-navy-850 border border-navy-600/80 p-5 shadow-2xl space-y-3.5">
        {/* Header with #39FF14 Lightbulb */}
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-extrabold text-gray-100 truncate">
            {editingPbo
              ? tr(`تعديل PBO ${editingPbo.number}`, `Modifier PBO ${editingPbo.number}`)
              : tr('إضافة صندوق PBO', 'Nouvelle boîte PBO')}
          </p>
          <div className="flex items-center gap-1.5 shrink-0">
            <SuggestionBulbButton
              count={suggestions.length}
              size="sm"
              onClick={() => setSuggestionsOpen(true)}
            />
            <button
              type="button"
              onClick={onClose}
              aria-label={tr('إغلاق', 'Fermer')}
              className="w-8 h-8 rounded-xl bg-navy-700 text-gray-400 flex items-center justify-center"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {formCoords && (
          <p
            dir="ltr"
            className="text-[10.5px] font-mono text-gray-300 bg-navy-900/80 border border-navy-700/70 rounded-xl px-3 py-1.5 flex items-center gap-1.5"
          >
            <MapPin size={12} className="text-cyan-400 shrink-0" />
            <span>{formatCoords(formCoords.lat, formCoords.lng)}</span>
          </p>
        )}

        {/* Field 1: AREA FIRST (typing combobox, starts empty) */}
        <div className="relative">
          <div className="flex items-center justify-between gap-2 mb-1">
            <label className="block text-[11px] font-bold text-gray-200">
              {tr('1. الحي', '1. Zone')}
            </label>
            {isNewAreaName && (
              <span className="text-[10px] font-bold text-cyan-300">
                {tr('حي جديد (سيُطلب تأكيدك)', 'Nouvelle zone')}
              </span>
            )}
          </div>

          {!editingPbo && nearestSuggestion && resolvedArea?.id !== nearestSuggestion.area.id && (
            <button
              type="button"
              onClick={() => handleSelectArea(nearestSuggestion.area)}
              className="mb-1.5 inline-flex items-center gap-1.5 rounded-lg bg-cyan-500/12 border border-cyan-400/45 hover:bg-cyan-500/20 px-2.5 py-1 text-[10.5px] font-bold text-cyan-200 transition-colors"
            >
              <MapPin size={11} />
              <span>{tr('الأقرب:', 'Proche :')}</span>
              <span dir="ltr" className="text-cyan-100">
                {nearestSuggestion.area.code}
              </span>
            </button>
          )}

          <div className="relative">
            <input
              ref={areaInputRef}
              type="text"
              dir="ltr"
              value={areaText}
              onFocus={() => setAreaListOpen(true)}
              onBlur={() => window.setTimeout(() => setAreaListOpen(false), 160)}
              onChange={(e) => {
                setAreaText(e.target.value);
                setSelectedAreaId('');
                setConfirmNewAreaOpen(false);
                setConfirmReplaceOpen(false);
                setAreaListOpen(true);
                setError('');
              }}
              placeholder={tr('اكتب اسم الحي أو اختر...', 'Saisir ou choisir...')}
              className="w-full rounded-xl bg-navy-900 border border-navy-600 focus:border-cyan-400/70 focus:outline-none px-3 py-2.5 pe-8 text-xs text-gray-100"
            />
            {areaText && (
              <button
                type="button"
                aria-label={tr('مسح الحي', 'Effacer')}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setAreaText('');
                  setSelectedAreaId('');
                  setConfirmNewAreaOpen(false);
                  setConfirmReplaceOpen(false);
                  setAreaListOpen(true);
                  areaInputRef.current?.focus();
                }}
                className="absolute end-2 top-1/2 -translate-y-1/2 w-5 h-5 rounded-md text-gray-400 hover:text-gray-200 flex items-center justify-center"
              >
                <X size={13} />
              </button>
            )}
          </div>

          {areaListOpen && (areaSuggestions.length > 0 || isNewAreaName) && (
            <div className="mt-1 max-h-44 overflow-y-auto rounded-xl bg-navy-950 border border-navy-600/90 shadow-xl divide-y divide-navy-800/80">
              {areaSuggestions.map((area) => {
                const isSelected = resolvedArea?.id === area.id;
                return (
                  <button
                    key={area.id}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleSelectArea(area)}
                    className={`w-full px-3 py-2 text-start text-xs flex items-center justify-between gap-2 transition-colors ${
                      isSelected
                        ? 'bg-cyan-500/20 text-cyan-200 font-bold'
                        : 'text-gray-200 hover:bg-navy-800'
                    }`}
                  >
                    <span dir="ltr" className="truncate font-semibold">
                      {area.code}
                    </span>
                    {isSelected && <Check size={13} className="shrink-0 text-cyan-300" />}
                  </button>
                );
              })}
              {isNewAreaName && (
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setAreaListOpen(false);
                    setConfirmNewAreaOpen(true);
                  }}
                  className="w-full px-3 py-2 text-start text-xs flex items-center justify-between gap-2 text-cyan-300 hover:bg-navy-800"
                >
                  <span className="inline-flex items-center gap-1.5 truncate">
                    <Plus size={12} />
                    <span dir="ltr" className="font-bold">
                      {trimmedArea}
                    </span>
                  </span>
                  <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-cyan-500/15 border border-cyan-400/40 shrink-0">
                    {tr('حي جديد', 'Nouvelle')}
                  </span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Field 2: PBO NUMBER (suggestions scoped to chosen area, or all areas with area names) */}
        <div className="relative">
          <div className="flex items-center justify-between gap-2 mb-1">
            <label className="block text-[11px] font-bold text-gray-200">
              {tr('2. رقم PBO', '2. Numéro PBO')}
            </label>
            <span className="text-[10px] text-gray-400 truncate">
              {resolvedArea
                ? tr(`داخل ${resolvedArea.code}`, `Dans ${resolvedArea.code}`)
                : tr('كل الأحياء', 'Toutes zones')}
            </span>
          </div>

          <div className="relative">
            <input
              ref={numberInputRef}
              type="text"
              dir="ltr"
              value={numberText}
              onFocus={() => setNumberListOpen(true)}
              onBlur={() => window.setTimeout(() => setNumberListOpen(false), 160)}
              onChange={(e) => {
                setNumberText(e.target.value);
                setConfirmReplaceOpen(false);
                setNumberListOpen(true);
                setError('');
              }}
              placeholder="12"
              className="w-full rounded-xl bg-navy-900 border border-navy-600 focus:border-cyan-400/70 focus:outline-none px-3 py-2.5 pe-8 text-xs text-gray-100"
            />
            {numberText && (
              <button
                type="button"
                aria-label={tr('مسح الرقم', 'Effacer')}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setNumberText('');
                  setConfirmReplaceOpen(false);
                  setNumberListOpen(true);
                  numberInputRef.current?.focus();
                }}
                className="absolute end-2 top-1/2 -translate-y-1/2 w-5 h-5 rounded-md text-gray-400 hover:text-gray-200 flex items-center justify-center"
              >
                <X size={13} />
              </button>
            )}
          </div>

          {numberListOpen &&
            (numberSuggestionsData.items.length > 0 ||
              (trimmedNumber && !numberSuggestionsData.hasExactMatchInArea && !editingPbo)) && (
              <div className="mt-1 max-h-48 overflow-y-auto rounded-xl bg-navy-950 border border-navy-600/90 shadow-xl divide-y divide-navy-800/80">
                {trimmedNumber &&
                  resolvedArea &&
                  !numberSuggestionsData.hasExactMatchInArea &&
                  !editingPbo && (
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setNumberListOpen(false)}
                      className="w-full px-3 py-2 text-start text-xs flex items-center justify-between gap-2 text-cyan-200 hover:bg-navy-800"
                    >
                      <span dir="ltr" className="truncate font-bold">
                        {resolvedArea.code} · {trimmedNumber}
                      </span>
                      <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-cyan-500/15 border border-cyan-400/40 shrink-0">
                        {tr('جديد', 'Nouveau')}
                      </span>
                    </button>
                  )}

                {numberSuggestionsData.items.map(({ pbo, area, hasLocation }) => (
                  <button
                    key={pbo.id}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleSelectNumberSuggestion(pbo, area)}
                    className="w-full px-3 py-2 text-start text-xs flex items-center justify-between gap-2 hover:bg-navy-800 transition-colors"
                  >
                    <span dir="ltr" className="truncate font-bold text-gray-100">
                      {!resolvedArea && (
                        <span className="text-cyan-300 me-1.5">{area.code} ·</span>
                      )}
                      {pbo.number}
                    </span>
                    <span
                      className={`text-[9.5px] font-extrabold px-1.5 py-0.5 rounded border shrink-0 ${
                        hasLocation
                          ? 'bg-[#39FF14]/15 border-[#39FF14]/55 text-[#39FF14]'
                          : 'bg-amber-500/15 border-amber-400/50 text-amber-200'
                      }`}
                    >
                      {hasLocation
                        ? tr('له موقع', 'Localisé')
                        : tr('موجود بلا موقع', 'Sans position')}
                    </span>
                  </button>
                ))}

                {trimmedNumber && !resolvedArea && !editingPbo && (
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setNumberListOpen(false)}
                    className="w-full px-3 py-2 text-start text-xs flex items-center justify-between gap-2 text-cyan-200 hover:bg-navy-800"
                  >
                    <span dir="ltr" className="truncate font-bold">
                      {trimmedArea ? `${trimmedArea} · ` : ''}
                      {trimmedNumber}
                    </span>
                    <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-cyan-500/15 border border-cyan-400/40 shrink-0">
                      {tr('جديد', 'Nouveau')}
                    </span>
                  </button>
                )}
              </div>
            )}
        </div>

        {/* Exact Existing Box Notices (unlocated -> link | located -> replace) */}
        {exactExistingPbo && !existingHasLocation && (
          <div className="rounded-xl bg-emerald-500/12 border border-[#39FF14]/50 p-3 space-y-1 text-[11px]">
            <p className="font-extrabold text-[#39FF14] flex items-center gap-1.5">
              <Link2 size={13} className="shrink-0" />
              <span>{tr('ربط هذا الموقع بالصندوق الموجود؟', 'Lier cette position au PBO existant ?')}</span>
            </p>
            <p className="text-gray-300 leading-snug">
              {tr(
                `الصندوق ${resolvedArea?.code ?? ''} · PBO ${exactExistingPbo.number} موجود بلا موقع. سيُحفظ الموقع عليه نفسه دون نسخة ثانية وتبقى أعطاله وبياناته.`,
                `Le PBO ${exactExistingPbo.number} existe sans position. Elle y sera liée sans doublon.`
              )}
              {existingOpenFaults > 0
                ? ` (${tr(`${existingOpenFaults} عطل مفتوح`, `${existingOpenFaults} ouvert(s)`)})`
                : ''}
            </p>
          </div>
        )}

        {exactExistingPbo && existingHasLocation && (
          <div className="rounded-xl bg-amber-500/12 border border-amber-400/55 p-3 space-y-1 text-[11px]">
            <p className="font-extrabold text-amber-200 flex items-center gap-1.5">
              <RefreshCw size={13} className="shrink-0" />
              <span>{tr('استبدال الموقع القديم؟', 'Remplacer l’ancienne position ?')}</span>
            </p>
            <p dir="ltr" className="text-[10px] font-mono text-amber-100/90">
              {formatCoords(exactExistingPbo.lat as number, exactExistingPbo.lng as number)}
            </p>
            <p className="text-gray-300 leading-snug">
              {tr(
                'هذا الصندوق له موقع مسجّل مسبقاً. يمكنك تعديل المنافذ والملاحظة أدناه واستبدال الموقع القديم.',
                'Ce PBO a déjà une position. Confirmez pour la remplacer.'
              )}
            </p>
          </div>
        )}

        {/* Ports (editable for new & existing boxes) */}
        <div className="grid grid-cols-2 gap-2">
          {([8, 16] as const).map((cap) => (
            <button
              key={cap}
              type="button"
              onClick={() => setCapacity(cap)}
              className={`py-2 rounded-xl border text-xs font-bold transition-colors ${
                capacity === cap
                  ? 'bg-cyan-500/20 border-cyan-400/60 text-cyan-200'
                  : 'bg-navy-900 border-navy-700 text-gray-400'
              }`}
            >
              {cap} {tr('منافذ', 'ports')}
            </button>
          ))}
        </div>

        {/* Note (editable for new & existing boxes) */}
        <div>
          <label className="block text-[11px] font-semibold text-gray-300 mb-1">
            {tr('ملاحظة (اختيارية)', 'Note (optionnelle)')}
          </label>
          <textarea
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={tr('مثال: قرب العمود الأزرق / بوابة المدرسة', 'Ex: près du poteau bleu')}
            className="w-full rounded-xl bg-navy-900 border border-navy-600 px-3 py-2 text-xs text-gray-100 resize-none focus:border-cyan-400/70 focus:outline-none"
          />
        </div>

        {mergeMatchHint && (
          <p className="text-[11px] text-amber-200 bg-amber-500/10 border border-amber-400/35 rounded-xl px-3 py-2 leading-snug">
            {tr(
              `حسب قاعدة الدمج، سيُربط هذا الرقم بعلبة PBO ${mergeMatchHint.targetPbo.number} ويُحدّث موقعها دون تكرار.`,
              `Selon la règle de fusion, la position de PBO ${mergeMatchHint.targetPbo.number} sera mise à jour.`
            )}
          </p>
        )}

        {/* Confirmation: New Area creation */}
        {confirmNewAreaOpen && isNewAreaName && (
          <div className="rounded-xl bg-cyan-500/12 border border-cyan-400/55 p-3 space-y-2">
            <p className="text-[11.5px] font-bold text-cyan-100 leading-snug flex items-start gap-1.5">
              <AlertTriangle size={14} className="shrink-0 mt-0.5 text-cyan-300" />
              <span>
                {tr(
                  `الحي «${trimmedArea}» غير موجود. هل تريد إنشاء حي جديد بهذا الاسم وإضافة الصندوق فيه؟`,
                  `La zone « ${trimmedArea} » n’existe pas. Voulez-vous la créer ?`
                )}
              </span>
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => void executeSave(true, false)}
                className="flex-1 h-9 rounded-xl bg-cyan-500/25 border border-cyan-400/70 text-cyan-100 text-xs font-extrabold"
              >
                {tr('تأكيد إنشاء الحي', 'Créer la zone')}
              </button>
              <button
                type="button"
                onClick={() => setConfirmNewAreaOpen(false)}
                className="h-9 px-3 rounded-xl bg-navy-800 border border-navy-600 text-gray-300 text-xs font-bold"
              >
                {tr('إلغاء', 'Annuler')}
              </button>
            </div>
          </div>
        )}

        {/* Confirmation: Replace existing location */}
        {confirmReplaceOpen && exactExistingPbo && existingHasLocation && (
          <div className="rounded-xl bg-amber-500/15 border border-amber-400/65 p-3 space-y-2">
            <p className="text-[11.5px] font-bold text-amber-100 leading-snug">
              {tr(
                `تأكيد استبدال الموقع القديم لصندوق ${resolvedArea?.code ?? ''} · PBO ${exactExistingPbo.number}؟`,
                `Confirmer le remplacement de la position de PBO ${exactExistingPbo.number} ?`
              )}
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => void executeSave(true, true)}
                className="flex-1 h-9 rounded-xl bg-amber-500/30 border border-amber-300/70 text-amber-100 text-xs font-extrabold"
              >
                {tr('نعم، استبدل الموقع', 'Oui, remplacer')}
              </button>
              <button
                type="button"
                onClick={() => setConfirmReplaceOpen(false)}
                className="h-9 px-3 rounded-xl bg-navy-800 border border-navy-600 text-gray-300 text-xs font-bold"
              >
                {tr('إلغاء', 'Annuler')}
              </button>
            </div>
          </div>
        )}

        {error && (
          <p className="text-[11px] text-red-300 bg-red-500/10 border border-red-400/35 rounded-xl px-3 py-2">
            {error}
          </p>
        )}

        {!confirmNewAreaOpen && !confirmReplaceOpen && (
          <button
            type="button"
            disabled={saving}
            onClick={() => void executeSave(false, false)}
            className={`w-full min-h-[42px] rounded-xl border text-xs font-extrabold disabled:opacity-50 transition-colors ${
              exactExistingPbo && existingHasLocation
                ? 'bg-amber-500/20 border-amber-400/65 text-amber-200'
                : 'bg-[#39FF14]/20 border-[#39FF14]/65 text-[#39FF14]'
            }`}
          >
            {primaryButtonLabel}
          </button>
        )}

        {editingPbo && (
          <div className="pt-2 border-t border-navy-700/70 space-y-2">
            {deleteConfirm === 'none' ? (
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setDeleteConfirm('location')}
                  className="flex-1 h-9 rounded-xl bg-amber-500/10 border border-amber-500/35 text-amber-200 text-[11px] font-bold"
                >
                  {tr('حذف الموقع فقط', 'Effacer position')}
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteConfirm('box')}
                  className="flex-1 h-9 rounded-xl bg-red-500/10 border border-red-500/35 text-red-300 text-[11px] font-bold"
                >
                  {tr('حذف العلبة', 'Supprimer PBO')}
                </button>
              </div>
            ) : (
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void handleDelete(deleteConfirm)}
                  className="flex-1 h-9 rounded-xl bg-red-500/25 border border-red-400/60 text-red-100 text-xs font-extrabold"
                >
                  {deleteConfirm === 'location'
                    ? tr('تأكيد مسح الموقع', 'Confirmer')
                    : tr('تأكيد حذف العلبة', 'Confirmer')}
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteConfirm('none')}
                  className="h-9 px-3 rounded-xl bg-navy-800 text-gray-300 text-xs font-bold"
                >
                  {tr('إلغاء', 'Annuler')}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      <SuggestionsPanelModal
        open={suggestionsOpen}
        title={tr('اقتراحات تشابه الصندوق', 'Suggestions PBO')}
        suggestions={suggestions}
        onClose={() => setSuggestionsOpen(false)}
        onApplyMerge={(_, payload) => {
          const matchedArea = areas.find(
            (a) =>
              a.id === payload.areaId ||
              a.code.toLowerCase() === payload.areaCode.toLowerCase()
          );
          setSelectedAreaId(matchedArea?.id ?? '');
          setAreaText(matchedArea?.code ?? payload.areaCode);
          setNumberText(payload.pboNumber);
          if (payload.lat !== undefined && payload.lng !== undefined) {
            setFormCoords({ lat: payload.lat, lng: payload.lng });
          }
          setCapacity(payload.capacity === 16 ? 16 : 8);
          setNote(payload.locationNote);
          setSuggestionsOpen(false);
          if (payload.rememberRule) void onRefreshData();
        }}
        onApplyEdit={(_, payload) => {
          const matchedArea = areas.find(
            (a) => a.code.toLowerCase() === payload.areaCode.toLowerCase()
          );
          setSelectedAreaId(matchedArea?.id ?? '');
          setAreaText(matchedArea?.code ?? payload.areaCode);
          setNumberText(payload.pboNumber);
          if (payload.capacity === 8 || payload.capacity === 16) {
            setCapacity(payload.capacity);
          }
          if (payload.locationNote !== undefined) {
            setNote(payload.locationNote);
          }
          setSuggestionsOpen(false);
          if (payload.rememberRule) void onRefreshData();
        }}
        onApplyNewBox={(_, rememberRule) => {
          setSuggestionsOpen(false);
          if (rememberRule) void onRefreshData();
        }}
        onManualEdit={() => setSuggestionsOpen(false)}
        onIgnored={() => void onRefreshData()}
      />
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modal, document.body) : modal;
}
