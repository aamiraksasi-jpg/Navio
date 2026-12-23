import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  MapPin,
  Crosshair,
  Navigation,
  Trash2,
  TriangleAlert,
  CheckCircle2,
  X,
  Link2,
  Map as MapIcon,
} from 'lucide-react';
import type { Area, Pbo } from '../lib/types';
import {
  buildGeoUri,
  formatCoords,
  getLocationStatusDisplay,
  hasPboLocation,
  isAccuracyLow,
  parseCoordinatesInput,
  PBO_ACCURACY_WARNING_METERS,
  PBO_GPS_MEASURED_THRESHOLD_METERS,
} from '../lib/pboLocation';
import { clearPboLocation, savePboLocation } from '../lib/repo';
import { useLanguage } from '../context/LanguageContext';

export function TablerSatelliteIcon({
  size = 14,
  className = '',
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M3.707 6.293l2.586 -2.586a1 1 0 0 1 1.414 0l5.586 5.586a1 1 0 0 1 0 1.414l-2.586 2.586a1 1 0 0 1 -1.414 0l-5.586 -5.586a1 1 0 0 1 0 -1.414z" />
      <path d="M6 10l-3 3l3 3l3 -3" />
      <path d="M10 6l3 -3l3 3l-3 3" />
      <path d="M12 12l1.5 1.5" />
      <path d="M14.5 17a2.5 2.5 0 0 0 2.5 -2.5" />
      <path d="M15 21a6 6 0 0 0 6 -6" />
    </svg>
  );
}

interface PboLocationModalProps {
  open: boolean;
  pbo: Pbo | null;
  area?: Area | null;
  fallbackPboNumber?: string;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
  onShowOnMap?: (pbo: Pbo) => void;
}

type Feedback = {
  type: 'success' | 'warning' | 'error';
  text: string;
};

