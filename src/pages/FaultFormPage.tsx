import { useState, useMemo, useRef, useEffect } from 'react';
import { Save, Plus, Pencil, Trash2, Settings2, MapPin, ChevronDown, History, CheckCircle2, Signal } from 'lucide-react';
import { FormShell } from '../components/FormShell';
import { PhotoPicker } from '../components/PhotoPicker';
import { useData } from '../context/DataContext';
import { useLanguage } from '../context/LanguageContext';
import { formatShortDateLocalized } from '../lib/i18n';
import { listAreas, listPbos, saveFault, saveFaultType, deleteFaultType } from '../lib/repo';
import { ensureLinksForFaultSave } from '../lib/areaPboMerge';
import {
  appendSignalMeasurement,
  formatSignalDbm,
  getSignalSummary,
  normalizeSignalInput,
} from '../lib/signalAndWait';
import {
  buildLineProfiles,
  findFaultsByLandline,
  normalizePhone,
  toAsciiDigits,
  type LineOwnerSuggestion,
} from '../lib/smartSearch';
import { SignalBadge } from '../components/SignalBadge';
import type { Fault, FaultStatus, Photo } from '../lib/types';

interface FaultFormPageProps {
  initial?: Fault | null;
  prefill?: Partial<Fault> | null;
  onClose: () => void;
  onSaved: () => void;
}

type FormState = {
  customerId: string;
  customerName: string;
  address: string;
  phone: string;
  phone2: string;
  pboNumber: string;
  faultType: string;
  actualFaultType: string;
  signalDbm: string;
  description: string;
  solution: string;
  completionNotes: string;
  notes: string;
  photos: Photo[];
  areaId: string;
  pboId: string;
};

function TypeManagerInline() {
  const { faultTypes, refresh } = useData();
  const { t, tr } = useLanguage();
  const [name, setName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');

  const add = async () => {
    if (!name.trim()) return;
    await saveFaultType(name.trim());
    setName('');
    await refresh();
  };

  return (
    <div className="mt-3 bg-navy-900/70 border border-navy-600/60 rounded-2xl p-3.5">
      <p className="text-xs font-bold text-gray-300 mb-2.5 flex items-center gap-1.5">
        <Settings2 size={14} className="text-cyan-400" />
        {tr('إدارة أنواع الأعطال', 'Gérer les types de dérangements')}
      </p>
      <div className="flex gap-2 mb-2.5">
        <input
          className="input flex-1"
          placeholder={tr('اسم النوع الجديد...', 'Nouveau type...')}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && add()}
        />
        <button type="button" onClick={add} className="btn-primary !px-4" aria-label={t.common.add}>
          <Plus size={16} />
        </button>
      </div>
      <div className="space-y-1.5">
        {faultTypes.map((ft) =>
          editingId === ft.id ? (
            <div key={ft.id} className="flex gap-2">
              <input className="input flex-1" value={editName} onChange={(e) => setEditName(e.target.value)} autoFocus />
              <button
                type="button"
                onClick={async () => {
                  if (editName.trim()) await saveFaultType(editName.trim(), ft.id);
                  setEditingId(null);
                  await refresh();
                }}
                className="btn-primary !px-3 text-xs"
              >
                {t.common.save}
              </button>
              <button type="button" onClick={() => setEditingId(null)} className="btn-ghost !px-3 text-xs">
                {t.common.cancel}
              </button>
            </div>
          ) : (
            <div key={ft.id} className="flex items-center justify-between bg-navy-800/80 border border-navy-600/60 rounded-xl px-3 py-2">
              <span className="text-sm text-gray-200">{ft.name}</span>
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={() => { setEditingId(ft.id); setEditName(ft.name); }}
                  className="p-1.5 text-cyan-400 hover:bg-navy-700 rounded-lg transition-colors"
                  aria-label={t.common.edit}
                >
                  <Pencil size={14} />
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await deleteFaultType(ft.id);
                    await refresh();
                  }}
                  className="p-1.5 text-red-400 hover:bg-navy-700 rounded-lg transition-colors"
                  aria-label={t.common.delete}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          )
        )}
      </div>
    </div>
  );
}

