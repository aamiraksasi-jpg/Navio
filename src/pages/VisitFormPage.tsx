import { useMemo, useState } from 'react';
import { Save } from 'lucide-react';
import { FormShell } from '../components/FormShell';
import { useData } from '../context/DataContext';
import { useLanguage } from '../context/LanguageContext';
import { saveVisit, today } from '../lib/repo';
import { buildLineProfiles } from '../lib/smartSearch';
import type { Visit, VisitStatus } from '../lib/types';

interface VisitFormPageProps {
  initial?: Visit | null;
  onClose: () => void;
  onSaved: () => void;
}

type FormState = {
  customerId: string;
  customerName: string;
  address: string;
  phone: string;
  notes: string;
};

export function VisitFormPage({ initial, onClose, onSaved }: VisitFormPageProps) {
  const { faults, customers, areas, pbos } = useData();
  const { t, tr } = useLanguage();
  const [form, setForm] = useState<FormState>({
    customerId: initial?.customerId ?? '',
    customerName: initial?.customerName ?? '',
    address: initial?.address ?? '',
    phone: initial?.phone ?? '',
    notes: initial?.notes ?? '',
  });
  const [status, setStatus] = useState<VisitStatus>(initial?.status ?? 'pending');
  const [date, setDate] = useState(initial?.date ?? today());
  const [error, setError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);

  const lineProfiles = useMemo(
    () => buildLineProfiles(faults, customers, areas, pbos),
    [faults, customers, areas, pbos]
  );

  const set = (key: keyof FormState) => (value: string) => setForm((f) => ({ ...f, [key]: value }));

  const pickLineProfile = (key: string) => {
    const p = lineProfiles.find((x) => x.key === key);
    if (p) {
      setForm((f) => ({
        ...f,
        customerId: p.landline || p.mobile || p.key,
        customerName: p.ownerName,
        address: p.address || p.areaCode || '',
        phone: p.landline || p.mobile || '',
      }));
      setError('');
    } else {
      setForm((f) => ({ ...f, customerId: '' }));
    }
  };

  const submit = async () => {
    if (!form.customerName.trim()) {
      setError(tr('اسم صاحب الخط أو المهمة مطلوب', 'Le nom du titulaire ou de la tâche est requis'));
      return;
    }
    setSaveError('');
    setSaving(true);
    try {
      await saveVisit({
        ...(initial ?? {}),
        customerId: form.customerId || form.phone.trim(),
        customerName: form.customerName.trim(),
        address: form.address.trim(),
        phone: form.phone.trim(),
        notes: form.notes.trim(),
        status,
        date,
        ...(initial ? { id: initial.id, createdAt: initial.createdAt } : {}),
      });
      onSaved();
    } catch {
      setSaveError(
        tr('تعذر حفظ المهمة في التخزين المحلي.', 'Impossible d’enregistrer la tâche.')
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormShell
      title={initial ? tr('تعديل المهمة', 'Modifier la tâche') : tr('مهمة جديدة', 'Nouvelle tâche')}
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
      {lineProfiles.length > 0 && (
        <div>
          <label className="label">{tr('تعبئة سريعة من سجل خط سابق (اختياري)', "Pré-remplir depuis une ligne précédente (optionnel)")}</label>
          <select className="input" value="" onChange={(e) => pickLineProfile(e.target.value)}>
            <option value="">{tr('— إدخال يدوي —', '— Saisie manuelle —')}</option>
            {lineProfiles.map((p) => (
              <option key={p.key} value={p.key}>
                {p.ownerName} {p.landline ? `(${p.landline})` : ''} {p.areaCode ? `- ${p.areaCode}` : ''}
              </option>
            ))}
          </select>
        </div>
      )}
      <div>
        <label className="label">{tr('اسم صاحب الخط / المهمة *', 'Titulaire / Titre de la tâche *')}</label>
        <input
          className="input"
          value={form.customerName}
          onChange={(e) => {
            set('customerName')(e.target.value);
            setError('');
          }}
          placeholder={tr('الاسم أو عنوان المهمة', 'Nom ou titre de la tâche')}
        />
        {error && <p className="text-[11px] text-red-400 mt-1">{error}</p>}
      </div>
      <div>
        <label className="label">{tr('رقم الهاتف', 'Téléphone')}</label>
        <input
          className="input rtl:text-right ltr:text-left"
          type="tel"
          dir="ltr"
          value={form.phone}
          onChange={(e) => set('phone')(e.target.value)}
          placeholder={tr('اختياري', 'Optionnel')}
        />
      </div>
      <div>
        <label className="label">{tr('العنوان', 'Adresse')}</label>
        <input className="input" value={form.address} onChange={(e) => set('address')(e.target.value)} placeholder={tr('اختياري', 'Optionnel')} />
      </div>
      <div>
        <label className="label">{tr('تاريخ المهمة', 'Date de la tâche')}</label>
        <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </div>
      {initial && (
        <div>
          <label className="label">{tr('الحالة', 'Statut')}</label>
          <div className="grid grid-cols-3 gap-2">
            {([
              ['pending', t.status.pending],
              ['in_progress', t.status.in_progress],
              ['completed', tr('تمت', 'Terminée')],
            ] as [VisitStatus, string][]).map(([s, label]) => (
              <button
                key={s}
                type="button"
                onClick={() => setStatus(s)}
                className={`text-xs font-bold rounded-xl py-2.5 border transition-colors ${
                  status === s
                    ? s === 'completed'
                      ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                      : s === 'in_progress'
                        ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-300'
                        : 'bg-orange-500/20 border-orange-500/50 text-orange-300'
                    : 'bg-navy-700/60 border-navy-600 text-gray-400'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      )}
      <div>
        <label className="label">{tr('ملاحظات', 'Notes')}</label>
        <textarea className="input min-h-[70px] resize-none" value={form.notes} onChange={(e) => set('notes')(e.target.value)} placeholder={tr('ملاحظات المهمة...', 'Notes de la tâche...')} />
      </div>
    </FormShell>
  );
}
