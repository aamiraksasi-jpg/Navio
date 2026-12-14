import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { usePhotoUrls } from '../hooks/usePhotoUrls';
import type { Photo } from '../lib/types';
import { useLanguage } from '../context/LanguageContext';

interface PhotoViewerProps {
  open: boolean;
  photos: Photo[];
  initialIndex?: number;
  title?: string;
  onClose: () => void;
}

function PhotoViewerContent({
  photos,
  initialIndex = 0,
  title,
  onClose,
}: Omit<PhotoViewerProps, 'open'>) {
  const { isRtl, tr } = useLanguage();
  const urls = usePhotoUrls(photos);
  const [index, setIndex] = useState(() =>
    Math.max(0, Math.min(initialIndex, Math.max(0, photos.length - 1)))
  );
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const clamped = Math.max(0, Math.min(initialIndex, Math.max(0, photos.length - 1)));
    setIndex(clamped);
  }, [initialIndex, photos.length]);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
      if (photos.length > 1) {
        const goPrev = isRtl ? e.key === 'ArrowRight' : e.key === 'ArrowLeft';
        const goNext = isRtl ? e.key === 'ArrowLeft' : e.key === 'ArrowRight';
        if (goPrev) setIndex((i) => (i - 1 + photos.length) % photos.length);
        if (goNext) setIndex((i) => (i + 1) % photos.length);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [photos.length, isRtl]);

  const currentUrl = urls[index] ?? urls[0];
  const hasMultiple = photos.length > 1;

  const content = (
    <div
      className="fixed inset-0 z-[80] bg-navy-950/95 backdrop-blur-md flex flex-col"
      role="dialog"
      aria-modal="true"
      aria-label={title ?? tr('عارض الصور', 'Visionneuse photo')}
    >
      <header className="shrink-0 flex items-center justify-between gap-3 px-4 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-3 border-b border-navy-600/50">
        <div className="min-w-0">
          <p className="text-sm font-bold text-gray-100 truncate">{title ?? tr('معاينة الصورة', 'Aperçu photo')}</p>
          {hasMultiple && (
            <p className="text-[11px] text-gray-400 tabular-nums">
              {index + 1} / {photos.length}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-2.5 rounded-xl bg-navy-800 text-gray-200 hover:bg-navy-700 transition-colors"
          aria-label={tr('إغلاق عارض الصور', 'Fermer la visionneuse')}
        >
          <X size={20} />
        </button>
      </header>

      <div
        className="flex-1 min-h-0 relative flex items-center justify-center p-4"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        {currentUrl ? (
          <img
            src={currentUrl}
            alt={title ?? tr('صورة مرفقة', 'Photo jointe')}
            className="max-h-full max-w-full object-contain rounded-2xl border border-navy-600/60 shadow-2xl"
          />
        ) : null}

        {hasMultiple && (
          <>
            <button
              type="button"
              onClick={() => setIndex((i) => (i - 1 + photos.length) % photos.length)}
              className="absolute start-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-navy-800/90 border border-navy-600 text-gray-100 flex items-center justify-center active:scale-95 transition-transform"
              aria-label={tr('الصورة السابقة', 'Photo précédente')}
            >
              <ChevronRight size={20} className="ltr:rotate-180" />
            </button>
            <button
              type="button"
              onClick={() => setIndex((i) => (i + 1) % photos.length)}
              className="absolute end-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-navy-800/90 border border-navy-600 text-gray-100 flex items-center justify-center active:scale-95 transition-transform"
              aria-label={tr('الصورة التالية', 'Photo suivante')}
            >
              <ChevronLeft size={20} className="ltr:rotate-180" />
            </button>
          </>
        )}
      </div>

      {hasMultiple && (
        <div className="shrink-0 px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] border-t border-navy-600/50 flex gap-2 overflow-x-auto justify-center">
          {urls.map((url, i) => (
            <button
              key={photos[i]?.id ?? i}
              type="button"
              onClick={() => setIndex(i)}
              className={`w-12 h-12 rounded-xl overflow-hidden border-2 shrink-0 transition-all ${
                i === index ? 'border-cyan-400 scale-105' : 'border-navy-600 opacity-60'
              }`}
              aria-label={tr(`عرض الصورة ${i + 1}`, `Afficher photo ${i + 1}`)}
            >
              <img src={url} alt="" className="w-full h-full object-cover" />
            </button>
          ))}
        </div>
      )}
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}

export function PhotoViewer({ open, photos, initialIndex = 0, title, onClose }: PhotoViewerProps) {
  if (!open || photos.length === 0) return null;
  return (
    <PhotoViewerContent
      photos={photos}
      initialIndex={initialIndex}
      title={title}
      onClose={onClose}
    />
  );
}
