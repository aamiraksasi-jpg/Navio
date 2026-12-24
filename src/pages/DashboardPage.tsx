import { useMemo } from 'react';
import {
  Wrench,
  BarChart3,
  DatabaseBackup,
  CheckCircle2,
  Clock,
  ChevronLeft,
  Network,
  Search,
  CalendarCheck,
  Plus,
  ScanLine,
  Palette,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useData } from '../context/DataContext';
import { useLanguage } from '../context/LanguageContext';
import { computeSheetMetrics } from '../lib/navioScan';
import { today } from '../lib/repo';
import type { PageId } from '../components/BottomNav';
import type { FaultStatus } from '../lib/types';

function SummaryCard({
  icon: Icon,
  label,
  value,
  color,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  value: number;
  color: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="card p-3.5 flex items-center gap-3 text-start w-full hover:border-cyan-500/40 active:scale-[0.98] transition-all"
    >
      <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${color}`}>
        <Icon size={19} />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-xl font-extrabold text-gray-100 leading-none tabular-nums">{value}</p>
        <p className="text-[11px] text-gray-400 mt-1 truncate">{label}</p>
      </div>
      <ChevronLeft size={16} className="text-gray-600 shrink-0 ltr:rotate-180" />
    </button>
  );
}

function MenuCard({
  icon: Icon,
  label,
  sub,
  color,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  sub: string;
  color: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="card p-4 flex items-center gap-3.5 text-start hover:border-cyan-500/40 active:scale-[0.98] transition-all"
    >
      <div className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${color}`}>
        <Icon size={21} />
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-bold text-gray-100">{label}</p>
        <p className="text-[11px] text-gray-500 mt-0.5">{sub}</p>
      </div>
      <ChevronLeft size={18} className="text-gray-600 shrink-0 ltr:rotate-180" />
    </button>
  );
}

