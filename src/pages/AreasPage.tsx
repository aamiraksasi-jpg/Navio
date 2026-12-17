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
} from 'lucide-react';
import { useData } from '../context/DataContext';
import { useLanguage } from '../context/LanguageContext';
import { formatShortDateLocalized } from '../lib/i18n';
import { saveArea, deleteArea, savePbo, deletePbo } from '../lib/repo';
import { createRecordResolvers, normalizePhone } from '../lib/smartSearch';
import { getActiveTransfer } from '../lib/timeTracking';
import type { Customer, Fault } from '../lib/types';
import { CallButton } from '../components/CallButton';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { FormShell } from '../components/FormShell';
import { PageHeader } from '../components/PageHeader';
import { FaultDetailView, LineHistoryView, type LineTarget } from '../components/RecordDetailSheets';
import { EmptyState, FaultStatusBadge, LoadingState } from '../components/StatusBadge';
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
  const [code, setCode] = useState(initial?.code ?? '');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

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
        <label className="label">{tr('اختصار الحي *', 'Code zone *')}</label>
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
  const [number, setNumber] = useState(initial?.number ?? '');
  const [capacity, setCapacity] = useState<number>(initial?.capacity ?? 8);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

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
        <label className="label">{t.common.area}</label>
        <input className="input bg-navy-900/50" value={areaCode} disabled />
      </div>
      <div>
        <label className="label">{tr('رقم PBO *', 'N° PBO *')}</label>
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
}) {
  const { areas, pbos, customers, faults } = useData();
  const { lang, t, tr } = useLanguage();
  const area = areas.find((a) => a.id === areaId);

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
        .filter((f) => {
          const resolved = resolvers.resolveFaultLinks(f);
          return f.areaId === areaId || resolved.area?.id === areaId;
        })
        .sort((a, b) => b.date - a.date),
    [faults, resolvers, areaId]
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
        <div className="flex items-center justify-between mb-2.5">
          <p className="text-xs font-bold text-cyan-400">
            {tr('علب PBO في الحي', 'Boîtiers PBO de la zone')} ({areaPbos.length})
          </p>
          <button
            type="button"
            onClick={() => onAddPbo({ id: area.id, code: area.code })}
            className="text-[11px] font-bold text-cyan-300 inline-flex items-center gap-1 hover:text-cyan-200"
          >
            <Plus size={13} />
            {tr('إضافة PBO', 'Ajouter PBO')}
          </button>
        </div>
        {areaPbos.length === 0 ? (
          <p className="text-xs text-gray-500 py-2">
            {tr('لا توجد علب PBO في هذا الحي بعد.', 'Aucun PBO dans cette zone.')}
          </p>
        ) : (
          <div className="space-y-1.5">
            {areaPbos.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => onOpenPbo(p.id)}
                className="w-full text-start flex items-center justify-between gap-2 bg-navy-900/60 border border-navy-600/50 hover:border-cyan-500/40 rounded-xl px-3 py-2.5 active:scale-[0.99] transition-all"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Box size={16} className="text-purple-400 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-gray-100">PBO {p.number}</p>
                    <p className="text-[10px] text-gray-500">{p.capacity} {tr('منفذ', 'ports')}</p>
                  </div>
                </div>
                <ChevronLeft size={16} className="text-gray-500 shrink-0 ltr:rotate-180" />
              </button>
            ))}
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
      <div className="grid grid-cols-2 gap-2.5">
        <div className="card p-3.5 text-center">
          <Phone size={18} className="text-cyan-400 mx-auto mb-1.5" />
          <p className="text-xl font-extrabold text-gray-100 tabular-nums">{linkedLines.length}</p>
          <p className="text-[11px] text-gray-500 mt-0.5">{tr('خط مرتبط', 'Lignes liées')}</p>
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
          <div className="flex justify-between">
            <span className="text-gray-500">{tr('السعة', 'Capacité')}</span>
            <span className="font-bold text-gray-200">{pbo.capacity} {tr('منفذ', 'ports')}</span>
          </div>
        </div>
      </div>

      <div className="card p-4">
        <div className="flex items-center justify-between mb-2.5">
          <p className="text-xs font-bold text-orange-400">
            {tr('الأعطال المسجلة', 'Dérangements enregistrés')} ({linkedFaults.length})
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
          {tr('الخطوط المرتبطة بالعلبة', 'Lignes liées au PBO')} ({linkedLines.length})
        </p>
        {linkedLines.length === 0 ? (
          <p className="text-xs text-gray-500 py-2">
            {tr('لا توجد خطوط مرتبطة بهذه العلبة بعد.', 'Aucune ligne liée à ce PBO.')}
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
                  <span className="text-sm text-gray-100 font-semibold block truncate">{item.ownerName}</span>
                  {(item.landline || item.mobile) && (
                    <span dir="ltr" className="text-xs font-bold text-emerald-400">{item.landline || item.mobile}</span>
                  )}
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
}: {
  initialAreaId?: string | null;
  initialPboId?: string | null;
  targetNonce?: number;
  onOpenFaults?: (filter: FaultsFilter) => void;
}) {
  const { areas, pbos, loading, refresh } = useData();
  const { tr } = useLanguage();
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

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return areas;
    return areas.filter((a) => a.code.toLowerCase().includes(q));
  }, [areas, search]);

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
          }
        />

        <div className="relative mb-4">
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
              return (
                <div key={area.id} className="card overflow-hidden animate-fade-up">
                  <div className="flex items-center gap-2 p-3">
                    <button
                      type="button"
                      onClick={() => setDetailAreaId(area.id)}
                      className="flex items-center gap-3 flex-1 min-w-0 text-start hover:opacity-90 active:scale-[0.99] transition-all"
                    >
                      <div className="w-10 h-10 rounded-xl bg-cyan-500/15 text-cyan-400 flex items-center justify-center shrink-0">
                        <Network size={19} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-extrabold text-gray-100 rtl:text-right ltr:text-left" dir="ltr">
                          {area.code}
                        </p>
                        <p className="text-[11px] text-gray-500 mt-0.5">
                          {areaPbos.length} {tr('علبة PBO', 'PBO')}
                        </p>
                      </div>
                    </button>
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
                  </div>

                  {isOpen && (
                    <div className="px-3 pb-3 border-t border-navy-600/50 pt-2.5">
                      <div className="flex items-center justify-between mb-2">
                        <p className="text-[11px] font-bold text-gray-400">
                          {tr('علب التوزيع التابعة للحي', 'Boîtiers PBO de la zone')}
                        </p>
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
                      {areaPbos.length === 0 ? (
                        <p className="text-xs text-gray-500 py-2 text-center">
                          {tr('لا توجد علب PBO في هذا الحي بعد', 'Aucun PBO dans cette zone')}
                        </p>
                      ) : (
                        <div className="space-y-1.5">
                          {areaPbos.map((p) => (
                            <div
                              key={p.id}
                              className="flex items-center gap-2 bg-navy-900/60 border border-navy-600/50 rounded-xl px-3 py-2"
                            >
                              <button
                                type="button"
                                onClick={() => setDetailPboId(p.id)}
                                className="flex items-center gap-2.5 flex-1 min-w-0 text-start"
                              >
                                <Box size={16} className="text-purple-400 shrink-0" />
                                <div className="min-w-0">
                                  <p className="text-sm font-bold text-gray-200">PBO {p.number}</p>
                                  <p className="text-[10px] text-gray-500">{p.capacity} {tr('منفذ', 'ports')}</p>
                                </div>
                              </button>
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
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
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
    </>
  );
}
