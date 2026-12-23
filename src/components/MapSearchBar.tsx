import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Building2,
  MapPin,
  Network,
  Phone,
  Search,
  StickyNote,
  User,
  X,
} from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { formatShortDateLocalized } from '../lib/i18n';
import type { MapFeature } from '../lib/offlineMapDb';
import type { MapNote } from '../lib/mapNotes';
import {
  runLocalMapSearch,
  type MapSearchAreaResult,
  type MapSearchCustomerResult,
  type MapSearchPboResult,
  type MapSearchPlaceResult,
} from '../lib/mapSearch';
import type { Area, Customer, Fault, Pbo } from '../lib/types';

interface MapSearchBarProps {
  areas: Area[];
  pbos: Pbo[];
  faults: Fault[];
  customers: Customer[];
  features: MapFeature[];
  notes: MapNote[];
  openFaultCountByPboId: Map<string, number>;
  onSelectPbo: (item: MapSearchPboResult) => void;
  onSelectArea: (item: MapSearchAreaResult) => void;
  onSelectPlace: (item: MapSearchPlaceResult) => void;
  onSelectCustomer: (item: MapSearchCustomerResult) => void;
}

export function MapSearchBar({
  areas,
  pbos,
  faults,
  customers,
  features,
  notes,
  openFaultCountByPboId,
  onSelectPbo,
  onSelectArea,
  onSelectPlace,
  onSelectCustomer,
}: MapSearchBarProps) {
  const { lang, tr } = useLanguage();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const results = useMemo(() => {
    if (!query.trim()) return null;
    return runLocalMapSearch({
      query,
      areas,
      pbos,
      faults,
      customers,
      features,
      notes,
      openFaultCountByPboId,
      lang,
    });
  }, [query, areas, pbos, faults, customers, features, notes, openFaultCountByPboId, lang]);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, []);

  const showDropdown = open && query.trim().length > 0 && results !== null;

  const closeAfterPick = () => {
    setOpen(false);
    inputRef.current?.blur();
  };

  return (
    <div ref={wrapRef} className="relative mb-1.5">
      <div className="relative flex items-center">
        <Search
          size={15}
          className="absolute start-3 text-gray-400 pointer-events-none"
        />
        <input
          ref={inputRef}
          type="search"
          inputMode="search"
          autoComplete="off"
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setOpen(false);
              inputRef.current?.blur();
            }
          }}
          placeholder={tr(
            'ابحث: صندوق، حي، مكان، زبون أو رقم خط...',
            'Rechercher : PBO, zone, lieu, abonné ou ligne...'
          )}
          aria-label={tr('بحث في الخريطة', 'Rechercher sur la carte')}
          className="w-full h-9 rounded-xl bg-navy-800/95 border border-navy-600/80 focus:border-cyan-400/70 focus:outline-none ps-9 pe-8 text-xs text-gray-100 placeholder:text-gray-500"
        />
        {query && (
          <button
            type="button"
            aria-label={tr('مسح البحث', 'Effacer')}
            onClick={() => {
              setQuery('');
              inputRef.current?.focus();
            }}
            className="absolute end-1.5 w-6 h-6 rounded-lg text-gray-400 hover:text-gray-100 hover:bg-navy-700 flex items-center justify-center"
          >
            <X size={13} />
          </button>
        )}
      </div>

      {showDropdown && (
        <div
          role="listbox"
          className="absolute inset-x-0 top-10 z-50 max-h-[60vh] overflow-y-auto rounded-2xl bg-navy-900 border border-navy-600/90 shadow-2xl divide-y divide-navy-700/70"
        >
          {results.totalCount === 0 ? (
            <div className="p-4 text-center space-y-1">
              <p className="text-xs font-bold text-gray-300">
                {tr('لا توجد نتائج مطابقة محلياً', 'Aucun résultat local')}
              </p>
              <p className="text-[10.5px] text-gray-500">
                {tr(
                  'للأرقام: اكتب آخر 4 أرقام فأكثر. البحث محلي بالكامل.',
                  'Téléphone : 4 chiffres min. Recherche 100 % locale.'
                )}
              </p>
            </div>
          ) : (
            <>
              {/* 1) PBO Boxes */}
              {results.pbos.length > 0 && (
                <div className="p-1.5 space-y-0.5">
                  <p className="px-2.5 pt-1 pb-0.5 text-[10px] font-extrabold text-cyan-300 flex items-center justify-between">
                    <span className="inline-flex items-center gap-1">
                      <Box size={11} />
                      <span>{tr('الصناديق (PBO)', 'Boîtiers PBO')}</span>
                    </span>
                    <span className="tabular-nums opacity-80">{results.pbos.length}</span>
                  </p>
                  {results.pbos.map((item) => (
                    <button
                      key={`pbo-${item.id}`}
                      type="button"
                      role="option"
                      aria-selected={false}
                      onClick={() => {
                        closeAfterPick();
                        onSelectPbo(item);
                      }}
                      className="w-full text-start px-2.5 py-2 rounded-xl hover:bg-navy-800 active:bg-navy-700 flex items-center justify-between gap-2 transition-colors"
                    >
                      <span dir="ltr" className="text-xs font-extrabold text-gray-100 truncate">
                        {item.area?.code || '—'} · {item.pbo.number}
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        {item.openFaultsCount > 0 && (
                          <span className="px-1.5 py-0.5 rounded border border-red-500/45 bg-red-500/15 text-red-300 text-[9.5px] font-bold">
                            {tr('له عطل مفتوح', 'Ouvert')} ({item.openFaultsCount})
                          </span>
                        )}
                        <span
                          className={`px-1.5 py-0.5 rounded border text-[9.5px] font-bold ${
                            item.hasLocation
                              ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                              : 'border-gray-500/40 bg-gray-500/15 text-gray-300'
                          }`}
                        >
                          {item.hasLocation
                            ? tr('له موقع', 'Localisé')
                            : tr('بلا موقع', 'Sans GPS')}
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              )}

              {/* 2) Areas */}
              {results.areas.length > 0 && (
                <div className="p-1.5 space-y-0.5">
                  <p className="px-2.5 pt-1 pb-0.5 text-[10px] font-extrabold text-purple-300 flex items-center justify-between">
                    <span className="inline-flex items-center gap-1">
                      <Network size={11} />
                      <span>{tr('الأحياء', 'Zones')}</span>
                    </span>
                    <span className="tabular-nums opacity-80">{results.areas.length}</span>
                  </p>
                  {results.areas.map((item) => (
                    <button
                      key={`area-${item.id}`}
                      type="button"
                      role="option"
                      aria-selected={false}
                      onClick={() => {
                        closeAfterPick();
                        onSelectArea(item);
                      }}
                      className="w-full text-start px-2.5 py-2 rounded-xl hover:bg-navy-800 active:bg-navy-700 flex items-center justify-between gap-2 transition-colors"
                    >
                      <span dir="ltr" className="text-xs font-extrabold text-gray-100 truncate">
                        {item.area.code}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0 text-[10px] text-gray-400 tabular-nums">
                        {item.openFaultsCount > 0 && (
                          <span className="text-red-300 font-bold">
                            {tr(`${item.openFaultsCount} مفتوح`, `${item.openFaultsCount} ouv.`)}
                          </span>
                        )}
                        <span>
                          {item.locatedPbos}/{item.totalPbos} {tr('صندوق', 'PBO')}
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              )}

              {/* 3) Customers (ALL faults: open/closed/old/new — each box in its own line) */}
              {results.customers.length > 0 && (
                <div className="p-1.5 space-y-0.5">
                  <p className="px-2.5 pt-1 pb-0.5 text-[10px] font-extrabold text-amber-300 flex items-center justify-between">
                    <span className="inline-flex items-center gap-1">
                      <User size={11} />
                      <span>{tr('الزبائن (كل الأعطال)', 'Abonnés (tous dérangements)')}</span>
                    </span>
                    <span className="tabular-nums opacity-80">{results.customers.length}</span>
                  </p>
                  {results.customers.map((item) => {
                    const boxLabel = item.pboNumber
                      ? `${item.areaCode || '—'} PBO ${item.pboNumber}`
                      : item.areaCode
                        ? `${item.areaCode} (${tr('بلا PBO', 'sans PBO')})`
                        : tr('بلا صندوق مرتبط', 'Sans PBO');
                    return (
                      <button
                        key={item.key}
                        type="button"
                        role="option"
                        aria-selected={false}
                        onClick={() => {
                          closeAfterPick();
                          onSelectCustomer(item);
                        }}
                        className="w-full text-start px-2.5 py-2 rounded-xl hover:bg-navy-800 active:bg-navy-700 space-y-1 transition-colors"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-xs font-extrabold text-gray-100 leading-snug min-w-0">
                            <span>{item.customerName}</span>
                            {item.displayPhone && (
                              <>
                                <span className="text-gray-500 mx-1">·</span>
                                <span dir="ltr" className="font-mono text-[11px] text-cyan-200 inline-flex items-center gap-0.5">
                                  <Phone size={10} className="inline" />
                                  {item.displayPhone}
                                </span>
                              </>
                            )}
                            <span className="text-gray-500 mx-1">←</span>
                            <span dir="ltr" className="text-[#39FF14]/95 font-bold">
                              {boxLabel}
                            </span>
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 flex-wrap text-[10px]">
                          {!item.isLegacyCustomerOnly ? (
                            <span
                              className={`px-1.5 py-0.5 rounded border font-bold ${
                                item.isOpen
                                  ? 'border-red-500/45 bg-red-500/15 text-red-300'
                                  : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                              }`}
                            >
                              {item.isOpen ? tr('مفتوح', 'Ouvert') : tr('مغلق', 'Fermé')}
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded border border-slate-500/35 bg-slate-500/10 text-gray-300 font-bold">
                              {tr('سجل زبون', 'Fiche client')}
                            </span>
                          )}
                          <span className="text-gray-400 tabular-nums">
                            {formatShortDateLocalized(item.latestDate, lang)}
                          </span>
                          {item.faultCount > 1 && (
                            <span className="text-gray-500 tabular-nums">
                              · {tr(`${item.faultCount} أعطال`, `${item.faultCount} dossiers`)}
                            </span>
                          )}
                          {!item.hasLocation && (
                            <span className="px-1.5 py-0.5 rounded border border-amber-400/40 bg-amber-500/10 text-amber-200 font-bold">
                              {tr('بلا موقع', 'Sans GPS')}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* 4) Offline Map Places & User Notes */}
              {results.places.length > 0 && (
                <div className="p-1.5 space-y-0.5">
                  <p className="px-2.5 pt-1 pb-0.5 text-[10px] font-extrabold text-emerald-300 flex items-center justify-between">
                    <span className="inline-flex items-center gap-1">
                      <MapPin size={11} />
                      <span>{tr('الأماكن وأماكني', 'Lieux & Mes repères')}</span>
                    </span>
                    <span className="tabular-nums opacity-80">{results.places.length}</span>
                  </p>
                  {results.places.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={false}
                      onClick={() => {
                        closeAfterPick();
                        onSelectPlace(item);
                      }}
                      className="w-full text-start px-2.5 py-2 rounded-xl hover:bg-navy-800 active:bg-navy-700 flex items-center justify-between gap-2 transition-colors"
                    >
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-gray-100 min-w-0 truncate">
                        {item.source === 'note' ? (
                          <StickyNote size={12} className="text-amber-300 shrink-0" />
                        ) : (
                          <Building2 size={12} className="text-emerald-300 shrink-0" />
                        )}
                        <span className="truncate">{item.name}</span>
                      </span>
                      <span className="px-1.5 py-0.5 rounded border border-navy-600/80 bg-navy-850 text-[9.5px] font-bold text-gray-300 shrink-0">
                        {lang === 'fr' ? item.categoryLabelFr : item.categoryLabelAr}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