export function DashboardPage({
  onNavigate,
  onCreateFault,
  onOpenAppearance,
}: {
  onNavigate: (page: PageId | 'visits' | 'scan', status?: FaultStatus | 'all' | 'open') => void;
  onCreateFault?: () => void;
  onOpenAppearance?: () => void;
}) {
  const { faults, visits, scanSheets, loading } = useData();
  const { tr } = useLanguage();

  const { completedRepairs, pendingInterventions, todayTasksCount, activeScanSheetsCount } = useMemo(() => {
    let completedRepairs = 0;
    let pendingInterventions = 0;

    for (const fault of faults) {
      if (fault.status === 'completed') completedRepairs += 1;
      else pendingInterventions += 1;
    }

    const todayStr = today();
    const todayTasksCount = visits.filter((v) => v.date === todayStr).length;
    const activeScanSheetsCount = scanSheets.filter(
      (s) => computeSheetMetrics(s, faults).effectiveStatus !== 'archived'
    ).length;

    return { completedRepairs, pendingInterventions, todayTasksCount, activeScanSheetsCount };
  }, [faults, visits, scanSheets]);

  return (
    <div className="animate-fade-up">
      <div className="flex items-center gap-3 mb-6">
        <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-[#102D49] to-[#071827] border border-[#50D6D0]/40 flex items-center justify-center shadow-glow shrink-0">
          <svg viewBox="0 0 64 64" className="w-10 h-10" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M10 48L25 13L39 48L54 13" stroke="#50D6D0" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round"/>
            <path d="M5 37C13 55 43 59 58 35" stroke="#168FE5" strokeWidth="2.5" strokeLinecap="round"/>
            <path d="M39 48L48 34L57 23" stroke="#50D6D0" strokeWidth="2" strokeLinecap="round"/>
            <circle cx="57" cy="18" r="3.5" fill="#50D6D0"/>
            <circle cx="49" cy="29" r="2.5" fill="#50D6D0"/>
            <circle cx="43" cy="37" r="2" fill="#168FE5"/>
          </svg>
        </div>
        <div className="min-w-0">
          <h1 className="text-xl font-extrabold text-gray-100 tracking-[0.12em]">NAVIO</h1>
          <p className="text-[10px] font-semibold tracking-wider text-cyan-400">FTTH FIELD ASSISTANT</p>
          <p className="text-[10px] text-gray-500">Your Field. Your Guide.</p>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-20">
          <div className="w-8 h-8 border-[3px] border-navy-600 border-t-cyan-400 rounded-full animate-spin" />
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2.5 mb-3">
            <SummaryCard
              icon={Wrench}
              label={tr('الأعطال', 'Dérangements')}
              value={faults.length}
              color="bg-orange-500/15 text-orange-400"
              onClick={() => onNavigate('faults')}
            />
            <SummaryCard
              icon={CheckCircle2}
              label={tr('تمت إعادة الخدمة', 'Rétablis')}
              value={completedRepairs}
              color="bg-emerald-500/15 text-emerald-400"
              onClick={() => onNavigate('faults', 'completed')}
            />
            <div className="col-span-2">
              <SummaryCard
                icon={Clock}
                label={tr('في الانتظار والجارية', 'En attente & en cours')}
                value={pendingInterventions}
                color="bg-amber-500/15 text-amber-400"
                onClick={() => onNavigate('faults', 'open')}
              />
            </div>
          </div>

          {onCreateFault && (
            <button
              type="button"
              onClick={onCreateFault}
              className="w-full btn-primary mb-3 py-3"
            >
              <Plus size={18} />
              {tr('تسجيل عطل جديد', 'Nouveau dérangement')}
            </button>
          )}

          <button
            type="button"
            onClick={() => onNavigate('search')}
            className="w-full card p-3.5 mb-5 flex items-center gap-2.5 text-start border border-navy-600/70 hover:border-cyan-500/40 transition-colors"
          >
            <Search size={18} className="text-cyan-400 shrink-0" />
            <span className="text-sm text-gray-400 flex-1">
              {tr('البحث الذكي عن هاتف، اسم، حل، حي أو PBO...', 'Recherche intelligente : téléphone, nom, zone, PBO...')}
            </span>
            <ChevronLeft size={16} className="text-gray-600 ltr:rotate-180" />
          </button>

          <h2 className="text-xs font-bold text-gray-500 mb-3 px-1">{tr('الأقسام', 'Modules')}</h2>
          <div className="grid gap-2.5">
            <MenuCard
              icon={ScanLine}
              label="NAVIO SCAN"
              sub={
                activeScanSheetsCount > 0
                  ? tr(
                      `${activeScanSheetsCount} ملف قيد المتابعة · استيراد ومراجعة الجداول`,
                      `${activeScanSheetsCount} feuille(s) active(s) · Import et révision`
                    )
                  : tr('استيراد ومراجعة بيانات الأعطال من ChatGPT', 'Importer et vérifier les tableaux depuis ChatGPT')
              }
              color="bg-cyan-500/15 text-cyan-400"
              onClick={() => onNavigate('scan')}
            />
            <MenuCard
              icon={CalendarCheck}
              label={tr('المهام', 'Tâches')}
              sub={tr(`${todayTasksCount} مهمة اليوم · ${visits.length} إجمالي`, `${todayTasksCount} aujourd'hui · ${visits.length} au total`)}
              color="bg-emerald-500/15 text-emerald-400"
              onClick={() => onNavigate('visits')}
            />
            <MenuCard
              icon={Network}
              label={tr('الأحياء وعلب PBO', 'Zones et PBO')}
              sub={tr('إدارة الأحياء وعلب التوزيع', 'Gestion des zones et boîtes PBO')}
              color="bg-sky-500/15 text-sky-400"
              onClick={() => onNavigate('areas')}
            />
            <MenuCard
              icon={BarChart3}
              label={tr('الإحصائيات والبيانات', 'Statistiques & Rapports')}
              sub={tr('تقارير الأداء والذاكرة الميدانية', 'Performances, mémoire terrain et PDF')}
              color="bg-purple-500/15 text-purple-400"
              onClick={() => onNavigate('stats')}
            />
            <MenuCard
              icon={DatabaseBackup}
              label={tr('النسخ الاحتياطي واللغة', 'Sauvegarde & Langue')}
              sub={tr('اللغة، تصدير واستيراد البيانات', 'Langue, exportation et restauration')}
              color="bg-rose-500/15 text-rose-400"
              onClick={() => onNavigate('backup')}
            />
            {onOpenAppearance && (
              <MenuCard
                icon={Palette}
                label={tr('المظهر والتصميم', 'Apparence & Thèmes')}
                sub={tr('القوالب، الألوان، الخطوط وكثافة الواجهة', 'Thèmes, couleurs, polices et densité')}
                color="bg-cyan-500/15 text-cyan-400"
                onClick={onOpenAppearance}
              />
            )}
          </div>
        </>
      )}
    </div>
  );
}
