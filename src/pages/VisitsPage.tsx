import { useState, useMemo, useEffect } from 'react';
import {
  CalendarCheck,
  Plus,
  Pencil,
  Trash2,
  MapPin,
  CheckCircle2,
  RotateCcw,
  StickyNote,
  Search,
  X,
  Clock,
  Play,
  Pause,
} from 'lucide-react';
import { useData } from '../context/DataContext';
import { useLanguage } from '../context/LanguageContext';
import {
  completeVisitWork,
  deleteVisit,
  pauseVisitWork,
  startVisitWork,
  today,
} from '../lib/repo';
import { formatDurationCompact, getActiveSession, getWorkDurationMs } from '../lib/timeTracking';
import type { Fault, Visit } from '../lib/types';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { CallButton } from '../components/CallButton';
import { useLiveNow } from '../components/LiveTimerText';
import { PageHeader } from '../components/PageHeader';
import {
  FaultDetailView,
  LineHistoryView,
  VisitDetailView,
  type LineTarget,
} from '../components/RecordDetailSheets';
import { VisitStatusBadge, EmptyState, LoadingState } from '../components/StatusBadge';
import { VisitFormPage } from './VisitFormPage';
import type { FaultsFilter } from './FaultsPage';

function VisitRow({
  visit,
  onOpenDetail,
  onEdit,
  onDelete,
}: {
  visit: Visit;
  onOpenDetail: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { refresh } = useData();
  const { lang, t, tr } = useLanguage();
  const [busy, setBusy] = useState(false);

  const activeSession = getActiveSession(visit.workSessions);
  const now = useLiveNow(Boolean(activeSession), 1000);
  const workMs = getWorkDurationMs(visit, now);

  const runAction = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest('a, button')) return;
        onOpenDetail();
      }}
      onKeyDown={(e) => {
        if ((e.target as HTMLElement).closest('a, button')) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpenDetail();
        }
      }}
      className="card p-4 animate-fade-up cursor-pointer hover:border-cyan-500/35 active:bg-navy-700/40 transition-colors"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className={`text-sm font-bold truncate ${visit.status === 'completed' ? 'text-gray-400 line-through' : 'text-gray-100'}`}>
            {visit.customerName}
          </p>
          <div className="flex items-center gap-2 mt-0.5 flex-wrap">
            <p className="text-[11px] text-gray-500 tabular-nums">{visit.date}</p>
            {workMs !== null && (
              <span
                className={`inline-flex items-center gap-1 text-[10px] font-bold rounded-md px-1.5 py-0.5 tabular-nums border ${
                  activeSession
                    ? 'text-cyan-200 bg-cyan-500/15 border-cyan-400/40'
                    : 'text-cyan-300 bg-cyan-500/10 border-cyan-500/25'
                }`}
              >
                <Clock size={10} />
                {formatDurationCompact(workMs, Boolean(activeSession), lang)}
              </span>
            )}
          </div>
        </div>
        <VisitStatusBadge status={visit.status} />
      </div>
      {visit.address && (
        <p className="mt-2 text-[12px] text-gray-400 flex items-start gap-1.5">
          <MapPin size={13} className="shrink-0 mt-0.5 text-gray-500" />
          {visit.address}
        </p>
      )}
      {visit.notes && (
        <p className="mt-1.5 text-[12px] text-gray-500 flex items-start gap-1.5">
          <StickyNote size={13} className="shrink-0 mt-0.5 text-gray-600" />
          {visit.notes}
        </p>
      )}
      <div className="mt-3 flex items-center justify-between gap-2">
        {visit.phone ? (
          <div className="inline-flex items-center gap-2 bg-emerald-500/[0.07] border border-emerald-500/20 rounded-lg ps-2.5 pe-1.5 py-1">
            <span dir="ltr" className="text-xs font-bold text-emerald-400">{visit.phone}</span>
            <CallButton number={visit.phone} label={visit.customerName} />
          </div>
        ) : (
          <span />
        )}
        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onEdit();
            }}
            className="p-2 rounded-lg bg-navy-700/70 text-cyan-400 hover:bg-navy-600 transition-colors"
            aria-label={t.common.edit}
          >
            <Pencil size={15} />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDelete();
            }}
            className="p-2 rounded-lg bg-navy-700/70 text-red-400 hover:bg-navy-600 transition-colors"
            aria-label={t.common.delete}
          >
            <Trash2 size={15} />
          </button>
        </div>
      </div>

      {visit.status !== 'completed' ? (
        <div className="mt-2.5 grid grid-cols-2 gap-1.5">
          {activeSession ? (
            <button
              type="button"
              disabled={busy}
              onClick={(e) => {
                e.stopPropagation();
                runAction(() => pauseVisitWork(visit.id));
              }}
              className="text-[11px] font-extrabold rounded-lg py-1.5 px-2 border border-amber-500/40 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25 inline-flex items-center justify-center gap-1 transition-colors"
            >
              <Pause size={12} />
              {tr('إيقاف مؤقت', 'Pause')}
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={(e) => {
                e.stopPropagation();
                runAction(() => startVisitWork(visit.id));
              }}
              className="text-[11px] font-extrabold rounded-lg py-1.5 px-2 border border-cyan-500/45 bg-cyan-500/15 text-cyan-300 hover:bg-cyan-500/25 inline-flex items-center justify-center gap-1 transition-colors"
            >
              <Play size={12} />
              {workMs !== null && workMs > 0 ? tr('استئناف العمل', 'Reprendre') : tr('بدء العمل', 'Démarrer')}
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={(e) => {
              e.stopPropagation();
              runAction(() => completeVisitWork(visit.id));
            }}
            className="text-[11px] font-extrabold rounded-lg py-1.5 px-2 border border-emerald-500/45 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 inline-flex items-center justify-center gap-1 transition-colors"
          >
            <CheckCircle2 size={12} />
            {tr('إكمال المهمة', 'Terminer')}
          </button>
        </div>
      ) : (
        <div className="mt-2.5 flex justify-end">
          <button
            type="button"
            disabled={busy}
            onClick={(e) => {
              e.stopPropagation();
              runAction(() => pauseVisitWork(visit.id));
            }}
            className="text-[10px] font-bold rounded-lg py-1 px-2.5 border border-orange-500/30 bg-orange-500/10 text-orange-300 hover:bg-orange-500/20 inline-flex items-center gap-1 transition-colors"
          >
            <RotateCcw size={10} />
            {tr('إرجاع لقيد الانتظار', 'Remettre en attente')}
          </button>
        </div>
      )}
    </div>
  );
}

