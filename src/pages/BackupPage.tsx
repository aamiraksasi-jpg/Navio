import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  DatabaseBackup,
  Download,
  Upload,
  ShieldCheck,
  TriangleAlert,
  Globe,
  Check,
  BellRing,
  Clock,
  Palette,
  ChevronLeft,
} from 'lucide-react';
import { useData } from '../context/DataContext';
import { useLanguage } from '../context/LanguageContext';
import { useTheme } from '../context/ThemeContext';
import { THEME_PRESETS } from '../lib/theme';
import { restoreBackup } from '../lib/repo';
import { exportAndDownloadBackup } from '../lib/backupExport';
import {
  BACKUP_INTERVAL_OPTIONS,
  BACKUP_REMINDER_EVENT,
  evaluateBackupReminder,
  isWebNotificationSupported,
  loadBackupReminderState,
  requestBackupNotificationPermission,
  snoozeBackupReminder,
  updateBackupReminderSettings,
  type BackupReminderIntervalDays,
  type BackupReminderState,
} from '../lib/backupReminder';
import { PageHeader } from '../components/PageHeader';
import { GoogleDriveBackupCard } from '../components/GoogleDriveBackupCard';
import { IncomingCallIdCard } from '../components/IncomingCallIdCard';
import { getSavedLanguage } from '../lib/i18n';

function formatReminderDate(timestamp: number, lang: 'ar' | 'fr'): string {
  try {
    return new Intl.DateTimeFormat(lang === 'fr' ? 'fr-FR' : 'ar-u-nu-latn', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(timestamp));
  } catch {
    return new Date(timestamp).toLocaleString();
  }
}

