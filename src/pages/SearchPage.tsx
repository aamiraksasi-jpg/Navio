import { useMemo, useRef, useState } from 'react';
import {
  Search,
  Settings2,
  Wrench,
  Phone,
  MapPin,
  Hash,
  Network,
  Box,
  Camera,
  X,
  CheckCircle2,
  History,
  Signal,
  Send,
} from 'lucide-react';
import { useData } from '../context/DataContext';
import { useLanguage } from '../context/LanguageContext';
import { dateLocaleForLang, formatShortDateLocalized, type AppLang } from '../lib/i18n';
import {
  searchAdvanced,
  searchPhoneSuggestions,
  isPhoneLikeQuery,
  normalizePhone,
  toAsciiDigits,
  rangeToday,
  rangeYesterday,
  rangeLastDays,
  rangeSpecificDate,
  rangeFromTo,
  inRange,
  getFieldLabel,
  getSortLabel,
  FIELD_LABELS,
  type DateRange,
  type PhoneSuggestion,
} from '../lib/smartSearch';
import { loadSearchOptions, saveSearchOptions, getDatePresetLabel, type SearchUiOptions } from '../lib/searchPrefs';
import { SearchSettingsSheet } from '../components/SearchSettingsSheet';
import { CallButton } from '../components/CallButton';
import { PageHeader } from '../components/PageHeader';
import { PhotoViewer } from '../components/PhotoViewer';
import { FaultDetailView, LineHistoryView, type LineTarget } from '../components/RecordDetailSheets';
import { EmptyState } from '../components/StatusBadge';
import { getActiveTransfer } from '../lib/timeTracking';
import type { Area, Fault, Pbo, Photo } from '../lib/types';
import type { FaultsFilter } from './FaultsPage';

const EMPTY_PHOTOS: Photo[] = [];

function buildRange(o: SearchUiOptions): DateRange | undefined {
  switch (o.datePreset) {
    case 'today': return rangeToday();
    case 'yesterday': return rangeYesterday();
    case '7d': return rangeLastDays(7);
    case '30d': return rangeLastDays(30);
    case 'specific': return rangeSpecificDate(o.specificDate);
    case 'custom': return rangeFromTo(o.fromDate, o.toDate);
    default: return undefined;
  }
}

function filterSummary(o: SearchUiOptions, lang: AppLang): string {
  const parts: string[] = [];
  if (o.datePreset !== 'all') {
    parts.push(
      lang === 'fr'
        ? `Date : ${getDatePresetLabel(o.datePreset, lang)}`
        : `فلتر التاريخ: ${getDatePresetLabel(o.datePreset, lang)}`
    );
  }
  if (o.fields.length > 0 && o.fields.length < Object.keys(FIELD_LABELS).length) {
    const sep = lang === 'fr' ? ', ' : '، ';
    parts.push(
      lang === 'fr'
        ? `Champs : ${o.fields.map((f) => getFieldLabel(f, lang)).join(sep)}`
        : `الحقول: ${o.fields.map((f) => getFieldLabel(f, lang)).join(sep)}`
    );
  }
  if (o.sort !== 'newest') {
    parts.push(lang === 'fr' ? `Tri : ${getSortLabel(o.sort, lang)}` : `ترتيب ${getSortLabel(o.sort, lang)}`);
  }
  return parts.join(' · ');
}

type TextSuggestion =
  | { key: string; kind: 'legacy'; title: string; subtitle: string; phone?: string; lineTarget: LineTarget }
  | { key: string; kind: 'fault'; title: string; subtitle: string; phone?: string; fault: Fault }
  | { key: string; kind: 'area'; title: string; subtitle: string; area: Area }
  | { key: string; kind: 'pbo'; title: string; subtitle: string; pbo: Pbo };