function formatRecordedAt(ts: number | undefined, lang: 'ar' | 'fr'): string {
  if (!ts) return '';
  try {
    return new Intl.DateTimeFormat(lang === 'fr' ? 'fr-FR' : 'ar-u-nu-latn', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toLocaleString();
  }
}

export function PboLocationModal({
  open,
  pbo,
  area,
  fallbackPboNumber,
  onClose,
  onSaved,
  onShowOnMap,
}: PboLocationModalProps) {
  const { lang, tr } = useLanguage();
  const [input, setInput] = useState('');
  const [gpsLoading, setGpsLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);

  const pboHasLocation = hasPboLocation(pbo);
  const pboLabel = pbo?.number || fallbackPboNumber || '—';
  const pboId = pbo?.id ?? null;
  const savedLat = pbo && typeof pbo.lat === 'number' ? pbo.lat : null;
  const savedLng = pbo && typeof pbo.lng === 'number' ? pbo.lng : null;

  useEffect(() => {
    if (!open) return;
    setFeedback(null);
    setConfirmDelete(false);
    setGpsLoading(false);
    setSaving(false);
  }, [open, pboId]);

  useEffect(() => {
    if (!open) return;
    if (pboHasLocation && savedLat !== null && savedLng !== null) {
      setInput(formatCoords(savedLat, savedLng));
    } else {
      setInput('');
    }
  }, [open, pboId, pboHasLocation, savedLat, savedLng]);

  if (!open) return null;

  const handleRecordGps = () => {
    if (!pbo || gpsLoading || saving) return;
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setFeedback({
        type: 'error',
        text: tr(
          'خدمة تحديد الموقع غير مدعومة على هذا الجهاز.',
          'La géolocalisation n’est pas prise en charge sur cet appareil.'
        ),
      });
      return;
    }

    setGpsLoading(true);
    setFeedback(null);

    // One-shot foreground GPS reading only — no watchPosition / no background tracking.
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const { latitude, longitude, accuracy } = pos.coords;
          const accRounded =
            typeof accuracy === 'number' && Number.isFinite(accuracy)
              ? Math.round(accuracy * 10) / 10
              : undefined;
          const autoMeasured =
            accRounded !== undefined && accRounded < PBO_GPS_MEASURED_THRESHOLD_METERS;
          await savePboLocation(pbo.id, {
            lat: latitude,
            lng: longitude,
            locationAccuracy: accRounded,
            ...(autoMeasured ? { locationStatus: 'measured' as const } : {}),
          });
          setInput(formatCoords(latitude, longitude));
          await onSaved();

          if (isAccuracyLow(accRounded)) {
            setFeedback({
              type: 'warning',
              text: tr(
                `تم حفظ الموقع، لكن الدقة ضعيفة (±${Math.round(accRounded ?? 0)} م — أسوأ من ${PBO_ACCURACY_WARNING_METERS} م). يُفضّل إعادة القياس في مكان مفتوح.`,
                `Position enregistrée, mais précision faible (±${Math.round(accRounded ?? 0)} m > ${PBO_ACCURACY_WARNING_METERS} m). Reprenez-la à découvert.`
              ),
            });
          } else {
            setFeedback({
              type: 'success',
              text: tr(
                `تم تسجيل موقع العلبة بنجاح${accRounded !== undefined ? ` (الدقة ±${Math.round(accRounded)} م)` : ''}${autoMeasured ? ' — مقاس' : ''}.`,
                `Position de la boîte enregistrée${accRounded !== undefined ? ` (précision ±${Math.round(accRounded)} m)` : ''}${autoMeasured ? ' — Mesuré' : ''}.`
              ),
            });
          }
        } catch {
          setFeedback({
            type: 'error',
            text: tr('تعذّر حفظ موقع العلبة.', 'Impossible d’enregistrer la position.'),
          });
        } finally {
          setGpsLoading(false);
        }
      },
      (err) => {
        setGpsLoading(false);
        if (err.code === err.PERMISSION_DENIED) {
          setFeedback({
            type: 'error',
            text: tr(
              'تم رفض إذن الموقع. فعّل إذن الموقع للتطبيق من إعدادات الهاتف ثم أعد المحاولة.',
              'Autorisation de localisation refusée. Activez-la dans les paramètres.'
            ),
          });
        } else if (err.code === err.TIMEOUT) {
          setFeedback({
            type: 'warning',
            text: tr(
              'انتهت مهلة GPS. انتقل لمكان مفتوح وتأكد من تفعيل الموقع ثم أعد المحاولة.',
              'Délai GPS dépassé. Réessayez dans un endroit dégagé.'
            ),
          });
        } else {
          setFeedback({
            type: 'error',
            text: tr(
              'تعذّر الحصول على موقع GPS الآن. تأكد من تفعيل خدمة الموقع.',
              'Position GPS indisponible pour le moment.'
            ),
          });
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 0,
      }
    );
  };

  const handleSaveManual = async () => {
    if (!pbo || saving || gpsLoading) return;
    setFeedback(null);
    const parsed = parseCoordinatesInput(input);
    if (!parsed.ok) {
      if (parsed.reason === 'empty') {
        setFeedback({
          type: 'warning',
          text: tr(
            'أدخل الإحداثيات أو الصق رابط Google Maps أولاً.',
            'Saisissez des coordonnées ou collez un lien Google Maps.'
          ),
        });
      } else if (parsed.reason === 'short_link') {
        setFeedback({
          type: 'warning',
          text: tr(
            'الروابط المختصرة (maps.app.goo.gl) لا يمكن فكّها دون إنترنت. افتح الرابط وانسخ الإحداثيات أو الرابط الكامل.',
            'Les liens courts (maps.app.goo.gl) ne sont pas pris en charge hors ligne. Copiez les coordonnées.'
          ),
        });
      } else if (parsed.reason === 'out_of_range') {
        setFeedback({
          type: 'error',
          text: tr(
            'الإحداثيات خارج النطاق الصحيح (خط العرض -90..90، خط الطول -180..180).',
            'Coordonnées hors limites valides (lat -90..90, lng -180..180).'
          ),
        });
      } else {
        setFeedback({
          type: 'error',
          text: tr(
            'تعذّر استخراج الإحداثيات. استخدم صيغة مثل: 34.11234, 2.10456 أو رابط Google Maps كامل.',
            'Format invalide. Exemple : 34.11234, 2.10456 ou un lien Google Maps complet.'
          ),
        });
      }
      return;
    }

    setSaving(true);
    try {
      await savePboLocation(pbo.id, { lat: parsed.lat, lng: parsed.lng });
      setInput(formatCoords(parsed.lat, parsed.lng));
      await onSaved();
      setFeedback({
        type: 'success',
        text: pboHasLocation
          ? tr('تم تحديث موقع العلبة بنجاح.', 'Position de la boîte mise à jour.')
          : tr('تم حفظ موقع العلبة بنجاح.', 'Position de la boîte enregistrée.'),
      });
    } catch {
      setFeedback({
        type: 'error',
        text: tr('تعذّر حفظ الإحداثيات.', 'Impossible d’enregistrer les coordonnées.'),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!pbo || saving || gpsLoading) return;
    setSaving(true);
    setFeedback(null);
    try {
      await clearPboLocation(pbo.id);
      setInput('');
      setConfirmDelete(false);
      await onSaved();
      setFeedback({
        type: 'success',
        text: tr('تم حذف موقع العلبة (العلبة نفسها محفوظة).', 'Position supprimée (la boîte reste enregistrée).'),
      });
    } catch {
      setFeedback({
        type: 'error',
        text: tr('تعذّر حذف موقع العلبة.', 'Impossible de supprimer la position.'),
      });
    } finally {
      setSaving(false);
    }
  };

  const savedLowAccuracy = pbo && isAccuracyLow(pbo.locationAccuracy);
  const statusDisplay = pbo ? getLocationStatusDisplay(pbo.locationStatus, lang) : null;
  const geoHref =
    pboHasLocation && savedLat !== null && savedLng !== null
      ? buildGeoUri(savedLat, savedLng, `PBO ${pboLabel}${area?.code ? ` - ${area.code}` : ''}`)
      : null;

  const modal = (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={tr('موقع صندوق PBO', 'Position de la boîte PBO')}
    >
      <div className="absolute inset-0 bg-black/75 backdrop-blur-sm" onClick={onClose} />
      <div className="relative z-10 w-full max-w-sm rounded-3xl bg-navy-850 border border-navy-600/70 shadow-2xl p-5 animate-scale-in">
        <div className="flex items-start justify-between gap-3 mb-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                pboHasLocation
                  ? 'bg-lime-400/15 text-lime-400'
                  : 'bg-navy-700 text-gray-400'
              }`}
            >
              <MapPin size={19} />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-extrabold text-gray-100 truncate">
                {tr(`موقع PBO ${pboLabel}`, `Position PBO ${pboLabel}`)}
              </h3>
              <p className="text-[11px] text-gray-400 truncate">
                {area?.code
                  ? tr(`الحي: ${area.code} • خاص بالعلبة`, `Zone : ${area.code} • Lié à la boîte`)
                  : tr('الموقع يخص صندوق PBO لا العطل', 'Position liée à la boîte PBO')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={tr('إغلاق', 'Fermer')}
            className="w-8 h-8 rounded-xl bg-navy-700/70 text-gray-400 hover:text-gray-200 flex items-center justify-center shrink-0"
          >
            <X size={16} />
          </button>
        </div>

        {!pbo ? (
          <div className="rounded-xl bg-amber-500/10 border border-amber-500/35 p-3.5 text-xs text-amber-200 leading-relaxed">
            {tr(
              `هذا العطل يحمل الرقم "${pboLabel}" كنص فقط غير مرتبط بعلبة PBO مسجلة. لأن الموقع يُحفظ للعلبة لا للعطل، اربط العطل بعلبة مسجلة من شاشة الأحياء أولاً.`,
              `Ce dérangement contient "${pboLabel}" en texte libre sans boîte PBO liée. Associez-le à une boîte dans l'onglet Zones d'abord.`
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {/* Current saved location summary */}
            <div className="rounded-xl bg-navy-900/70 border border-navy-700/60 p-3 text-[11px] space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-gray-400">{tr('الحالة', 'Statut')}</span>
                <span
                  className={`font-bold ${
                    pboHasLocation ? 'text-lime-400' : 'text-gray-500'
                  }`}
                >
                  {pboHasLocation ? tr('موقع مسجّل', 'Position enregistrée') : tr('غير مسجّل', 'Non enregistrée')}
                </span>
              </div>
              {pboHasLocation && statusDisplay && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-gray-400">{tr('نوع الموقع', 'Qualité')}</span>
                  <span className={`px-2 py-0.5 rounded-md border text-[10.5px] font-bold ${statusDisplay.className}`}>
                    {statusDisplay.label}
                  </span>
                </div>
              )}
              {pboHasLocation && savedLat !== null && savedLng !== null && (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-gray-400">{tr('الإحداثيات', 'Coordonnées')}</span>
                    <span dir="ltr" className="font-mono text-[11px] text-gray-100 tabular-nums">
                      {formatCoords(savedLat, savedLng)}
                    </span>
                  </div>
                  {typeof pbo.locationAccuracy === 'number' && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-gray-400">{tr('الدقة', 'Précision')}</span>
                      <span
                        className={`font-bold tabular-nums ${
                          savedLowAccuracy ? 'text-amber-300' : 'text-emerald-400'
                        }`}
                      >
                        ±{Math.round(pbo.locationAccuracy)} {tr('م', 'm')}
                      </span>
                    </div>
                  )}
                  {pbo.locationUpdatedAt && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-gray-400">{tr('تاريخ التسجيل', 'Enregistrée le')}</span>
                      <span className="text-gray-300 tabular-nums">
                        {formatRecordedAt(pbo.locationUpdatedAt, lang)}
                      </span>
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Persistent low accuracy warning when saved accuracy > 30m */}
            {pboHasLocation && savedLowAccuracy && !feedback && (
              <div className="rounded-xl bg-amber-500/10 border border-amber-500/35 px-3 py-2 text-[11px] text-amber-200 flex items-start gap-2 leading-relaxed">
                <TriangleAlert size={14} className="shrink-0 mt-0.5 text-amber-400" />
                <span>
                  {tr(
                    `تحذير: دقة هذا الموقع ±${Math.round(pbo.locationAccuracy ?? 0)} م (أسوأ من ${PBO_ACCURACY_WARNING_METERS} م).`,
                    `Attention : précision faible ±${Math.round(pbo.locationAccuracy ?? 0)} m (> ${PBO_ACCURACY_WARNING_METERS} m).`
                  )}
                </span>
              </div>
            )}

            {/* One-shot GPS button */}
            <button
              type="button"
              onClick={handleRecordGps}
              disabled={gpsLoading || saving}
              className="w-full min-h-[42px] rounded-xl bg-lime-400/15 border border-lime-400/50 text-lime-300 hover:bg-lime-400/20 text-xs font-extrabold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
            >
              <Crosshair size={15} />
              <span>
                {gpsLoading
                  ? tr('جارٍ تحديد موقع GPS...', 'Acquisition GPS...')
                  : tr('تسجيل موقعي الآن (GPS تلقائي)', 'Enregistrer ma position (GPS)')}
              </span>
            </button>

            {/* Manual input or Google Maps URL */}
            <div className="space-y-2 pt-1">
              <label className="text-[11px] font-semibold text-gray-300 flex items-center gap-1.5">
                <Link2 size={12} className="text-cyan-400" />
                <span>
                  {tr(
                    'إدخال يدوي أو لصق رابط Google Maps',
                    'Saisie manuelle ou lien Google Maps'
                  )}
                </span>
              </label>
              <input
                type="text"
                dir="ltr"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleSaveManual();
                }}
                placeholder="34.11234, 2.10456"
                className="w-full rounded-xl bg-navy-900/80 border border-navy-600/70 px-3 py-2.5 text-xs text-gray-100 placeholder:text-gray-500 focus:outline-none focus:border-cyan-400/70"
              />
              <button
                type="button"
                onClick={() => void handleSaveManual()}
                disabled={saving || gpsLoading}
                className="w-full min-h-[40px] rounded-xl bg-cyan-500/20 border border-cyan-400/50 text-cyan-200 hover:bg-cyan-500/25 text-xs font-bold transition-colors disabled:opacity-50"
              >
                {saving
                  ? tr('جارٍ الحفظ...', 'Enregistrement...')
                  : pboHasLocation
                    ? tr('تحديث الموقع', 'Mettre à jour')
                    : tr('حفظ الموقع', 'Enregistrer')}
              </button>
            </div>

            {/* Action row: Go to box (geo:) + Show on Map + Delete */}
            {pboHasLocation && (
              <div className="space-y-2 pt-1">
                {onShowOnMap && pbo && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onShowOnMap(pbo);
                    }}
                    className="w-full min-h-[40px] rounded-xl bg-navy-900/80 border border-cyan-400/50 text-cyan-200 hover:bg-cyan-500/15 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <MapIcon size={14} />
                    <span>{tr('عرض على الخريطة', 'Voir sur la carte')}</span>
                  </button>
                )}
                <div className="flex gap-2">
                {geoHref && (
                  <a
                    href={geoHref}
                    className="flex-1 min-h-[40px] rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/20 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Navigation size={14} />
                    <span>{tr('اذهب إلى العلبة', 'Aller à la boîte')}</span>
                  </a>
                )}

                {!confirmDelete ? (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    disabled={saving || gpsLoading}
                    className="min-h-[40px] px-3.5 rounded-xl bg-red-500/10 border border-red-500/35 text-red-300 hover:bg-red-500/15 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Trash2 size={14} />
                    <span>{tr('حذف', 'Supprimer')}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleDelete()}
                    disabled={saving || gpsLoading}
                    className="min-h-[40px] px-3.5 rounded-xl bg-red-500/25 border border-red-400/60 text-red-100 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Trash2 size={14} />
                    <span>{tr('تأكيد الحذف', 'Confirmer')}</span>
                  </button>
                )}
                </div>
              </div>
            )}

            {feedback && (
              <div
                className={`rounded-xl px-3 py-2.5 text-[11px] leading-relaxed border flex items-start gap-2 ${
                  feedback.type === 'success'
                    ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-200'
                    : feedback.type === 'warning'
                      ? 'bg-amber-500/10 border-amber-500/35 text-amber-200'
                      : 'bg-red-500/10 border-red-500/35 text-red-200'
                }`}
              >
                {feedback.type === 'success' ? (
                  <CheckCircle2 size={14} className="shrink-0 mt-0.5 text-emerald-400" />
                ) : (
                  <TriangleAlert
                    size={14}
                    className={`shrink-0 mt-0.5 ${
                      feedback.type === 'warning' ? 'text-amber-400' : 'text-red-400'
                    }`}
                  />
                )}
                <span>{feedback.text}</span>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modal, document.body) : modal;
}
