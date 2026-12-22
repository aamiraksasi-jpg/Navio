import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowRight,
  Crosshair,
  Download,
  RefreshCw,
  Trash2,
  Plus,
  Minus,
  Layers,
  List,
  MapPin,
  Move,
  Navigation,
  Pencil,
  Search,
  StickyNote,
  X,
  TriangleAlert,
  CheckCircle2,
  Box,
  Square,
} from 'lucide-react';
import { useData } from '../context/DataContext';
import { useLanguage } from '../context/LanguageContext';
import {
  AFLOU_DEFAULT_CENTER,
  createCustomRegion,
  deleteOfflineRegionData,
  downloadOfflineRegion,
  formatBytes,
  getRegionProgress,
  listOfflineRegions,
  loadAllOfflineFeatures,
  searchMunicipalityBbox,
  type MapBBox,
  type MapFeature,
  type MunicipalitySearchResult,
  type OfflineMapRegion,
} from '../lib/offlineMapDb';
import {
  deleteMapNote,
  formatDistance,
  getMapNoteKindLabel,
  haversineMeters,
  loadMapNotes,
  MAP_NOTES_EVENT,
  suggestNearestArea,
  upsertMapNote,
  type MapNote,
  type MapNoteKind,
} from '../lib/mapNotes';
import { buildGeoUri, formatCoords, hasPboLocation } from '../lib/pboLocation';
import { resolvePboThroughRules } from '../lib/areaPboRules';
import { clearPboLocation, deletePbo, savePbo, savePboLocation } from '../lib/repo';
import type { Pbo } from '../lib/types';
import {
  OfflineMapCanvas,
  type MapLayerVisibility,
  type MapViewportState,
  type UserGpsPosition,
} from '../components/OfflineMapCanvas';

const NOTE_KINDS: MapNoteKind[] = ['note', 'pole', 'chamber', 'cable', 'hazard'];

type ActiveDrawer = 'none' | 'regions' | 'nearest';
type AddRegionMode = 'search' | 'viewport' | 'manual';

interface MapPageProps {
  initialFocusPboId?: string | null;
  targetNonce?: number;
  onBack: () => void;
}