export function BackupPage({
  onOpenFaults,
  onOpenVisits,
  onOpenNotebook,
  onOpenAreas,
  onOpenSearch,
  onOpenScan,
  onOpenAppearance,
}: {
  onOpenFaults?: () => void;
  onOpenVisits?: () => void;
  onOpenNotebook?: () => void;
  onOpenAreas?: () => void;
  onOpenSearch?: () => void;
  onOpenScan?: () => void;
  onOpenAppearance?: () => void;
} = {}) {
  const { refresh, customers, faults, visits, neighborhoods, faultTypes, areas, pbos, scanSheets } = useData();
  const { lang, setLang, t, tr } = useLanguage();
  const { savedSettings } = useTheme();
  const activePreset = THEME_PRESETS[savedSettings.presetId];
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [confirmRestore, setConfirmRestore] = useState<File | null>(null);
  const [reminderState, setReminderState] = useState<BackupReminderState>(() =>
    loadBackupReminderState()
  );
  const [notifFeedback, setNotifFeedback] = useState<string | null>(null);

  useEffect(() => {
    const sync = () => setReminderState(loadBackupReminderState());
    window.addEventListener(BACKUP_REMINDER_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(BACKUP_REMINDER_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const totalRecords =
    customers.length +
    faults.length +
    visits.length +
    neighborhoods.length +
    faultTypes.length +
    areas.length +
    pbos.length +
    scanSheets.length;

  const reminderEval = evaluateBackupReminder(reminderState, totalRecords);
  const webNotifSupported = isWebNotificationSupported();

  const handleToggleReminder = () => {
    const next = updateBackupReminderSettings({ enabled: !reminderState.enabled });
    setReminderState(next);
  };

  const handleIntervalChange = (intervalDays: BackupReminderIntervalDays) => {
    const next = updateBackupReminderSettings({ intervalDays });
    setReminderState(next);
  };

  const handleToggleSystemNotifications = async () => {
    setNotifFeedback(null);
    if (reminderState.systemNotificationsEnabled) {
      setReminderState(updateBackupReminderSettings({ systemNotificationsEnabled: false }));
      return;
    }

    const permission = await requestBackupNotificationPermission();
    if (permission === 'granted') {
      setReminderState(updateBackupReminderSettings({ systemNotificationsEnabled: true }));
      setNotifFeedback(
        tr(
          'تم تفعيل إشعارات الجهاز التلقائية عند استحقاق النسخ الاحتياطي.',
          'Notifications système activées pour les rappels de sauvegarde.'
        )
      );
      return;
    }

    setReminderState(updateBackupReminderSettings({ systemNotificationsEnabled: false }));
    setNotifFeedback(
      permission === 'denied'
        ? tr(
            'تم رفض إذن الإشعارات في المتصفح/الجهاز. ستستمر التنبيهات بالظهور داخل التطبيق.',
            'Permission de notification refusée. Les rappels resteront visibles dans l’application.'
          )
        : tr(
            'إشعارات النظام غير متاحة في هذا المتصفح. ستعمل التذكيرات داخل التطبيق تلقائياً.',
            'Notifications système indisponibles ici. Les rappels intégrés restent actifs.'
          )
    );
  };

  const handleExport = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const { reminderState: nextReminder } = await exportAndDownloadBackup(totalRecords);
      setReminderState(nextReminder);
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
      const restoredLang = getSavedLanguage();
      if (restoredLang !== lang) {
        setLang(restoredLang);
      }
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
              <span className="w-5 h-5 rounded-full bg-cyan-400 navio-on-accent flex items-center justify-center shrink-0">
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
              <span className="w-5 h-5 rounded-full bg-cyan-400 navio-on-accent flex items-center justify-center shrink-0">
                <Check size={12} strokeWidth={3} />
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Appearance & Themes entry card */}
      {onOpenAppearance && (
        <button
          type="button"
          onClick={onOpenAppearance}
          className="w-full card p-4 mb-4 flex items-center gap-3.5 text-start hover:border-cyan-500/40 transition-colors active:scale-[0.99]"
        >
          <div className="w-10 h-10 rounded-xl bg-cyan-500/15 text-cyan-400 navio-theme-icon flex items-center justify-center shrink-0">
            <Palette size={19} />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-bold text-gray-100">
              {tr('المظهر والتصميم', 'Apparence & Thèmes')}
            </p>
            <p className="text-[11px] text-gray-400 mt-0.5 truncate">
              {tr(activePreset.nameAr, activePreset.nameFr)}
              {savedSettings.customized ? ` · ${tr('مخصص', 'Personnalisé')}` : ''}
            </p>
          </div>
          <div className="flex items-center gap-1 shrink-0" aria-hidden="true">
            <span
              className="w-3.5 h-3.5 rounded-full border border-navy-600"
              style={{ backgroundColor: savedSettings.colors.background }}
            />
            <span
              className="w-3.5 h-3.5 rounded-full border border-navy-600"
              style={{ backgroundColor: savedSettings.colors.primary }}
            />
            <span
              className="w-3.5 h-3.5 rounded-full border border-navy-600"
              style={{ backgroundColor: savedSettings.colors.secondary }}
            />
          </div>
          <ChevronLeft size={17} className="text-gray-500 shrink-0 ltr:rotate-180" />
        </button>
      )}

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

      {/* Google Drive Cloud Backup Card */}
      <GoogleDriveBackupCard
        totalRecords={totalRecords}
        onRestored={async () => {
          await refresh();
        }}
        onBackupCompleted={(nextReminder) => setReminderState(nextReminder)}
      />

      {/* Incoming Fault Call ID Card */}
      <IncomingCallIdCard />

      {/* Automatic Backup Reminders Card */}
      <div className="card p-4 mb-4">
        <div className="flex items-start justify-between gap-3 mb-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-amber-500/15 text-amber-400 flex items-center justify-center shrink-0">
              <BellRing size={19} />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-gray-100">
                {tr('التذكير التلقائي بالنسخ الاحتياطي', 'Rappels automatiques de sauvegarde')}
              </p>
              <p className="text-[11px] text-gray-400 mt-0.5 leading-snug">
                {tr(
                  'تنبيه دوري تلقائي لحفظ نسخة محلية من بياناتك',
                  'Alerte périodique pour sauvegarder vos données locales'
                )}
              </p>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={reminderState.enabled}
            aria-label={tr('تفعيل التذكير التلقائي', 'Activer les rappels automatiques')}
            onClick={handleToggleReminder}
            className={`relative w-12 h-7 rounded-full transition-colors shrink-0 ${
              reminderState.enabled ? 'bg-cyan-500' : 'bg-navy-700 border border-navy-600'
            }`}
          >
            <span
              className={`absolute top-1 w-5 h-5 rounded-full bg-white shadow transition-all ${
                reminderState.enabled ? 'end-1' : 'start-1'
              }`}
            />
          </button>
        </div>

        {/* Status Summary */}
        <div className="rounded-xl bg-navy-900/70 border border-navy-700/60 p-3 space-y-1.5 text-[11px] mb-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-gray-400">{tr('آخر نسخة احتياطية', 'Dernière sauvegarde')}</span>
            <span className="font-semibold text-gray-200 tabular-nums text-end">
              {reminderState.lastBackupAt
                ? formatReminderDate(reminderState.lastBackupAt, lang)
                : tr('لم يتم التصدير بعد', 'Aucune enregistrée')}
            </span>
          </div>
          {reminderState.lastBackupFilename && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-gray-500">{tr('الملف الأخير', 'Dernier fichier')}</span>
              <span className="text-cyan-300/90 font-mono text-[10px] truncate max-w-[190px]" dir="ltr">
                {reminderState.lastBackupFilename}
              </span>
            </div>
          )}
          <div className="flex items-center justify-between gap-2">
            <span className="text-gray-400">{tr('حالة التذكير', 'Statut du rappel')}</span>
            <span
              className={`font-bold ${
                !reminderState.enabled
                  ? 'text-gray-500'
                  : reminderEval.isDue
                    ? 'text-amber-300'
                    : reminderEval.reason === 'snoozed'
                      ? 'text-cyan-300'
                      : 'text-emerald-400'
              }`}
            >
              {!reminderState.enabled
                ? tr('متوقف', 'Désactivé')
                : reminderEval.reason === 'no_data'
                  ? tr('بانتظار وجود سجلات', 'En attente de données')
                  : reminderEval.isDue
                    ? tr('مستحق الآن', 'Sauvegarde due')
                    : reminderEval.reason === 'snoozed' && reminderState.snoozedUntil
                      ? tr(
                          `مؤجل حتى ${formatReminderDate(reminderState.snoozedUntil, lang)}`,
                          `Reporté jusqu’au ${formatReminderDate(reminderState.snoozedUntil, lang)}`
                        )
                      : reminderEval.nextDueAt
                        ? tr(
                            `القادم: ${formatReminderDate(reminderEval.nextDueAt, lang)}`,
                            `Prochain : ${formatReminderDate(reminderEval.nextDueAt, lang)}`
                          )
                        : tr('محدّث', 'À jour')}
            </span>
          </div>
        </div>

        {/* Interval Selector */}
        {reminderState.enabled && (
          <>
            <div className="mb-3">
              <p className="text-[11px] font-semibold text-gray-400 mb-2">
                {tr('تكرار التذكير كل:', 'Fréquence de rappel :')}
              </p>
              <div className="grid grid-cols-5 gap-1.5">
                {BACKUP_INTERVAL_OPTIONS.map((days) => {
                  const selected = reminderState.intervalDays === days;
                  const label =
                    days === 1
                      ? tr('يوم', '1 j')
                      : tr(`${days} أيام`, `${days} j`);
                  return (
                    <button
                      key={days}
                      type="button"
                      onClick={() => handleIntervalChange(days)}
                      aria-pressed={selected}
                      className={`min-h-[36px] rounded-xl px-1.5 py-1.5 text-xs font-bold border transition-colors ${
                        selected
                          ? 'bg-cyan-500/15 border-cyan-400/70 text-cyan-300'
                          : 'bg-navy-900/60 border-navy-600/60 text-gray-300 hover:border-cyan-500/35'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Quick Snooze Action when currently due */}
            {reminderEval.isDue && (
              <button
                type="button"
                onClick={() => setReminderState(snoozeBackupReminder(24))}
                className="w-full mb-3 min-h-[38px] rounded-xl bg-amber-500/10 border border-amber-500/35 text-amber-200 text-xs font-semibold inline-flex items-center justify-center gap-2 hover:bg-amber-500/15 transition-colors"
              >
                <Clock size={14} />
                <span>{tr('تأجيل التذكير الحالي 24 ساعة', 'Reporter ce rappel de 24 heures')}</span>
              </button>
            )}

            {/* Optional System / Browser Notification Toggle */}
            {webNotifSupported && (
              <div className="pt-3 border-t border-navy-700/60">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-gray-200">
                      {tr('إشعارات النظام عند فتح التطبيق', 'Notifications système à l’ouverture')}
                    </p>
                    <p className="text-[10px] text-gray-500 mt-0.5 leading-snug">
                      {tr(
                        'إرسال إشعار محلي لمرة واحدة يومياً إذا تجاوزت الموعد المحدد',
                        'Envoie une notification locale (max 1/jour) en cas de retard'
                      )}
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={reminderState.systemNotificationsEnabled}
                    aria-label={tr('تفعيل إشعارات النظام', 'Activer les notifications système')}
                    onClick={() => void handleToggleSystemNotifications()}
                    className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${
                      reminderState.systemNotificationsEnabled
                        ? 'bg-emerald-500'
                        : 'bg-navy-700 border border-navy-600'
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-all ${
                        reminderState.systemNotificationsEnabled ? 'end-0.5' : 'start-0.5'
                      }`}
                    />
                  </button>
                </div>
                {notifFeedback && (
                  <p className="text-[11px] text-cyan-300/90 mt-2 leading-relaxed">{notifFeedback}</p>
                )}
              </div>
            )}
          </>
        )}
      </div>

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
