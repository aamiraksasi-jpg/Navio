import { useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Edit3,
  Eye,
  Maximize2,
  RotateCw,
  Sparkles,
  X,
} from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import type { ScanFieldStatus, ScanNormalizedBBox } from '../lib/types';

export function FieldStatusTag({ status }: { status?: ScanFieldStatus }) {
  const { tr } = useLanguage();
  if (!status || status === 'recognized') {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-300">
        <CheckCircle2 size={11} className="shrink-0" />
        <span>{tr('مقروء', 'Reconnu')}</span>
      </span>
    );
  }
  if (status === 'reconstructed') {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-300">
        <Sparkles size={11} className="shrink-0" />
        <span>{tr('تم استكمال الصفر الأول — يرجى المراجعة', '0 initial complété — vérifier')}</span>
      </span>
    );
  }
  if (status === 'corrected') {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-bold text-cyan-300">
        <Edit3 size={11} className="shrink-0" />
        <span>{tr('مصحح يدوياً', 'Corrigé')}</span>
      </span>
    );
  }
  if (status === 'missing') {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-400">
        <AlertCircle size={11} className="shrink-0" />
        <span>{tr('ناقص', 'Manquant')}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[10px] font-bold text-red-300">
      <AlertTriangle size={11} className="shrink-0" />
      <span>{tr('غير مؤكد — راجع يدوياً', 'À vérifier')}</span>
    </span>
  );
}

interface ScanImageInspectorProps {
  imageUrl: string;
  imageName: string;
  rotationDeg?: number;
  highlightBox?: ScanNormalizedBBox;
  highlightLabel?: string;
  highlightStatus?: ScanFieldStatus;
  onRotate?: () => void;
  onClearHighlight?: () => void;
}

export function ScanImageInspector({
  imageUrl,
  imageName,
  rotationDeg = 0,
  highlightBox,
  highlightLabel,
  highlightStatus,
  onRotate,
  onClearHighlight,
}: ScanImageInspectorProps) {
  const { tr } = useLanguage();
  const [fullScreen, setFullScreen] = useState(false);

  const boxBorderColor =
    highlightStatus === 'ambiguous'
      ? 'border-red-400 bg-red-500/15'
      : highlightStatus === 'reconstructed'
        ? 'border-amber-400 bg-amber-400/20'
        : 'border-cyan-400 bg-cyan-400/20';

  const renderCanvas = (expanded: boolean) => (
    <div className="relative inline-block max-w-full select-none">
      <img
        src={imageUrl}
        alt={imageName}
        style={rotationDeg ? { transform: `rotate(${rotationDeg}deg)` } : undefined}
        className={`block object-contain rounded-lg border border-navy-600/60 ${
          expanded ? 'max-h-[75vh] max-w-full' : 'max-h-60 w-full bg-navy-950'
        }`}
      />
      {highlightBox && (
        <div
          style={{
            left: `${highlightBox.leftPct}%`,
            top: `${highlightBox.topPct}%`,
            width: `${highlightBox.widthPct}%`,
            height: `${highlightBox.heightPct}%`,
          }}
          className={`absolute border-2 rounded pointer-events-none shadow-lg transition-all duration-150 ${boxBorderColor}`}
        >
          {highlightLabel && (
            <div className="absolute -top-6 start-0 px-2 py-0.5 rounded bg-navy-950/95 border border-cyan-400/60 text-[10px] font-bold text-gray-100 whitespace-nowrap shadow">
              {highlightLabel}
            </div>
          )}
        </div>
      )}
    </div>
  );

  return (
    <div className="rounded-xl bg-navy-900/75 border border-navy-600/60 p-3 space-y-2">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="min-w-0 flex items-center gap-2">
          <Eye size={14} className="text-cyan-400 shrink-0" />
          <span className="text-xs font-bold text-gray-200 truncate">{imageName}</span>
          {highlightBox && highlightLabel && (
            <span className="text-[11px] font-bold text-cyan-300 truncate">
              · {highlightLabel}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {highlightBox && onClearHighlight && (
            <button
              type="button"
              onClick={onClearHighlight}
              className="min-h-[36px] px-2.5 rounded-lg bg-navy-800 text-gray-300 hover:bg-navy-700 text-[11px] font-bold"
            >
              {tr('إلغاء التظليل', 'Effacer repère')}
            </button>
          )}
          <button
            type="button"
            onClick={() => setFullScreen(true)}
            className="min-h-[36px] px-2.5 rounded-lg bg-navy-800 text-cyan-300 hover:bg-navy-700 text-[11px] font-bold inline-flex items-center gap-1"
          >
            <Maximize2 size={12} />
            <span>{tr('تكبير الصورة', 'Agrandir')}</span>
          </button>
        </div>
      </div>

      <div
        onClick={() => setFullScreen(true)}
        className="w-full rounded-lg bg-navy-950 flex items-center justify-center overflow-hidden cursor-pointer p-1"
      >
        {renderCanvas(false)}
      </div>

      {fullScreen && (
        <div
          className="fixed inset-0 z-[80] bg-navy-950/95 backdrop-blur-md flex flex-col"
          role="dialog"
          aria-modal="true"
          aria-label={imageName}
        >
          <header className="shrink-0 flex items-center justify-between gap-3 px-4 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-3 border-b border-navy-600/50">
            <div className="min-w-0">
              <p className="text-sm font-bold text-gray-100 truncate">{imageName}</p>
              {highlightLabel && (
                <p className="text-xs text-cyan-300 truncate">{highlightLabel}</p>
              )}
            </div>
            <div className="flex items-center gap-2">
              {onRotate && (
                <button
                  type="button"
                  onClick={onRotate}
                  className="min-h-[44px] min-w-[44px] rounded-xl bg-navy-800 text-cyan-300 hover:bg-navy-700 flex items-center justify-center"
                  aria-label={tr('تدوير 90 درجة', 'Pivoter 90°')}
                >
                  <RotateCw size={18} />
                </button>
              )}
              <button
                type="button"
                onClick={() => setFullScreen(false)}
                className="min-h-[44px] min-w-[44px] rounded-xl bg-navy-800 text-gray-200 hover:bg-navy-700 flex items-center justify-center"
                aria-label={tr('إغلاق المعاينة', 'Fermer l’aperçu')}
              >
                <X size={18} />
              </button>
            </div>
          </header>
          <div
            className="flex-1 min-h-0 flex items-center justify-center p-4 overflow-auto"
            onClick={(e) => {
              if (e.target === e.currentTarget) setFullScreen(false);
            }}
          >
            {renderCanvas(true)}
          </div>
        </div>
      )}
    </div>
  );
}
