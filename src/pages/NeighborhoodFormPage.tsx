import { useState } from 'react';
import { Save } from 'lucide-react';
import { FormShell } from '../components/FormShell';
import { PhotoPicker } from '../components/PhotoPicker';
import { useLanguage } from '../context/LanguageContext';
import { saveNeighborhood } from '../lib/repo';
import type { Neighborhood, Photo } from '../lib/types';

interface NeighborhoodFormPageProps {
  initial?: Neighborhood | null;
  onClose: () => void;
  onSaved: () => void;
}

type FormState = {
  name: string;
  pboInfo: string;
  cableInfo: string;
  commonFaults: string;
  notes: string;
  photos: Photo[];
};

export function NeighborhoodFormPage({ initial, onClose, onSaved }: NeighborhoodFormPageProps) {
  const { t, tr } = useLanguage();
  const [form, setForm] = useState<FormState>({
    name: initial?.name ?? '',
    pboInfo: initial?.pboInfo ?? '',
    cableInfo: initial?.cableInfo ?? '',
    commonFaults: initial?.commonFaults ?? '',
    notes: initial?.notes ?? '',
    photos: initial?.photos ?? [],
  });
  const [error, setError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);

  const set = (key: keyof FormState) => (value: string | Photo[]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const submit = async () => {
    if (!form.name.trim()) {
      setError(tr('اسم الحي مطلوب', 'Le nom du quartier est requis'));
      return;
    }
    setSaveError('');
    setSaving(true);
    try {
      await saveNeighborhood({
        ...form,
        name: form.name.trim(),
        pboInfo: form.pboInfo.trim(),
        cableInfo: form.cableInfo.trim(),
        commonFaults: form.commonFaults.trim(),
        notes: form.notes.trim(),
        ...(initial ? { id: initial.id, createdAt: initial.createdAt } : {}),
      });
      onSaved();
    } catch {
      setSaveError(
        tr('تعذر حفظ الملاحظة في التخزين المحلي.', 'Impossible d’enregistrer la fiche quartier.')
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormShell
      title={initial ? tr('تعديل بيانات الحي', 'Modifier le quartier') : tr('إضافة حي جديد', 'Nouveau quartier')}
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
        <label className="label">{tr('اسم الحي *', 'Nom du quartier *')}</label>
        <input
          className="input"
          value={form.name}
          onChange={(e) => {
            set('name')(e.target.value);
            setError('');
          }}
          placeholder={tr('مثال: حي النخيل', 'Ex. Quartier Al-Nakhil')}
        />
        {error && <p className="text-[11px] text-red-400 mt-1">{error}</p>}
      </div>
      <div>
        <label className="label">{tr('معلومات PBO', 'Infos PBO')}</label>
        <textarea
          className="input min-h-[70px] resize-none"
          value={form.pboInfo}
          onChange={(e) => set('pboInfo')(e.target.value)}
          placeholder={tr('أرقام صناديق PBO، عدد المنافذ، المناطق المشمولة...', 'Numéros de PBO, nombre de ports, zones couvertes...')}
        />
      </div>
      <div>
        <label className="label">{tr('معلومات الكابلات والأزواج', 'Câbles et paires')}</label>
        <textarea
          className="input min-h-[70px] resize-none"
          value={form.cableInfo}
          onChange={(e) => set('cableInfo')(e.target.value)}
          placeholder={tr('أنواع الكابلات، السعة، الأزواج المستعملة...', 'Types de câbles, capacité, paires utilisées...')}
        />
      </div>
      <div>
        <label className="label">{tr('الأعطال الشائعة', 'Pannes fréquentes')}</label>
        <textarea
          className="input min-h-[70px] resize-none"
          value={form.commonFaults}
          onChange={(e) => set('commonFaults')(e.target.value)}
          placeholder={tr('أعطال متكررة في هذا الحي...', 'Pannes récurrentes dans ce quartier...')}
        />
      </div>
      <div>
        <label className="label">{tr('ملاحظات فنية', 'Notes techniques')}</label>
        <textarea
          className="input min-h-[70px] resize-none"
          value={form.notes}
          onChange={(e) => set('notes')(e.target.value)}
          placeholder={tr('أي ملاحظات فنية أخرى...', 'Autres notes techniques...')}
        />
      </div>
      <PhotoPicker photos={form.photos} onChange={set('photos')} label={tr('صور الحي', 'Photos du quartier')} />
    </FormShell>
  );
}
