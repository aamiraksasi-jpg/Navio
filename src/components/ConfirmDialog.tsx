import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  hideConfirm?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  hideConfirm = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const { t } = useLanguage();
  const [busy, setBusy] = useState(false);
  const [viewport, setViewport] = useState<{
    top: number;
    left: number;
    width: number;
    height: number;
  } | null>(null);
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;

  useEffect(() => {
    if (!open) setBusy(false);
  }, [open]);

  useEffect(() => {
    if (!open) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const updateViewport = () => {
      const vv = window.visualViewport;
      if (vv) {
        setViewport({
          top: vv.offsetTop,
          left: vv.offsetLeft,
          width: vv.width,
          height: vv.height,
        });
      } else {
        setViewport({
          top: 0,
          left: 0,
          width: window.innerWidth,
          height: window.innerHeight,
        });
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancelRef.current();
    };

    updateViewport();
    const vv = window.visualViewport;
    vv?.addEventListener('resize', updateViewport);
    vv?.addEventListener('scroll', updateViewport);
    window.addEventListener('resize', updateViewport);
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      vv?.removeEventListener('resize', updateViewport);
      vv?.removeEventListener('scroll', updateViewport);
      window.removeEventListener('resize', updateViewport);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (!open) return null;

  const content = (
    <div
      className="fixed inset-0 z-[75] flex items-center justify-center p-6"
      style={
        viewport
          ? {
              top: `${viewport.top}px`,
              left: `${viewport.left}px`,
              width: `${viewport.width}px`,
              height: `${viewport.height}px`,
            }
          : undefined
      }
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="absolute inset-0 z-0 bg-black/75 backdrop-blur-sm" onClick={onCancel} />
      <div className="relative z-10 bg-navy-850 border border-navy-600/70 rounded-3xl p-6 w-full max-w-xs max-h-[85dvh] overflow-y-auto animate-scale-in shadow-2xl">
        <h3 className="text-base font-bold text-gray-100 mb-1.5">{title}</h3>
        <p className="text-sm text-gray-400 leading-relaxed mb-5">{message}</p>
        <div className="flex gap-2.5">
          {!hideConfirm && (
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                if (busy) return;
                setBusy(true);
                try {
                  await onConfirm();
                } finally {
                  setBusy(false);
                }
              }}
              className="btn-danger flex-1 disabled:opacity-50"
            >
              {confirmLabel ?? t.common.delete}
            </button>
          )}
          <button type="button" disabled={busy} onClick={onCancel} className="btn-ghost flex-1">
            {hideConfirm ? t.common.close : t.common.cancel}
          </button>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}

export function Tag({ label, onRemove }: { label: string; onRemove?: () => void }) {
  const { tr } = useLanguage();
  return (
    <span className="inline-flex items-center gap-1.5 bg-navy-700/80 text-gray-200 text-xs font-semibold rounded-lg px-2.5 py-1.5">
      {label}
      {onRemove && (
        <button onClick={onRemove} className="text-gray-400 hover:text-red-400 transition-colors" aria-label={tr(`حذف ${label}`, `Supprimer ${label}`)}>
          <X size={13} />
        </button>
      )}
    </span>
  );
}
