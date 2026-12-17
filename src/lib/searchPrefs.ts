import { ALL_FIELD_KEYS, type SearchFieldKey, type SortKey } from './smartSearch';
import type { AppLang } from './i18n';

// UI-only search preferences persisted in localStorage (not app data).
const KEY = 'fn-search-options-v1';
const LEGACY_FIELDS_KEY = 'fn-search-fields-v1';

export type DatePresetKey = 'all' | 'today' | 'yesterday' | '7d' | '30d' | 'specific' | 'custom';

export const DATE_PRESET_LABELS: Record<DatePresetKey, string> = {
  all: 'الكل',
  today: 'اليوم',
  yesterday: 'أمس',
  '7d': 'آخر 7 أيام',
  '30d': 'آخر 30 يوماً',
  specific: 'تاريخ محدد',
  custom: 'من - إلى',
};

export const DATE_PRESET_LABELS_FR: Record<DatePresetKey, string> = {
  all: 'Tous',
  today: "Aujourd'hui",
  yesterday: 'Hier',
  '7d': '7 derniers jours',
  '30d': '30 derniers jours',
  specific: 'Date précise',
  custom: 'Du - Au',
};

export function getDatePresetLabel(key: DatePresetKey, lang: AppLang = 'ar'): string {
  return lang === 'fr' ? DATE_PRESET_LABELS_FR[key] : DATE_PRESET_LABELS[key];
}

const SORT_KEYS: SortKey[] = ['newest', 'oldest', 'area', 'pbo', 'name'];
const DATE_PRESET_KEYS: DatePresetKey[] = ['all', 'today', 'yesterday', '7d', '30d', 'specific', 'custom'];

export interface SearchUiOptions {
  /** fields to scan; empty = all fields (engine convention) */
  fields: SearchFieldKey[];
  datePreset: DatePresetKey;
  specificDate: string;
  fromDate: string;
  toDate: string;
  sort: SortKey;
}

const todayStr = () => {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

export const DEFAULT_SEARCH_OPTIONS: SearchUiOptions = {
  fields: [],
  datePreset: 'all',
  specificDate: todayStr(),
  fromDate: todayStr(),
  toDate: todayStr(),
  sort: 'newest',
};

const isDateStr = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

export function loadSearchOptions(): SearchUiOptions {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) {
      // migrate the older fields-only preference if present
      const legacy = localStorage.getItem(LEGACY_FIELDS_KEY);
      if (legacy) {
        const fields = JSON.parse(legacy);
        return {
          ...DEFAULT_SEARCH_OPTIONS,
          fields: Array.isArray(fields) ? fields.filter((f) => ALL_FIELD_KEYS.includes(f)) : [],
        };
      }
      return DEFAULT_SEARCH_OPTIONS;
    }
    const p = JSON.parse(raw) as Partial<SearchUiOptions>;
    return {
      fields: Array.isArray(p.fields) ? p.fields.filter((f) => ALL_FIELD_KEYS.includes(f)) : [],
      datePreset: DATE_PRESET_KEYS.includes(p.datePreset as DatePresetKey) ? (p.datePreset as DatePresetKey) : 'all',
      specificDate: isDateStr(p.specificDate) ? p.specificDate : DEFAULT_SEARCH_OPTIONS.specificDate,
      fromDate: isDateStr(p.fromDate) ? p.fromDate : DEFAULT_SEARCH_OPTIONS.fromDate,
      toDate: isDateStr(p.toDate) ? p.toDate : DEFAULT_SEARCH_OPTIONS.toDate,
      sort: SORT_KEYS.includes(p.sort as SortKey) ? (p.sort as SortKey) : 'newest',
    };
  } catch {
    return DEFAULT_SEARCH_OPTIONS;
  }
}

export function saveSearchOptions(options: SearchUiOptions): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(options));
  } catch {
    // ignore storage failures — defaults still work
  }
}
