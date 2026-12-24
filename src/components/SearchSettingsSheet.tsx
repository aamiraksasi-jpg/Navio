import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, RotateCcw, SlidersHorizontal, CalendarDays, ArrowUpDown, X } from 'lucide-react';
import {
  ALL_FIELD_KEYS,
  getFieldLabel,
  getSortLabel,
  type SearchFieldKey,
  type SortKey,
} from '../lib/smartSearch';
import {
  DEFAULT_SEARCH_OPTIONS,
  getDatePresetLabel,
  type DatePresetKey,
  type SearchUiOptions,
} from '../lib/searchPrefs';
import { useLanguage } from '../context/LanguageContext';

interface SearchSettingsSheetProps {
  open: boolean;
  options: SearchUiOptions;
  onApply: (options: SearchUiOptions) => void;
  onClose: () => void;
}

const ALL_DATE_PRESETS: DatePresetKey[] = ['all', 'today', 'yesterday', '7d', '30d', 'specific', 'custom'];
const ALL_SORT_KEYS: SortKey[] = ['newest', 'oldest', 'area', 'pbo', 'name'];

function SectionHeader({ icon: Icon, title, hint }: { icon: typeof SlidersHorizontal; title: string; hint?: string }) {
  return (
    <div className="flex items-center gap-2 mb-2.5">
      <Icon size={14} className="text-cyan-400 shrink-0" />
      <h3 className="text-xs font-bold text-gray-200">{title}</h3>
      {hint && <span className="text-[10px] text-gray-500 ms-auto">{hint}</span>}
    </div>
  );
}

