import { useState, useMemo } from 'react';
import { NotebookPen, Plus, Pencil, Trash2, ChevronLeft, Cable, AlertTriangle, StickyNote, Network, Search, X } from 'lucide-react';
import { useData } from '../context/DataContext';
import { useLanguage } from '../context/LanguageContext';
import { deleteNeighborhood } from '../lib/repo';
import type { Neighborhood, Photo } from '../lib/types';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { PageHeader } from '../components/PageHeader';
import { PhotoViewer } from '../components/PhotoViewer';
import { EmptyState, LoadingState } from '../components/StatusBadge';
import { NeighborhoodFormPage } from './NeighborhoodFormPage';
import { usePhotoUrls } from '../hooks/usePhotoUrls';

function NeighborhoodCard({
  neighborhood,
  onEdit,
  onDelete,
  onOpenPhotos,
}: {
  neighborhood: Neighborhood;
  onEdit: () => void;
  onDelete: () => void;
  onOpenPhotos: (photos: Photo[], index: number, title: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const { t, tr } = useLanguage();

  const photoUrls = usePhotoUrls(neighborhood.photos);

  return (
    <div className="card overflow-hidden animate-fade-up">
      <button type="button" onClick={() => setExpanded(!expanded)} className="w-full p-4 flex items-center gap-3 text-start">
        <div className="w-10 h-10 rounded-xl bg-sky-500/15 text-sky-400 flex items-center justify-center shrink-0">
          <Network size={19} />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-bold text-gray-100 truncate">{neighborhood.name}</p>
          <p className="text-[11px] text-gray-500 mt-0.5">
            {neighborhood.pboInfo ? tr('يحتوي معلومات PBO', 'Contient des infos PBO') : tr('لا توجد تفاصيل', 'Aucun détail')}
          </p>
        </div>
        <ChevronLeft
          size={18}
          className={`text-gray-500 transition-transform ${expanded ? '-rotate-90' : 'ltr:rotate-180'}`}
        />
      </button>

      {expanded && (
        <div className="px-4 pb-4 space-y-3 border-t border-navy-600/50 pt-3">
          {neighborhood.pboInfo && (
            <div className="flex items-start gap-2">
              <Network size={14} className="text-cyan-400 shrink-0 mt-1" />
              <div>
                <p className="text-[10px] font-bold text-cyan-400">{tr('معلومات PBO', 'Infos PBO')}</p>
                <p className="text-[12px] text-gray-300 leading-relaxed whitespace-pre-wrap">{neighborhood.pboInfo}</p>
              </div>
            </div>
          )}
          {neighborhood.cableInfo && (
            <div className="flex items-start gap-2">
              <Cable size={14} className="text-purple-400 shrink-0 mt-1" />
              <div>
                <p className="text-[10px] font-bold text-purple-400">{tr('الكابلات والأزواج', 'Câbles et paires')}</p>
                <p className="text-[12px] text-gray-300 leading-relaxed whitespace-pre-wrap">{neighborhood.cableInfo}</p>
              </div>
            </div>
          )}
          {neighborhood.commonFaults && (
            <div className="flex items-start gap-2">
              <AlertTriangle size={14} className="text-orange-400 shrink-0 mt-1" />
              <div>
                <p className="text-[10px] font-bold text-orange-400">{tr('أعطال شائعة', 'Pannes fréquentes')}</p>
                <p className="text-[12px] text-gray-300 leading-relaxed whitespace-pre-wrap">{neighborhood.commonFaults}</p>
              </div>
            </div>
          )}
          {neighborhood.notes && (
            <div className="flex items-start gap-2">
              <StickyNote size={14} className="text-gray-400 shrink-0 mt-1" />
              <div>
                <p className="text-[10px] font-bold text-gray-400">{tr('ملاحظات', 'Notes')}</p>
                <p className="text-[12px] text-gray-400 leading-relaxed whitespace-pre-wrap">{neighborhood.notes}</p>
              </div>
            </div>
          )}
          {photoUrls.length > 0 && (
            <div className="flex gap-1.5 overflow-x-auto">
              {photoUrls.map((url, i) => (
                <button
                  key={neighborhood.photos[i]?.id ?? i}
                  type="button"
                  onClick={() => onOpenPhotos(neighborhood.photos, i, tr(`صور ${neighborhood.name}`, `Photos ${neighborhood.name}`))}
                  className="w-20 h-20 rounded-lg overflow-hidden border border-navy-600 hover:border-cyan-400 shrink-0 active:scale-95 transition-all"
                  aria-label={tr(`عرض الصورة ${i + 1}`, `Voir la photo ${i + 1}`)}
                >
                  <img src={url} alt="" className="w-full h-full object-cover" />
                </button>
              ))}
            </div>
          )}
          <div className="flex gap-2 pt-1">
            <button type="button" onClick={onEdit} className="btn-ghost flex-1 !py-2 text-xs">
              <Pencil size={14} />
              {t.common.edit}
            </button>
            <button type="button" onClick={onDelete} className="btn-danger flex-1 !py-2 text-xs">
              <Trash2 size={14} />
              {t.common.delete}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function NotebookPage({ onBack }: { onBack?: () => void } = {}) {
  const { neighborhoods, loading, refresh } = useData();
  const { tr } = useLanguage();
  const [search, setSearch] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Neighborhood | null>(null);
  const [deleting, setDeleting] = useState<Neighborhood | null>(null);
  const [photoModal, setPhotoModal] = useState<{ photos: Photo[]; index: number; title: string } | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return neighborhoods;
    return neighborhoods.filter((n) =>
      [n.name, n.pboInfo, n.cableInfo, n.commonFaults, n.notes].join(' ').toLowerCase().includes(q)
    );
  }, [neighborhoods, search]);

  if (formOpen) {
    return (
      <NeighborhoodFormPage
        initial={editing}
        onClose={() => { setFormOpen(false); setEditing(null); }}
        onSaved={async () => { setFormOpen(false); setEditing(null); await refresh(); }}
      />
    );
  }

  return (
    <div className="animate-fade-up">
      <PageHeader
        title={tr('دفتر الأحياء', 'Carnet des quartiers')}
        subtitle={tr(`${neighborhoods.length} حي مسجل`, `${neighborhoods.length} quartier(s) enregistré(s)`)}
        icon={NotebookPen}
        onBack={onBack}
        action={
          <button type="button" onClick={() => { setEditing(null); setFormOpen(true); }} className="btn-primary !px-3.5">
            <Plus size={17} />
            <span className="text-xs">{tr('حي', 'Quartier')}</span>
          </button>
        }
      />

      <div className="relative mb-4">
        <Search size={16} className="absolute start-3.5 top-1/2 -translate-y-1/2 text-gray-500" />
        <input
          className="input !ps-10 !pe-10"
          placeholder={tr('بحث في الدفتر...', 'Rechercher dans le carnet...')}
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

      {loading ? (
        <LoadingState />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<NotebookPen size={26} />}
          title={search ? tr('لا توجد نتائج', 'Aucun résultat') : tr('الدفتر فارغ', 'Le carnet est vide')}
          subtitle={search ? tr('جرّب كلمات أخرى', "Essayez d'autres mots-clés") : tr('اضغط زر "حي" لتسجيل أول حي', 'Appuyez sur "Quartier" pour enregistrer le premier quartier')}
        />
      ) : (
        <div className="space-y-2.5">
          {filtered.map((n) => (
            <NeighborhoodCard
              key={n.id}
              neighborhood={n}
              onEdit={() => { setEditing(n); setFormOpen(true); }}
              onDelete={() => setDeleting(n)}
              onOpenPhotos={(photos, index, title) => setPhotoModal({ photos, index, title })}
            />
          ))}
        </div>
      )}

      <PhotoViewer
        open={Boolean(photoModal && photoModal.photos.length > 0)}
        photos={photoModal?.photos ?? []}
        initialIndex={photoModal?.index ?? 0}
        title={photoModal?.title}
        onClose={() => setPhotoModal(null)}
      />

      <ConfirmDialog
        open={!!deleting}
        title={tr('حذف الحي', 'Supprimer le quartier')}
        message={tr(`هل أنت متأكد من حذف "${deleting?.name}" من الدفتر؟`, `Voulez-vous vraiment supprimer "${deleting?.name}" du carnet ?`)}
        onConfirm={async () => {
          if (deleting) await deleteNeighborhood(deleting.id);
          setDeleting(null);
          await refresh();
        }}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}
