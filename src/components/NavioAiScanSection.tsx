import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Camera,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Crop,
  ExternalLink,
  FileJson,
  ImagePlus,
  Loader2,
  Plus,
  RefreshCw,
  RotateCw,
  ShieldAlert,
  Sparkles,
  Trash2,
  Wifi,
  WifiOff,
  XCircle,
} from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { copyTextToClipboard } from '../lib/clipboard';
import {
  blobToRawBase64,
  FULL_CROP_RECT,
  renderPreparedImageBlob,
  type CropRectPct,
} from '../lib/imagePrep';
import {
  buildStrictNavioScanJson,
  getChatGptPromptTemplate,
  isValidLandline,
  isValidMobile,
  normalizeLandline,
  normalizeMobile,
  parseAiScanRecords,
  type AiRawRecordInput,
  type AiReviewHintInput,
} from '../lib/navioScan';
import { today, uid } from '../lib/repo';
import type { ScanRecord, ScanSemanticFieldKey } from '../lib/types';
import { AiImageCropModal } from './AiImageCropModal';
import { CallButton } from './CallButton';
import { FieldStatusTag, ScanImageInspector } from './ScanFieldHelpers';

export interface AiScanImageItem {
  id: string;
  name: string;
  originalBlob: Blob;
  preparedBlob: Blob;
  previewUrl: string;
  rotationDeg: number;
  cropRect: CropRectPct;
  status: 'ready' | 'analyzing' | 'done' | 'error';
  records: ScanRecord[];
  errorMessage?: string;
  analyzedAt?: number;
}

interface NavioAiScanSectionProps {
  images: AiScanImageItem[];
  setImages: React.Dispatch<React.SetStateAction<AiScanImageItem[]>>;
  selectedRecordIds: Set<string>;
  setSelectedRecordIds: React.Dispatch<React.SetStateAction<Set<string>>>;
  onImportToReview: (
    records: ScanRecord[],
    scanDate: string,
    inspectionBlobs: Record<number, { blob: Blob; name: string }>
  ) => Promise<void>;
  onOpenPasteMode: () => void;
}

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') ?? '';

