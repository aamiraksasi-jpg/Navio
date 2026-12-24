import { LayoutDashboard, Wrench, Network, BarChart3, DatabaseBackup, Search } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';

export type PageId = 'dashboard' | 'faults' | 'areas' | 'search' | 'stats' | 'backup';

export const NAV_ITEMS: { id: PageId; labelAr: string; labelFr: string; icon: LucideIcon }[] = [
  { id: 'dashboard', labelAr: 'الرئيسية', labelFr: 'Accueil', icon: LayoutDashboard },
  { id: 'faults', labelAr: 'الأعطال', labelFr: 'Dérangements', icon: Wrench },
  { id: 'areas', labelAr: 'الأحياء', labelFr: 'Zones', icon: Network },
  { id: 'search', labelAr: 'البحث', labelFr: 'Recherche', icon: Search },
  { id: 'stats', labelAr: 'الإحصائيات', labelFr: 'Statistiques', icon: BarChart3 },
  { id: 'backup', labelAr: 'النسخ الاحتياطي', labelFr: 'Paramètres', icon: DatabaseBackup },
];

interface BottomNavProps {
  active: PageId;
  onChange: (page: PageId) => void;
  backupReminderDue?: boolean;
}

export function BottomNav({ active, onChange, backupReminderDue = false }: BottomNavProps) {
  const { lang, tr } = useLanguage();

  return (
    <nav className="navio-bottom-nav fixed bottom-0 inset-x-0 z-40 bg-navy-850/95 backdrop-blur-lg border-t border-navy-600/60 pb-[env(safe-area-inset-bottom)]">
      <div className="flex items-stretch">
        {NAV_ITEMS.map(({ id, labelAr, labelFr, icon: Icon }) => {
          const isActive = active === id;
          const showBadge = id === 'backup' && backupReminderDue;
          return (
            <button
              key={id}
              onClick={() => onChange(id)}
              className={`relative flex flex-col items-center justify-center gap-0.5 pt-2.5 pb-2 min-h-[60px] transition-colors ${
                lang === 'fr' ? 'flex-auto px-1 min-w-0' : 'flex-1 px-0.5'
              }`}
            >
              {isActive && (
                <span className="navio-bottom-nav-indicator absolute top-0 h-[3px] w-8 rounded-full bg-cyan-400 shadow-glow" />
              )}
              <span className="relative inline-flex items-center justify-center">
                <Icon
                  size={21}
                  className={isActive ? 'text-cyan-400' : 'text-gray-500'}
                  strokeWidth={isActive ? 2.2 : 1.8}
                />
                {showBadge && (
                  <span
                    aria-label={tr('تذكير بالنسخ الاحتياطي', 'Rappel de sauvegarde')}
                    className="absolute -top-0.5 -end-1 w-2 h-2 rounded-full bg-amber-400 ring-2 ring-navy-850"
                  />
                )}
              </span>
              <span
                className={`navio-bottom-nav-label text-[10px] leading-none truncate max-w-full ${
                  isActive ? 'text-cyan-400 font-bold' : 'text-gray-500 font-semibold'
                }`}
              >
                {tr(labelAr, labelFr)}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