export function MapPage({ initialFocusPboId, targetNonce, onBack }: MapPageProps) {
  const { areas, pbos, mergeRules, refresh } = useData();
  const { lang, tr } = useLanguage();

  const [regions, setRegions] = useState<OfflineMapRegion[]>([]);
  const [features, setFeatures] = useState<MapFeature[]>([]);
  const [notes, setNotes] = useState<MapNote[]>(() => loadMapNotes());
  const [loadingMap, setLoadingMap] = useState(true);

  const [viewport, setViewport] = useState<MapViewportState>({
    lat: AFLOU_DEFAULT_CENTER[0],
    lng: AFLOU_DEFAULT_CENTER[1],
    zoom: 14.5,
  });
  const visibleBBoxRef = useRef<MapBBox>([34.09, 2.08, 34.13, 2.13]);

  const [layers, setLayers] = useState<MapLayerVisibility>({
    buildings: true,
    roads: true,
    labels: true,
    schools: true,
  });

  const [userPos, setUserPos] = useState<UserGpsPosition | null>(null);
  const [gpsBusy, setGpsBusy] = useState(false);

  const [drawer, setDrawer] = useState<ActiveDrawer>('none');
  const [toast, setToast] = useState<{ type: 'success' | 'warning' | 'error'; text: string } | null>(null);

  // Download state
  const [downloadingRegionId, setDownloadingRegionId] = useState<string | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<{ done: number; total: number; label: string } | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Add region form
  const [addRegionOpen, setAddRegionOpen] = useState(false);
  const [addRegionMode, setAddRegionMode] = useState<AddRegionMode>('search');
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<MunicipalitySearchResult[]>([]);
  const [customName, setCustomName] = useState('');
  const [manualBboxText, setManualBboxText] = useState('');

  // Selection & drag
  const [selectedPboId, setSelectedPboId] = useState<string | null>(null);
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [draggingPboId, setDraggingPboId] = useState<string | null>(null);
  const [dragPreviewCoords, setDragPreviewCoords] = useState<{ lat: number; lng: number } | null>(null);

  // Long-press / Drop menu
  const [dropCoords, setDropCoords] = useState<{ lat: number; lng: number } | null>(null);

  // PBO Add/Edit modal
  const [pboFormOpen, setPboFormOpen] = useState(false);
  const [pboFormEditing, setPboFormEditing] = useState<Pbo | null>(null);
  const [pboFormCoords, setPboFormCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [pboFormNumber, setPboFormNumber] = useState('');
  const [pboFormAreaId, setPboFormAreaId] = useState('');
  const [pboFormCapacity, setPboFormCapacity] = useState<8 | 16>(8);
  const [pboFormNote, setPboFormNote] = useState('');
  const [pboFormError, setPboFormError] = useState('');
  const [pboFormSaving, setPboFormSaving] = useState(false);
  const [pboDeleteConfirm, setPboDeleteConfirm] = useState<'none' | 'location' | 'box'>('none');

  // Note Add/Edit modal
  const [noteFormOpen, setNoteFormOpen] = useState(false);
  const [noteFormEditing, setNoteFormEditing] = useState<MapNote | null>(null);
  const [noteFormCoords, setNoteFormCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [noteFormName, setNoteFormName] = useState('');
  const [noteFormKind, setNoteFormKind] = useState<MapNoteKind>('note');
  const [noteFormText, setNoteFormText] = useState('');

  const areaById = useMemo(() => new Map(areas.map((a) => [a.id, a])), [areas]);
  const selectedPbo = useMemo(
    () => (selectedPboId ? pbos.find((p) => p.id === selectedPboId) ?? null : null),
    [pbos, selectedPboId]
  );
  const selectedNote = useMemo(
    () => (selectedNoteId ? notes.find((n) => n.id === selectedNoteId) ?? null : null),
    [notes, selectedNoteId]
  );

  const showToast = useCallback((type: 'success' | 'warning' | 'error', text: string) => {
    setToast({ type, text });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(t);
  }, [toast]);

  const reloadOfflineData = useCallback(async () => {
    try {
      const [regList, featList] = await Promise.all([
        listOfflineRegions(),
        loadAllOfflineFeatures(),
      ]);
      setRegions(regList);
      setFeatures(featList);
    } catch (err) {
      console.error('Failed to load offline map DB:', err);
      showToast('error', tr('تعذّر قراءة قاعدة الخرائط المحلية.', 'Erreur de lecture des cartes locales.'));
    } finally {
      setLoadingMap(false);
    }
  }, [showToast, tr]);

  useEffect(() => {
    void reloadOfflineData();
    const onNotesChange = () => setNotes(loadMapNotes());
    window.addEventListener(MAP_NOTES_EVENT, onNotesChange);
    window.addEventListener('storage', onNotesChange);
    return () => {
      window.removeEventListener(MAP_NOTES_EVENT, onNotesChange);
      window.removeEventListener('storage', onNotesChange);
      abortRef.current?.abort();
    };
  }, [reloadOfflineData]);

  // Focus on requested PBO when opened via "عرض على الخريطة"
  useEffect(() => {
    if (!initialFocusPboId) return;
    const target = pbos.find((p) => p.id === initialFocusPboId);
    if (target && hasPboLocation(target)) {
      setSelectedPboId(target.id);
      setSelectedNoteId(null);
      setViewport({
        lat: target.lat as number,
        lng: target.lng as number,
        zoom: 17.2,
      });
    }
  }, [initialFocusPboId, targetNonce, pbos]);

  const locatedPbos = useMemo(() => {
    const refLat = userPos?.lat ?? viewport.lat;
    const refLng = userPos?.lng ?? viewport.lng;
    return pbos
      .filter((p) => hasPboLocation(p))
      .map((p) => ({
        pbo: p,
        area: areaById.get(p.areaId),
        distance: haversineMeters(refLat, refLng, p.lat as number, p.lng as number),
      }))
      .sort((a, b) => a.distance - b.distance);
  }, [pbos, areaById, userPos, viewport.lat, viewport.lng]);

  const unlocatedCount = pbos.length - locatedPbos.length;

  const totalDownloadedBytes = useMemo(
    () => regions.reduce((sum, r) => sum + (r.byteSize || 0), 0),
    [regions]
  );

  const handleViewportChange = useCallback((next: MapViewportState, bbox: MapBBox) => {
    setViewport(next);
    visibleBBoxRef.current = bbox;
  }, []);

  const handleCenterOnMe = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      showToast('error', tr('خدمة GPS غير مدعومة على هذا الجهاز.', 'GPS non pris en charge.'));
      return;
    }
    setGpsBusy(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsBusy(false);
        const next: UserGpsPosition = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
        };
        setUserPos(next);
        setViewport((cur) => ({
          lat: next.lat,
          lng: next.lng,
          zoom: Math.max(cur.zoom, 16.5),
        }));
      },
      (err) => {
        setGpsBusy(false);
        showToast(
          'warning',
          err.code === err.PERMISSION_DENIED
            ? tr('تم رفض إذن الموقع.', 'Permission de localisation refusée.')
            : tr('تعذّر تحديد موقعك الآن.', 'Position GPS indisponible.')
        );
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 5000 }
    );
  };

  // ---------- Offline Region Actions ----------
  const handleDownloadRegion = async (region: OfflineMapRegion, forceRefresh = false) => {
    if (downloadingRegionId) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      showToast('warning', tr('لا يوجد اتصال بالإنترنت لتحميل المنطقة.', 'Connexion Internet requise.'));
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setDownloadingRegionId(region.id);
    const prog = getRegionProgress(region);
    setDownloadProgress({
      done: forceRefresh ? 0 : prog.done,
      total: prog.total,
      label: forceRefresh ? `1 / ${prog.total}` : `${prog.done + 1} / ${prog.total}`,
    });

    try {
      await downloadOfflineRegion(region, {
        forceRefresh,
        signal: controller.signal,
        onProgress: (p) => {
          setDownloadProgress({
            done: p.done,
            total: p.total,
            label: p.currentChunkLabel,
          });
          setRegions((cur) => cur.map((r) => (r.id === p.region.id ? p.region : r)));
        },
      });
      await reloadOfflineData();
      showToast('success', tr(`تم تحميل خريطة ${region.name} بنجاح.`, `Carte ${region.name} téléchargée.`));
    } catch (err) {
      await reloadOfflineData();
      if ((err as Error).name === 'AbortError') {
        showToast('warning', tr('تم إيقاف التحميل. الأجزاء المحملة محفوظة.', 'Téléchargement arrêté. Parties conservées.'));
      } else {
        showToast(
          'error',
          (err instanceof Error && err.message) ||
            tr('توقف التحميل بسبب خطأ من الخادم.', 'Échec du téléchargement.')
        );
      }
    } finally {
      abortRef.current = null;
      setDownloadingRegionId(null);
      setDownloadProgress(null);
    }
  };

  const handleDeleteRegion = async (region: OfflineMapRegion) => {
    if (downloadingRegionId === region.id) {
      abortRef.current?.abort();
    }
    await deleteOfflineRegionData(region, !region.isDefault);
    await reloadOfflineData();
    showToast(
      'success',
      region.isDefault
        ? tr(`تم مسح بيانات ${region.name}.`, `Données de ${region.name} supprimées.`)
        : tr(`تم حذف المنطقة ${region.name}.`, `Zone ${region.name} supprimée.`)
    );
  };

  const handleSearchMunicipality = async () => {
    if (!searchQuery.trim() || searching) return;
    setSearching(true);
    setSearchResults([]);
    try {
      const res = await searchMunicipalityBbox(searchQuery);
      setSearchResults(res);
      if (res.length === 0) {
        showToast('warning', tr('لم يُعثر على بلدية بهذا الاسم.', 'Aucune commune trouvée.'));
      }
    } catch (err) {
      showToast(
        'error',
        (err instanceof Error && err.message) ||
          tr('تعذّر البحث الآن. يمكنك التحديد اليدوي.', 'Recherche indisponible.')
      );
    } finally {
      setSearching(false);
    }
  };

  const handleAddSearchResultRegion = async (res: MunicipalitySearchResult) => {
    const reg = await createCustomRegion(res.name, res.bbox);
    await reloadOfflineData();
    setViewport({ lat: res.center[0], lng: res.center[1], zoom: 13.8 });
    setAddRegionOpen(false);
    setSearchResults([]);
    setSearchQuery('');
    showToast('success', tr(`أُضيفت منطقة "${reg.name}". اضغط تحميل لحفظها.`, `Zone "${reg.name}" ajoutée.`));
  };

  const handleAddViewportRegion = async () => {
    const name = customName.trim();
    if (!name) {
      showToast('warning', tr('اكتب اسم المنطقة أولاً.', 'Saisissez un nom de zone.'));
      return;
    }
    const bb = visibleBBoxRef.current;
    const reg = await createCustomRegion(name, bb);
    await reloadOfflineData();
    setCustomName('');
    setAddRegionOpen(false);
    showToast('success', tr(`أُضيفت منطقة "${reg.name}" من الشاشة الحالية.`, `Zone "${reg.name}" ajoutée.`));
  };

  const handleAddManualRegion = async () => {
    const name = customName.trim();
    if (!name) {
      showToast('warning', tr('اكتب اسم المنطقة أولاً.', 'Saisissez un nom de zone.'));
      return;
    }
    const nums = manualBboxText
      .split(/[,;\s]+/)
      .map(Number)
      .filter(Number.isFinite);
    if (nums.length !== 4) {
      showToast(
        'warning',
        tr(
          'أدخل 4 قيم بالترتيب: جنوب, غرب, شمال, شرق',
          'Saisissez 4 valeurs : sud, ouest, nord, est'
        )
      );
      return;
    }
    const [s, w, n, e] = nums;
    if (s < -90 || s > 90 || n < -90 || n > 90 || w < -180 || w > 180 || e < -180 || e > 180) {
      showToast('error', tr('الإحداثيات خارج النطاق الصحيح.', 'Coordonnées hors limites.'));
      return;
    }
    const reg = await createCustomRegion(name, [s, w, n, e]);
    await reloadOfflineData();
    setViewport({ lat: reg.center[0], lng: reg.center[1], zoom: 13.8 });
    setCustomName('');
    setManualBboxText('');
    setAddRegionOpen(false);
    showToast('success', tr(`أُضيفت منطقة "${reg.name}".`, `Zone "${reg.name}" ajoutée.`));
  };

  // ---------- Add/Edit PBO ----------
  const openAddPboAt = (lat: number, lng: number) => {
    const suggestion = suggestNearestArea(lat, lng, pbos, areas);
    setDropCoords(null);
    setPboFormEditing(null);
    setPboFormCoords({ lat, lng });
    setPboFormNumber('');
    setPboFormAreaId(suggestion?.area.id ?? areas[0]?.id ?? '');
    setPboFormCapacity(8);
    setPboFormNote('');
    setPboFormError('');
    setPboDeleteConfirm('none');
    setPboFormOpen(true);
  };

  const openEditPbo = (pbo: Pbo) => {
    setPboFormEditing(pbo);
    setPboFormCoords(hasPboLocation(pbo) ? { lat: pbo.lat as number, lng: pbo.lng as number } : null);
    setPboFormNumber(pbo.number);
    setPboFormAreaId(pbo.areaId);
    setPboFormCapacity(pbo.capacity === 16 ? 16 : 8);
    setPboFormNote(pbo.locationNote ?? '');
    setPboFormError('');
    setPboDeleteConfirm('none');
    setPboFormOpen(true);
  };

  const mergeMatchHint = useMemo(() => {
    if (pboFormEditing || !pboFormNumber.trim() || !pboFormAreaId) return null;
    const area = areaById.get(pboFormAreaId);
    const res = resolvePboThroughRules(
      pboFormNumber.trim(),
      [{ areaId: pboFormAreaId, areaCode: area?.code }],
      pbos,
      mergeRules
    );
    if (res.appliedRule && res.pbo) {
      return { rule: res.appliedRule, targetPbo: res.pbo };
    }
    return null;
  }, [pboFormEditing, pboFormNumber, pboFormAreaId, areaById, pbos, mergeRules]);

  const handleSavePboForm = async () => {
    if (!pboFormNumber.trim()) {
      setPboFormError(tr('رقم PBO مطلوب.', 'Numéro PBO requis.'));
      return;
    }
    if (!pboFormAreaId) {
      setPboFormError(tr('اختر الحي أولاً.', 'Choisissez une zone d’abord.'));
      return;
    }
    if (!pboFormCoords) {
      setPboFormError(tr('الإحداثيات مفقودة.', 'Coordonnées manquantes.'));
      return;
    }
    setPboFormSaving(true);
    setPboFormError('');
    try {
      let saved: Pbo;
      if (!pboFormEditing && mergeMatchHint?.targetPbo) {
        // Respect existing merge rules: update the merged target box's location instead of duplicating.
        saved = await savePboLocation(mergeMatchHint.targetPbo.id, {
          lat: pboFormCoords.lat,
          lng: pboFormCoords.lng,
          locationNote: pboFormNote,
        });
        showToast(
          'success',
          tr(
            `حسب قاعدة الدمج، تم تحديث موقع PBO ${saved.number}.`,
            `Selon la règle de fusion, PBO ${saved.number} a été mis à jour.`
          )
        );
      } else {
        saved = await savePbo(
          pboFormAreaId,
          pboFormNumber.trim(),
          pboFormCapacity,
          pboFormEditing?.id
        );
        saved = await savePboLocation(saved.id, {
          lat: pboFormCoords.lat,
          lng: pboFormCoords.lng,
          locationNote: pboFormNote,
          ...(pboFormEditing?.locationAccuracy !== undefined
            ? { locationAccuracy: pboFormEditing.locationAccuracy }
            : {}),
        });
        showToast(
          'success',
          pboFormEditing
            ? tr(`تم تحديث PBO ${saved.number}.`, `PBO ${saved.number} mis à jour.`)
            : tr(`تمت إضافة PBO ${saved.number} على الخريطة.`, `PBO ${saved.number} ajouté.`)
        );
      }
      await refresh();
      setSelectedPboId(saved.id);
      setPboFormOpen(false);
    } catch (e) {
      if ((e as Error).message === 'duplicate') {
        setPboFormError(
          tr('يوجد صندوق PBO بهذا الرقم في نفس الحي مسبقاً.', 'Ce numéro PBO existe déjà dans cette zone.')
        );
      } else {
        setPboFormError(tr('تعذّر الحفظ.', 'Impossible d’enregistrer.'));
      }
    } finally {
      setPboFormSaving(false);
    }
  };

  const handleDeletePboFromForm = async (mode: 'location' | 'box') => {
    if (!pboFormEditing) return;
    setPboFormSaving(true);
    try {
      if (mode === 'location') {
        await clearPboLocation(pboFormEditing.id);
        showToast('success', tr('تم مسح موقع الصندوق (العلبة محفوظة).', 'Position supprimée.'));
      } else {
        await deletePbo(pboFormEditing.id);
        showToast('success', tr('تم حذف صندوق PBO.', 'Boîte PBO supprimée.'));
      }
      await refresh();
      setSelectedPboId(null);
      setPboFormOpen(false);
      setPboDeleteConfirm('none');
    } finally {
      setPboFormSaving(false);
    }
  };

  const handleStartDragPbo = (pbo: Pbo) => {
    if (!hasPboLocation(pbo)) return;
    setDraggingPboId(pbo.id);
    setDragPreviewCoords({ lat: pbo.lat as number, lng: pbo.lng as number });
    setSelectedPboId(pbo.id);
  };

  const handleCommitDragPbo = async () => {
    if (!draggingPboId || !dragPreviewCoords) return;
    const pbo = pbos.find((p) => p.id === draggingPboId);
    if (!pbo) {
      setDraggingPboId(null);
      setDragPreviewCoords(null);
      return;
    }
    try {
      await savePboLocation(pbo.id, {
        lat: dragPreviewCoords.lat,
        lng: dragPreviewCoords.lng,
      });
      await refresh();
      showToast('success', tr(`تم تحديث موقع PBO ${pbo.number}.`, `Position PBO ${pbo.number} mise à jour.`));
    } catch {
      showToast('error', tr('تعذّر حفظ الموقع الجديد.', 'Erreur de sauvegarde.'));
    } finally {
      setDraggingPboId(null);
      setDragPreviewCoords(null);
    }
  };

  // ---------- Add/Edit General Map Note ----------
  const openAddNoteAt = (lat: number, lng: number) => {
    setDropCoords(null);
    setNoteFormEditing(null);
    setNoteFormCoords({ lat, lng });
    setNoteFormName('');
    setNoteFormKind('note');
    setNoteFormText('');
    setNoteFormOpen(true);
  };

  const openEditNote = (note: MapNote) => {
    setNoteFormEditing(note);
    setNoteFormCoords({ lat: note.lat, lng: note.lng });
    setNoteFormName(note.name);
    setNoteFormKind(note.kind);
    setNoteFormText(note.note);
    setNoteFormOpen(true);
  };

  const handleSaveNoteForm = () => {
    if (!noteFormCoords) return;
    if (!noteFormName.trim() && !noteFormText.trim()) {
      showToast('warning', tr('اكتب اسماً أو ملاحظة للنقطة.', 'Saisissez un nom ou une note.'));
      return;
    }
    const saved = upsertMapNote({
      id: noteFormEditing?.id,
      lat: noteFormCoords.lat,
      lng: noteFormCoords.lng,
      name: noteFormName.trim() || getMapNoteKindLabel(noteFormKind, lang),
      kind: noteFormKind,
      note: noteFormText.trim(),
    });
    setNotes(loadMapNotes());
    setSelectedNoteId(saved.id);
    setNoteFormOpen(false);
    showToast('success', tr('تم حفظ النقطة على الخريطة.', 'Point enregistré.'));
  };

  const handleDeleteNote = (id: string) => {
    deleteMapNote(id);
    setNotes(loadMapNotes());
    setSelectedNoteId(null);
    setNoteFormOpen(false);
    showToast('success', tr('تم حذف النقطة.', 'Point supprimé.'));
  };

  const nearestSuggestion = useMemo(() => {
    if (!pboFormCoords || pboFormEditing) return null;
    return suggestNearestArea(pboFormCoords.lat, pboFormCoords.lng, pbos, areas);
  }, [pboFormCoords, pboFormEditing, pbos, areas]);

  return (
    <div className="fixed inset-0 z-50 bg-navy-950 flex flex-col">
      {/* Top Bar */}
      <div className="shrink-0 bg-navy-900/95 border-b border-navy-700/70 px-3 pt-[max(0.65rem,env(safe-area-inset-top))] pb-2">
        <div className="flex items-center justify-between gap-2 mb-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onBack}
              aria-label={tr('رجوع', 'Retour')}
              className="w-9 h-9 rounded-xl bg-navy-800 border border-navy-600/70 text-gray-200 flex items-center justify-center shrink-0"
            >
              <ArrowRight size={18} className="ltr:rotate-180" />
            </button>
            <div className="min-w-0">
              <p className="text-sm font-extrabold text-gray-100 truncate leading-tight">
                {tr('خريطة الصناديق (دون إنترنت)', 'Carte hors ligne')}
              </p>
              <p className="text-[10px] text-gray-400 truncate">
                {loadingMap
                  ? tr('جارٍ التحميل...', 'Chargement...')
                  : tr(
                      `${locatedPbos.length} صندوق • ${formatBytes(totalDownloadedBytes)} محمّل`,
                      `${locatedPbos.length} PBO · ${formatBytes(totalDownloadedBytes)}`
                    )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setDrawer((d) => (d === 'nearest' ? 'none' : 'nearest'))}
              className={`h-9 px-2.5 rounded-xl border text-[11px] font-bold inline-flex items-center gap-1 transition-colors ${
                drawer === 'nearest'
                  ? 'bg-cyan-500/20 border-cyan-400/60 text-cyan-300'
                  : 'bg-navy-800 border-navy-600/70 text-gray-200'
              }`}
            >
              <List size={14} />
              <span>{tr('الأقرب', 'Proches')}</span>
            </button>
            <button
              type="button"
              onClick={() => setDrawer((d) => (d === 'regions' ? 'none' : 'regions'))}
              className={`h-9 px-2.5 rounded-xl border text-[11px] font-bold inline-flex items-center gap-1 transition-colors ${
                drawer === 'regions'
                  ? 'bg-cyan-500/20 border-cyan-400/60 text-cyan-300'
                  : 'bg-navy-800 border-navy-600/70 text-gray-200'
              }`}
            >
              <Layers size={14} />
              <span>{tr('المناطق', 'Zones')}</span>
            </button>
          </div>
        </div>

        {/* Layer toggles */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          {(
            [
              { key: 'buildings', label: tr('المباني', 'Bâtiments') },
              { key: 'roads', label: tr('الطرق', 'Routes') },
              { key: 'labels', label: tr('الأسماء', 'Noms') },
              { key: 'schools', label: tr('المدارس', 'Écoles') },
            ] as Array<{ key: keyof MapLayerVisibility; label: string }>
          ).map((item) => {
            const on = layers[item.key];
            return (
              <button
                key={item.key}
                type="button"
                aria-pressed={on}
                onClick={() => setLayers((cur) => ({ ...cur, [item.key]: !cur[item.key] }))}
                className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold shrink-0 transition-colors ${
                  on
                    ? 'bg-cyan-500/20 border-cyan-400/60 text-cyan-200'
                    : 'bg-navy-800/70 border-navy-700 text-gray-400'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Map Area */}
      <div className="relative flex-1 min-h-0">
        <OfflineMapCanvas
          features={features}
          pbos={pbos}
          areas={areas}
          notes={notes}
          layers={layers}
          viewport={viewport}
          onViewportChange={handleViewportChange}
          userPosition={userPos}
          selectedPboId={selectedPboId}
          selectedNoteId={selectedNoteId}
          draggingPboId={draggingPboId}
          dragPreviewCoords={dragPreviewCoords}
          onDragPreviewChange={setDragPreviewCoords}
          onSelectPbo={(pbo) => {
            setSelectedNoteId(null);
            setSelectedPboId(pbo.id);
          }}
          onSelectNote={(note) => {
            setSelectedPboId(null);
            setSelectedNoteId(note.id);
          }}
          onLongPress={(lat, lng) => {
            setSelectedPboId(null);
            setSelectedNoteId(null);
            setDropCoords({ lat, lng });
          }}
          onEmptyTap={() => {
            setSelectedPboId(null);
            setSelectedNoteId(null);
          }}
        />

        {/* Toast feedback */}
        {toast && (
          <div
            role="status"
            className={`absolute top-3 inset-x-3 z-20 rounded-xl border px-3 py-2 text-xs font-semibold flex items-center gap-2 shadow-lg ${
              toast.type === 'success'
                ? 'bg-emerald-950/95 border-emerald-500/50 text-emerald-200'
                : toast.type === 'warning'
                  ? 'bg-amber-950/95 border-amber-500/50 text-amber-200'
                  : 'bg-red-950/95 border-red-500/50 text-red-200'
            }`}
          >
            {toast.type === 'success' ? (
              <CheckCircle2 size={15} className="shrink-0" />
            ) : (
              <TriangleAlert size={15} className="shrink-0" />
            )}
            <span className="truncate">{toast.text}</span>
          </div>
        )}

        {/* Hint when no region downloaded yet */}
        {!loadingMap && features.length === 0 && drawer === 'none' && (
          <button
            type="button"
            onClick={() => setDrawer('regions')}
            className="absolute top-3 left-1/2 -translate-x-1/2 z-10 rounded-xl bg-navy-900/90 border border-cyan-400/50 px-3.5 py-2 text-[11px] font-bold text-cyan-200 shadow-lg inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download size={14} />
            <span>{tr('اضغط لتحميل خريطة مدينة أفلو للعمل دون إنترنت', 'Télécharger la carte d’Aflou')}</span>
          </button>
        )}

        {/* Drag mode bar */}
        {draggingPboId && (
          <div className="absolute top-3 inset-x-3 z-20 rounded-2xl bg-navy-900/95 border border-[#39FF14]/60 p-3 shadow-xl flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-extrabold text-[#39FF14]">
                {tr('اسحب الصندوق إلى الموقع الجديد', 'Glissez la boîte vers la nouvelle position')}
              </p>
              {dragPreviewCoords && (
                <p dir="ltr" className="text-[10px] text-gray-300 font-mono">
                  {formatCoords(dragPreviewCoords.lat, dragPreviewCoords.lng)}
                </p>
              )}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => void handleCommitDragPbo()}
                className="px-3 py-1.5 rounded-xl bg-[#39FF14]/20 border border-[#39FF14]/60 text-[#39FF14] text-xs font-bold"
              >
                {tr('حفظ', 'OK')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setDraggingPboId(null);
                  setDragPreviewCoords(null);
                }}
                className="px-2.5 py-1.5 rounded-xl bg-navy-800 border border-navy-600 text-gray-300 text-xs font-bold"
              >
                {tr('إلغاء', 'Annuler')}
              </button>
            </div>
          </div>
        )}

        {/* Floating Zoom + GPS + "هنا" buttons */}
        <div className="absolute bottom-9 end-3 z-10 flex flex-col gap-2">
          <button
            type="button"
            onClick={() => setViewport((v) => ({ ...v, zoom: Math.min(19.5, v.zoom + 1) }))}
            aria-label={tr('تكبير', 'Zoom +')}
            className="w-10 h-10 rounded-xl bg-navy-900/90 border border-navy-600/80 text-gray-100 flex items-center justify-center shadow-lg"
          >
            <Plus size={18} />
          </button>
          <button
            type="button"
            onClick={() => setViewport((v) => ({ ...v, zoom: Math.max(11.5, v.zoom - 1) }))}
            aria-label={tr('تصغير', 'Zoom -')}
            className="w-10 h-10 rounded-xl bg-navy-900/90 border border-navy-600/80 text-gray-100 flex items-center justify-center shadow-lg"
          >
            <Minus size={18} />
          </button>
          <button
            type="button"
            onClick={handleCenterOnMe}
            disabled={gpsBusy}
            aria-label={tr('مركز على موقعي', 'Centrer sur ma position')}
            title={tr('مركز على موقعي', 'Centrer sur ma position')}
            className="w-10 h-10 rounded-xl bg-navy-900/90 border border-blue-500/60 text-blue-400 flex items-center justify-center shadow-lg disabled:opacity-50"
          >
            <Crosshair size={18} />
          </button>
          <button
            type="button"
            onClick={() => setDropCoords({ lat: userPos?.lat ?? viewport.lat, lng: userPos?.lng ?? viewport.lng })}
            aria-label={tr('إضافة هنا', 'Ajouter ici')}
            className="h-10 px-3 rounded-xl bg-cyan-500 border border-cyan-300/70 text-navy-950 font-extrabold text-xs inline-flex items-center justify-center gap-1 shadow-lg"
          >
            <MapPin size={15} />
            <span>{tr('هنا', 'Ici')}</span>
          </button>
        </div>

        {/* Selected PBO floating card */}
        {selectedPbo && !draggingPboId && drawer === 'none' && (
          <div className="absolute bottom-9 start-3 end-16 z-20 rounded-2xl bg-navy-900/95 border border-[#39FF14]/45 p-3 shadow-2xl">
            <div className="flex items-start justify-between gap-2 mb-2">
              <div className="min-w-0">
                <p className="text-sm font-extrabold text-[#39FF14] truncate">
                  PBO {selectedPbo.number}
                </p>
                <p className="text-[11px] text-gray-300 truncate">
                  {areaById.get(selectedPbo.areaId)?.code || '—'} · {selectedPbo.capacity} {tr('منفذ', 'ports')}
                </p>
                {selectedPbo.locationNote && (
                  <p className="text-[11px] text-amber-200/90 mt-0.5 line-clamp-2">
                    {selectedPbo.locationNote}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedPboId(null)}
                className="w-7 h-7 rounded-lg bg-navy-800 text-gray-400 flex items-center justify-center shrink-0"
              >
                <X size={14} />
              </button>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => openEditPbo(selectedPbo)}
                className="flex-1 h-8 rounded-lg bg-navy-800 border border-navy-600 text-gray-100 text-[11px] font-bold inline-flex items-center justify-center gap-1"
              >
                <Pencil size={12} />
                <span>{tr('تعديل', 'Modifier')}</span>
              </button>
              <button
                type="button"
                onClick={() => handleStartDragPbo(selectedPbo)}
                className="flex-1 h-8 rounded-lg bg-cyan-500/15 border border-cyan-400/45 text-cyan-200 text-[11px] font-bold inline-flex items-center justify-center gap-1"
              >
                <Move size={12} />
                <span>{tr('سحب', 'Déplacer')}</span>
              </button>
              {hasPboLocation(selectedPbo) && (
                <a
                  href={buildGeoUri(
                    selectedPbo.lat as number,
                    selectedPbo.lng as number,
                    `PBO ${selectedPbo.number}`
                  )}
                  className="h-8 px-2.5 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-[11px] font-bold inline-flex items-center justify-center gap-1"
                >
                  <Navigation size={12} />
                </a>
              )}
            </div>
          </div>
        )}

        {/* Selected General Note floating card */}
        {selectedNote && drawer === 'none' && (
          <div className="absolute bottom-9 start-3 end-16 z-20 rounded-2xl bg-navy-900/95 border border-amber-400/45 p-3 shadow-2xl">
            <div className="flex items-start justify-between gap-2 mb-2">
              <div className="min-w-0">
                <p className="text-xs font-extrabold text-amber-300 truncate">
                  {selectedNote.name}
                </p>
                <p className="text-[10px] text-gray-400">
                  {getMapNoteKindLabel(selectedNote.kind, lang)}
                </p>
                {selectedNote.note && (
                  <p className="text-[11px] text-gray-200 mt-1 leading-snug">{selectedNote.note}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedNoteId(null)}
                className="w-7 h-7 rounded-lg bg-navy-800 text-gray-400 flex items-center justify-center shrink-0"
              >
                <X size={14} />
              </button>
            </div>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => openEditNote(selectedNote)}
                className="flex-1 h-8 rounded-lg bg-navy-800 border border-navy-600 text-gray-100 text-[11px] font-bold inline-flex items-center justify-center gap-1"
              >
                <Pencil size={12} />
                <span>{tr('تعديل', 'Modifier')}</span>
              </button>
              <a
                href={buildGeoUri(selectedNote.lat, selectedNote.lng, selectedNote.name)}
                className="h-8 px-2.5 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-[11px] font-bold inline-flex items-center justify-center"
              >
                <Navigation size={12} />
              </a>
            </div>
          </div>
        )}

        {/* Drawer: Regions Manager */}
        {drawer === 'regions' && (
          <div className="absolute inset-x-0 bottom-0 z-30 max-h-[68vh] rounded-t-3xl bg-navy-900 border-t border-navy-600/80 shadow-2xl flex flex-col">
            <div className="flex items-center justify-between px-4 py-3 border-b border-navy-700/70">
              <p className="text-sm font-extrabold text-gray-100">
                {tr('المناطق المحمّلة (دون إنترنت)', 'Zones hors ligne')}
              </p>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setAddRegionOpen((v) => !v)}
                  className="h-8 px-2.5 rounded-xl bg-cyan-500/20 border border-cyan-400/50 text-cyan-200 text-[11px] font-bold inline-flex items-center gap-1"
                >
                  <Plus size={13} />
                  <span>{tr('إضافة منطقة', 'Ajouter')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDrawer('none')}
                  className="w-8 h-8 rounded-xl bg-navy-800 text-gray-400 flex items-center justify-center"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            <div className="overflow-y-auto p-3 space-y-2.5 pb-[max(1rem,env(safe-area-inset-bottom))]">
              {addRegionOpen && (
                <div className="rounded-2xl bg-navy-850 border border-cyan-500/35 p-3 space-y-2.5">
                  <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                    {(
                      [
                        { id: 'search', label: tr('بحث بالاسم', 'Recherche') },
                        { id: 'viewport', label: tr('الظاهر الآن', 'Vue actuelle') },
                        { id: 'manual', label: tr('إحداثيات', 'Manuel') },
                      ] as Array<{ id: AddRegionMode; label: string }>
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setAddRegionMode(m.id)}
                        className={`py-1.5 rounded-lg border font-bold ${
                          addRegionMode === m.id
                            ? 'bg-cyan-500/20 border-cyan-400/60 text-cyan-200'
                            : 'bg-navy-900 border-navy-700 text-gray-400'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>

                  {addRegionMode === 'search' && (
                    <div className="space-y-2">
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void handleSearchMunicipality();
                          }}
                          placeholder={tr('اسم البلدية (مثال: الأغواط)', 'Nom de commune')}
                          className="flex-1 rounded-xl bg-navy-900 border border-navy-600 px-3 py-2 text-xs text-gray-100"
                        />
                        <button
                          type="button"
                          onClick={() => void handleSearchMunicipality()}
                          disabled={searching}
                          className="px-3 rounded-xl bg-cyan-500/20 border border-cyan-400/50 text-cyan-200 text-xs font-bold inline-flex items-center gap-1"
                        >
                          <Search size={13} />
                          <span>{searching ? '...' : tr('بحث', 'OK')}</span>
                        </button>
                      </div>
                      {searchResults.length > 0 && (
                        <div className="space-y-1.5">
                          {searchResults.map((res, idx) => (
                            <button
                              key={`${res.name}-${idx}`}
                              type="button"
                              onClick={() => void handleAddSearchResultRegion(res)}
                              className="w-full text-start rounded-xl bg-navy-900 border border-navy-700 hover:border-cyan-400/50 px-3 py-2 text-xs text-gray-200"
                            >
                              <p className="font-bold">{res.name}</p>
                              <p className="text-[10px] text-gray-400 truncate">{res.displayName}</p>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {addRegionMode === 'viewport' && (
                    <div className="space-y-2">
                      <input
                        type="text"
                        value={customName}
                        onChange={(e) => setCustomName(e.target.value)}
                        placeholder={tr('اسم المنطقة', 'Nom de la zone')}
                        className="w-full rounded-xl bg-navy-900 border border-navy-600 px-3 py-2 text-xs text-gray-100"
                      />
                      <button
                        type="button"
                        onClick={() => void handleAddViewportRegion()}
                        className="w-full py-2 rounded-xl bg-cyan-500/20 border border-cyan-400/50 text-cyan-200 text-xs font-bold"
                      >
                        {tr('حفظ المنطقة الظاهرة على الشاشة', 'Enregistrer la zone affichée')}
                      </button>
                    </div>
                  )}

                  {addRegionMode === 'manual' && (
                    <div className="space-y-2">
                      <input
                        type="text"
                        value={customName}
                        onChange={(e) => setCustomName(e.target.value)}
                        placeholder={tr('اسم المنطقة', 'Nom de la zone')}
                        className="w-full rounded-xl bg-navy-900 border border-navy-600 px-3 py-2 text-xs text-gray-100"
                      />
                      <input
                        type="text"
                        dir="ltr"
                        value={manualBboxText}
                        onChange={(e) => setManualBboxText(e.target.value)}
                        placeholder="34.085, 2.075, 34.140, 2.138"
                        className="w-full rounded-xl bg-navy-900 border border-navy-600 px-3 py-2 text-xs text-gray-100 font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => void handleAddManualRegion()}
                        className="w-full py-2 rounded-xl bg-cyan-500/20 border border-cyan-400/50 text-cyan-200 text-xs font-bold"
                      >
                        {tr('إضافة بالإحداثيات', 'Ajouter')}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {regions.map((region) => {
                const prog = getRegionProgress(region);
                const isDownloading = downloadingRegionId === region.id;
                const pct = isDownloading && downloadProgress
                  ? Math.round((downloadProgress.done / Math.max(1, downloadProgress.total)) * 100)
                  : Math.round((prog.done / Math.max(1, prog.total)) * 100);
                const complete = prog.done === prog.total && prog.total > 0;
                const partial = prog.done > 0 && !complete;

                return (
                  <div
                    key={region.id}
                    className="rounded-2xl bg-navy-850 border border-navy-700/80 p-3 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setViewport({ lat: region.center[0], lng: region.center[1], zoom: 14.3 });
                          setDrawer('none');
                        }}
                        className="text-start min-w-0 flex-1"
                      >
                        <p className="text-sm font-bold text-gray-100 truncate">{region.name}</p>
                        <p className="text-[11px] text-gray-400 mt-0.5 tabular-nums">
                          {formatBytes(region.byteSize)} · {prog.done}/{prog.total} {tr('جزء', 'parts')}
                          {region.roadsCount > 0 && ` · ${region.roadsCount} ${tr('طريق', 'routes')}`}
                          {region.buildingsCount > 0 && ` · ${region.buildingsCount} ${tr('مبنى', 'bât.')}`}
                          {region.schoolsCount > 0 && ` · ${region.schoolsCount} ${tr('مدرسة', 'écoles')}`}
                          {region.amenitiesCount > 0 && ` · ${region.amenitiesCount} ${tr('مرفق', 'lieux')}`}
                        </p>
                      </button>
                    </div>

                    {(isDownloading || partial) && (
                      <div className="space-y-1">
                        <div className="h-2 rounded-full bg-navy-900 overflow-hidden">
                          <div
                            className={`h-full transition-all ${
                              prog.failed > 0 && !isDownloading ? 'bg-amber-400' : 'bg-cyan-400'
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        {isDownloading && downloadProgress && (
                          <p className="text-[10px] text-cyan-300 tabular-nums">
                            {tr(`جارٍ تحميل الجزء ${downloadProgress.label}...`, `Partie ${downloadProgress.label}...`)}
                          </p>
                        )}
                      </div>
                    )}

                    {region.lastError && !isDownloading && (
                      <p className="text-[11px] text-red-300 bg-red-500/10 border border-red-500/30 rounded-lg px-2.5 py-1.5 leading-snug">
                        {region.lastError}
                      </p>
                    )}

                    <div className="flex flex-wrap gap-1.5">
                      {isDownloading ? (
                        <button
                          type="button"
                          onClick={() => abortRef.current?.abort()}
                          className="flex-1 h-8 rounded-xl bg-amber-500/15 border border-amber-400/50 text-amber-200 text-xs font-bold inline-flex items-center justify-center gap-1.5"
                        >
                          <Square size={12} />
                          <span>{tr('إيقاف', 'Arrêter')}</span>
                        </button>
                      ) : !complete ? (
                        <button
                          type="button"
                          onClick={() => void handleDownloadRegion(region, false)}
                          disabled={Boolean(downloadingRegionId)}
                          className="flex-1 h-8 rounded-xl bg-cyan-500/20 border border-cyan-400/50 text-cyan-200 text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                        >
                          <Download size={13} />
                          <span>
                            {prog.failed > 0
                              ? tr('إعادة المحاولة', 'Réessayer')
                              : partial
                                ? tr('متابعة التحميل', 'Reprendre')
                                : tr('تحميل المنطقة', 'Télécharger')}
                          </span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleDownloadRegion(region, true)}
                          disabled={Boolean(downloadingRegionId)}
                          className="flex-1 h-8 rounded-xl bg-emerald-500/15 border border-emerald-400/45 text-emerald-200 text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                        >
                          <RefreshCw size={13} />
                          <span>{tr('تحديث', 'Mettre à jour')}</span>
                        </button>
                      )}

                      {(region.byteSize > 0 || !region.isDefault) && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteRegion(region)}
                          className="h-8 px-3 rounded-xl bg-red-500/10 border border-red-500/35 text-red-300 text-xs font-bold inline-flex items-center justify-center gap-1"
                        >
                          <Trash2 size={13} />
                          <span>{tr('حذف', 'Supprimer')}</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Drawer: Nearest PBOs List */}
        {drawer === 'nearest' && (
          <div className="absolute inset-x-0 bottom-0 z-30 max-h-[62vh] rounded-t-3xl bg-navy-900 border-t border-navy-600/80 shadow-2xl flex flex-col">
            <div className="flex items-center justify-between px-4 py-3 border-b border-navy-700/70">
              <div>
                <p className="text-sm font-extrabold text-gray-100">
                  {tr('الصناديق الأقرب إليّ', 'PBO les plus proches')}
                </p>
                <p className="text-[10px] text-gray-400">
                  {userPos
                    ? tr('مرتبة حسب موقع GPS الحالي', 'Triés selon votre GPS')
                    : tr('مرتبة حسب مركز الخريطة (اضغط GPS لدقة أعلى)', 'Triés selon le centre')}
                  {unlocatedCount > 0 && ` · ${unlocatedCount} ${tr('بلا موقع', 'sans GPS')}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDrawer('none')}
                className="w-8 h-8 rounded-xl bg-navy-800 text-gray-400 flex items-center justify-center"
              >
                <X size={16} />
              </button>
            </div>
            <div className="overflow-y-auto p-3 space-y-2 pb-[max(1rem,env(safe-area-inset-bottom))]">
              {locatedPbos.length === 0 ? (
                <div className="text-center py-6 text-xs text-gray-400 leading-relaxed">
                  {tr(
                    'لا توجد صناديق PBO بموقع مسجّل بعد. اضغط مطولاً على الخريطة أو زر «هنا» لإضافة صندوق.',
                    'Aucune boîte PBO localisée. Appui long sur la carte pour en ajouter.'
                  )}
                </div>
              ) : (
                locatedPbos.map(({ pbo, area, distance }) => (
                  <button
                    key={pbo.id}
                    type="button"
                    onClick={() => {
                      setSelectedNoteId(null);
                      setSelectedPboId(pbo.id);
                      setViewport({ lat: pbo.lat as number, lng: pbo.lng as number, zoom: 17.5 });
                      setDrawer('none');
                    }}
                    className="w-full rounded-2xl bg-navy-850 border border-navy-700/80 hover:border-[#39FF14]/45 px-3 py-2.5 flex items-center justify-between gap-2 text-start"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-extrabold text-[#39FF14] truncate">
                        PBO {pbo.number}
                      </p>
                      <p className="text-[11px] text-gray-400 truncate">
                        {area?.code || '—'}
                        {pbo.locationNote ? ` · ${pbo.locationNote}` : ''}
                      </p>
                    </div>
                    <span className="text-xs font-bold text-cyan-300 tabular-nums shrink-0">
                      {formatDistance(distance, lang)}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        )}
      </div>

      {/* Drop Choice Modal (Long press or "هنا") */}
      {dropCoords &&
        createPortal(
          <div className="fixed inset-0 z-[90] flex items-center justify-center p-5" role="dialog" aria-modal="true">
            <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => setDropCoords(null)} />
            <div className="relative z-10 w-full max-w-xs rounded-3xl bg-navy-850 border border-navy-600/80 p-4 shadow-2xl space-y-2.5">
              <div className="flex items-center justify-between gap-2 mb-1">
                <div>
                  <p className="text-sm font-extrabold text-gray-100">{tr('إضافة في هذه النقطة', 'Ajouter à ce point')}</p>
                  <p dir="ltr" className="text-[10px] font-mono text-gray-400">
                    {formatCoords(dropCoords.lat, dropCoords.lng)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDropCoords(null)}
                  className="w-7 h-7 rounded-lg bg-navy-700 text-gray-400 flex items-center justify-center"
                >
                  <X size={14} />
                </button>
              </div>
              <button
                type="button"
                onClick={() => openAddPboAt(dropCoords.lat, dropCoords.lng)}
                className="w-full min-h-[44px] rounded-xl bg-[#39FF14]/15 border border-[#39FF14]/45 text-[#39FF14] text-xs font-extrabold inline-flex items-center justify-center gap-2"
              >
                <Box size={16} />
                <span>{tr('إضافة صندوق PBO هنا', 'Ajouter une boîte PBO ici')}</span>
              </button>
              <button
                type="button"
                onClick={() => openAddNoteAt(dropCoords.lat, dropCoords.lng)}
                className="w-full min-h-[44px] rounded-xl bg-amber-500/15 border border-amber-400/45 text-amber-200 text-xs font-extrabold inline-flex items-center justify-center gap-2"
              >
                <StickyNote size={16} />
                <span>{tr('إضافة نقطة / ملاحظة عامة هنا', 'Ajouter une note ici')}</span>
              </button>
            </div>
          </div>,
          document.body
        )}

      {/* Add / Edit PBO Modal */}
      {pboFormOpen &&
        createPortal(
          <div className="fixed inset-0 z-[95] flex items-center justify-center p-4" role="dialog" aria-modal="true">
            <div className="absolute inset-0 bg-black/75 backdrop-blur-sm" onClick={() => setPboFormOpen(false)} />
            <div className="relative z-10 w-full max-w-sm rounded-3xl bg-navy-850 border border-navy-600/80 p-5 shadow-2xl space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-extrabold text-gray-100">
                  {pboFormEditing
                    ? tr(`تعديل PBO ${pboFormEditing.number}`, `Modifier PBO ${pboFormEditing.number}`)
                    : tr('إضافة صندوق PBO', 'Nouvelle boîte PBO')}
                </p>
                <button
                  type="button"
                  onClick={() => setPboFormOpen(false)}
                  className="w-8 h-8 rounded-xl bg-navy-700 text-gray-400 flex items-center justify-center"
                >
                  <X size={16} />
                </button>
              </div>

              {pboFormCoords && (
                <p dir="ltr" className="text-[10px] font-mono text-gray-400 bg-navy-900/70 rounded-lg px-2.5 py-1.5">
                  {formatCoords(pboFormCoords.lat, pboFormCoords.lng)}
                </p>
              )}

              <div>
                <label className="block text-[11px] font-semibold text-gray-300 mb-1">
                  {tr('رقم PBO', 'Numéro PBO')}
                </label>
                <input
                  type="text"
                  value={pboFormNumber}
                  onChange={(e) => setPboFormNumber(e.target.value)}
                  placeholder="12"
                  className="w-full rounded-xl bg-navy-900 border border-navy-600 px-3 py-2 text-xs text-gray-100"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-gray-300 mb-1">
                  {tr('الحي', 'Zone')}
                  {nearestSuggestion && !pboFormEditing && (
                    <span className="text-cyan-300 font-normal ms-1.5">
                      ({tr('الأقرب مقترح:', 'Proche :')} {nearestSuggestion.area.code})
                    </span>
                  )}
                </label>
                <select
                  value={pboFormAreaId}
                  onChange={(e) => setPboFormAreaId(e.target.value)}
                  className="w-full rounded-xl bg-navy-900 border border-navy-600 px-3 py-2 text-xs text-gray-100"
                >
                  <option value="">{tr('اختر الحي...', 'Choisir...')}</option>
                  {areas.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.code}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {([8, 16] as const).map((cap) => (
                  <button
                    key={cap}
                    type="button"
                    onClick={() => setPboFormCapacity(cap)}
                    className={`py-2 rounded-xl border text-xs font-bold ${
                      pboFormCapacity === cap
                        ? 'bg-cyan-500/20 border-cyan-400/60 text-cyan-200'
                        : 'bg-navy-900 border-navy-700 text-gray-400'
                    }`}
                  >
                    {cap} {tr('منافذ', 'ports')}
                  </button>
                ))}
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-gray-300 mb-1">
                  {tr('ملاحظة (اختيارية)', 'Note (optionnelle)')}
                </label>
                <textarea
                  rows={2}
                  value={pboFormNote}
                  onChange={(e) => setPboFormNote(e.target.value)}
                  placeholder={tr('مثال: قرب العمود الأزرق / بوابة المدرسة', 'Ex: près du poteau bleu')}
                  className="w-full rounded-xl bg-navy-900 border border-navy-600 px-3 py-2 text-xs text-gray-100 resize-none"
                />
              </div>

              {mergeMatchHint && (
                <p className="text-[11px] text-amber-200 bg-amber-500/10 border border-amber-400/35 rounded-xl px-3 py-2 leading-snug">
                  {tr(
                    `حسب قاعدة الدمج، سيُربط هذا الرقم بعلبة PBO ${mergeMatchHint.targetPbo.number} ويُحدّث موقعها دون تكرار.`,
                    `Selon la règle de fusion, la position de PBO ${mergeMatchHint.targetPbo.number} sera mise à jour.`
                  )}
                </p>
              )}

              {pboFormError && (
                <p className="text-[11px] text-red-300 bg-red-500/10 border border-red-400/35 rounded-xl px-3 py-2">
                  {pboFormError}
                </p>
              )}

              <button
                type="button"
                disabled={pboFormSaving}
                onClick={() => void handleSavePboForm()}
                className="w-full min-h-[42px] rounded-xl bg-[#39FF14]/20 border border-[#39FF14]/60 text-[#39FF14] text-xs font-extrabold disabled:opacity-50"
              >
                {pboFormSaving ? tr('جارٍ الحفظ...', '...') : tr('حفظ الصندوق والموقع', 'Enregistrer')}
              </button>

              {pboFormEditing && (
                <div className="pt-2 border-t border-navy-700/70 space-y-2">
                  {pboDeleteConfirm === 'none' ? (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setPboDeleteConfirm('location')}
                        className="flex-1 h-9 rounded-xl bg-amber-500/10 border border-amber-500/35 text-amber-200 text-[11px] font-bold"
                      >
                        {tr('حذف الموقع فقط', 'Effacer position')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setPboDeleteConfirm('box')}
                        className="flex-1 h-9 rounded-xl bg-red-500/10 border border-red-500/35 text-red-300 text-[11px] font-bold"
                      >
                        {tr('حذف العلبة', 'Supprimer PBO')}
                      </button>
                    </div>
                  ) : (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => void handleDeletePboFromForm(pboDeleteConfirm)}
                        className="flex-1 h-9 rounded-xl bg-red-500/25 border border-red-400/60 text-red-100 text-xs font-extrabold"
                      >
                        {pboDeleteConfirm === 'location'
                          ? tr('تأكيد مسح الموقع', 'Confirmer')
                          : tr('تأكيد حذف العلبة', 'Confirmer')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setPboDeleteConfirm('none')}
                        className="h-9 px-3 rounded-xl bg-navy-800 text-gray-300 text-xs font-bold"
                      >
                        {tr('إلغاء', 'Annuler')}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>,
          document.body
        )}

      {/* Add / Edit General Note Modal */}
      {noteFormOpen &&
        createPortal(
          <div className="fixed inset-0 z-[95] flex items-center justify-center p-4" role="dialog" aria-modal="true">
            <div className="absolute inset-0 bg-black/75 backdrop-blur-sm" onClick={() => setNoteFormOpen(false)} />
            <div className="relative z-10 w-full max-w-sm rounded-3xl bg-navy-850 border border-navy-600/80 p-5 shadow-2xl space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-extrabold text-gray-100">
                  {noteFormEditing
                    ? tr('تعديل النقطة / الملاحظة', 'Modifier la note')
                    : tr('إضافة نقطة / ملاحظة عامة', 'Nouvelle note')}
                </p>
                <button
                  type="button"
                  onClick={() => setNoteFormOpen(false)}
                  className="w-8 h-8 rounded-xl bg-navy-700 text-gray-400 flex items-center justify-center"
                >
                  <X size={16} />
                </button>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-gray-300 mb-1">
                  {tr('الاسم', 'Nom')}
                </label>
                <input
                  type="text"
                  value={noteFormName}
                  onChange={(e) => setNoteFormName(e.target.value)}
                  placeholder={tr('مثال: عمود الزاوية', 'Ex: Poteau angle')}
                  className="w-full rounded-xl bg-navy-900 border border-navy-600 px-3 py-2 text-xs text-gray-100"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-gray-300 mb-1">
                  {tr('النوع', 'Type')}
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {NOTE_KINDS.map((k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setNoteFormKind(k)}
                      className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-bold ${
                        noteFormKind === k
                          ? 'bg-amber-500/20 border-amber-400/60 text-amber-200'
                          : 'bg-navy-900 border-navy-700 text-gray-400'
                      }`}
                    >
                      {getMapNoteKindLabel(k, lang)}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-gray-300 mb-1">
                  {tr('الملاحظة', 'Note')}
                </label>
                <textarea
                  rows={3}
                  value={noteFormText}
                  onChange={(e) => setNoteFormText(e.target.value)}
                  placeholder={tr('تفاصيل النقطة أو الملاحظة...', 'Détails...')}
                  className="w-full rounded-xl bg-navy-900 border border-navy-600 px-3 py-2 text-xs text-gray-100 resize-none"
                />
              </div>

              <button
                type="button"
                onClick={handleSaveNoteForm}
                className="w-full min-h-[42px] rounded-xl bg-amber-500/20 border border-amber-400/60 text-amber-200 text-xs font-extrabold"
              >
                {tr('حفظ النقطة', 'Enregistrer')}
              </button>

              {noteFormEditing && (
                <button
                  type="button"
                  onClick={() => handleDeleteNote(noteFormEditing.id)}
                  className="w-full h-9 rounded-xl bg-red-500/10 border border-red-500/35 text-red-300 text-xs font-bold inline-flex items-center justify-center gap-1.5"
                >
                  <Trash2 size={13} />
                  <span>{tr('حذف النقطة', 'Supprimer la note')}</span>
                </button>
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
