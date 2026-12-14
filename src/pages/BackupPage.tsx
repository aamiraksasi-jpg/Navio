import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { DatabaseBackup, Download, Upload, ShieldCheck, TriangleAlert, Globe, Check } from 'lucide-react';
import { useData } from '../context/DataContext';
import { useLanguage } from '../context/LanguageContext';
import { exportBackup, restoreBackup } from '../lib/repo';
import { PageHeader } from '../components/PageHeader';

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function BackupPage({
  onOpenFaults,
  onOpenVisits,
  onOpenNotebook,
  onOpenAreas,
  onOpenSearch,
  onOpenScan,
}: {
  onOpenFaults?: () => void;
  onOpenVisits?: () => void;
  onOpenNotebook?: () => void;
  onOpenAreas?: () => void;
  onOpenSearch?: () => void;
  onOpenScan?: () => void;
} = {}) {
  const { refresh, customers, faults, visits, neighborhoods, faultTypes, areas, pbos, scanSheets } = useData();
  const { lang, setLang, t, tr } = useLanguage();
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [confirmRestore, setConfirmRestore] = useState<File | null>(null);

  const handleExport = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const blob = await exportBackup();
      const d = new Date();
      const pad = (n: number) => String(n).padStart(2, '0');
      const name = `navio-backup-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.json`;
      download(blob, name);
      setMessage({
        type: 'success',
        text: tr(
          'تم تصدير النسخة الاحتياطية بنجاح، تحقق من مجلد التنزيلات.',
          'Sauvegarde exportée avec succès, vérifiez le dossier Téléchargements.'
        ),
      });
    } catch {
      setMessage({
        type: 'error',
        text: tr(
          'فشل تصدير النسخة الاحتياطية. حاول مرة أخرى.',
          "Échec de l'exportation de la sauvegarde. Réessayez."
        ),
      });
    }
    setBusy(false);
  };

  const handleRestore = async (file: File) => {
    setBusy(true);
    setMessage(null);
    try {
      await restoreBackup(file);
      await refresh();
      setMessage({
        type: 'success',
        text: tr(
          'تم استيراد البيانات بنجاح واستبدال البيانات الحالية.',
          'Données importées et restaurées avec succès.'
        ),
      });
    } catch {
      setMessage({
        type: 'error',
        text: tr(
          'فشل الاستيراد. تأكد من أن الملف ملف نسخة احتياطية صحيح من NAVIO.',
          "Échec de l'importation. Vérifiez qu'il s'agit d'une sauvegarde NAVIO valide."
        ),
      });
    }
    setBusy(false);
    setConfirmRestore(null);
  };

  const totalRecords =
    customers.length +
    faults.length +
    visits.length +
    neighborhoods.length +
    faultTypes.length +
    areas.length +
    pbos.length +
    scanSheets.length;

  return (
    <div className="animate-fade-up">
      <PageHeader
        title={tr('النسخ الاحتياطي والإعدادات', 'Sauvegarde & Paramètres')}
        subtitle={tr('اللغة وحماية بياناتك', 'Langue et protection des données')}
        icon={DatabaseBackup}
      />

      {message && (
        <div
          className={`card p-4 mb-4 flex items-start gap-3 ${
            message.type === 'success' ? 'border-emerald-500/40' : 'border-red-500/40'
          }`}
        >
          {message.type === 'success' ? (
            <ShieldCheck size={20} className="text-emerald-400 shrink-0 mt-0.5" />
          ) : (
            <TriangleAlert size={20} className="text-red-400 shrink-0 mt-0.5" />
          )}
          <p className="text-sm text-gray-200 leading-relaxed">{message.text}</p>
        </div>
      )}

      {/* Language Setting: اللغة / Langue */}
      <div className="card p-4 mb-4">
        <div className="flex items-center gap-3 mb-3">
          <div className="w-10 h-10 rounded-xl bg-cyan-500/15 text-cyan-400 flex items-center justify-center shrink-0">
            <Globe size={19} />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-bold text-gray-100">{t.settings.languageSettingLabel}</p>
            <p className="text-[11px] text-gray-400 mt-0.5 leading-snug">{t.settings.languageSectionHint}</p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => setLang('ar')}
            aria-pressed={lang === 'ar'}
            className={`rounded-xl px-3.5 py-3 border text-start transition-all flex items-center justify-between gap-2 ${
              lang === 'ar'
                ? 'bg-cyan-500/15 border-cyan-400/70 text-cyan-300 shadow-glow'
                : 'bg-navy-900/60 border-navy-600/60 text-gray-300 hover:border-cyan-500/35'
            }`}
          >
            <div className="min-w-0">
              <p className="text-sm font-extrabold leading-tight">{t.settings.arabicOption}</p>
              <p className="text-[10px] text-gray-400 mt-0.5">AR</p>
            </div>
            {lang === 'ar' && (
              <span className="w-5 h-5 rounded-full bg-cyan-400 text-navy-950 flex items-center justify-center shrink-0">
                <Check size={12} strokeWidth={3} />
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setLang('fr')}
            aria-pressed={lang === 'fr'}
            className={`rounded-xl px-3.5 py-3 border text-start transition-all flex items-center justify-between gap-2 ${
              lang === 'fr'
                ? 'bg-cyan-500/15 border-cyan-400/70 text-cyan-300 shadow-glow'
                : 'bg-navy-900/60 border-navy-600/60 text-gray-300 hover:border-cyan-500/35'
            }`}
          >
            <div className="min-w-0">
              <p className="text-sm font-extrabold leading-tight">{t.settings.frenchOption}</p>
              <p className="text-[10px] text-gray-400 mt-0.5">FR</p>
            </div>
            {lang === 'fr' && (
              <span className="w-5 h-5 rounded-full bg-cyan-400 text-navy-950 flex items-center justify-center shrink-0">
                <Check size={12} strokeWidth={3} />
              </span>
            )}
          </button>
        </div>
      </div>

      <div className="card p-4 mb-4">
        <div className="flex items-center gap-3 mb-3">
          <div className="w-10 h-10 rounded-xl bg-cyan-500/15 text-cyan-400 flex items-center justify-center">
            <DatabaseBackup size={19} />
          </div>
          <div>
            <p className="text-sm font-bold text-gray-100">{tr('البيانات الحالية', 'Données actuelles')}</p>
            <p className="text-[11px] text-gray-500">
              {tr(
                `${totalRecords} سجل مخزّن محلياً على هذا الجهاز`,
                `${totalRecords} enregistrement(s) stockés localement`
              )}
            </p>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 text-[11px]">
          <button
            type="button"
            onClick={() => onOpenFaults?.()}
            className="bg-navy-900/60 border border-transparent hover:border-cyan-500/35 rounded-xl px-3 py-2 flex justify-between active:scale-[0.98] transition-all"
          >
            <span className="text-gray-400">{tr('الأعطال', 'Dérangements')}</span>
            <span className="font-bold text-gray-200 tabular-nums">{faults.length}</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenVisits?.()}
            className="bg-navy-900/60 border border-transparent hover:border-cyan-500/35 rounded-xl px-3 py-2 flex justify-between active:scale-[0.98] transition-all"
          >
            <span className="text-gray-400">{tr('المهام', 'Tâches')}</span>
            <span className="font-bold text-gray-200 tabular-nums">{visits.length}</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenNotebook?.()}
            className="bg-navy-900/60 border border-transparent hover:border-cyan-500/35 rounded-xl px-3 py-2 flex justify-between active:scale-[0.98] transition-all"
          >
            <span className="text-gray-400">{tr('دفتر الأحياء', 'Carnet des zones')}</span>
            <span className="font-bold text-gray-200 tabular-nums">{neighborhoods.length}</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenAreas?.()}
            className="bg-navy-900/60 border border-transparent hover:border-cyan-500/35 rounded-xl px-3 py-2 flex justify-between active:scale-[0.98] transition-all"
          >
            <span className="text-gray-400">{tr('اختصارات الأحياء', 'Codes de zones')}</span>
            <span className="font-bold text-gray-200 tabular-nums">{areas.length}</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenAreas?.()}
            className="bg-navy-900/60 border border-transparent hover:border-cyan-500/35 rounded-xl px-3 py-2 flex justify-between active:scale-[0.98] transition-all"
          >
            <span className="text-gray-400">{tr('علب PBO', 'Boîtes PBO')}</span>
            <span className="font-bold text-gray-200 tabular-nums">{pbos.length}</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenFaults?.()}
            className="bg-navy-900/60 border border-transparent hover:border-cyan-500/35 rounded-xl px-3 py-2 flex justify-between active:scale-[0.98] transition-all"
          >
            <span className="text-gray-400">{tr('أنواع الأعطال', 'Types de panne')}</span>
            <span className="font-bold text-gray-200 tabular-nums">{faultTypes.length}</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenScan?.()}
            className="col-span-2 bg-navy-900/60 border border-transparent hover:border-cyan-500/35 rounded-xl px-3 py-2 flex justify-between active:scale-[0.98] transition-all"
          >
            <span className="text-gray-400">{tr('ملفات NAVIO SCAN', 'Feuilles NAVIO SCAN')}</span>
            <span className="font-bold text-cyan-300 tabular-nums">{scanSheets.length}</span>
          </button>
          {customers.length > 0 && (
            <button
              type="button"
              onClick={() => onOpenSearch?.()}
              className="col-span-2 bg-navy-900/60 border border-transparent hover:border-cyan-500/35 rounded-xl px-3 py-2 flex justify-between active:scale-[0.98] transition-all"
            >
              <span className="text-gray-400">{tr('سجلات خطوط سابقة محفوظة', 'Anciens profils de lignes')}</span>
              <span className="font-bold text-gray-200 tabular-nums">{customers.length}</span>
            </button>
          )}
        </div>
      </div>

      <button onClick={handleExport} disabled={busy} className="w-full card p-4 flex items-center gap-3.5 mb-3 hover:border-cyan-500/40 transition-colors text-start active:scale-[0.99]">
        <div className="w-11 h-11 rounded-xl bg-emerald-500/15 text-emerald-400 flex items-center justify-center shrink-0">
          <Download size={21} />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-bold text-gray-100">{tr('تصدير نسخة احتياطية', 'Exporter une sauvegarde')}</p>
          <p className="text-[11px] text-gray-500 mt-0.5">
            {tr('حفظ كل السجلات والصور في ملف واحد', 'Enregistrer toutes les fiches et photos dans un fichier')}
          </p>
        </div>
      </button>

      <button
        onClick={() => fileRef.current?.click()}
        disabled={busy}
        className="w-full card p-4 flex items-center gap-3.5 mb-4 hover:border-orange-500/40 transition-colors text-start active:scale-[0.99]"
      >
        <div className="w-11 h-11 rounded-xl bg-orange-500/15 text-orange-400 flex items-center justify-center shrink-0">
          <Upload size={21} />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-bold text-gray-100">{tr('استعادة من نسخة احتياطية', 'Restaurer une sauvegarde')}</p>
          <p className="text-[11px] text-gray-500 mt-0.5">
            {tr('استيراد ملف نسخة احتياطية سابقة', 'Importer un fichier de sauvegarde précédent')}
          </p>
        </div>
      </button>

      <input
        ref={fileRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) setConfirmRestore(file);
          e.target.value = '';
        }}
      />

      <div className="card p-4 border-orange-500/25 bg-orange-500/[0.04]">
        <p className="text-xs font-bold text-orange-400 mb-1">{tr('تنبيه مهم', 'Avertissement important')}</p>
        <p className="text-[11px] text-gray-400 leading-relaxed">
          {tr(
            'عملية الاستعادة تستبدل جميع البيانات الحالية ببيانات الملف المحدد. يُنصح بتصدير نسخة احتياطية قبل الاستعادة.',
            'La restauration remplace toutes les données actuelles par celles du fichier choisi. Exportez une sauvegarde avant de restaurer.'
          )}
        </p>
      </div>

      {confirmRestore &&
        (() => {
          const modal = (
            <div
              className="fixed inset-0 z-[75] flex items-center justify-center p-6"
              role="dialog"
              aria-modal="true"
              aria-label={tr('تأكيد الاستعادة', 'Confirmer la restauration')}
            >
              <div
                className="absolute inset-0 z-0 bg-black/75 backdrop-blur-sm"
                onClick={() => setConfirmRestore(null)}
              />
              <div className="relative z-10 bg-navy-850 border border-navy-600/70 rounded-3xl p-6 w-full max-w-xs animate-scale-in shadow-2xl">
                <h3 className="text-base font-bold text-gray-100 mb-1.5">{tr('تأكيد الاستعادة', 'Confirmer la restauration')}</h3>
                <p className="text-sm text-gray-400 leading-relaxed mb-5">
                  {tr(
                    'سيتم استبدال جميع البيانات الحالية ببيانات النسخة الاحتياطية. هل تريد المتابعة؟',
                    'Toutes les données actuelles seront remplacées par celles de la sauvegarde. Continuer ?'
                  )}
                </p>
                <div className="flex gap-2.5">
                  <button
                    type="button"
                    onClick={() => handleRestore(confirmRestore)}
                    disabled={busy}
                    className="btn-danger flex-1"
                  >
                    {busy ? tr('جارٍ الاستيراد...', 'Importation...') : tr('استعادة', 'Restaurer')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmRestore(null)}
                    className="btn-ghost flex-1"
                  >
                    {t.common.cancel}
                  </button>
                </div>
              </div>
            </div>
          );
          return typeof document !== 'undefined' ? createPortal(modal, document.body) : modal;
        })()}
    </div>
  );
}
