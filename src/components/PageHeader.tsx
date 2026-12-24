import { ArrowRight, type LucideIcon } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';

interface PageHeaderProps {
  title: string;
  subtitle?: string;
  icon: LucideIcon;
  action?: React.ReactNode;
  onBack?: () => void;
}

export function PageHeader({ title, subtitle, icon: Icon, action, onBack }: PageHeaderProps) {
  const { t } = useLanguage();

  return (
    <div className="flex items-center justify-between gap-3 mb-5">
      <div className="flex items-center gap-2.5 min-w-0">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="w-10 h-10 rounded-xl bg-navy-800 border border-navy-600/60 flex items-center justify-center text-cyan-400 hover:bg-navy-700 active:scale-95 transition-all shrink-0"
            aria-label={t.common.back}
          >
            <ArrowRight size={19} className="ltr:rotate-180" />
          </button>
        )}
        <div className="w-10 h-10 rounded-xl bg-cyan-500/10 border border-cyan-500/25 flex items-center justify-center text-cyan-400 navio-theme-icon shrink-0">
          <Icon size={20} />
        </div>
        <div className="min-w-0">
          <h1 className="text-lg font-extrabold text-gray-100 leading-tight truncate">{title}</h1>
          {subtitle && <p className="text-[11px] text-gray-500 truncate">{subtitle}</p>}
        </div>
      </div>
      {action}
    </div>
  );
}
