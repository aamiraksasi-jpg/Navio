import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Crop, RotateCcw, RotateCw, X } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { FULL_CROP_RECT, renderPreparedImageBlob, type CropRectPct } from '../lib/imagePrep';

type DragMode = 'move' | 'nw' | 'ne' | 'sw' | 'se' | null;

interface AiImageCropModalProps {
  sourceBlob: Blob;
  imageName: string;
  initialRotationDeg?: number;
  initialCropRect?: CropRectPct;
  onCancel: () => void;
  onApply: (result: {
    preparedBlob: Blob;
    rotationDeg: number;
    cropRect: CropRectPct;
  }) => void;
}

const MIN_CROP_PCT = 10;

export function AiImageCropModal({
  sourceBlob,
  imageName,
  initialRotationDeg = 0,
  initialCropRect = FULL_CROP_RECT,
  onCancel,
  onApply,
}: AiImageCropModalProps) {
  const { tr } = useLanguage();
  const [rotationDeg, setRotationDeg] = useState(initialRotationDeg);
  const [crop, setCrop] = useState<CropRectPct>(initialCropRect);
  const [rotatedPreviewUrl, setRotatedPreviewUrl] = useState<string>('');
  const [applying, setApplying] = useState(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    mode: DragMode;
    startX: number;
    startY: number;
    startCrop: CropRectPct;
  } | null>(null);

  // Render full rotated preview image so user always crops on the exact rotated orientation
  useEffect(() => {
    let active = true;
    let url = '';
    void renderPreparedImageBlob(sourceBlob, rotationDeg, FULL_CROP_RECT, 1400)
      .then((res) => {
        if (!active) return;
        url = URL.createObjectURL(res.blob);
        setRotatedPreviewUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return url;
        });
      })
      .catch(() => {
        if (!active) return;
        url = URL.createObjectURL(sourceBlob);
        setRotatedPreviewUrl(url);
      });

    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [sourceBlob, rotationDeg]);

  const startDrag = (mode: DragMode, clientX: number, clientY: number) => {
    dragRef.current = {
      mode,
      startX: clientX,
      startY: clientY,
      startCrop: { ...crop },
    };
  };

  const handlePointerMove = (clientX: number, clientY: number) => {
    const drag = dragRef.current;
    const stage = stageRef.current;
    if (!drag || !drag.mode || !stage) return;

    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const dx = ((clientX - drag.startX) / rect.width) * 100;
    const dy = ((clientY - drag.startY) / rect.height) * 100;
    const s = drag.startCrop;
    const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

    if (drag.mode === 'move') {
      setCrop({
        x: clamp(s.x + dx, 0, 100 - s.w),
        y: clamp(s.y + dy, 0, 100 - s.h),
        w: s.w,
        h: s.h,
      });
      return;
    }

    let nextX = s.x;
    let nextY = s.y;
    let nextRight = s.x + s.w;
    let nextBottom = s.y + s.h;

    if (drag.mode === 'nw' || drag.mode === 'sw') {
      nextX = clamp(s.x + dx, 0, nextRight - MIN_CROP_PCT);
    }
    if (drag.mode === 'ne' || drag.mode === 'se') {
      nextRight = clamp(s.x + s.w + dx, nextX + MIN_CROP_PCT, 100);
    }
    if (drag.mode === 'nw' || drag.mode === 'ne') {
      nextY = clamp(s.y + dy, 0, nextBottom - MIN_CROP_PCT);
    }
    if (drag.mode === 'sw' || drag.mode === 'se') {
      nextBottom = clamp(s.y + s.h + dy, nextY + MIN_CROP_PCT, 100);
    }

    setCrop({
      x: nextX,
      y: nextY,
      w: nextRight - nextX,
      h: nextBottom - nextY,
    });
  };

  const handleApply = async () => {
    setApplying(true);
    try {
      const prepared = await renderPreparedImageBlob(sourceBlob, rotationDeg, crop, 2048);
      onApply({
        preparedBlob: prepared.blob,
        rotationDeg,
        cropRect: crop,
      });
    } finally {
      setApplying(false);
    }
  };

  const modal = (
    <div
      className="fixed inset-0 z-[85] bg-navy-950/95 backdrop-blur-md flex flex-col"
      role="dialog"
      aria-modal="true"
      aria-label={tr('تعديل وقص الصورة', 'Recadrer et pivoter')}
      onPointerMove={(e) => handlePointerMove(e.clientX, e.clientY)}
      onPointerUp={() => {
        dragRef.current = null;
      }}
      onPointerCancel={() => {
        dragRef.current = null;
      }}
    >
      {/* Top Bar */}
      <header className="shrink-0 flex items-center justify-between gap-2 px-4 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-3 border-b border-navy-600/50">
        <div className="min-w-0 flex items-center gap-2">
          <Crop size={16} className="text-cyan-400 shrink-0" />
          <div className="min-w-0">
            <p className="text-sm font-bold text-gray-100 truncate">
              {tr('تدوير وقص قبل التحليل', 'Pivoter et recadrer')}
            </p>
            <p className="text-[11px] text-gray-400 truncate">{imageName}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="min-h-[44px] min-w-[44px] rounded-xl bg-navy-800 text-gray-200 hover:bg-navy-700 flex items-center justify-center"
          aria-label={tr('إلغاء', 'Annuler')}
        >
          <X size={18} />
        </button>
      </header>

      {/* Crop Stage */}
      <div className="flex-1 min-h-0 flex items-center justify-center p-4 overflow-hidden select-none">
        {rotatedPreviewUrl ? (
          <div
            ref={stageRef}
            className="relative inline-block max-w-full max-h-full touch-none select-none"
          >
            <img
              src={rotatedPreviewUrl}
              alt={imageName}
              draggable={false}
              className="block max-h-[62vh] max-w-full object-contain rounded-lg pointer-events-none"
            />
            {/* Darkened outside overlay using 4 strips */}
            <div
              className="absolute inset-x-0 top-0 bg-black/55 pointer-events-none"
              style={{ height: `${crop.y}%` }}
            />
            <div
              className="absolute inset-x-0 bottom-0 bg-black/55 pointer-events-none"
              style={{ height: `${100 - (crop.y + crop.h)}%` }}
            />
            <div
              className="absolute bg-black/55 pointer-events-none"
              style={{
                left: 0,
                top: `${crop.y}%`,
                width: `${crop.x}%`,
                height: `${crop.h}%`,
              }}
            />
            <div
              className="absolute bg-black/55 pointer-events-none"
              style={{
                right: 0,
                top: `${crop.y}%`,
                width: `${100 - (crop.x + crop.w)}%`,
                height: `${crop.h}%`,
              }}
            />

            {/* Interactive Crop Frame */}
            <div
              style={{
                left: `${crop.x}%`,
                top: `${crop.y}%`,
                width: `${crop.w}%`,
                height: `${crop.h}%`,
              }}
              onPointerDown={(e) => {
                e.stopPropagation();
                e.currentTarget.setPointerCapture?.(e.pointerId);
                startDrag('move', e.clientX, e.clientY);
              }}
              className="absolute border-2 border-cyan-400 shadow-[0_0_0_1px_rgba(0,0,0,0.6)] cursor-move touch-none"
            >
              {/* Rule-of-thirds subtle grid */}
              <div className="absolute inset-0 grid grid-cols-3 grid-rows-3 pointer-events-none">
                <div className="border-e border-b border-white/20" />
                <div className="border-e border-b border-white/20" />
                <div className="border-b border-white/20" />
                <div className="border-e border-b border-white/20" />
                <div className="border-e border-b border-white/20" />
                <div className="border-b border-white/20" />
                <div className="border-e border-white/20" />
                <div className="border-e border-white/20" />
                <div />
              </div>

              {/* Corner Drag Handles (generous 40x40 touch target) */}
              {(
                [
                  { mode: 'nw', pos: '-top-3 -left-3 cursor-nwse-resize' },
                  { mode: 'ne', pos: '-top-3 -right-3 cursor-nesw-resize' },
                  { mode: 'sw', pos: '-bottom-3 -left-3 cursor-nesw-resize' },
                  { mode: 'se', pos: '-bottom-3 -right-3 cursor-nwse-resize' },
                ] as const
              ).map(({ mode, pos }) => (
                <button
                  key={mode}
                  type="button"
                  aria-label={mode}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    startDrag(mode, e.clientX, e.clientY);
                  }}
                  className={`absolute ${pos} w-7 h-7 flex items-center justify-center touch-none`}
                >
                  <span className="w-3.5 h-3.5 rounded-full bg-cyan-400 border-2 border-navy-950 shadow" />
                </button>
              ))}
            </div>
          </div>
        ) : (
          <p className="text-xs text-gray-400">{tr('جارٍ تجهيز الصورة...', 'Chargement...')}</p>
        )}
      </div>

      {/* Bottom Controls */}
      <footer className="shrink-0 px-4 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))] border-t border-navy-600/50 bg-navy-900/90 space-y-2.5">
        <div className="flex items-center justify-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => {
              setRotationDeg((prev) => (prev + 270) % 360);
              setCrop(FULL_CROP_RECT);
            }}
            className="min-h-[44px] px-3 rounded-xl bg-navy-800 border border-navy-600/70 text-xs font-bold text-gray-200 hover:border-cyan-500/40 inline-flex items-center gap-1.5"
          >
            <RotateCcw size={15} className="text-cyan-400" />
            <span>{tr('تدوير يسار 90°', 'Pivoter -90°')}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setRotationDeg((prev) => (prev + 90) % 360);
              setCrop(FULL_CROP_RECT);
            }}
            className="min-h-[44px] px-3 rounded-xl bg-navy-800 border border-navy-600/70 text-xs font-bold text-gray-200 hover:border-cyan-500/40 inline-flex items-center gap-1.5"
          >
            <RotateCw size={15} className="text-cyan-400" />
            <span>{tr('تدوير يمين 90°', 'Pivoter +90°')}</span>
          </button>
          <button
            type="button"
            onClick={() => setCrop(FULL_CROP_RECT)}
            className="min-h-[44px] px-3 rounded-xl bg-navy-800 border border-navy-600/70 text-xs font-bold text-gray-300 hover:text-gray-100"
          >
            {tr('إعادة ضبط القص', 'Réinitialiser')}
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2.5 max-w-md mx-auto">
          <button
            type="button"
            onClick={onCancel}
            className="btn-ghost min-h-[44px]"
          >
            {tr('إلغاء', 'Annuler')}
          </button>
          <button
            type="button"
            disabled={applying}
            onClick={handleApply}
            className="btn-primary min-h-[44px]"
          >
            <Check size={16} />
            <span>{applying ? tr('جارٍ الحفظ...', 'Application...') : tr('تطبيق التعديل', 'Appliquer')}</span>
          </button>
        </div>
      </footer>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modal, document.body) : modal;
}