export function FaultFormPage({ initial, prefill, onClose, onSaved }: FaultFormPageProps) {
  const { faultTypes, areas, pbos, faults, customers, mergeRules } = useData();
  const { lang, t, tr } = useLanguage();
  const seed = initial ?? prefill;

  const [form, setForm] = useState<FormState>({
    customerId: seed?.customerId ?? '',
    customerName: seed?.customerName ?? '',
    address: seed?.address ?? '',
    phone: seed?.phone ?? '',
    phone2: seed?.phone2 ?? '',
    pboNumber: seed?.pboNumber ?? '',
    faultType: seed?.faultType ?? '',
    actualFaultType: seed?.actualFaultType ?? '',
    signalDbm: typeof seed?.signalDbm === 'number' ? String(seed.signalDbm) : '',
    description: seed?.description ?? '',
    solution: seed?.solution ?? '',
    completionNotes: seed?.completionNotes ?? '',
    notes: seed?.notes ?? '',
    photos: seed?.photos ?? [],
    areaId: seed?.areaId ?? '',
    pboId: seed?.pboId ?? '',
  });
  const [showCompletionDetails, setShowCompletionDetails] = useState(() =>
    Boolean(
      initial &&
        (initial.actualFaultType ||
          initial.solution ||
          initial.completionNotes)
    )
  );
  const [areaQuery, setAreaQuery] = useState(() => {
    const id = seed?.areaId;
    return id ? (areas.find((a) => a.id === id)?.code ?? '') : '';
  });
  const [areaFocused, setAreaFocused] = useState(false);
  const [areaTouched, setAreaTouched] = useState(() => Boolean(seed?.areaId));
  const [pboTouched, setPboTouched] = useState(() => Boolean(seed?.pboId));
  const [suggestSource, setSuggestSource] = useState<'name' | 'landline' | null>(null);
  const areaBlurTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suggestBlurTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (areaBlurTimer.current) clearTimeout(areaBlurTimer.current);
      if (suggestBlurTimer.current) clearTimeout(suggestBlurTimer.current);
    },
    []
  );

  const statusOptions: { value: FaultStatus; label: string }[] = useMemo(
    () => [
      { value: 'pending', label: t.status.pending },
      { value: 'in_progress', label: t.status.in_progress },
      { value: 'completed', label: t.status.completed },
    ],
    [t]
  );

  const lineProfiles = useMemo(
    () => buildLineProfiles(faults, customers, areas, pbos),
    [faults, customers, areas, pbos]
  );

  const lineSuggestions = useMemo(() => {
    if (!suggestSource) return [];
    if (suggestSource === 'landline') {
      const digits = normalizePhone(form.phone2);
      if (digits.length < 2) return [];
      return lineProfiles
        .filter((p) => {
          const ll = normalizePhone(p.landline);
          const mb = normalizePhone(p.mobile);
          return ll.includes(digits) || mb.includes(digits);
        })
        .slice(0, 5);
    }
    const q = toAsciiDigits(form.customerName).trim().toLowerCase();
    if (q.length < 2) return [];
    return lineProfiles
      .filter((p) => toAsciiDigits(p.ownerName).toLowerCase().includes(q))
      .slice(0, 5);
  }, [suggestSource, form.phone2, form.customerName, lineProfiles]);

  const landlineHistory = useMemo(() => {
    const digits = normalizePhone(form.phone2);
    if (digits.length < 4) return [];
    return findFaultsByLandline(digits, faults).filter((f) => f.id !== initial?.id);
  }, [form.phone2, faults, initial?.id]);

  const applyLineProfile = (p: LineOwnerSuggestion) => {
    setForm((f) => ({
      ...f,
      customerName: p.ownerName || f.customerName,
      phone2: p.landline || f.phone2,
      phone: p.mobile || f.phone,
      areaId: p.areaId ?? f.areaId,
      pboId: p.pboId ?? f.pboId,
      pboNumber: p.pboNumber ?? f.pboNumber,
      address: p.address || f.address,
    }));
    if (p.areaCode) setAreaQuery(p.areaCode);
    if (p.areaId) setAreaTouched(true);
    if (p.pboId) setPboTouched(true);
    setSuggestSource(null);
  };

  const selectedArea = areas.find((a) => a.id === form.areaId);
  const areaPbos = useMemo(
    () => pbos.filter((p) => p.areaId === form.areaId)
      .sort((a, b) => a.number.localeCompare(b.number, 'en', { numeric: true })),
    [pbos, form.areaId]
  );
  const areaSuggestions = useMemo(() => {
    const q = areaQuery.trim().toLowerCase();
    if (!q) return areas;
    return areas.filter((a) => a.code.toLowerCase().startsWith(q));
  }, [areas, areaQuery]);

  const [status, setStatus] = useState<FaultStatus>(initial?.status ?? 'pending');
  const initialDateInfo = useMemo(() => {
    const d = initial ? new Date(initial.date) : new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    return {
      dateStr: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
      timeStr: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
    };
  }, [initial]);

  const [dateStr, setDateStr] = useState(initialDateInfo.dateStr);
  const [timeStr, setTimeStr] = useState(initialDateInfo.timeStr);
  const [errors, setErrors] = useState<Partial<Record<keyof FormState, string>>>({});
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);

  const set = (key: keyof FormState) => (value: string | Photo[]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const selectedPbo = pbos.find((p) => p.id === form.pboId);

  const pickArea = (id: string) => {
    setForm((f) => ({ ...f, areaId: id, pboId: '', pboNumber: '' }));
    setAreaTouched(Boolean(id));
    setPboTouched(false);
  };

  const submit = async () => {
    const next: typeof errors = {};
    if (!form.customerName.trim()) {
      next.customerName = tr('اسم صاحب الخط مطلوب', "Nom de l'abonné requis");
    }
    if (!form.phone2.trim()) {
      next.phone2 = tr(
        'رقم الهاتف الثابت إلزامي وهو معرف السجل',
        'Numéro fixe obligatoire (identifiant principal)'
      );
    }

    const parsedSignalRes = normalizeSignalInput(form.signalDbm);
    if (!parsedSignalRes.valid) {
      next.signalDbm = tr(
        'أدخل قيمة رقمية صحيحة للإشارة (مثال: -17 أو 17)',
        'Entrez une valeur numérique valide (ex : -17 ou 17)'
      );
    }
    const parsedSignal = parsedSignalRes.value;

    setErrors(next);
    if (Object.keys(next).length > 0) return;

    setSaveError('');
    setSaving(true);
    try {
      const now = Date.now();
      const dateEdited = dateStr !== initialDateInfo.dateStr || timeStr !== initialDateInfo.timeStr;
      let date: number;
      if (!dateEdited) {
        date = initial ? initial.date : now;
      } else {
        const parsed = new Date(`${dateStr}T${timeStr || '00:00'}`).getTime();
        date = Number.isNaN(parsed) ? (initial ? initial.date : now) : parsed;
      }

      let workSessions = initial?.workSessions ? [...initial.workSessions] : undefined;
      let startedAt = initial?.startedAt;
      let completedAt = initial?.completedAt;
      let workDurationMs = initial?.workDurationMs;
      let durationMinutes = initial?.durationMinutes;

      if (status === 'in_progress') {
        if (!workSessions) workSessions = [];
        if (!workSessions.some((s) => !s.endedAt)) {
          workSessions.push({ startedAt: now });
        }
        startedAt = startedAt ?? now;
        completedAt = undefined;
      } else if (status === 'pending') {
        if (workSessions && workSessions.length > 0) {
          workSessions = workSessions.map((s) => (s.endedAt ? s : { ...s, endedAt: now }));
          workDurationMs = workSessions.reduce(
            (sum, s) => (s.endedAt && s.endedAt >= s.startedAt ? sum + (s.endedAt - s.startedAt) : sum),
            0
          );
          durationMinutes = workDurationMs > 0 ? Math.max(1, Math.round(workDurationMs / 60000)) : durationMinutes;
        }
        completedAt = undefined;
      } else if (status === 'completed') {
        if (workSessions && workSessions.length > 0) {
          workSessions = workSessions.map((s) => (s.endedAt ? s : { ...s, endedAt: now }));
          workDurationMs = workSessions.reduce(
            (sum, s) => (s.endedAt && s.endedAt >= s.startedAt ? sum + (s.endedAt - s.startedAt) : sum),
            0
          );
          durationMinutes = workDurationMs > 0 ? Math.max(1, Math.round(workDurationMs / 60000)) : durationMinutes;
        }
        completedAt = initial?.status === 'completed' && initial?.completedAt ? initial.completedAt : now;
      }

      const [latestAreas, latestPbos] = await Promise.all([listAreas(), listPbos()]);
      const links = await ensureLinksForFaultSave({
        address: form.address.trim(),
        areaId: form.areaId || undefined,
        pboId: form.pboId || undefined,
        pboNumber: selectedPbo?.number ?? form.pboNumber,
        landline: form.phone2.trim(),
        explicitAreaSelection: areaTouched && Boolean(form.areaId),
        explicitPboSelection: pboTouched,
        existingAreas: latestAreas,
        existingPbos: latestPbos,
        rules: mergeRules,
      });

      const signalPatch =
        parsedSignal !== undefined
          ? appendSignalMeasurement(
              initial ?? { date: now, createdAt: now, updatedAt: now },
              parsedSignal,
              now
            )
          : { signalDbm: undefined, signalHistory: initial?.signalHistory };

      await saveFault({
        ...(initial ?? {}),
        customerId: form.phone2.trim(),
        customerName: form.customerName.trim(),
        address: form.address.trim() || areaQuery.trim(),
        phone: form.phone.trim(),
        phone2: form.phone2.trim(),
        pboNumber: links.pboNumber,
        faultType: form.faultType.trim(),
        actualFaultType: form.actualFaultType.trim() || undefined,
        ...signalPatch,
        description: form.description.trim(),
        solution: form.solution.trim() || undefined,
        completionNotes: form.completionNotes.trim() || undefined,
        notes: form.notes.trim(),
        photos: form.photos,
        status,
        date,
        workSessions,
        startedAt,
        completedAt,
        workDurationMs,
        durationMinutes,
        areaId: links.areaId,
        pboId: links.pboId,
        ...(links.originalAreaId ? { originalAreaId: initial?.originalAreaId ?? links.originalAreaId } : {}),
        ...(links.originalAreaCode ? { originalAreaCode: initial?.originalAreaCode ?? links.originalAreaCode } : {}),
        ...(links.originalPboId ? { originalPboId: initial?.originalPboId ?? links.originalPboId } : {}),
        ...(links.originalPboNumber ? { originalPboNumber: initial?.originalPboNumber ?? links.originalPboNumber } : {}),
        ...(initial ? { id: initial.id, createdAt: initial.createdAt } : {}),
      });
      onSaved();
    } catch {
      setSaveError(
        tr(
          'تعذر حفظ العطل في قاعدة البيانات المحلية. تأكد من توفر مساحة كافية وحاول مرة أخرى.',
          'Impossible d’enregistrer le dérangement dans le stockage local.'
        )
      );
    } finally {
      setSaving(false);
    }
  };

  const err = (key: keyof FormState) =>
    errors[key] ? <p className="text-[11px] text-red-400 mt-1">{errors[key]}</p> : null;

  const renderSuggestionsDropdown = () => {
    if (lineSuggestions.length === 0) return null;
    return (
      <div className="mt-1.5 bg-navy-850 border border-cyan-500/35 rounded-xl shadow-2xl overflow-hidden divide-y divide-navy-700/70">
        <p className="text-[10px] font-bold text-cyan-400 px-3 py-1.5 bg-navy-900/60">
          {tr('سجلات مطابقة (اضغط للتعبئة التلقائية)', 'Fiches correspondantes (touchez pour remplir)')}
        </p>
        {lineSuggestions.map((p) => (
          <button
            key={p.key}
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => applyLineProfile(p)}
            className="w-full px-3 py-2.5 text-start hover:bg-navy-700 transition-colors flex items-center justify-between gap-2"
          >
            <div className="min-w-0">
              <p className="text-xs font-bold text-gray-100 truncate">{p.ownerName}</p>
              <p className="text-[10px] text-gray-400 truncate mt-0.5">
                {[
                  p.areaCode,
                  p.pboNumber ? `PBO ${p.pboNumber}` : '',
                  p.faultCount > 0
                    ? tr(`${p.faultCount} أعطال سابقة`, `${p.faultCount} précédents`)
                    : tr('سجل محفوظ', 'Fiche enregistrée'),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </div>
            <span dir="ltr" className="text-[11px] font-bold text-emerald-400 shrink-0 tabular-nums">
              {p.landline || p.mobile}
            </span>
          </button>
        ))}
      </div>
    );
  };

  return (
    <FormShell
      title={initial ? tr('تعديل العطل', 'Modifier le dérangement') : tr('تسجيل عطل جديد', 'Nouveau dérangement')}
      onClose={onClose}
      actions={
        <div className="w-full space-y-2">
          {saveError && <p className="text-[11px] text-red-400 text-center">{saveError}</p>}
          <div className="flex gap-2.5 w-full">
            <button type="button" onClick={submit} disabled={saving} className="btn-primary flex-1">
              <Save size={16} />
              {saving ? t.common.saving : t.common.save}
            </button>
            <button type="button" onClick={onClose} className="btn-ghost flex-1">{t.common.cancel}</button>
          </div>
        </div>
      }
    >
      <div>
        <label className="label">
          {tr('رقم الهاتف الثابت * (المعرّف الأساسي)', 'Téléphone fixe * (Identifiant principal)')}
        </label>
        <input
          className="input rtl:text-right ltr:text-left"
          type="tel"
          dir="ltr"
          value={form.phone2}
          onChange={(e) => {
            set('phone2')(e.target.value);
            setSuggestSource('landline');
          }}
          onFocus={() => setSuggestSource('landline')}
          onBlur={() => {
            suggestBlurTimer.current = setTimeout(() => setSuggestSource(null), 160);
          }}
          placeholder={tr('إلزامي — اكتب للبحث التلقائي أو الإدخال', 'Obligatoire — saisir pour recherche auto')}
        />
        {err('phone2')}
        {suggestSource === 'landline' && renderSuggestionsDropdown()}
      </div>

      {landlineHistory.length > 0 && (
        <div className="bg-cyan-500/[0.06] border border-cyan-500/25 rounded-2xl p-3 space-y-1.5">
          <p className="text-xs font-bold text-cyan-300 flex items-center gap-1.5">
            <History size={13} />
            {tr(
              `سجل سابق لهذا الخط (${landlineHistory.length} ${landlineHistory.length === 1 ? 'عطل' : 'أعطال'})`,
              `Historique de cette ligne (${landlineHistory.length})`
            )}
          </p>
          {landlineHistory.slice(0, 2).map((hf) => (
            <div key={hf.id} className="text-[11px] bg-navy-900/60 border border-navy-600/50 rounded-xl px-2.5 py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-gray-200 truncate">
                  {hf.actualFaultType || hf.faultType || tr('عطل', 'Dérangement')}
                </span>
                <span className="text-[10px] text-gray-500 tabular-nums shrink-0">
                  {formatShortDateLocalized(hf.date, lang)}
                </span>
              </div>
              {(hf.solution || hf.notes) && (
                <p className="text-[10px] text-emerald-300 truncate mt-0.5">
                  {hf.solution ? `${tr('الحل السابق:', 'Solution précédente :')} ${hf.solution}` : hf.notes}
                </p>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <div>
          <label className="label">{tr('اسم صاحب الخط *', "Nom de l'abonné *")}</label>
          <input
            className="input"
            value={form.customerName}
            onChange={(e) => {
              set('customerName')(e.target.value);
              setSuggestSource('name');
            }}
            onFocus={() => setSuggestSource('name')}
            onBlur={() => {
              suggestBlurTimer.current = setTimeout(() => setSuggestSource(null), 160);
            }}
            placeholder={tr('الاسم واللقب', 'Nom et prénom')}
          />
          {err('customerName')}
          {suggestSource === 'name' && renderSuggestionsDropdown()}
        </div>
        <div>
          <label className="label">{t.common.mobile}</label>
          <input
            className="input rtl:text-right ltr:text-left"
            type="tel"
            dir="ltr"
            value={form.phone}
            onChange={(e) => set('phone')(e.target.value)}
            placeholder={tr('اختياري', 'Optionnel')}
          />
        </div>
      </div>

      <div className="relative">
        <label className="label">{tr('الحي أو اختصاره', 'Zone ou code')}</label>
        {selectedArea && (
          <span className="absolute top-0 end-0 text-[11px] font-bold text-emerald-400 bg-emerald-500/10 border border-emerald-500/25 rounded-lg px-2 py-1">
            {tr('محدد:', 'Sélectionné :')} {selectedArea.code}
          </span>
        )}
        <input
          className="input rtl:text-right ltr:text-left"
          dir="ltr"
          value={areaQuery}
          onChange={(e) => {
            const val = e.target.value;
            setAreaQuery(val);
            if (form.areaId) {
              const current = areas.find((a) => a.id === form.areaId);
              if (!current || val.trim().toLowerCase() !== current.code.toLowerCase()) {
                setForm((f) => ({ ...f, areaId: '', pboId: '', pboNumber: '' }));
              }
            }
          }}
          onFocus={() => setAreaFocused(true)}
          onBlur={() => {
            areaBlurTimer.current = setTimeout(() => setAreaFocused(false), 150);
          }}
          placeholder={tr('اكتب حرفاً أو أكثر... Z / MA / GAD', 'Saisir un code... Z / MA / GAD')}
        />
        {areaFocused && areaSuggestions.length > 0 && (
          <div className="absolute z-10 inset-x-0 mt-1.5 bg-navy-850 border border-cyan-500/30 rounded-xl shadow-2xl overflow-hidden max-h-52 overflow-y-auto">
            {areaSuggestions.map((a) => (
              <button
                key={a.id}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  pickArea(a.id);
                  setAreaQuery(a.code);
                  setAreaFocused(false);
                }}
                className={`w-full px-4 py-2.5 text-sm font-bold text-start transition-colors ${
                  form.areaId === a.id ? 'bg-cyan-500/15 text-cyan-300' : 'text-gray-200 hover:bg-navy-700'
                }`}
              >
                <span dir="ltr">{a.code}</span>
              </button>
            ))}
          </div>
        )}
        {areaFocused && areaQuery.trim() !== '' && areaSuggestions.length === 0 && (
          <p className="mt-1.5 text-[11px] text-orange-400">
            {tr(
              'لا يوجد حي بهذا الاختصار. أضفه من صفحة "الأحياء وعلب PBO".',
              'Aucune zone trouvée avec ce code. Ajoutez-la dans Zones & PBO.'
            )}
          </p>
        )}
      </div>

      <div className="relative">
        <label className="label">
          {tr('علبة PBO', 'Boîtier PBO')}{' '}
          {form.areaId ? '' : tr('(اختر الحي أولاً)', '(Choisir la zone d’abord)')}
        </label>
        <div className="relative">
          <select
            className="input appearance-none pe-9"
            value={form.pboId}
            onChange={(e) => {
              const p = pbos.find((x) => x.id === e.target.value);
              setForm((f) => ({ ...f, pboId: e.target.value, pboNumber: p?.number ?? '' }));
              setPboTouched(true);
            }}
            disabled={!form.areaId}
          >
            <option value="">{tr('— بدون PBO —', '— Sans PBO —')}</option>
            {areaPbos.map((p) => (
              <option key={p.id} value={p.id}>
                PBO {p.number} ({p.capacity} {tr('منفذ', 'ports')})
              </option>
            ))}
          </select>
          <ChevronDown size={15} className="absolute end-3 top-1/2 -translate-y-1/2 text-gray-500 pointer-events-none" />
        </div>
        {form.pboId && selectedPbo && (
          <p className="text-[11px] text-emerald-400 mt-1.5 flex items-center gap-1">
            <MapPin size={12} />
            {tr(
              `سيتم ربط العطل بـ PBO ${selectedPbo.number} في حي ${selectedArea?.code}`,
              `Lié au PBO ${selectedPbo.number} dans la zone ${selectedArea?.code}`
            )}
          </p>
        )}
      </div>

      <div>
        <label className="label">{t.common.address}</label>
        <input
          className="input"
          value={form.address}
          onChange={(e) => set('address')(e.target.value)}
          placeholder={tr('عنوان العطل (اختياري)', 'Adresse (optionnel)')}
        />
      </div>

      <div>
        <label className="label">{tr('نوع العطل (اختياري)', 'Type de dérangement (optionnel)')}</label>
        <div className="flex flex-wrap gap-1.5">
          {faultTypes.map((ft) => (
            <button
              key={ft.id}
              type="button"
              onClick={() => set('faultType')(ft.name)}
              className={`text-xs font-bold rounded-lg px-2.5 py-1.5 border transition-colors ${
                form.faultType === ft.name
                  ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-300'
                  : 'bg-navy-700/60 border-navy-600 text-gray-400'
              }`}
            >
              {ft.name}
            </button>
          ))}
        </div>
        <TypeManagerInline />
      </div>

      <div>
        <label className="label">{tr('وصف العطل', 'Description')}</label>
        <textarea
          className="input min-h-[70px] resize-none"
          value={form.description}
          onChange={(e) => set('description')(e.target.value)}
          placeholder={tr('تفاصيل العطل...', 'Détails du dérangement...')}
        />
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <div>
          <label className="label">{tr('تاريخ التسجيل', 'Date de signalisation')}</label>
          <input className="input" type="date" value={dateStr} onChange={(e) => setDateStr(e.target.value)} />
        </div>
        <div>
          <label className="label">{tr('ساعة التسجيل', 'Heure')}</label>
          <input className="input" type="time" value={timeStr} onChange={(e) => setTimeStr(e.target.value)} />
        </div>
      </div>

      {initial && (
        <div>
          <label className="label">{tr('حالة الإصلاح', 'Statut de réparation')}</label>
          <div className="grid grid-cols-3 gap-2">
            {statusOptions.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setStatus(opt.value)}
                className={`text-xs font-bold rounded-xl py-2.5 border transition-colors ${
                  status === opt.value
                    ? opt.value === 'completed'
                      ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                      : opt.value === 'in_progress'
                        ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-300'
                        : 'bg-orange-500/20 border-orange-500/50 text-orange-300'
                    : 'bg-navy-700/60 border-navy-600 text-gray-400'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      )}

      <div>
        <label className="label flex items-center gap-1.5">
          <Signal size={13} className="text-emerald-400" />
          {tr('قياس الإشارة (dBm) — اختياري', 'Mesure du signal (dBm) — optionnel')}
        </label>
        <div className="relative">
          <input
            className="input !pe-14 text-xs rtl:text-right ltr:text-left"
            type="text"
            inputMode="decimal"
            dir="ltr"
            value={form.signalDbm}
            onChange={(e) => set('signalDbm')(e.target.value)}
            onBlur={() => {
              const parsed = normalizeSignalInput(form.signalDbm);
              if (parsed.valid && parsed.value !== undefined && parsed.wasNegated) {
                set('signalDbm')(formatSignalDbm(parsed.value));
              }
            }}
            placeholder="-19.5"
          />
          <span className="absolute end-3 top-1/2 -translate-y-1/2 text-[11px] font-extrabold text-emerald-400 bg-emerald-500/10 border border-emerald-500/25 rounded-md px-2 py-0.5">
            dBm
          </span>
        </div>
        {err('signalDbm')}
        {(() => {
          const preview = normalizeSignalInput(form.signalDbm);
          if (!preview.valid || preview.value === undefined) return null;
          const prevSummary = initial ? getSignalSummary(initial) : null;
          return (
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <span className="text-[11px] text-gray-300">
                {tr('القيمة المعتمدة:', 'Valeur retenue :')}{' '}
                <strong dir="ltr" className="text-gray-100 tabular-nums">
                  {formatSignalDbm(preview.value)} dBm
                </strong>
              </span>
              <SignalBadge valueOverride={preview.value} compact showDelta={false} />
              {prevSummary && prevSummary.latest !== preview.value && (
                <span className="text-[10px] text-gray-400 tabular-nums" dir="ltr">
                  ({tr('السابق:', 'Préc. :')} {formatSignalDbm(prevSummary.latest)} dBm)
                </span>
              )}
            </div>
          );
        })()}
      </div>

      <button
        type="button"
        onClick={() => setShowCompletionDetails((v) => !v)}
        className={`w-full rounded-xl px-3.5 py-2.5 border text-xs font-bold flex items-center justify-between transition-colors ${
          showCompletionDetails
            ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-300'
            : 'bg-navy-800 border-navy-600/70 text-gray-300 hover:border-cyan-500/40'
        }`}
      >
        <span className="inline-flex items-center gap-2">
          <Plus size={14} className={showCompletionDetails ? 'rotate-45 transition-transform' : 'transition-transform'} />
          {tr('تفاصيل نتيجة المعاينة والإصلاح (اختياري)', "Détails d'intervention et réparation (optionnel)")}
        </span>
      </button>

      {showCompletionDetails && (
        <div className="bg-navy-900/60 border border-navy-600/60 rounded-2xl p-3.5 space-y-3">
          <div>
            <label className="label">{tr('نوع العطل الفعلي المكتشف', 'Cause réelle constatée')}</label>
            <input
              className="input text-xs"
              value={form.actualFaultType}
              onChange={(e) => set('actualFaultType')(e.target.value)}
              placeholder={tr('مثال: كسر في الصندوق أو عطل Pigtail...', 'Ex : Pigtail, jarretière, coupure...')}
            />
          </div>
          <div>
            <label className="label flex items-center gap-1">
              <CheckCircle2 size={12} className="text-emerald-400" />
              {tr('الحل أو الإجراء المنفذ', 'Solution / action effectuée')}
            </label>
            <textarea
              className="input min-h-[64px] resize-none text-xs"
              value={form.solution}
              onChange={(e) => set('solution')(e.target.value)}
              placeholder={tr('الإجراء المنفذ...', 'Action effectuée...')}
            />
          </div>
          <div>
            <label className="label">{tr('ملاحظة إضافية', 'Note complémentaire')}</label>
            <textarea
              className="input min-h-[54px] resize-none text-xs"
              value={form.completionNotes}
              onChange={(e) => set('completionNotes')(e.target.value)}
              placeholder={tr('ملاحظات بعد الإصلاح...', 'Notes post-intervention...')}
            />
          </div>
        </div>
      )}

      <PhotoPicker
        photos={form.photos}
        onChange={set('photos')}
        label={tr('صور العطل أو التدخل', "Photos d'intervention")}
      />

      <div>
        <label className="label">{tr('ملاحظات الفني', 'Notes technicien')}</label>
        <textarea
          className="input min-h-[70px] resize-none"
          value={form.notes}
          onChange={(e) => set('notes')(e.target.value)}
          placeholder={tr('ملاحظات فنية...', 'Notes techniques...')}
        />
      </div>
    </FormShell>
  );
}
