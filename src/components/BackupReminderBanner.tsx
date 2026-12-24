import { useState } from 'react';
import { BellRing, Clock, Download, Loader2, Settings2 } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import type { BackupReminderEvaluation } from '../lib/backupReminder';

interface BackupReminderBannerProps {
  evaluation: BackupReminderEvaluation;
  totalRecords: number;
  onQuickExport: () => Promise<void>;
  onSnooze: () => void;
  onOpenSettings: () => void;
}

export function BackupReminderBanner({
  evaluation,
  totalRecords,
  onQuickExport,
  onSnooze,
  onOpenSettings,
}: BackupReminderBannerProps) {
  const { tr } = useLanguage();
  const [busy, setBusy] = useState(false);

  if (!evaluation.isDue) return null;

  const headline =
    evaluation.reason === 'never_backed_up'
      ? tr('لم يتم إنشاء نسخة احتياطية بعد', 'Aucune sauvegarde locale enregistrée')
      : tr(
          `تذكير بالنسخ الاحتياطي (منذ ${evaluation.daysSinceLastBackup ?? 0} يوم)`,
          `Rappel de sauvegarde (${evaluation.daysSinceLastBackup ?? 0} j)`
        );

  const detail =
    evaluation.reason === 'never_backed_up'
      ? tr(
          `لديك ${totalRecords} سجل محلياً. احفظ نسخة احتياطية لحماية بياناتك وصورك.`,
          `Vous avez ${totalRecords} enregistrement(s). Exportez une copie pour protéger vos données.`
        )
      : tr(
          'حان موعد النسخ الاحتياطي الدوري لحماية الأعطال والصور والسجلات المحلية.',
          'Il est temps d’exporter une sauvegarde locale de vos dérangements, fiches et photos.'
        );

  const handleExport = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onQuickExport();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="status"
      className="mb-4 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-3.5 shadow-card animate-fade-up"
    >
      <div className="flex items-start gap-3">
        <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-400/35 text-amber-300 flex items-center justify-center shrink-0 mt-0.5">
          <BellRing size={18} />
        </div>
        <div className="min-w-0 flex-1 space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-extrabold text-amber-200 leading-snug">{headline}</p>
              <p className="text-[11px] text-amber-100/80 mt-0.5 leading-relaxed">{detail}</p>
            </div>
            <button
              type="button"
              onClick={onOpenSettings}
              aria-label={tr('إعدادات النسخ الاحتياطي', 'Paramètres de sauvegarde')}
              className="w-8 h-8 rounded-lg bg-navy-900/60 border border-navy-600/60 text-gray-300 hover:text-cyan-300 flex items-center justify-center shrink-0"
            >
              <Settings2 size={15} />
            </button>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleExport()}
              className="min-h-[36px] px-3 rounded-xl bg-amber-400 text-[#070d1a] font-bold text-xs inline-flex items-center gap-1.5 hover:bg-amber-300 transition-colors disabled:opacity-60"
            >
              {busy ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
              <span>
                {busy
                  ? tr('جارٍ التصدير...', 'Export...')
                  : tr('نسخ احتياطي الآن', 'Sauvegarder maintenant')}
              </span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={onSnooze}
              className="min-h-[36px] px-3 rounded-xl bg-navy-900/70 border border-navy-600/70 text-gray-200 font-semibold text-xs inline-flex items-center gap-1.5 hover:border-amber-400/40 transition-colors"
            >
              <Clock size={13} />
              <span>{tr('تذكير بعد 24 ساعة', 'Plus tard (24h)')}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