export function SearchPage({
  onOpenArea,
  onOpenPbo,
  onOpenFaults,
}: {
  onOpenArea: (areaId: string) => void;
  onOpenPbo: (pboId: string) => void;
  onOpenFaults?: (filter: FaultsFilter) => void;
}) {
  const { customers, faults, areas, pbos } = useData();
  const { lang, tr } = useLanguage();
  const [query, setQuery] = useState('');
  const [options, setOptions] = useState<SearchUiOptions>(() => loadSearchOptions());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [suggestionsOpen, setSuggestionsOpen] = useState(true);
  const [selectedLine, setSelectedLine] = useState<LineTarget | null>(null);
  const [selectedFault, setSelectedFault] = useState<Fault | null>(null);
  const [photoModal, setPhotoModal] = useState<{ photos: Photo[]; title: string } | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const range: DateRange | undefined = useMemo(() => buildRange(options), [options]);

  const results = useMemo(
    () => searchAdvanced(query, customers, faults, areas, pbos, { fields: options.fields, date: range, sort: options.sort, lang }),
    [query, customers, faults, areas, pbos, options, range, lang]
  );

  // Deduplicate legacy customer hits that are already represented by a fault with the same landline/id
  const legacyOnlyHits = useMemo(() => {
    const faultLandlines = new Set(
      results.faults.map((h) => normalizePhone(h.fault.phone2)).filter(Boolean)
    );
    const faultCustomerIds = new Set(results.faults.map((h) => h.fault.customerId).filter(Boolean));
    return results.customers.filter((hit) => {
      if (hit.matchedFaults.length > 0) return false;
      const ll = normalizePhone(hit.customer.phone2);
      if (ll && faultLandlines.has(ll)) return false;
      if (faultCustomerIds.has(hit.customer.id)) return false;
      return true;
    });
  }, [results]);

  const isPhoneMode = useMemo(() => isPhoneLikeQuery(query), [query]);

  const phoneSuggestions = useMemo(
    () =>
      isPhoneMode
        ? searchPhoneSuggestions(query, customers, faults, areas, pbos, {
            fields: options.fields,
            date: range,
            sort: options.sort,
            lang,
          }).slice(0, 10)
        : [],
    [isPhoneMode, query, customers, faults, areas, pbos, options.fields, range, options.sort, lang]
  );

  const textSuggestions = useMemo(() => {
    const trimmed = query.trim();
    if (!trimmed || isPhoneMode) return [];

    const qNorm = toAsciiDigits(trimmed).toLowerCase().normalize('NFKC').replace(/\s+/g, ' ');
    const fields = options.fields.length > 0 ? new Set(options.fields) : null;
    const allowArea = !fields || fields.has('area');
    const allowPbo = !fields || fields.has('pbo');
    const areaById = new Map(areas.map((a) => [a.id, a]));
    const pboCountByArea = new Map<string, number>();
    for (const p of pbos) {
      pboCountByArea.set(p.areaId, (pboCountByArea.get(p.areaId) ?? 0) + 1);
    }

    const items: TextSuggestion[] = [];
    const seen = new Set<string>();
    const pushItem = (item: TextSuggestion) => {
      if (seen.has(item.key)) return;
      seen.add(item.key);
      items.push(item);
    };

    if (allowArea) {
      for (const a of areas) {
        if (toAsciiDigits(a.code).toLowerCase().includes(qNorm)) {
          const count = pboCountByArea.get(a.id) ?? 0;
          pushItem({
            key: `area:${a.id}`,
            kind: 'area',
            title: a.code,
            subtitle: lang === 'fr' ? `Zone · ${count} PBO` : `حي · ${count} علبة PBO`,
            area: a,
          });
        }
      }
    }

    if (allowPbo) {
      for (const p of pbos) {
        const parentArea = areaById.get(p.areaId);
        const haystack = `${parentArea?.code ?? ''} pbo ${p.number} ${p.number}`.toLowerCase();
        if (toAsciiDigits(haystack).includes(qNorm)) {
          pushItem({
            key: `pbo:${p.id}`,
            kind: 'pbo',
            title: `PBO ${p.number}`,
            subtitle:
              lang === 'fr'
                ? `Boîtier PBO${parentArea ? ` · ${parentArea.code}` : ''} · ${p.capacity} ports`
                : `صندوق توزيع${parentArea ? ` · ${parentArea.code}` : ''} · ${p.capacity} منفذ`,
            pbo: p,
          });
        }
      }
    }

    for (const hit of results.faults) {
      const f = hit.fault;
      const dateLabel = formatShortDateLocalized(f.date, lang);
      const pboLabel = hit.pbo?.number ?? f.pboNumber;
      const phone = f.phone2 || f.phone || undefined;
      const meta = [
        lang === 'fr' ? 'Dérangement' : 'عطل',
        f.actualFaultType || f.faultType || undefined,
        typeof f.signalDbm === 'number' ? `${f.signalDbm} dBm` : undefined,
        hit.area?.code || undefined,
        pboLabel ? `PBO ${pboLabel}` : undefined,
        dateLabel,
      ].filter(Boolean);
      pushItem({
        key: `fault:${f.id}`,
        kind: 'fault',
        title: f.customerName || (lang === 'fr' ? 'Sans nom' : 'بدون اسم'),
        subtitle: meta.join(' · '),
        phone,
        fault: f,
      });
    }

    for (const hit of legacyOnlyHits) {
      const c = hit.customer;
      const areaLabel = hit.area?.code ?? c.neighborhood;
      const pboLabel = hit.pbo?.number ?? c.pboNumber;
      const phone = c.phone2 || c.phone || undefined;
      const meta = [
        lang === 'fr' ? 'Fiche enregistrée' : 'سجل محفوظ',
        areaLabel || undefined,
        pboLabel ? `PBO ${pboLabel}` : undefined,
        phone,
      ].filter(Boolean);
      pushItem({
        key: `legacy:${c.id}`,
        kind: 'legacy',
        title: c.name || (lang === 'fr' ? 'Sans nom' : 'بدون اسم'),
        subtitle: meta.join(' · '),
        phone,
        lineTarget: {
          landline: c.phone2,
          mobile: c.phone,
          ownerName: c.name,
          legacyCustomer: c,
        },
      });
    }

    for (const hit of results.faults) {
      if (allowArea && hit.area) {
        const count = pboCountByArea.get(hit.area.id) ?? 0;
        pushItem({
          key: `area:${hit.area.id}`,
          kind: 'area',
          title: hit.area.code,
          subtitle: lang === 'fr' ? `Zone · ${count} PBO` : `حي · ${count} علبة PBO`,
          area: hit.area,
        });
      }
      if (allowPbo && hit.pbo) {
        const parentArea = areaById.get(hit.pbo.areaId);
        pushItem({
          key: `pbo:${hit.pbo.id}`,
          kind: 'pbo',
          title: `PBO ${hit.pbo.number}`,
          subtitle:
            lang === 'fr'
              ? `Boîtier PBO${parentArea ? ` · ${parentArea.code}` : ''} · ${hit.pbo.capacity} ports`
              : `صندوق توزيع${parentArea ? ` · ${parentArea.code}` : ''} · ${hit.pbo.capacity} منفذ`,
          pbo: hit.pbo,
        });
      }
    }

    return items.slice(0, 10);
  }, [query, isPhoneMode, options.fields, areas, pbos, results.faults, legacyOnlyHits, lang]);

  const blurActive = () => {
    searchInputRef.current?.blur();
    const active = document.activeElement as HTMLElement | null;
    if (active && typeof active.blur === 'function') active.blur();
  };

  const openSettings = () => {
    blurActive();
    setSelectedLine(null);
    setSelectedFault(null);
    setSuggestionsOpen(false);
    setSettingsOpen(true);
  };

  const openLineDetail = (target: LineTarget) => {
    blurActive();
    setSettingsOpen(false);
    setSuggestionsOpen(false);
    setSelectedFault(null);
    setSelectedLine(target);
  };

  const openFaultDetail = (fault: Fault) => {
    blurActive();
    setSettingsOpen(false);
    setSuggestionsOpen(false);
    setSelectedLine(null);
    setSelectedFault(fault);
  };

  const openArea = (areaId: string) => {
    blurActive();
    setSettingsOpen(false);
    setSuggestionsOpen(false);
    setSelectedLine(null);
    setSelectedFault(null);
    onOpenArea(areaId);
  };

  const openPbo = (pboId: string) => {
    blurActive();
    setSettingsOpen(false);
    setSuggestionsOpen(false);
    setSelectedLine(null);
    setSelectedFault(null);
    onOpenPbo(pboId);
  };

  const openPhoneSuggestion = (item: PhoneSuggestion) => {
    if (item.kind === 'fault' && item.fault) {
      openFaultDetail(item.fault);
    } else if (item.customer) {
      openLineDetail({
        landline: item.customer.phone2,
        mobile: item.customer.phone,
        ownerName: item.customer.name,
        legacyCustomer: item.customer,
      });
    }
  };

  const openTextSuggestion = (item: TextSuggestion) => {
    switch (item.kind) {
      case 'legacy':
        openLineDetail(item.lineTarget);
        break;
      case 'fault':
        openFaultDetail(item.fault);
        break;
      case 'area':
        openArea(item.area.id);
        break;
      case 'pbo':
        openPbo(item.pbo.id);
        break;
    }
  };

  const stats = useMemo(() => {
    let registered = 0;
    let completed = 0;
    for (const fault of faults) {
      if (inRange(fault.date, range)) {
        registered += 1;
        if (fault.status === 'completed') completed += 1;
      }
    }
    return { registered, completed };
  }, [faults, range]);

  const hasDateWindow = options.datePreset !== 'all';
  const hasNonDefault = hasDateWindow || options.fields.length > 0 || options.sort !== 'newest';
  const locale = dateLocaleForLang(lang);
  const rangeLabel =
    options.datePreset === 'specific' && range
      ? new Date(range.from).toLocaleDateString(locale)
      : options.datePreset === 'custom' && range
        ? `${new Date(range.from).toLocaleDateString(locale)} - ${new Date(range.to).toLocaleDateString(locale)}`
        : getDatePresetLabel(options.datePreset, lang);

  const applyOptions = (next: SearchUiOptions) => {
    setOptions(next);
    saveSearchOptions(next);
    setSettingsOpen(false);
  };

  const showSuggestions =
    Boolean(query.trim()) &&
    suggestionsOpen &&
    !settingsOpen &&
    !selectedLine &&
    !selectedFault;

  return (
    <>
      <div className="animate-fade-up">
        <PageHeader
          title={tr('البحث الذكي', 'Recherche intelligente')}
          subtitle={tr(
            'ابحث بالثابت، الاسم، العطل، الحل، PBO أو الحي',
            'Fixe, nom, dérangement, solution, PBO ou zone'
          )}
          icon={Search}
        />

        {/* search bar + settings */}
        <div className="flex gap-2 mb-2">
          <div className="relative flex-1">
            <Search size={16} className="absolute start-3.5 top-1/2 -translate-y-1/2 text-gray-500" />
            <input
              ref={searchInputRef}
              className="input !ps-10 !pe-10"
              placeholder={tr(
                'ابحث برقم ثابت، اسم، PBO، حي، حل...',
                'Numéro fixe, nom, PBO, zone, solution...'
              )}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                if (!settingsOpen && !selectedLine && !selectedFault) {
                  setSuggestionsOpen(true);
                }
              }}
              onFocus={() => {
                if (query.trim() && !settingsOpen && !selectedLine && !selectedFault) {
                  setSuggestionsOpen(true);
                }
              }}
            />
            {query !== '' && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setSuggestionsOpen(false);
                  searchInputRef.current?.focus();
                }}
                className="absolute end-2 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-gray-400 hover:text-gray-100 hover:bg-navy-700 active:scale-95 transition-all"
                aria-label={tr('مسح البحث', 'Effacer la recherche')}
              >
                <X size={16} />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={openSettings}
            className="relative w-11 h-11 shrink-0 rounded-xl bg-navy-800 border border-navy-600/60 flex items-center justify-center text-cyan-400 hover:border-cyan-500/40 transition-colors"
            aria-label={tr('إعدادات البحث', 'Paramètres de recherche')}
          >
            <Settings2 size={19} />
            {hasNonDefault && (
              <span className="absolute -top-1 -end-1 w-3 h-3 rounded-full bg-cyan-400 border-2 border-navy-900" />
            )}
          </button>
        </div>

        {hasNonDefault && (
          <p className="text-[11px] text-gray-500 mb-3">{filterSummary(options, lang)}</p>
        )}

        {showSuggestions && isPhoneMode && phoneSuggestions.length > 0 && (
          <div className="card mb-3 overflow-hidden divide-y divide-navy-700/70">
            {phoneSuggestions.map((item) => (
              <div
                key={item.recordKey}
                role="button"
                tabIndex={0}
                onClick={(e) => {
                  if ((e.target as HTMLElement).closest('a, button')) return;
                  openPhoneSuggestion(item);
                }}
                onKeyDown={(e) => {
                  if ((e.target as HTMLElement).closest('a, button')) return;
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    openPhoneSuggestion(item);
                  }
                }}
                className="w-full flex items-center justify-between gap-3 px-3.5 py-3 text-start hover:bg-navy-700/50 active:bg-navy-700/70 transition-colors cursor-pointer"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-sm font-bold text-gray-100 truncate">
                      {item.ownerName || tr('بدون اسم', 'Sans nom')}
                    </span>
                    <span
                      className={`text-[10px] font-bold rounded-md px-1.5 py-0.5 shrink-0 ${
                        item.kind === 'fault'
                          ? 'bg-orange-500/10 border border-orange-500/25 text-orange-300'
                          : 'bg-cyan-500/10 border border-cyan-500/25 text-cyan-300'
                      }`}
                    >
                      {item.kind === 'fault'
                        ? tr('عطل', 'Dérangement')
                        : tr('سجل محفوظ', 'Fiche')}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center gap-2 flex-wrap">
                    <span
                      dir="ltr"
                      className={`text-xs font-bold tabular-nums ${
                        item.phoneKind === 'landline' ? 'text-emerald-400' : 'text-sky-300'
                      }`}
                    >
                      {item.matchedPhone}
                    </span>
                    <span className="text-[10px] text-gray-500">
                      {item.phoneKind === 'landline' ? tr('ثابت', 'Fixe') : tr('محمول', 'Mobile')}
                    </span>
                  </div>
                  {(item.areaCode || item.pboNumber) && (
                    <div className="mt-1 flex items-center gap-2.5 flex-wrap text-[11px]">
                      {item.areaCode && (
                        item.areaId ? (
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); openArea(item.areaId!); }}
                            className="inline-flex items-center gap-1 text-gray-300 hover:text-cyan-300 transition-colors"
                          >
                            <MapPin size={11} />
                            <span dir="ltr">{item.areaCode}</span>
                          </button>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-gray-400">
                            <MapPin size={11} />
                            <span dir="ltr">{item.areaCode}</span>
                          </span>
                        )
                      )}
                      {item.pboNumber && (
                        item.pboId ? (
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); openPbo(item.pboId!); }}
                            className="inline-flex items-center gap-1 text-cyan-400 hover:text-cyan-300 font-bold transition-colors"
                          >
                            <Hash size={11} />
                            PBO {item.pboNumber}
                          </button>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-cyan-400 font-bold">
                            <Hash size={11} />
                            PBO {item.pboNumber}
                          </span>
                        )
                      )}
                    </div>
                  )}
                </div>
                <CallButton number={item.matchedPhone} label={item.ownerName} />
              </div>
            ))}
          </div>
        )}

        {showSuggestions && !isPhoneMode && textSuggestions.length > 0 && (
          <div className="card mb-3 overflow-hidden divide-y divide-navy-700/70">
            {textSuggestions.map((item) => (
              <div
                key={item.key}
                role="button"
                tabIndex={0}
                onClick={(e) => {
                  if ((e.target as HTMLElement).closest('a, button')) return;
                  openTextSuggestion(item);
                }}
                onKeyDown={(e) => {
                  if ((e.target as HTMLElement).closest('a, button')) return;
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    openTextSuggestion(item);
                  }
                }}
                className="w-full flex items-center justify-between gap-3 px-3.5 py-3 text-start hover:bg-navy-700/50 active:bg-navy-700/70 transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  {item.kind === 'area' ? (
                    <Network size={15} className="shrink-0 text-sky-400" />
                  ) : item.kind === 'pbo' ? (
                    <Box size={15} className="shrink-0 text-purple-400" />
                  ) : item.kind === 'fault' ? (
                    <Wrench size={15} className="shrink-0 text-orange-400" />
                  ) : (
                    <History size={15} className="shrink-0 text-cyan-400" />
                  )}
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-gray-100 truncate">{item.title}</span>
                    <span className="block text-[11px] text-gray-500 mt-0.5 truncate">{item.subtitle}</span>
                  </span>
                </div>
                {(item.kind === 'legacy' || item.kind === 'fault') && item.phone ? (
                  <CallButton number={item.phone} label={item.title} />
                ) : (
                  <Search size={14} className="shrink-0 text-cyan-400" />
                )}
              </div>
            ))}
          </div>
        )}

        {/* statistics header — Phase 5: order & click behavior preserved exactly until user reviews */}
        <div className="grid grid-cols-2 gap-2.5 mb-4">
          {onOpenFaults ? (
            <button
              type="button"
              onClick={() => {
                blurActive();
                setSettingsOpen(false);
                setSuggestionsOpen(false);
                onOpenFaults({ dateScope: options.datePreset === 'today' ? 'today' : 'all' });
              }}
              className="card p-3.5 text-start hover:border-orange-500/40 active:scale-[0.98] transition-all"
            >
              <div className="flex items-center gap-2 mb-1.5">
                <Wrench size={15} className="text-orange-400" />
                <span className="text-[11px] text-gray-400">
                  {tr('الأعطال', 'Dérangements')} {hasDateWindow ? tr(`في ${rangeLabel}`, `(${rangeLabel})`) : ''}
                </span>
              </div>
              <p className="text-2xl font-extrabold text-gray-100 tabular-nums">{stats.registered}</p>
            </button>
          ) : (
            <div className="card p-3.5">
              <div className="flex items-center gap-2 mb-1.5">
                <Wrench size={15} className="text-orange-400" />
                <span className="text-[11px] text-gray-400">
                  {tr('الأعطال', 'Dérangements')} {hasDateWindow ? tr(`في ${rangeLabel}`, `(${rangeLabel})`) : ''}
                </span>
              </div>
              <p className="text-2xl font-extrabold text-gray-100 tabular-nums">{stats.registered}</p>
            </div>
          )}

          {onOpenFaults ? (
            <button
              type="button"
              onClick={() => {
                blurActive();
                setSettingsOpen(false);
                setSuggestionsOpen(false);
                onOpenFaults({ status: 'completed', dateScope: options.datePreset === 'today' ? 'today' : 'all' });
              }}
              className="card p-3.5 text-start hover:border-emerald-500/40 active:scale-[0.98] transition-all"
            >
              <div className="flex items-center gap-2 mb-1.5">
                <CheckCircle2 size={15} className="text-emerald-400" />
                <span className="text-[11px] text-gray-400">
                  {tr('إصلاحات مكتملة', 'Rétablis')} {hasDateWindow ? tr(`في ${rangeLabel}`, `(${rangeLabel})`) : ''}
                </span>
              </div>
              <p className="text-2xl font-extrabold text-gray-100 tabular-nums">{stats.completed}</p>
            </button>
          ) : (
            <div className="card p-3.5">
              <div className="flex items-center gap-2 mb-1.5">
                <CheckCircle2 size={15} className="text-emerald-400" />
                <span className="text-[11px] text-gray-400">
                  {tr('إصلاحات مكتملة', 'Rétablis')} {hasDateWindow ? tr(`في ${rangeLabel}`, `(${rangeLabel})`) : ''}
                </span>
              </div>
              <p className="text-2xl font-extrabold text-gray-100 tabular-nums">{stats.completed}</p>
            </div>
          )}
        </div>

        {/* results */}
        {results.faults.length === 0 && legacyOnlyHits.length === 0 ? (
          <EmptyState
            icon={<Search size={26} />}
            title={query.trim() || hasDateWindow ? tr('لا توجد نتائج', 'Aucun résultat') : tr('ابدأ بالبحث', 'Lancer une recherche')}
            subtitle={
              query || hasDateWindow
                ? tr('لا توجد سجلات تطابق البحث أو الفترة المحددة', 'Aucune fiche ne correspond à votre recherche')
                : tr('اكتب كلمة أو رقماً، أو اختر فترة زمنية من الإعدادات', 'Saisissez un mot, numéro, ou choisissez une période')
            }
          />
        ) : (
          <div className="space-y-4">
            {results.faults.length > 0 && (
              <div>
                <h3 className="text-xs font-bold text-orange-400 mb-2 flex items-center gap-1.5">
                  <Wrench size={13} />
                  {tr('سجلات الأعطال', 'Dérangements')} ({results.faults.length})
                </h3>
                <div className="space-y-2.5">
                  {results.faults.map((hit) => (
                    <div
                      key={hit.fault.id}
                      className="card p-4 cursor-pointer active:bg-navy-700/60"
                      role="button"
                      tabIndex={0}
                      onClick={(e) => {
                        if ((e.target as HTMLElement).closest('a, button')) return;
                        openFaultDetail(hit.fault);
                      }}
                      onKeyDown={(e) => {
                        if ((e.target as HTMLElement).closest('a, button')) return;
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          openFaultDetail(hit.fault);
                        }
                      }}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-gray-100 truncate">{hit.fault.customerName}</p>
                          <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                            {(hit.fault.actualFaultType || hit.fault.faultType) && (
                              onOpenFaults ? (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    blurActive();
                                    setSettingsOpen(false);
                                    setSuggestionsOpen(false);
                                    onOpenFaults({
                                      faultType: hit.fault.actualFaultType || hit.fault.faultType,
                                      dateScope: 'all',
                                    });
                                  }}
                                  className="text-[11px] text-cyan-400 hover:text-cyan-300 inline-block transition-colors"
                                >
                                  {hit.fault.actualFaultType || hit.fault.faultType}
                                </button>
                              ) : (
                                <p className="text-[11px] text-cyan-400">{hit.fault.actualFaultType || hit.fault.faultType}</p>
                              )
                            )}
                            {typeof hit.fault.signalDbm === 'number' && (
                              <span
                                dir="ltr"
                                className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded px-1.5 py-0.5 tabular-nums"
                              >
                                <Signal size={10} />
                                {hit.fault.signalDbm} dBm
                              </span>
                            )}
                            {getActiveTransfer(hit.fault) && (
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-sky-300 bg-sky-500/15 border border-sky-500/30 rounded px-1.5 py-0.5">
                                <Send size={9} />
                                {tr('محوّل:', 'Transféré :')} {getActiveTransfer(hit.fault)!.toTeam}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {hit.fault.photos?.length > 0 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setPhotoModal({
                                  photos: hit.fault.photos,
                                  title: tr(`صور عطل ${hit.fault.customerName}`, `Photos · ${hit.fault.customerName}`),
                                });
                              }}
                              className="inline-flex items-center gap-1 text-[10px] text-cyan-400 bg-cyan-500/10 border border-cyan-500/25 rounded-md px-1.5 py-0.5"
                              aria-label={tr('عرض صور العطل', 'Voir les photos')}
                            >
                              <Camera size={11} />
                              <span>{hit.fault.photos.length}</span>
                            </button>
                          )}
                          <span className="text-[10px] text-gray-500 tabular-nums">
                            {formatShortDateLocalized(hit.fault.date, lang)}
                          </span>
                        </div>
                      </div>
                      {(hit.fault.solution || hit.fault.completionNotes) && (
                        <p className="mt-1.5 text-[11px] text-emerald-300 truncate">
                          {hit.fault.solution
                            ? `${tr('الحل:', 'Solution :')} ${hit.fault.solution}`
                            : hit.fault.completionNotes}
                        </p>
                      )}
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        {hit.fault.phone2 && (
                          <div className="inline-flex items-center gap-2 bg-emerald-500/[0.07] border border-emerald-500/20 rounded-lg ps-2.5 pe-1.5 py-1">
                            <Phone size={12} className="text-emerald-400" />
                            <button
                              type="button"
                              dir="ltr"
                              onClick={(e) => {
                                e.stopPropagation();
                                openLineDetail({
                                  landline: hit.fault.phone2,
                                  mobile: hit.fault.phone,
                                  ownerName: hit.fault.customerName,
                                });
                              }}
                              className="text-xs font-bold text-emerald-400 hover:text-emerald-300"
                            >
                              {hit.fault.phone2}
                            </button>
                            <CallButton number={hit.fault.phone2} label={hit.fault.customerName} />
                          </div>
                        )}
                        {hit.fault.phone && (
                          <div className="inline-flex items-center gap-2 bg-sky-500/[0.07] border border-sky-500/20 rounded-lg ps-2.5 pe-1.5 py-1">
                            <Phone size={12} className="text-sky-300" />
                            <span dir="ltr" className="text-xs font-bold text-sky-300">{hit.fault.phone}</span>
                            <CallButton number={hit.fault.phone} label={hit.fault.customerName} />
                          </div>
                        )}
                        {(hit.fault.extraPhones ?? []).map((extraPhone) => (
                          <div
                            key={extraPhone}
                            className="inline-flex items-center gap-2 bg-sky-500/[0.07] border border-sky-500/20 rounded-lg ps-2.5 pe-1.5 py-1"
                          >
                            <Phone size={12} className="text-sky-300" />
                            <span dir="ltr" className="text-xs font-bold text-sky-300">{extraPhone}</span>
                            <CallButton number={extraPhone} label={hit.fault.customerName} />
                          </div>
                        ))}
                        {(hit.area?.code ?? '') && (
                          hit.area ? (
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); openArea(hit.area!.id); }}
                              className="text-[10px] font-bold text-gray-300 hover:text-cyan-300 inline-flex items-center gap-1 transition-colors"
                            >
                              <MapPin size={10} />
                              <span dir="ltr">{hit.area.code}</span>
                            </button>
                          ) : null
                        )}
                        {(hit.pbo?.number ?? hit.fault.pboNumber) && (
                          hit.pbo ? (
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); openPbo(hit.pbo!.id); }}
                              className="text-[10px] font-bold text-cyan-300 hover:text-cyan-200 inline-flex items-center gap-1 transition-colors"
                            >
                              <Hash size={10} />
                              PBO {hit.pbo.number}
                            </button>
                          ) : (
                            <span className="text-[10px] font-bold text-cyan-300 inline-flex items-center gap-1">
                              <Hash size={10} />
                              PBO {hit.fault.pboNumber}
                            </span>
                          )
                        )}
                      </div>
                      {hit.labels.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1">
                          {hit.labels.map((l) => (
                            <span key={l} className="text-[10px] font-bold bg-orange-500/10 border border-orange-500/25 text-orange-300 rounded-lg px-2 py-0.5">
                              {l}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {legacyOnlyHits.length > 0 && (
              <div>
                <h3 className="text-xs font-bold text-cyan-400 mb-2 flex items-center gap-1.5">
                  <History size={13} />
                  {tr('سجلات خطوط محفوظة', 'Fiches lignes enregistrées')} ({legacyOnlyHits.length})
                </h3>
                <div className="space-y-2.5">
                  {legacyOnlyHits.map((hit) => (
                    <div
                      key={hit.customer.id}
                      className="card p-4 cursor-pointer active:bg-navy-700/60"
                      role="button"
                      tabIndex={0}
                      onClick={(e) => {
                        if ((e.target as HTMLElement).closest('a, button')) return;
                        openLineDetail({
                          landline: hit.customer.phone2,
                          mobile: hit.customer.phone,
                          ownerName: hit.customer.name,
                          legacyCustomer: hit.customer,
                        });
                      }}
                      onKeyDown={(e) => {
                        if ((e.target as HTMLElement).closest('a, button')) return;
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          openLineDetail({
                            landline: hit.customer.phone2,
                            mobile: hit.customer.phone,
                            ownerName: hit.customer.name,
                            legacyCustomer: hit.customer,
                          });
                        }
                      }}
                    >
                      <div className="flex items-start justify-between gap-2 min-w-0">
                        <p className="text-sm font-bold text-gray-100 truncate">{hit.customer.name}</p>
                        {hit.customer.photos?.length > 0 && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setPhotoModal({
                                photos: hit.customer.photos,
                                title: tr(`صور ${hit.customer.name}`, `Photos · ${hit.customer.name}`),
                              });
                            }}
                            className="inline-flex items-center gap-1 text-[10px] text-cyan-400 bg-cyan-500/10 border border-cyan-500/25 rounded-md px-1.5 py-0.5 shrink-0"
                            aria-label={tr('عرض الصور المحفوظة', 'Voir les photos enregistrées')}
                          >
                            <Camera size={11} />
                            <span>{hit.customer.photos.length}</span>
                          </button>
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-[11px] text-gray-500 flex items-center gap-2 mt-0.5 flex-wrap">
                          {(hit.area?.code ?? hit.customer.neighborhood) && (
                            hit.area ? (
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); openArea(hit.area!.id); }}
                                className="inline-flex items-center gap-1 hover:text-cyan-300 transition-colors"
                              >
                                <MapPin size={11} />
                                <span dir="ltr">{hit.area.code}</span>
                              </button>
                            ) : (
                              <span className="inline-flex items-center gap-1">
                                <MapPin size={11} />
                                <span dir="ltr">{hit.customer.neighborhood}</span>
                              </span>
                            )
                          )}
                          {(hit.pbo?.number ?? hit.customer.pboNumber) && (
                            hit.pbo ? (
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); openPbo(hit.pbo!.id); }}
                                className="inline-flex items-center gap-1 text-cyan-400 hover:text-cyan-300 transition-colors"
                              >
                                <Hash size={11} />
                                PBO {hit.pbo.number}
                              </button>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-cyan-400">
                                <Hash size={11} />
                                PBO {hit.customer.pboNumber}
                              </span>
                            )
                          )}
                        </p>
                      </div>
                      {(hit.customer.phone || hit.customer.phone2) && (
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          {hit.customer.phone2 && (
                            <div className="inline-flex items-center gap-2 bg-emerald-500/[0.07] border border-emerald-500/20 rounded-lg ps-2.5 pe-1.5 py-1">
                              <Phone size={12} className="text-emerald-400" />
                              <span dir="ltr" className="text-xs font-bold text-emerald-400">{hit.customer.phone2}</span>
                              <CallButton number={hit.customer.phone2} label={hit.customer.name} />
                            </div>
                          )}
                          {hit.customer.phone && (
                            <div className="inline-flex items-center gap-2 bg-sky-500/[0.07] border border-sky-500/20 rounded-lg ps-2.5 pe-1.5 py-1">
                              <Phone size={12} className="text-sky-300" />
                              <span dir="ltr" className="text-xs font-bold text-sky-300">{hit.customer.phone}</span>
                              <CallButton number={hit.customer.phone} label={hit.customer.name} />
                            </div>
                          )}
                        </div>
                      )}
                      {hit.labels.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1">
                          {hit.labels.map((l) => (
                            <span key={l} className="text-[10px] font-bold bg-cyan-500/10 border border-cyan-500/25 text-cyan-300 rounded-lg px-2 py-0.5">
                              {l}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {selectedLine && !settingsOpen && (
        <LineHistoryView
          target={selectedLine}
          onClose={() => setSelectedLine(null)}
          onOpenArea={openArea}
          onOpenPbo={openPbo}
          onOpenLine={(nextTarget) => setSelectedLine(nextTarget)}
          onOpenFault={(f) => openFaultDetail(f)}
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

      {selectedFault && !settingsOpen && (
        <FaultDetailView
          fault={selectedFault}
          onClose={() => setSelectedFault(null)}
          onOpenArea={openArea}
          onOpenPbo={openPbo}
          onOpenLine={(target) => openLineDetail(target)}
          onCreateFaultForLine={
            onOpenFaults
              ? (prefill) => {
                  setSelectedFault(null);
                  onOpenFaults({ openCreate: true, prefill });
                }
              : undefined
          }
          onOpenFaultsByType={onOpenFaults ? (tVal) => onOpenFaults({ faultType: tVal, dateScope: 'all' }) : undefined}
          onOpenFaultsByStatus={onOpenFaults ? (s) => onOpenFaults({ status: s, dateScope: 'all' }) : undefined}
          onOpenFault={(f) => openFaultDetail(f)}
        />
      )}

      <PhotoViewer
        open={Boolean(photoModal && photoModal.photos.length > 0)}
        photos={photoModal?.photos ?? EMPTY_PHOTOS}
        title={photoModal?.title}
        onClose={() => setPhotoModal(null)}
      />

      <SearchSettingsSheet
        open={settingsOpen}
        options={options}
        onApply={applyOptions}
        onClose={() => setSettingsOpen(false)}
      />
    </>
  );
}