export function VisitsPage({
  initialDateFilter = 'today',
  targetNonce,
  onBack,
  onOpenArea,
  onOpenPbo,
  onOpenFaults,
}: {
  initialDateFilter?: 'today' | 'all';
  targetNonce?: number;
  onBack?: () => void;
  onOpenArea?: (areaId: string) => void;
  onOpenPbo?: (pboId: string) => void;
  onOpenFaults?: (filter: FaultsFilter) => void;
} = {}) {
  const { visits, loading, refresh } = useData();
  const { tr } = useLanguage();
  const [dateFilter, setDateFilter] = useState<'today' | 'all'>(initialDateFilter);
  const [search, setSearch] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Visit | null>(null);
  const [deleting, setDeleting] = useState<Visit | null>(null);
  const [selectedVisit, setSelectedVisit] = useState<Visit | null>(null);
  const [selectedLine, setSelectedLine] = useState<LineTarget | null>(null);
  const [selectedFault, setSelectedFault] = useState<Fault | null>(null);

  useEffect(() => {
    setDateFilter(initialDateFilter);
    setSelectedVisit(null);
    setSelectedLine(null);
    setSelectedFault(null);
  }, [initialDateFilter, targetNonce]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return visits.filter((v) => {
      if (dateFilter === 'today' && v.date !== today()) return false;
      if (!q) return true;
      return [v.customerName, v.address, v.phone, v.notes].join(' ').toLowerCase().includes(q);
    });
  }, [visits, dateFilter, search]);

  const todayCount = useMemo(() => visits.filter((v) => v.date === today()).length, [visits]);

  if (formOpen) {
    return (
      <VisitFormPage
        initial={editing}
        onClose={() => {
          setFormOpen(false);
          setEditing(null);
        }}
        onSaved={async () => {
          setFormOpen(false);
          setEditing(null);
          await refresh();
        }}
      />
    );
  }

  return (
    <div className="animate-fade-up">
      <PageHeader
        title={tr('المهام اليومية', 'Tâches du jour')}
        subtitle={tr(`${todayCount} مهمة اليوم`, `${todayCount} tâche(s) aujourd'hui`)}
        icon={CalendarCheck}
        onBack={onBack}
        action={
          <button
            type="button"
            onClick={() => {
              setEditing(null);
              setFormOpen(true);
            }}
            className="btn-primary !px-3.5"
          >
            <Plus size={17} />
            <span className="text-xs">{tr('مهمة', 'Tâche')}</span>
          </button>
        }
      />

      <div className="relative mb-3">
        <Search size={16} className="absolute start-3.5 top-1/2 -translate-y-1/2 text-gray-500" />
        <input
          className="input !ps-10 !pe-10"
          placeholder={tr('بحث عن مهمة...', 'Rechercher une tâche...')}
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

      <div className="flex gap-1.5 mb-4">
        {([
          ['today', tr('مهام اليوم', "Aujourd'hui")],
          ['all', tr('كل المهام', 'Toutes les tâches')],
        ] as ['today' | 'all', string][]).map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => setDateFilter(value)}
            className={`text-xs font-bold rounded-lg px-3 py-1.5 border transition-colors ${
              dateFilter === value
                ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-300'
                : 'bg-navy-800 border-navy-600/60 text-gray-400'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {loading ? (
        <LoadingState />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<CalendarCheck size={26} />}
          title={search || dateFilter === 'today' ? tr('لا توجد مهام', 'Aucune tâche') : tr('لا توجد مهام مسجلة', 'Aucune tâche enregistrée')}
          subtitle={
            dateFilter === 'today'
              ? tr('لا توجد مهام مجدولة لليوم', "Aucune tâche prévue pour aujourd'hui")
              : tr('اضغط زر "مهمة" لإضافة أول مهمة', 'Appuyez sur "Tâche" pour ajouter la première tâche')
          }
        />
      ) : (
        <div className="space-y-2.5">
          {filtered.map((v) => (
            <VisitRow
              key={v.id}
              visit={v}
              onOpenDetail={() => setSelectedVisit(v)}
              onEdit={() => {
                setEditing(v);
                setFormOpen(true);
              }}
              onDelete={() => setDeleting(v)}
            />
          ))}
        </div>
      )}

      {selectedVisit && (
        <VisitDetailView
          visit={selectedVisit}
          onClose={() => setSelectedVisit(null)}
          onEdit={(v) => {
            setSelectedVisit(null);
            setEditing(v);
            setFormOpen(true);
          }}
          onOpenLine={(target) => {
            setSelectedVisit(null);
            setSelectedLine(target);
          }}
          onOpenFault={(f) => {
            setSelectedVisit(null);
            setSelectedFault(f);
          }}
        />
      )}

      {selectedLine && (
        <LineHistoryView
          target={selectedLine}
          onClose={() => setSelectedLine(null)}
          onOpenArea={onOpenArea}
          onOpenPbo={onOpenPbo}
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
          onOpenArea={onOpenArea}
          onOpenPbo={onOpenPbo}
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
          onOpenFaultsByType={onOpenFaults ? (fType) => onOpenFaults({ faultType: fType }) : undefined}
          onOpenFaultsByStatus={onOpenFaults ? (s) => onOpenFaults({ status: s }) : undefined}
          onOpenFault={(f) => setSelectedFault(f)}
        />
      )}

      <ConfirmDialog
        open={!!deleting}
        title={tr('حذف المهمة', 'Supprimer la tâche')}
        message={tr(`هل أنت متأكد من حذف مهمة "${deleting?.customerName}"؟`, `Voulez-vous vraiment supprimer la tâche "${deleting?.customerName}" ?`)}
        onConfirm={async () => {
          if (deleting) await deleteVisit(deleting.id);
          setDeleting(null);
          await refresh();
        }}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}
