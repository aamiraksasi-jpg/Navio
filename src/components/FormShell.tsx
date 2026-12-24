import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, X } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';

interface FormShellProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  actions: ReactNode;
}

/**
 * Full-screen form page: fixed header with back button, scrollable body,
 * and a fixed bottom action bar that stays clear of the Android nav bar.
 */
export function FormShell({ title, onClose, children, actions }: FormShellProps) {
  const { t } = useLanguage();

  useEffect(() => {
    window.scrollTo({ top: 0 });
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  // When the Android keyboard closes, the visual viewport shrinks back but
  // the window can stay scrolled, clipping the form header. Realign it.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    let prevHeight = vv.height;
    const onResize = () => {
      if (vv.height > prevHeight) window.scrollTo({ top: 0 });
      prevHeight = vv.height;
    };
    vv.addEventListener('resize', onResize);
    return () => vv.removeEventListener('resize', onResize);
  }, []);

  const content = (
    <div className="fixed inset-0 z-50 flex flex-col bg-navy-900">
      <header className="shrink-0 flex items-center gap-2 px-3 pt-[env(safe-area-inset-top)] pb-3 bg-navy-850/95 backdrop-blur border-b border-navy-600/60">
        <button
          type="button"
          onClick={onClose}
          className="p-2.5 rounded-xl text-cyan-400 hover:bg-navy-700 transition-colors"
          aria-label={t.common.back}
        >
          <ArrowRight size={22} className="ltr:rotate-180" />
        </button>
        <h1 className="text-base font-extrabold text-gray-100 truncate">{title}</h1>
      </header>

      <div className="flex-1 overflow-y-auto overscroll-contain">
        <div className="max-w-md mx-auto px-4 pt-4 pb-6 space-y-3.5">{children}</div>
      </div>

      <footer className="shrink-0 bg-navy-850/95 backdrop-blur border-t border-navy-600/60 px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
        <div className="max-w-md mx-auto flex gap-2.5">{actions}</div>
      </footer>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}

export function CloseButton({ onClick }: { onClick: () => void }) {
  const { t } = useLanguage();
  return (
    <button onClick={onClick} className="p-2.5 rounded-xl text-gray-400 hover:text-gray-100 hover:bg-navy-700 transition-colors" aria-label={t.common.close}>
      <X size={20} />
    </button>
  );
}