export function NavioAiScanSection({
  images,
  setImages,
  selectedRecordIds,
  setSelectedRecordIds,
  onImportToReview,
  onOpenPasteMode,
}: NavioAiScanSectionProps) {
  const { lang, tr } = useLanguage();
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const inFlightRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);

  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [serverStatus, setServerStatus] = useState<{
    available: boolean;
    reasonCode?: string;
    messageAr?: string | null;
    messageFr?: string | null;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [cropTargetId, setCropTargetId] = useState<string | null>(null);
  const [activePreviewId, setActivePreviewId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(
    null
  );
  const [showExternalAiLinks, setShowExternalAiLinks] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [copiedJson, setCopiedJson] = useState(false);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    if (!isOnline) {
      setServerStatus(null);
      return;
    }
    let cancelled = false;
    void fetch(`${API_BASE}/api/navio-ai-scan/status`)
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            available?: boolean;
            reasonCode?: string;
            messageAr?: string | null;
            messageFr?: string | null;
          } | null
        ) => {
          if (!cancelled && data && typeof data.available === 'boolean') {
            setServerStatus({
              available: data.available,
              reasonCode: data.reasonCode,
              messageAr: data.messageAr,
              messageFr: data.messageFr,
            });
          }
        }
      )
      .catch(() => {
        if (!cancelled) setServerStatus(null);
      });
    return () => {
      cancelled = true;
    };
  }, [isOnline]);

  useEffect(() => {
    if (images.length === 0) {
      setActivePreviewId(null);
    } else if (!activePreviewId || !images.some((i) => i.id === activePreviewId)) {
      setActivePreviewId(images[0].id);
    }
  }, [images, activePreviewId]);

  const cropTarget = useMemo(
    () => (cropTargetId ? images.find((i) => i.id === cropTargetId) ?? null : null),
    [images, cropTargetId]
  );

  const activePreviewImage = useMemo(
    () => (activePreviewId ? images.find((i) => i.id === activePreviewId) ?? images[0] : images[0]) ?? null,
    [images, activePreviewId]
  );

  const allExtractedRecords = useMemo(() => {
    const list: Array<{ record: ScanRecord; imageIdx: number; imageId: string }> = [];
    images.forEach((img, idx) => {
      for (const rec of img.records) {
        list.push({ record: rec, imageIdx: idx, imageId: img.id });
      }
    });
    return list;
  }, [images]);

  const pendingImagesCount = useMemo(
    () => images.filter((i) => i.status === 'ready' || i.status === 'error').length,
    [images]
  );

  const selectedActiveRecords = useMemo(
    () =>
      allExtractedRecords
        .map((x) => x.record)
        .filter((r) => !r.ignored && selectedRecordIds.has(r.id)),
    [allExtractedRecords, selectedRecordIds]
  );

  const handleFilesSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setBanner(null);

    const newItems: AiScanImageItem[] = [];
    for (const file of Array.from(files)) {
      if (!file.type.startsWith('image/')) continue;
      let preparedBlob: Blob = file;
      try {
        const res = await renderPreparedImageBlob(file, 0, FULL_CROP_RECT, 2048);
        preparedBlob = res.blob;
      } catch {
        preparedBlob = file;
      }
      const previewUrl = URL.createObjectURL(preparedBlob);
      newItems.push({
        id: uid(),
        name: file.name || `document-${newItems.length + 1}.jpg`,
        originalBlob: file,
        preparedBlob,
        previewUrl,
        rotationDeg: 0,
        cropRect: FULL_CROP_RECT,
        status: 'ready',
        records: [],
      });
    }

    if (newItems.length > 0) {
      setImages((prev) => [...prev, ...newItems]);
      setActivePreviewId((prev) => prev ?? newItems[0].id);
    }
  };

  const handleRotateQuick = async (imgId: string) => {
    const target = images.find((i) => i.id === imgId);
    if (!target || busy) return;
    const nextRot = (target.rotationDeg + 90) % 360;
    try {
      const prepared = await renderPreparedImageBlob(
        target.originalBlob,
        nextRot,
        FULL_CROP_RECT,
        2048
      );
      const nextUrl = URL.createObjectURL(prepared.blob);
      URL.revokeObjectURL(target.previewUrl);
      setImages((prev) =>
        prev.map((img) =>
          img.id === imgId
            ? {
                ...img,
                preparedBlob: prepared.blob,
                previewUrl: nextUrl,
                rotationDeg: nextRot,
                cropRect: FULL_CROP_RECT,
                status: 'ready',
                errorMessage: undefined,
                records: [],
              }
            : img
        )
      );
    } catch {
      setBanner({
        type: 'error',
        text: tr('تعذر تدوير الصورة.', 'Impossible de pivoter l’image.'),
      });
    }
  };

  const handleMoveImage = (index: number, delta: -1 | 1) => {
    if (busy) return;
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= images.length) return;
    setImages((prev) => {
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(targetIdx, 0, moved);
      return next;
    });
  };

  const handleRemoveImage = (imgId: string) => {
    if (busy) return;
    const target = images.find((i) => i.id === imgId);
    if (target) {
      URL.revokeObjectURL(target.previewUrl);
      const removedIds = new Set(target.records.map((r) => r.id));
      if (removedIds.size > 0) {
        setSelectedRecordIds((prev) => {
          const next = new Set(prev);
          for (const id of removedIds) next.delete(id);
          return next;
        });
      }
    }
    setImages((prev) => prev.filter((i) => i.id !== imgId));
  };

  const analyzeImageIds = async (targetIds: string[]) => {
    if (inFlightRef.current || targetIds.length === 0) return;
    if (!navigator.onLine) {
      setIsOnline(false);
      setBanner({
        type: 'error',
        text: tr(
          'أنت غير متصل بالإنترنت حالياً. يرجى الاتصال ثم الضغط على إعادة المحاولة.',
          'Vous êtes hors ligne. Reconnectez-vous puis appuyez sur Réessayer.'
        ),
      });
      return;
    }

    inFlightRef.current = true;
    setBusy(true);
    setBanner(null);
    const controller = new AbortController();
    abortControllerRef.current = controller;

    let totalNewRecords = 0;
    let encounteredError: string | null = null;
    const scanDate = today();

    try {
      for (const id of targetIds) {
        if (controller.signal.aborted) break;

        const imgIdx = images.findIndex((i) => i.id === id);
        const currentImg = images[imgIdx];
        if (!currentImg) continue;

        // Mark this image analyzing
        setImages((prev) =>
          prev.map((img) =>
            img.id === id ? { ...img, status: 'analyzing', errorMessage: undefined } : img
          )
        );

        try {
          const base64Data = await blobToRawBase64(currentImg.preparedBlob);
          const mimeType = currentImg.preparedBlob.type || 'image/jpeg';

          const resp = await fetch(`${API_BASE}/api/navio-ai-scan`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({
              lang,
              images: [
                {
                  mimeType:
                    mimeType === 'image/png' || mimeType === 'image/webp'
                      ? mimeType
                      : 'image/jpeg',
                  data: base64Data,
                  name: currentImg.name,
                },
              ],
            }),
          });

          const rawBody = await resp.text().catch(() => '');
          let payload: {
            navioScan?: { records?: AiRawRecordInput[] };
            reviewHints?: AiReviewHintInput[];
            code?: string;
            detail?: string;
            messageAr?: string;
            messageFr?: string;
          } | null = null;
          try {
            payload = JSON.parse(rawBody);
          } catch {
            payload = null;
          }

          if (!resp.ok || !payload?.navioScan) {
            // TEMPORARY DIAGNOSTIC
            const diag = ` [${resp.url || API_BASE || 'relative'} | ${resp.status} | ${resp.headers.get('content-type') ?? '-'} | ${rawBody.slice(0, 100).replace(/\s+/g, ' ')}]`;
            const baseMsg =
              lang === 'fr'
                ? payload?.messageFr ||
                  `Erreur du serveur (${resp.status}) lors de l’analyse.`
                : payload?.messageAr ||
                  `تعذر إتمام التحليل من الخادم (رمز ${resp.status}).`;
            const msg = (payload?.code ? `${baseMsg} [${payload.code}]` : baseMsg) + diag;
            encounteredError = msg;
            setImages((prev) =>
              prev.map((img) =>
                img.id === id ? { ...img, status: 'error', errorMessage: msg } : img
              )
            );
            // Stop batch immediately on key/model/overload/quota/rate errors
            const haltCodes = new Set([
              'MISSING_API_KEY',
              'INVALID_API_KEY',
              'MODEL_UNAVAILABLE',
              'MODEL_OVERLOADED',
              'QUOTA_EXHAUSTED',
              'RATE_LIMITED',
            ]);
            if (
              (payload?.code && haltCodes.has(payload.code)) ||
              resp.status === 401 ||
              resp.status === 403 ||
              resp.status === 404 ||
              resp.status === 429 ||
              resp.status === 503
            ) {
              break;
            }
            continue;
          }

          const rawRecords = Array.isArray(payload.navioScan.records)
            ? payload.navioScan.records
            : [];
          const hints = Array.isArray(payload.reviewHints) ? payload.reviewHints : [];
          const parsed = parseAiScanRecords(rawRecords, hints, scanDate, Math.max(0, imgIdx));

          totalNewRecords += parsed.length;
          setImages((prev) =>
            prev.map((img) =>
              img.id === id
                ? {
                    ...img,
                    status: 'done',
                    records: parsed,
                    errorMessage: undefined,
                    analyzedAt: Date.now(),
                  }
                : img
            )
          );
          setSelectedRecordIds((prev) => {
            const next = new Set(prev);
            for (const r of currentImg.records) next.delete(r.id);
            for (const r of parsed) next.add(r.id);
            return next;
          });
        } catch (err) {
          if (controller.signal.aborted) {
            setImages((prev) =>
              prev.map((img) => (img.id === id ? { ...img, status: 'ready' } : img))
            );
            break;
          }
          const isOfflineErr = !navigator.onLine || err instanceof TypeError;
          const msg = isOfflineErr
            ? tr(
                'تعذر الوصول إلى خادم التحليل (فشل الشبكة أو الخادم متوقف). تحقق من الاتصال ثم أعد المحاولة.',
                'Impossible de joindre le serveur d’analyse (erreur réseau ou serveur arrêté). Vérifiez la connexion et réessayez.'
              )
            : tr(
                'حدث خطأ غير متوقع أثناء إرسال الصورة إلى الخادم.',
                'Erreur inattendue lors de l’envoi de l’image au serveur.'
              );
          encounteredError = msg + ` [${API_BASE || 'relative'} | ${String(err).slice(0, 80)}]`;
          setImages((prev) =>
            prev.map((img) =>
              img.id === id ? { ...img, status: 'error', errorMessage: encounteredError ?? msg } : img
            )
          );
        }
      }

      if (controller.signal.aborted) {
        setBanner({
          type: 'info',
          text: tr('تم إيقاف التحليل. تم الاحتفاظ بالنتائج المستخرجة مسبقاً.', 'Analyse interrompue.'),
        });
      } else if (encounteredError) {
        setBanner({ type: 'error', text: encounteredError });
      } else if (totalNewRecords > 0) {
        setBanner({
          type: 'success',
          text: tr(
            `تم استخراج ${totalNewRecords} سجل للمراجعة. راجع الحقول ثم أرسل المحدد إلى Imported Data Review.`,
            `${totalNewRecords} fiche(s) extraite(s). Vérifiez-les avant l’importation finale.`
          ),
        });
      } else {
        setBanner({
          type: 'info',
          text: tr(
            'لم يتم العثور على صفوف مشتركين واضحة في الصورة. جرّب قص منطقة الجدول أو تحسين الإضاءة.',
            'Aucune fiche détectée clairement. Essayez de recadrer le tableau.'
          ),
        });
      }
    } finally {
      inFlightRef.current = false;
      abortControllerRef.current = null;
      setBusy(false);
    }
  };

  const updateExtractedRecord = (
    imageId: string,
    recordId: string,
    updater: (r: ScanRecord) => ScanRecord
  ) => {
    setImages((prev) =>
      prev.map((img) =>
        img.id === imageId
          ? {
              ...img,
              records: img.records.map((r) => (r.id === recordId ? updater(r) : r)),
            }
          : img
      )
    );
  };

  const markFieldCorrected = (
    rec: ScanRecord,
    field: ScanSemanticFieldKey
  ): ScanRecord['fieldMeta'] => {
    const prev = rec.fieldMeta?.[field];
    if (!rec.fieldMeta && !prev) return rec.fieldMeta;
    return {
      ...rec.fieldMeta,
      [field]: { ...prev, status: 'corrected', reason: undefined },
    };
  };

  const handleCopyJson = async () => {
    const source =
      selectedActiveRecords.length > 0
        ? selectedActiveRecords
        : allExtractedRecords.map((x) => x.record).filter((r) => !r.ignored);
    if (source.length === 0) return;
    const jsonText = buildStrictNavioScanJson(source);
    const res = await copyTextToClipboard(jsonText, lang);
    if (res.ok) {
      setCopiedJson(true);
      setTimeout(() => setCopiedJson(false), 2000);
    } else {
      setBanner({
        type: 'error',
        text: res.error || tr('تعذر النسخ إلى الحافظة.', 'Impossible de copier.'),
      });
    }
  };

  const handleSendToReview = async () => {
    if (selectedActiveRecords.length === 0 || busy) {
      setBanner({
        type: 'error',
        text: tr('حدد سجلاً واحداً على الأقل لإرساله إلى المراجعة.', 'Sélectionnez au moins une fiche.'),
      });
      return;
    }

    const inspectionBlobs: Record<number, { blob: Blob; name: string }> = {};
    images.forEach((img, idx) => {
      inspectionBlobs[idx] = { blob: img.preparedBlob, name: img.name };
    });

    const scanDate = today();
    const clonedForReview = selectedActiveRecords.map((r) => ({
      ...r,
      mobiles: [...r.mobiles],
      fieldMeta: r.fieldMeta ? { ...r.fieldMeta } : undefined,
    }));

    setBusy(true);
    try {
      await onImportToReview(clonedForReview, scanDate, inspectionBlobs);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Online/Offline & Zero-Cost Gemini Banner */}
      <div className="card p-4 space-y-3">
        <div className="flex items-start justify-between gap-2 flex-wrap">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <Sparkles size={16} className="text-cyan-400 shrink-0" />
              <h2 className="text-sm font-extrabold text-gray-100">
                NAVIO AI SCAN
              </h2>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-emerald-500/15 border border-emerald-500/35 text-emerald-300">
                {tr('مجاني · Gemini Free Tier', 'Gratuit · Gemini Free Tier')}
              </span>
            </div>
            <p className="text-[11px] text-gray-400 mt-1 leading-relaxed">
              {tr(
                'التقط صورة ورقة الأعطال أو أرفق عدة صفحات، قصّ أو دوّر الجدول، ثم حلّل بالذكاء الاصطناعي المجاني بصيغة NAVIO_SCAN.',
                'Photographiez ou importez plusieurs pages, recadrez/pivotez si besoin, puis analysez gratuitement au format NAVIO_SCAN.'
              )}
            </p>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-1 rounded-xl border shrink-0 ${
              isOnline
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                : 'bg-red-500/15 border-red-500/35 text-red-300'
            }`}
          >
            {isOnline ? <Wifi size={12} /> : <WifiOff size={12} />}
            <span>{isOnline ? tr('متصل', 'En ligne') : tr('غير متصل', 'Hors ligne')}</span>
          </span>
        </div>

        {isOnline && serverStatus && !serverStatus.available && (
          <div className="rounded-xl p-3 bg-amber-500/10 border border-amber-500/35 flex items-start gap-2">
            <AlertTriangle size={16} className="text-amber-300 shrink-0 mt-0.5" />
            <p className="text-xs text-amber-200 leading-relaxed">
              {lang === 'fr'
                ? serverStatus.messageFr ||
                  'Clé GEMINI_API_KEY manquante sur le serveur. Ajoutez votre clé gratuite dans Settings > Secrets ou utilisez le mode manuel ci-dessous.'
                : serverStatus.messageAr ||
                  'مفتاح GEMINI_API_KEY غير موجود على الخادم. أضفه في Settings > Secrets أو استخدم الوضع اليدوي بالأسفل.'}
            </p>
          </div>
        )}

        {/* Camera & Gallery Upload Controls */}
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            void handleFilesSelected(e.target.files);
            e.target.value = '';
          }}
        />
        <input
          ref={galleryInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => {
            void handleFilesSelected(e.target.files);
            e.target.value = '';
          }}
        />

        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => cameraInputRef.current?.click()}
            className="btn-primary min-h-[48px]"
          >
            <Camera size={17} />
            <span>{tr('التقاط بالكاميرا', 'Prendre photo')}</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => galleryInputRef.current?.click()}
            className="btn-ghost min-h-[48px] border border-navy-600/70"
          >
            <ImagePlus size={17} className="text-cyan-400" />
            <span>{tr('اختيار من المعرض', 'Galerie (multi)')}</span>
          </button>
        </div>

        {/* Uploaded Multi-Page Images Queue */}
        {images.length > 0 && (
          <div className="space-y-2.5 pt-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-gray-300">
                {tr(`الصور المرفوعة (${images.length})`, `Images chargées (${images.length})`)}
              </span>
              {!busy && (
                <button
                  type="button"
                  onClick={() => {
                    for (const img of images) URL.revokeObjectURL(img.previewUrl);
                    setImages([]);
                    setSelectedRecordIds(new Set());
                    setBanner(null);
                  }}
                  className="text-[11px] font-bold text-red-400 hover:text-red-300"
                >
                  {tr('مسح كل الصور', 'Tout effacer')}
                </button>
              )}
            </div>

            <div className="space-y-2">
              {images.map((img, idx) => (
                <div
                  key={img.id}
                  className={`rounded-xl p-2.5 border transition-colors ${
                    activePreviewId === img.id
                      ? 'bg-navy-900/90 border-cyan-500/45'
                      : 'bg-navy-900/60 border-navy-600/60'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => setActivePreviewId(img.id)}
                      className="w-16 h-16 rounded-lg overflow-hidden bg-navy-950 border border-navy-600/60 shrink-0"
                    >
                      <img
                        src={img.previewUrl}
                        alt={img.name}
                        className="w-full h-full object-cover"
                      />
                    </button>

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs font-bold text-gray-100 truncate max-w-[160px]">
                          {idx + 1}. {img.name}
                        </span>
                        {img.status === 'analyzing' && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-cyan-300">
                            <Loader2 size={11} className="animate-spin" />
                            {tr('جارٍ التحليل...', 'Analyse...')}
                          </span>
                        )}
                        {img.status === 'done' && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-300">
                            <CheckCircle2 size={11} />
                            {tr(`${img.records.length} سجل`, `${img.records.length} fiche(s)`)}
                          </span>
                        )}
                        {img.status === 'error' && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-red-300">
                            <AlertTriangle size={11} />
                            {tr('فشل التحليل', 'Échec')}
                          </span>
                        )}
                      </div>

                      {img.errorMessage && (
                        <p className="text-[10px] text-red-300 leading-snug">{img.errorMessage}</p>
                      )}

                      <div className="flex items-center gap-1 flex-wrap">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setCropTargetId(img.id)}
                          className="min-h-[34px] px-2 rounded-lg bg-navy-800 border border-navy-600/70 text-[11px] font-bold text-cyan-300 hover:border-cyan-400/50 inline-flex items-center gap-1 disabled:opacity-45"
                        >
                          <Crop size={12} />
                          <span>{tr('قص وتعديل', 'Recadrer')}</span>
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleRotateQuick(img.id)}
                          className="min-h-[34px] px-2 rounded-lg bg-navy-800 border border-navy-600/70 text-[11px] font-bold text-gray-200 hover:border-cyan-400/50 inline-flex items-center gap-1 disabled:opacity-45"
                        >
                          <RotateCw size={12} />
                          <span>90°</span>
                        </button>
                        {(img.status === 'done' || img.status === 'error') && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => analyzeImageIds([img.id])}
                            className="min-h-[34px] px-2 rounded-lg bg-cyan-500/15 border border-cyan-500/35 text-[11px] font-bold text-cyan-300 hover:bg-cyan-500/25 inline-flex items-center gap-1 disabled:opacity-45"
                          >
                            <RefreshCw size={12} />
                            <span>{tr('إعادة التحليل', 'Réanalyser')}</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Reorder & Remove */}
                    <div className="flex flex-col gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={busy || idx === 0}
                        onClick={() => handleMoveImage(idx, -1)}
                        className="w-8 h-8 rounded-lg bg-navy-800 text-gray-300 hover:text-cyan-300 flex items-center justify-center disabled:opacity-30"
                        aria-label={tr('تحريك للأعلى', 'Monter')}
                      >
                        <ArrowUp size={13} />
                      </button>
                      <button
                        type="button"
                        disabled={busy || idx === images.length - 1}
                        onClick={() => handleMoveImage(idx, 1)}
                        className="w-8 h-8 rounded-lg bg-navy-800 text-gray-300 hover:text-cyan-300 flex items-center justify-center disabled:opacity-30"
                        aria-label={tr('تحريك للأسفل', 'Descendre')}
                      >
                        <ArrowDown size={13} />
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleRemoveImage(img.id)}
                        className="w-8 h-8 rounded-lg bg-navy-800 text-red-400 hover:bg-red-500/15 flex items-center justify-center disabled:opacity-30"
                        aria-label={tr('حذف الصورة', 'Supprimer')}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Active Selected Image Preview */}
            {activePreviewImage && (
              <ScanImageInspector
                imageUrl={activePreviewImage.previewUrl}
                imageName={activePreviewImage.name}
                onRotate={busy ? undefined : () => handleRotateQuick(activePreviewImage.id)}
              />
            )}

            {/* Primary Analyze CTA / Cancel / Retry */}
            <div className="flex items-center gap-2">
              {busy ? (
                <button
                  type="button"
                  onClick={() => abortControllerRef.current?.abort()}
                  className="btn-danger w-full min-h-[48px]"
                >
                  <XCircle size={17} />
                  <span>{tr('إيقاف التحليل الحالي', 'Arrêter l’analyse')}</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={pendingImagesCount === 0}
                  onClick={() => {
                    const targets = images
                      .filter((i) => i.status === 'ready' || i.status === 'error')
                      .map((i) => i.id);
                    void analyzeImageIds(targets);
                  }}
                  className="btn-primary w-full min-h-[48px]"
                >
                  <Sparkles size={17} />
                  <span>
                    {pendingImagesCount > 0
                      ? images.some((i) => i.status === 'error')
                        ? tr(
                            `إعادة المحاولة (${pendingImagesCount})`,
                            `Réessayer (${pendingImagesCount})`
                          )
                        : tr(
                            `تحليل بالذكاء الاصطناعي المجاني (${pendingImagesCount})`,
                            `Analyser avec l’IA gratuite (${pendingImagesCount})`
                          )
                      : tr('تم تحليل جميع الصور بنجاح', 'Toutes les images ont été analysées')}
                  </span>
                </button>
              )}
            </div>
          </div>
        )}

        {banner && (
          <div
            className={`rounded-xl p-3 border flex items-start gap-2.5 ${
              banner.type === 'success'
                ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-200'
                : banner.type === 'error'
                  ? 'bg-red-500/10 border-red-500/35 text-red-200'
                  : 'bg-sky-500/10 border-sky-500/35 text-sky-200'
            }`}
          >
            {banner.type === 'success' ? (
              <CheckCircle2 size={17} className="text-emerald-400 shrink-0 mt-0.5" />
            ) : banner.type === 'error' ? (
              <ShieldAlert size={17} className="text-red-400 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle size={17} className="text-sky-400 shrink-0 mt-0.5" />
            )}
            <div className="min-w-0 flex-1 space-y-2">
              <p className="text-xs leading-relaxed">{banner.text}</p>
              {banner.type === 'error' && pendingImagesCount > 0 && !busy && (
                <button
                  type="button"
                  onClick={() => {
                    const targets = images
                      .filter((i) => i.status === 'ready' || i.status === 'error')
                      .map((i) => i.id);
                    void analyzeImageIds(targets);
                  }}
                  className="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-red-500/20 border border-red-400/40 text-red-100 inline-flex items-center gap-1"
                >
                  <RefreshCw size={12} />
                  <span>{tr('إعادة المحاولة', 'Réessayer')}</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Extracted Records Preview & Inline Editing BEFORE Importing to NAVIO Sheet */}
      {allExtractedRecords.length > 0 && (
        <div className="space-y-3">
          <div className="card p-3.5 space-y-2.5 border-cyan-500/35">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <h3 className="text-sm font-extrabold text-gray-100">
                  {tr(
                    `السجلات المكتشفة (${allExtractedRecords.length})`,
                    `Fiches détectées (${allExtractedRecords.length})`
                  )}
                </h3>
                <p className="text-[11px] text-gray-400">
                  {tr(
                    'راجع وعدّل أي حقل، ثم أرسل السجلات المحددة إلى ورقة المراجعة النهائية (لا يتم اعتمادها تلقائياً).',
                    'Vérifiez et modifiez les champs avant d’envoyer la sélection vers Imported Data Review.'
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={handleCopyJson}
                className="min-h-[38px] px-3 rounded-xl bg-navy-900 border border-navy-600/70 text-xs font-bold text-cyan-300 hover:border-cyan-400/50 inline-flex items-center gap-1.5"
              >
                {copiedJson ? <Check size={13} /> : <Copy size={13} />}
                <span>{copiedJson ? tr('تم نسخ JSON', 'JSON copié') : 'Copy JSON'}</span>
              </button>
            </div>
          </div>

          {allExtractedRecords.map(({ record: rec, imageIdx, imageId }, idx) => {
            const isIgnored = Boolean(rec.ignored);
            const isSelected = selectedRecordIds.has(rec.id) && !isIgnored;
            const landlineOk = isValidLandline(normalizeLandline(rec.landline));

            return (
              <div
                key={rec.id}
                className={`card p-3.5 space-y-2.5 ${
                  isIgnored
                    ? 'opacity-60 border-navy-600/40'
                    : isSelected
                      ? 'border-cyan-500/45'
                      : ''
                }`}
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    {!isIgnored && (
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedRecordIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(rec.id)) next.delete(rec.id);
                            else next.add(rec.id);
                            return next;
                          })
                        }
                        className={`w-6 h-6 rounded-md border flex items-center justify-center transition-colors ${
                          isSelected
                            ? 'bg-cyan-500 border-cyan-400 text-navy-950'
                            : 'bg-navy-900 border-navy-500 text-transparent'
                        }`}
                        aria-label={tr(`تحديد سجل ${idx + 1}`, `Sélectionner fiche ${idx + 1}`)}
                      >
                        <Check size={14} strokeWidth={3} />
                      </button>
                    )}
                    <span className="text-xs font-extrabold text-gray-100">
                      {tr(`سجل #${idx + 1}`, `Fiche #${idx + 1}`)}
                    </span>
                    <button
                      type="button"
                      onClick={() => setActivePreviewId(imageId)}
                      className="text-[10px] font-bold px-2 py-0.5 rounded bg-navy-900 border border-navy-600/60 text-cyan-300"
                    >
                      {tr(`صورة ${imageIdx + 1}`, `Photo ${imageIdx + 1}`)}
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      const nextIgnored = !isIgnored;
                      setSelectedRecordIds((prev) => {
                        const next = new Set(prev);
                        if (nextIgnored) next.delete(rec.id);
                        else next.add(rec.id);
                        return next;
                      });
                      updateExtractedRecord(imageId, rec.id, (cur) => ({
                        ...cur,
                        ignored: nextIgnored,
                      }));
                    }}
                    className="text-[11px] font-bold text-gray-400 hover:text-gray-200"
                  >
                    {isIgnored
                      ? tr('استعادة السجل', 'Restaurer')
                      : tr('تجاهل السجل', 'Ignorer')}
                  </button>
                </div>

                {/* Date & Time */}
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <div className="flex items-center justify-between gap-1 mb-1">
                      <span className="label !mb-0">{tr('التاريخ', 'Date')}</span>
                      {rec.fieldMeta?.date && <FieldStatusTag status={rec.fieldMeta.date.status} />}
                    </div>
                    <input
                      type="date"
                      value={rec.date}
                      onChange={(e) =>
                        updateExtractedRecord(imageId, rec.id, (cur) => ({
                          ...cur,
                          date: e.target.value,
                          incompleteDate: !e.target.value,
                          fieldMeta: markFieldCorrected(cur, 'date'),
                        }))
                      }
                      className="input text-xs"
                    />
                  </div>
                  <div>
                    <label className="label">{tr('الساعة', 'Heure')}</label>
                    <input
                      type="time"
                      value={rec.time ?? ''}
                      onChange={(e) =>
                        updateExtractedRecord(imageId, rec.id, (cur) => ({
                          ...cur,
                          time: e.target.value || null,
                        }))
                      }
                      className="input text-xs"
                    />
                  </div>
                </div>

                {/* Landline */}
                <div>
                  <div className="flex items-center justify-between gap-1 mb-1 flex-wrap">
                    <span className="label !mb-0">{tr('الهاتف الثابت *', 'Téléphone fixe *')}</span>
                    {rec.fieldMeta?.landline && (
                      <FieldStatusTag status={rec.fieldMeta.landline.status} />
                    )}
                  </div>
                  <input
                    type="tel"
                    dir="ltr"
                    value={rec.landline}
                    onChange={(e) =>
                      updateExtractedRecord(imageId, rec.id, (cur) => ({
                        ...cur,
                        landline: e.target.value,
                        fieldMeta: markFieldCorrected(cur, 'landline'),
                      }))
                    }
                    onBlur={() =>
                      updateExtractedRecord(imageId, rec.id, (cur) => ({
                        ...cur,
                        landline: normalizeLandline(cur.landline),
                      }))
                    }
                    className={`input text-xs tabular-nums rtl:text-right ltr:text-left ${
                      !landlineOk && !isIgnored ? 'border-red-500/50' : ''
                    }`}
                  />
                </div>

                {/* Name & Address */}
                <div>
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <span className="label !mb-0">{tr('اسم صاحب الخط', "Nom de l'abonné")}</span>
                    {rec.fieldMeta?.name && <FieldStatusTag status={rec.fieldMeta.name.status} />}
                  </div>
                  <input
                    type="text"
                    value={rec.name}
                    onChange={(e) =>
                      updateExtractedRecord(imageId, rec.id, (cur) => ({
                        ...cur,
                        name: e.target.value,
                        fieldMeta: markFieldCorrected(cur, 'name'),
                      }))
                    }
                    className="input text-xs"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <span className="label !mb-0">{tr('العنوان', 'Adresse')}</span>
                    {rec.fieldMeta?.address && (
                      <FieldStatusTag status={rec.fieldMeta.address.status} />
                    )}
                  </div>
                  <input
                    type="text"
                    value={rec.address}
                    onChange={(e) =>
                      updateExtractedRecord(imageId, rec.id, (cur) => ({
                        ...cur,
                        address: e.target.value,
                        fieldMeta: markFieldCorrected(cur, 'address'),
                      }))
                    }
                    className="input text-xs"
                  />
                </div>

                {/* Multiple Mobiles */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5">
                      <span className="label !mb-0">
                        {tr('أرقام الجوال', 'Mobiles')} ({rec.mobiles.length})
                      </span>
                      {rec.fieldMeta?.mobiles && (
                        <FieldStatusTag status={rec.fieldMeta.mobiles.status} />
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        updateExtractedRecord(imageId, rec.id, (cur) => ({
                          ...cur,
                          mobiles: [...cur.mobiles, ''],
                        }))
                      }
                      className="text-[11px] font-bold text-cyan-400 hover:text-cyan-300 inline-flex items-center gap-1"
                    >
                      <Plus size={12} />
                      <span>{tr('إضافة رقم', 'Ajouter')}</span>
                    </button>
                  </div>

                  {rec.mobiles.map((mob, mIdx) => {
                    const normM = normalizeMobile(mob);
                    const validM = mob.trim() === '' || isValidMobile(normM);
                    return (
                      <div key={`${rec.id}-ai-mob-${mIdx}`} className="flex items-center gap-1.5">
                        <input
                          type="tel"
                          dir="ltr"
                          value={mob}
                          onChange={(e) =>
                            updateExtractedRecord(imageId, rec.id, (cur) => {
                              const nextM = [...cur.mobiles];
                              nextM[mIdx] = e.target.value;
                              return {
                                ...cur,
                                mobiles: nextM,
                                fieldMeta: markFieldCorrected(cur, 'mobiles'),
                              };
                            })
                          }
                          onBlur={() =>
                            updateExtractedRecord(imageId, rec.id, (cur) => ({
                              ...cur,
                              mobiles: cur.mobiles.map((x) => normalizeMobile(x)).filter(Boolean),
                            }))
                          }
                          placeholder="06XXXXXXXX"
                          className={`input flex-1 text-xs tabular-nums rtl:text-right ltr:text-left ${
                            !validM ? 'border-amber-500/60' : ''
                          }`}
                        />
                        {isValidMobile(normM) && <CallButton number={normM} label={rec.name} />}
                        <button
                          type="button"
                          onClick={() =>
                            updateExtractedRecord(imageId, rec.id, (cur) => ({
                              ...cur,
                              mobiles: cur.mobiles.filter((_, i) => i !== mIdx),
                              fieldMeta: markFieldCorrected(cur, 'mobiles'),
                            }))
                          }
                          className="p-2 rounded-xl bg-navy-700/70 text-red-400 hover:bg-navy-600"
                          aria-label={tr('حذف رقم الجوال', 'Supprimer')}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {/* Sticky Import to Final Review CTA */}
          <div className="sticky bottom-24 z-10 card p-3 border-cyan-500/40 bg-navy-850/95 backdrop-blur-md shadow-2xl">
            <button
              type="button"
              disabled={busy || selectedActiveRecords.length === 0}
              onClick={handleSendToReview}
              className="w-full btn-primary py-3 disabled:opacity-45"
            >
              <ClipboardCheck size={17} />
              <span>
                {tr(
                  `استيراد المحدد (${selectedActiveRecords.length}) إلى Imported Data Review`,
                  `Envoyer la sélection (${selectedActiveRecords.length}) vers Imported Data Review`
                )}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* Optional Manual Links to External Free Web AI Services (Zero-Cost Fallback) */}
      <div className="card p-3.5 space-y-2.5">
        <button
          type="button"
          onClick={() => setShowExternalAiLinks((v) => !v)}
          className="w-full flex items-center justify-between gap-2 text-xs font-bold text-gray-300"
        >
          <span className="inline-flex items-center gap-1.5">
            <FileJson size={14} className="text-cyan-400" />
            <span>
              {tr(
                'الوضع اليدوي المجاني عبر المتصفح (ChatGPT / Claude / Gemini)',
                'Mode manuel gratuit via navigateur (ChatGPT / Claude / Gemini)'
              )}
            </span>
          </span>
          <span className="text-[11px] text-cyan-400">
            {showExternalAiLinks ? tr('إخفاء', 'Masquer') : tr('عرض', 'Afficher')}
          </span>
        </button>

        {showExternalAiLinks && (
          <div className="space-y-2.5 pt-1 border-t border-navy-600/50">
            <p className="text-[11px] text-gray-400 leading-relaxed">
              {tr(
                'انسخ أمر الاستخراج ثم افتح الموقع الرسمي لأي خدمة مجانية وأرسل الصورة يدوياً، بعدها الصق الناتج في Paste Data.',
                'Copiez le prompt, ouvrez un service web officiel pour envoyer la photo manuellement, puis collez le JSON dans Paste Data.'
              )}
            </p>
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={async () => {
                  const res = await copyTextToClipboard(getChatGptPromptTemplate(lang), lang);
                  if (res.ok) {
                    setCopiedPrompt(true);
                    setTimeout(() => setCopiedPrompt(false), 2000);
                  }
                }}
                className="min-h-[38px] px-3 rounded-xl bg-cyan-500/15 border border-cyan-500/35 text-xs font-bold text-cyan-300 inline-flex items-center gap-1.5"
              >
                {copiedPrompt ? <Check size={13} /> : <Copy size={13} />}
                <span>{copiedPrompt ? tr('تم نسخ الأمر', 'Prompt copié') : tr('نسخ الأمر', 'Copier prompt')}</span>
              </button>

              <button
                type="button"
                onClick={onOpenPasteMode}
                className="min-h-[38px] px-3 rounded-xl bg-navy-900 border border-navy-600/70 text-xs font-bold text-gray-200"
              >
                {tr('فتح Paste Data', 'Ouvrir Paste Data')}
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {[
                { label: 'Gemini', url: 'https://gemini.google.com/' },
                { label: 'ChatGPT', url: 'https://chatgpt.com/' },
                { label: 'Claude', url: 'https://claude.ai/' },
              ].map((site) => (
                <a
                  key={site.label}
                  href={site.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[40px] px-2 rounded-xl bg-navy-900/80 border border-navy-600/60 hover:border-cyan-500/40 text-xs font-bold text-gray-200 flex items-center justify-center gap-1"
                >
                  <span>{site.label}</span>
                  <ExternalLink size={11} className="text-cyan-400" />
                </a>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Crop & Rotate Editor Modal */}
      {cropTarget && (
        <AiImageCropModal
          sourceBlob={cropTarget.originalBlob}
          imageName={cropTarget.name}
          initialRotationDeg={cropTarget.rotationDeg}
          initialCropRect={cropTarget.cropRect}
          onCancel={() => setCropTargetId(null)}
          onApply={({ preparedBlob, rotationDeg, cropRect }) => {
            const nextUrl = URL.createObjectURL(preparedBlob);
            URL.revokeObjectURL(cropTarget.previewUrl);
            setImages((prev) =>
              prev.map((img) =>
                img.id === cropTarget.id
                  ? {
                      ...img,
                      preparedBlob,
                      previewUrl: nextUrl,
                      rotationDeg,
                      cropRect,
                      status: 'ready',
                      errorMessage: undefined,
                      records: [],
                    }
                  : img
              )
            );
            setCropTargetId(null);
          }}
        />
      )}
    </div>
  );
}