/** Bottom sheet holding all search options: fields, date filter and sort. Draft state applies on «تطبيق» / «Appliquer». */
export function SearchSettingsSheet({ open, options, onApply, onClose }: SearchSettingsSheetProps) {
  const { lang, t, tr } = useLanguage();
  const [draft, setDraft] = useState<SearchUiOptions>(options);
  const [viewport, setViewport] = useState<{ top: number; height: number } | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (open) setDraft(options);
  }, [open, options]);

  // Keep the sheet anchored and sized to the live visualViewport on Android
  // (keyboard / dynamic toolbar changes) and lock background page scrolling.
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const updateViewport = () => {
      const vv = window.visualViewport;
      if (vv) {
        setViewport({ top: vv.offsetTop, height: vv.height });
      } else {
        setViewport({ top: 0, height: window.innerHeight });
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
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

  const toggleField = (f: SearchFieldKey) =>
    setDraft((d) => ({
      ...d,
      fields: d.fields.includes(f) ? d.fields.filter((x) => x !== f) : [...d.fields, f],
    }));

  const chip = (active: boolean) =>
    `text-xs font-bold rounded-lg px-3 py-2 border whitespace-nowrap transition-colors ${
      active
        ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-300'
        : 'bg-navy-900/60 border-navy-600/60 text-gray-400'
    }`;

  const row = (active: boolean) =>
    `w-full flex items-center justify-between rounded-xl px-3.5 py-3 border transition-colors text-start ${
      active
        ? 'bg-cyan-500/10 border-cyan-500/40 text-cyan-300'
        : 'bg-navy-900/60 border-navy-600/60 text-gray-300'
    }`;

  const sheetMaxHeight = viewport ? Math.min(Math.max(viewport.height - 16, 260), 760) : undefined;

  const content = (
    <div
      className="fixed inset-x-0 z-[70] flex items-end sm:items-center justify-center p-0 sm:p-4"
      style={
        viewport
          ? { top: `${viewport.top}px`, height: `${viewport.height}px` }
          : { top: 0, bottom: 0 }
      }
      role="dialog"
      aria-modal="true"
      aria-label={tr('إعدادات البحث', 'Paramètres de recherche')}
    >
      <button
        type="button"
        aria-label={tr('إغلاق إعدادات البحث', 'Fermer les paramètres de recherche')}
        className="absolute inset-0 bg-black/25"
        onClick={onClose}
      />
      <div
        className="relative bg-navy-850 border border-navy-600/70 w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl animate-scale-in shadow-2xl max-h-[min(88dvh,760px)] flex flex-col overflow-hidden"
        style={sheetMaxHeight ? { maxHeight: `${sheetMaxHeight}px` } : undefined}
      >
        <div className="px-5 pt-4 pb-3 border-b border-navy-600/60 flex items-center justify-between shrink-0">
          <div>
            <h2 className="text-base font-bold text-gray-100">{tr('إعدادات البحث', 'Paramètres de recherche')}</h2>
            <p className="text-[11px] text-gray-500 mt-0.5">
              {tr('الحقول، الفلترة الزمنية، وترتيب النتائج', 'Champs, filtre de date et tri des résultats')}
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-lg text-gray-500 hover:text-gray-200 hover:bg-navy-700 transition-colors"
            aria-label={t.common.close}
          >
            <X size={17} />
          </button>
        </div>

        <div className="px-4 sm:px-5 py-4 space-y-5 overflow-y-auto overscroll-contain min-h-0">
          {/* 1 — search fields */}
          <section>
            <SectionHeader
              icon={SlidersHorizontal}
              title={tr('حقول البحث', 'Champs de recherche')}
              hint={
                draft.fields.length === 0
                  ? tr('جميع الحقول', 'Tous les champs')
                  : tr(`${draft.fields.length} حقل`, `${draft.fields.length} champ(s)`)
              }
            />
            <div className="space-y-1.5">
              {ALL_FIELD_KEYS.map((key) => {
                const active = draft.fields.includes(key);
                return (
                  <button key={key} onClick={() => toggleField(key)} className={row(active)}>
                    <span className="text-sm font-bold">{getFieldLabel(key, lang)}</span>
                    <span
                      className={`w-5 h-5 rounded-md border flex items-center justify-center transition-colors ${
                        active ? 'bg-cyan-500 border-cyan-400 navio-on-accent' : 'border-navy-600 bg-navy-800'
                      }`}
                    >
                      {active && <Check size={13} strokeWidth={3} />}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="flex gap-2 mt-2">
              <button
                onClick={() => setDraft((d) => ({ ...d, fields: [...ALL_FIELD_KEYS] }))}
                className="btn-ghost flex-1 text-[11px] !py-2"
              >
                {tr('تحديد الكل', 'Tout sélectionner')}
              </button>
              <button
                onClick={() => setDraft((d) => ({ ...d, fields: [] }))}
                className="btn-ghost flex-1 text-[11px] !py-2"
              >
                {tr('إلغاء الكل', 'Tout désélectionner')}
              </button>
              <button
                onClick={() => setDraft((d) => ({ ...d, fields: DEFAULT_SEARCH_OPTIONS.fields }))}
                className="btn-ghost flex-1 text-[11px] !py-2"
              >
                <RotateCcw size={12} />
                {tr('الافتراضي', 'Par défaut')}
              </button>
            </div>
          </section>

          {/* 2 — date filter */}
          <section>
            <SectionHeader icon={CalendarDays} title={tr('الفلترة حسب التاريخ', 'Filtrer par date')} />
            <div className="flex flex-wrap gap-1.5">
              {ALL_DATE_PRESETS.map((key) => (
                <button
                  key={key}
                  onClick={() => setDraft((d) => ({ ...d, datePreset: key }))}
                  className={chip(draft.datePreset === key)}
                >
                  {getDatePresetLabel(key, lang)}
                </button>
              ))}
            </div>
            {draft.datePreset === 'specific' && (
              <div className="mt-2.5">
                <label className="label">{tr('التاريخ المحدد', 'Date précise')}</label>
                <input
                  type="date"
                  className="input"
                  value={draft.specificDate}
                  onChange={(e) => setDraft((d) => ({ ...d, specificDate: e.target.value }))}
                />
              </div>
            )}
            {draft.datePreset === 'custom' && (
              <div className="grid grid-cols-2 gap-2.5 mt-2.5">
                <div>
                  <label className="label">{tr('من تاريخ', 'Du')}</label>
                  <input
                    type="date"
                    className="input"
                    value={draft.fromDate}
                    onChange={(e) => setDraft((d) => ({ ...d, fromDate: e.target.value }))}
                  />
                </div>
                <div>
                  <label className="label">{tr('إلى تاريخ', 'Au')}</label>
                  <input
                    type="date"
                    className="input"
                    value={draft.toDate}
                    onChange={(e) => setDraft((d) => ({ ...d, toDate: e.target.value }))}
                  />
                </div>
              </div>
            )}
          </section>

          {/* 3 — sort */}
          <section>
            <SectionHeader icon={ArrowUpDown} title={tr('ترتيب النتائج', 'Trier les résultats')} />
            <div className="space-y-1.5">
              {ALL_SORT_KEYS.map((key) => {
                const active = draft.sort === key;
                return (
                  <button
                    key={key}
                    onClick={() => setDraft((d) => ({ ...d, sort: key }))}
                    className={row(active)}
                    role="radio"
                    aria-checked={active}
                  >
                    <span className="text-sm font-bold">{getSortLabel(key, lang)}</span>
                    <span
                      className={`w-[18px] h-[18px] shrink-0 rounded-full border-[4px] transition-colors ${
                        active ? 'border-cyan-400 bg-cyan-500/30' : 'border-navy-600 bg-navy-800'
                      }`}
                    />
                  </button>
                );
              })}
            </div>
          </section>
        </div>

        <div className="px-5 py-3.5 border-t border-navy-600/60 flex gap-2.5 pb-[calc(0.875rem+env(safe-area-inset-bottom))] shrink-0 bg-navy-850">
          <button
            onClick={() => setDraft({ ...DEFAULT_SEARCH_OPTIONS })}
            className="btn-ghost flex-1 text-xs"
          >
            <RotateCcw size={14} />
            {tr('إعادة ضبط', 'Réinitialiser')}
          </button>
          <button onClick={() => onApply(draft)} className="btn-primary flex-1">
            {tr('تطبيق', 'Appliquer')}
          </button>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}
