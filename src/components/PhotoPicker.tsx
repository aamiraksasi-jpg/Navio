import { useRef, useState, useEffect } from 'react';
import { ImagePlus, X } from 'lucide-react';
import { uid } from '../lib/repo';
import type { Photo } from '../lib/types';
import { PhotoViewer } from './PhotoViewer';
import { useLanguage } from '../context/LanguageContext';

interface PhotoPickerProps {
  photos: Photo[];
  onChange: (photos: Photo[]) => void;
  label?: string;
}

export function PhotoPicker({ photos, onChange, label }: PhotoPickerProps) {
  const { t, tr } = useLanguage();
  const resolvedLabel = label ?? t.common.photos;
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const [previews, setPreviews] = useState<string[]>([]);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);

  useEffect(() => {
    const created: string[] = [];
    const urls = photos.map((p) => {
      if (!(p?.blob instanceof Blob) || p.blob.size === 0) return '';
      try {
        const url = URL.createObjectURL(p.blob);
        created.push(url);
        return url;
      } catch {
        return '';
      }
    });
    setPreviews(urls);
    return () => created.forEach((u) => URL.revokeObjectURL(u));
  }, [photos]);

  const addFiles = (files: FileList | null) => {
    if (!files) return;
    const newPhotos: Photo[] = [];
    for (const file of Array.from(files)) {
      if (!file.type.startsWith('image/')) continue;
      newPhotos.push({ id: uid(), blob: file, type: file.type });
    }
    if (newPhotos.length > 0) onChange([...photos, ...newPhotos]);
  };

  const removePhoto = (id: string) => {
    onChange(photos.filter((p) => p.id !== id));
  };

  return (
    <div>
      <span className="label">{resolvedLabel}</span>
      <div className="grid grid-cols-3 gap-2 mb-2">
        {previews.map((url, i) => {
          const photo = photos[i];
          if (!photo) return null;
          return (
            <div key={photo.id} className="relative aspect-square rounded-xl overflow-hidden bg-navy-900 border border-navy-600">
              <button
                type="button"
                onClick={() => setViewerIndex(i)}
                className="w-full h-full block active:scale-95 transition-transform"
                aria-label={tr(`معاينة الصورة ${i + 1}`, `Aperçu photo ${i + 1}`)}
              >
                {url ? (
                  <img src={url} alt="" className="w-full h-full object-cover" />
                ) : (
                  <span className="w-full h-full flex items-center justify-center text-gray-600">
                    <ImagePlus size={18} />
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  removePhoto(photo.id);
                }}
                className="absolute top-1 end-1 bg-red-500/90 text-white rounded-lg p-1 shadow-lg"
                aria-label={tr('حذف الصورة', 'Supprimer la photo')}
              >
                <X size={13} />
              </button>
            </div>
          );
        })}
        {photos.length === 0 && (
          <div className="col-span-3 flex flex-col items-center justify-center gap-1 py-4 border-2 border-dashed border-navy-600 rounded-xl text-gray-500">
            <ImagePlus size={22} />
            <span className="text-xs">{tr('لا توجد صور مرفقة', 'Aucune photo jointe')}</span>
          </div>
        )}
      </div>
      <div className="flex gap-2">
        <button type="button" onClick={() => cameraRef.current?.click()} className="btn-ghost flex-1 !py-2 text-xs">
          <ImagePlus size={15} />
          {tr('التقاط بالكاميرا', 'Prendre une photo')}
        </button>
        <button type="button" onClick={() => fileRef.current?.click()} className="btn-ghost flex-1 !py-2 text-xs">
          <ImagePlus size={15} />
          {tr('من المعرض', 'Depuis la galerie')}
        </button>
      </div>
      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          addFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          addFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <PhotoViewer
        open={viewerIndex !== null}
        photos={photos}
        initialIndex={viewerIndex ?? 0}
        title={resolvedLabel}
        onClose={() => setViewerIndex(null)}
      />
    </div>
  );
}
