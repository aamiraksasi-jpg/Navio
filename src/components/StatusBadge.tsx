import { Clock, Wrench, CheckCircle2, AlertCircle, CalendarCheck } from 'lucide-react';
import type { FaultStatus, VisitStatus } from '../lib/types';
import { useLanguage } from '../context/LanguageContext';

export function FaultStatusBadge({ status }: { status: FaultStatus }) {
  const { tr } = useLanguage();

  switch (status) {
    case 'pending':
      return (
        <span className="inline-flex items-center gap-1 bg-orange-500/15 text-orange-400 border border-orange-500/30 text-[11px] font-bold rounded-lg px-2 py-1">
          <Clock size={12} />
          {tr('في الانتظار', 'En attente')}
        </span>
      );
    case 'in_progress':
      return (
        <span className="inline-flex items-center gap-1 bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 text-[11px] font-bold rounded-lg px-2 py-1">
          <Wrench size={12} />
          {tr('جاري العمل', 'En cours')}
        </span>
      );
    case 'completed':
      return (
        <span className="inline-flex items-center gap-1 bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 text-[11px] font-bold rounded-lg px-2 py-1">
          <CheckCircle2 size={12} />
          {tr('تمت إعادة الخدمة', 'Rétabli')}
        </span>
      );
  }
}

export function VisitStatusBadge({ status }: { status: VisitStatus }) {
  const { tr } = useLanguage();

  if (status === 'in_progress') {
    return (
      <span className="inline-flex items-center gap-1 bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 text-[11px] font-bold rounded-lg px-2 py-1">
        <Wrench size={12} />
        {tr('جاري العمل', 'En cours')}
      </span>
    );
  }
  return status === 'pending' ? (
    <span className="inline-flex items-center gap-1 bg-orange-500/15 text-orange-400 border border-orange-500/30 text-[11px] font-bold rounded-lg px-2 py-1">
      <AlertCircle size={12} />
      {tr('في الانتظار', 'En attente')}
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 text-[11px] font-bold rounded-lg px-2 py-1">
      <CalendarCheck size={12} />
      {tr('تمت المهمة', 'Terminée')}
    </span>
  );
}

export function EmptyState({ icon, title, subtitle }: { icon: React.ReactNode; title: string; subtitle?: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-16 px-6 text-center">
      <div className="w-14 h-14 rounded-2xl bg-navy-800 border border-navy-600/60 flex items-center justify-center text-gray-500">
        {icon}
      </div>
      <p className="text-sm font-bold text-gray-300 mt-2">{title}</p>
      {subtitle && <p className="text-xs text-gray-500 leading-relaxed">{subtitle}</p>}
    </div>
  );
}

export function LoadingState() {
  return (
    <div className="flex items-center justify-center py-20">
      <div className="w-8 h-8 border-[3px] border-navy-600 border-t-cyan-400 rounded-full animate-spin" />
    </div>
  );
}
