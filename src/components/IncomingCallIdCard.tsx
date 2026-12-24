import { useCallback, useEffect, useState } from 'react';
import {
  PhoneIncoming,
  PhoneOutgoing,
  ShieldCheck,
  ShieldAlert,
  BatteryCharging,
  BellRing,
  Search,
  Lock,
  Layers,
  EyeOff,
} from 'lucide-react';
import { useData } from '../context/DataContext';
import { useLanguage } from '../context/LanguageContext';
import {
  CALLER_ID_STATUS_EVENT,
  getCallerIdStatus,
  isCallerIdAndroidNative,
  openCallerIdBatterySettings,
  openCallerIdOverlaySettings,
  rebuildCallerIdIndex,
  requestCallerIdPermissions,
  requestOutgoingCallerIdPermissions,
  setCallerIdHideFullName,
  setCallerIdIncomingEnabled,
  setCallerIdOutgoingEnabled,
  testCallerIdNumber,
  type CallerIdNativeStatus,
} from '../lib/callerId';

type Feedback = {
  type: 'success' | 'warning' | 'error';
  text: string;
};

export function IncomingCallIdCard() {
  const { faults, areas, pbos } = useData();
  const { tr } = useLanguage();
  const isAndroid = isCallerIdAndroidNative();

  const [status, setStatus] = useState<CallerIdNativeStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [showOutgoingPrompt, setShowOutgoingPrompt] = useState(false);
  const [outgoingDeniedNotice, setOutgoingDeniedNotice] = useState(false);
  const [testPhone, setTestPhone] = useState('');
  const [testOutgoing, setTestOutgoing] = useState(false);
  const [testing, setTesting] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);

  const loadStatus = useCallback(async () => {
    if (!isAndroid) return;
    const next = await getCallerIdStatus();
    if (next) {
      setStatus(next);
      if (!next.outgoingPermissionMissing) {
        setOutgoingDeniedNotice(false);
      }
    }
  }, [isAndroid]);

  useEffect(() => {
    if (!isAndroid) return;
    void loadStatus();
    const onStatusEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<CallerIdNativeStatus | null>).detail;
      if (detail) {
        setStatus(detail);
        if (!detail.outgoingPermissionMissing) {
          setOutgoingDeniedNotice(false);
        }
      } else {
        void loadStatus();
      }
    };
    const onReturn = () => {
      if (document.visibilityState === 'visible') {
        void loadStatus();
      }
    };
    window.addEventListener(CALLER_ID_STATUS_EVENT, onStatusEvent);
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      window.removeEventListener(CALLER_ID_STATUS_EVENT, onStatusEvent);
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [isAndroid, loadStatus]);

  const handleToggleIncoming = async () => {
    if (!isAndroid || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const currentlyOn = Boolean(status?.incomingEnabled ?? status?.enabled);
      if (currentlyOn) {
        const next = await setCallerIdIncomingEnabled(false);
        if (next) setStatus(next);
        setFeedback({
          type: 'success',
          text: next?.outgoingEnabled
            ? tr(
                'تم تعطيل التعرف عند المكالمات الواردة. تبقى الصادرة مفعّلة.',
                'Identification des appels entrants désactivée. Les sortants restent actifs.'
              )
            : tr(
                'تم تعطيل الميزة ومسح قاعدة الأرقام المحلية (navio_caller_id.db).',
                'Fonction désactivée et base locale (navio_caller_id.db) supprimée.'
              ),
        });
      } else {
        await requestCallerIdPermissions();
        const enabledStatus = await setCallerIdIncomingEnabled(true);
        const syncedStatus = await rebuildCallerIdIndex(faults, areas, pbos);
        const finalStatus = syncedStatus ?? enabledStatus;
        if (finalStatus) setStatus(finalStatus);

        const missingPerms =
          !finalStatus?.readPhoneState ||
          !finalStatus?.readCallLog ||
          !finalStatus?.postNotifications;

        if (!finalStatus?.overlayPermission) {
          setFeedback({
            type: 'warning',
            text: tr(
              'تم تفعيل الواردة. لإظهار اسم الزبون فوق شاشة المكالمة، امنح صلاحية «العرض فوق التطبيقات الأخرى» أدناه (وإلا سيعمل الإشعار العادي كبديل).',
              'Entrants activés. Accordez la superposition ci-dessous pour la carte flottante.'
            ),
          });
        } else if (missingPerms) {
          setFeedback({
            type: 'warning',
            text: tr(
              'تم تفعيل الواردة وبناء الفهرس، لكن بعض الصلاحيات غير ممنوحة بعد. راجع حالة الصلاحيات أدناه.',
              'Entrants activés, mais certaines autorisations manquent encore.'
            ),
          });
        } else {
          setFeedback({
            type: 'success',
            text: tr(
              `تم تفعيل الواردة وفهرسة ${finalStatus?.indexedCount ?? 0} رقماً محلياً بنجاح.`,
              `Entrants activés avec ${finalStatus?.indexedCount ?? 0} numéro(s) indexé(s).`
            ),
          });
        }
      }
    } catch {
      setFeedback({
        type: 'error',
        text: tr(
          'تعذّر تحديث حالة المكالمات الواردة. حاول مرة أخرى.',
          'Impossible de mettre à jour les appels entrants.'
        ),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleOutgoing = async () => {
    if (!isAndroid || busy) return;
    const currentlyOn = Boolean(status?.outgoingEnabled);
    if (currentlyOn) {
      setBusy(true);
      setFeedback(null);
      setShowOutgoingPrompt(false);
      setOutgoingDeniedNotice(false);
      try {
        const next = await setCallerIdOutgoingEnabled(false);
        if (next) setStatus(next);
        setFeedback({
          type: 'success',
          text: next?.incomingEnabled
            ? tr(
                'تم تعطيل التعرف عند المكالمات الصادرة. تبقى الواردة تعمل كما هي.',
                'Appels sortants désactivés. Les entrants restent actifs.'
              )
            : tr(
                'تم تعطيل الميزة ومسح قاعدة الأرقام المحلية (navio_caller_id.db).',
                'Fonction désactivée et base locale (navio_caller_id.db) supprimée.'
              ),
        });
      } catch {
        setFeedback({
          type: 'error',
          text: tr(
            'تعذّر تعطيل المكالمات الصادرة.',
            'Impossible de désactiver les appels sortants.'
          ),
        });
      } finally {
        setBusy(false);
      }
      return;
    }

    setFeedback(null);
    setShowOutgoingPrompt(true);
  };

  const handleConfirmEnableOutgoing = async () => {
    if (!isAndroid || busy) return;
    setBusy(true);
    setFeedback(null);
    setShowOutgoingPrompt(false);
    try {
      const permStatus = await requestOutgoingCallerIdPermissions();
      const missingOutgoing = Boolean(
        permStatus
          ? permStatus.outgoingPermissionMissing ??
              (!permStatus.readPhoneState ||
                (!permStatus.processOutgoingCalls && !permStatus.readCallLog))
          : true
      );

      if (missingOutgoing) {
        const disabledStatus = await setCallerIdOutgoingEnabled(false);
        setStatus(disabledStatus ?? permStatus);
        setOutgoingDeniedNotice(true);
        setFeedback({
          type: 'warning',
          text: tr(
            'الصادرة غير مفعّلة: الصلاحية ناقصة',
            'Sortants désactivés : autorisation manquante'
          ),
        });
        return;
      }

      const enabledStatus = await setCallerIdOutgoingEnabled(true);
      const syncedStatus = await rebuildCallerIdIndex(faults, areas, pbos);
      const finalStatus = syncedStatus ?? enabledStatus;
      if (finalStatus) setStatus(finalStatus);
      setOutgoingDeniedNotice(false);

      if (!finalStatus?.overlayPermission) {
        setFeedback({
          type: 'warning',
          text: tr(
            'تم تفعيل الصادرة. لإظهار اسم الزبون فوق شاشة المكالمة، امنح صلاحية «العرض فوق التطبيقات الأخرى» أدناه.',
            'Sortants activés. Accordez la superposition pour la carte flottante.'
          ),
        });
      } else {
        setFeedback({
          type: 'success',
          text: tr(
            `تم تفعيل المكالمات الصادرة وفهرسة ${finalStatus?.indexedCount ?? 0} رقماً محلياً بنجاح.`,
            `Sortants activés avec ${finalStatus?.indexedCount ?? 0} numéro(s) indexé(s).`
          ),
        });
      }
    } catch {
      setFeedback({
        type: 'error',
        text: tr(
          'تعذّر تفعيل المكالمات الصادرة. حاول مرة أخرى.',
          "Impossible d'activer les appels sortants."
        ),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleHideName = async () => {
    if (!isAndroid || busy) return;
    setBusy(true);
    try {
      const next = await setCallerIdHideFullName(!status?.hideFullName);
      if (next) setStatus(next);
    } catch {
      setFeedback({
        type: 'error',
        text: tr('تعذّر حفظ إعداد الخصوصية.', 'Impossible de sauvegarder le paramètre.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleOpenOverlaySettings = async () => {
    if (!isAndroid) return;
    const opened = await openCallerIdOverlaySettings();
    if (!opened) {
      setFeedback({
        type: 'error',
        text: tr(
          'تعذّر فتح صفحة إعدادات العرض فوق التطبيقات الأخرى. افتحها يدوياً من إعدادات الهاتف.',
          "Impossible d'ouvrir les paramètres de superposition."
        ),
      });
    }
  };

  const handleRequestPermissions = async () => {
    if (!isAndroid || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const next = status?.outgoingEnabled || showOutgoingPrompt || outgoingDeniedNotice
        ? await requestOutgoingCallerIdPermissions()
        : await requestCallerIdPermissions();
      if (next) setStatus(next);
      if (next?.readPhoneState && next?.readCallLog && next?.postNotifications) {
        setFeedback({
          type: 'success',
          text: tr('تم منح جميع الصلاحيات المطلوبة.', 'Toutes les autorisations sont accordées.'),
        });
      } else {
        setFeedback({
          type: 'warning',
          text: tr(
            'ما زالت هناك صلاحية مرفوضة. يمكنك تفعيلها من إعدادات التطبيق في Android.',
            'Une autorisation est toujours refusée. Activez-la dans les paramètres Android.'
          ),
        });
      }
    } catch {
      setFeedback({
        type: 'error',
        text: tr('تعذّر طلب الصلاحيات.', 'Impossible de demander les autorisations.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleOpenBatterySettings = async () => {
    if (!isAndroid) return;
    const opened = await openCallerIdBatterySettings();
    if (!opened) {
      setFeedback({
        type: 'error',
        text: tr(
          'تعذّر فتح إعدادات البطارية تلقائياً. افتحها يدوياً من إعدادات الهاتف.',
          "Impossible d'ouvrir les paramètres de batterie automatiquement."
        ),
      });
    }
  };

  const handleTest = async () => {
    if (!isAndroid || testing) return;
    const raw = testPhone.trim();
    if (!raw) {
      setFeedback({
        type: 'warning',
        text: tr('أدخل رقم هاتف للاختبار أولاً.', 'Saisissez un numéro de téléphone à tester.'),
      });
      return;
    }
    setTesting(true);
    setFeedback(null);
    try {
      const res = await testCallerIdNumber(raw, testOutgoing);
      if (!res) return;
      if (!res.enabled) {
        setFeedback({
          type: 'warning',
          text: tr(
            'فعّل خيار المكالمات الواردة أو الصادرة أولاً ليتم بناء فهرس الأرقام المحلي.',
            "Activez d'abord les appels entrants ou sortants pour créer l'index."
          ),
        });
      } else if (!res.matched) {
        setFeedback({
          type: 'warning',
          text: tr(
            `لم يُعثر على الرقم (${res.normalizedPhone}) ضمن ${res.indexedCount} رقماً مفهرساً.`,
            `Numéro (${res.normalizedPhone}) introuvable parmi ${res.indexedCount} numéro(s) indexé(s).`
          ),
        });
      } else if (res.overlayShown) {
        setFeedback({
          type: 'success',
          text: tr(
            `تم عرض بطاقة ${testOutgoing ? '«مكالمة صادرة»' : '«مكالمة واردة»'} للرقم (${res.normalizedPhone}). يمكنك سحبها أو إزاحتها جانباً للإغلاق.`,
            `Carte flottante affichée pour (${res.normalizedPhone}).`
          ),
        });
      } else if (!res.notificationPosted) {
        setFeedback({
          type: 'warning',
          text: tr(
            `تم العثور على الزبون (${res.customerName || 'زبون عطل'}) لكن صلاحية الإشعارات والبطاقة العائمة مرفوضة.`,
            `Client trouvé (${res.customerName || 'زبون عطل'}), mais notifications/superposition refusées.`
          ),
        });
      } else {
        setFeedback({
          type: 'success',
          text: tr(
            `تم العثور على الرقم (${res.normalizedPhone}) وإرسال الإشعار العادي (امنح صلاحية العرض فوق التطبيقات للبطاقة العائمة).`,
            `Numéro (${res.normalizedPhone}) trouvé et notification envoyée.`
          ),
        });
      }
    } catch {
      setFeedback({
        type: 'error',
        text: tr(
          'تأكد من إدخال رقم هاتف صحيح ثم أعد المحاولة.',
          'Vérifiez le numéro saisi puis réessayez.'
        ),
      });
    } finally {
      setTesting(false);
    }
  };

  const incomingEnabled = Boolean(status?.incomingEnabled ?? status?.enabled);
  const outgoingEnabled = Boolean(status?.outgoingEnabled);
  const enabled = incomingEnabled || outgoingEnabled;
  const overlayGranted = Boolean(status?.overlayPermission);
  const hideFullName = Boolean(status?.hideFullName);
  const outgoingMissingPerm = Boolean(
    status?.outgoingPermissionMissing ??
      (!status?.readPhoneState || (!status?.processOutgoingCalls && !status?.readCallLog))
  );
  const allPermsGranted = Boolean(
    status?.readPhoneState && status?.readCallLog && status?.postNotifications
  );

  const permissionItems = [
    {
      key: 'overlayPermission',
      label: tr('العرض فوق التطبيقات الأخرى (البطاقة العائمة)', 'Superposition (carte flottante)'),
      granted: overlayGranted,
    },
    {
      key: 'readPhoneState',
      label: tr('حالة المكالمات (READ_PHONE_STATE)', 'État d’appel (READ_PHONE_STATE)'),
      granted: Boolean(status?.readPhoneState),
    },
    {
      key: 'readCallLog',
      label: tr('معرفة الرقم (READ_CALL_LOG)', 'Numéro (READ_CALL_LOG)'),
      granted: Boolean(status?.readCallLog),
    },
    {
      key: 'processOutgoingCalls',
      label: tr('المكالمات الصادرة (PROCESS_OUTGOING_CALLS)', 'Appels sortants (PROCESS_OUTGOING_CALLS)'),
      granted: Boolean(status?.processOutgoingCalls),
    },
    {
      key: 'postNotifications',
      label: tr('إظهار الإشعارات (POST_NOTIFICATIONS)', 'Notifications (POST_NOTIFICATIONS)'),
      granted: Boolean(status?.postNotifications),
    },
  ];

  return (
    <div className="card p-4 mb-4">
      <div className="flex items-center gap-3 mb-3">
        <div className="w-10 h-10 rounded-xl bg-cyan-500/15 text-cyan-400 flex items-center justify-center shrink-0">
          <PhoneIncoming size={19} />
        </div>
        <div className="min-w-0">
          <p className="text-sm font-bold text-gray-100">
            {tr('التعرّف على المتصل من الأعطال', 'Identification des appels (pannes)')}
          </p>
          <p className="text-[11px] text-gray-400 mt-0.5 leading-snug">
            {tr(
              'بطاقة عائمة فوق شاشة المكالمة بالاسم والحي وPBO والحالة (دون إنترنت)',
              'Carte flottante au-dessus de l’appel (hors ligne)'
            )}
          </p>
        </div>
      </div>

      {!isAndroid ? (
        <div className="rounded-xl bg-navy-900/60 border border-navy-700/60 p-3 text-[11px] text-gray-400 leading-relaxed">
          {tr(
            'هذه الميزة تعمل فقط في نسخة تطبيق Android (APK)، دون إنترنت وبالتوازي مع Truecaller.',
            'Cette fonction est disponible uniquement dans l’application Android (APK), hors ligne et sans conflit avec Truecaller.'
          )}
        </div>
      ) : (
        <>
          {/* Independent toggles: Incoming & Outgoing (both OFF by default) */}
          <div className="space-y-2 mb-3">
            <div className="rounded-xl bg-navy-900/60 border border-navy-700/60 px-3 py-2.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <PhoneIncoming size={15} className="text-cyan-400 shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-bold text-gray-100 truncate">
                    {tr('عند المكالمات الواردة', 'Appels entrants')}
                  </p>
                  <p className="text-[10px] text-gray-400 truncate">
                    {tr('تظهر البطاقة عند رنين زبون مسجل', 'Affiche la carte quand un client appelle')}
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={incomingEnabled}
                disabled={busy}
                aria-label={tr('عند المكالمات الواردة', 'Appels entrants')}
                onClick={() => void handleToggleIncoming()}
                className={`relative w-11 h-6 rounded-full transition-colors shrink-0 disabled:opacity-45 ${
                  incomingEnabled ? 'bg-cyan-500' : 'bg-navy-700 border border-navy-600'
                }`}
              >
                <span
                  className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-all ${
                    incomingEnabled ? 'end-0.5' : 'start-0.5'
                  }`}
                />
              </button>
            </div>

            <div className="rounded-xl bg-navy-900/60 border border-navy-700/60 px-3 py-2.5">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <PhoneOutgoing size={15} className="text-emerald-400 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-gray-100 truncate">
                      {tr('عند المكالمات الصادرة', 'Appels sortants')}
                    </p>
                    <p className="text-[10px] text-gray-400 truncate">
                      {tr('تظهر البطاقة حين تتصل أنت بزبون عطل', 'Affiche la carte quand vous appelez un client')}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={outgoingEnabled}
                  disabled={busy}
                  aria-label={tr('عند المكالمات الصادرة', 'Appels sortants')}
                  onClick={() => void handleToggleOutgoing()}
                  className={`relative w-11 h-6 rounded-full transition-colors shrink-0 disabled:opacity-45 ${
                    outgoingEnabled ? 'bg-emerald-500' : 'bg-navy-700 border border-navy-600'
                  }`}
                >
                  <span
                    className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-all ${
                      outgoingEnabled ? 'end-0.5' : 'start-0.5'
                    }`}
                  />
                </button>
              </div>

              {(outgoingDeniedNotice || (outgoingEnabled && outgoingMissingPerm)) && (
                <div className="mt-2 rounded-lg bg-amber-500/12 border border-amber-500/35 px-2.5 py-1.5 text-[10.5px] font-semibold text-amber-200">
                  {tr(
                    'الصادرة غير مفعّلة: الصلاحية ناقصة',
                    'Sortants désactivés : autorisation manquante'
                  )}
                </div>
              )}

              {showOutgoingPrompt && (
                <div className="mt-2.5 rounded-xl bg-emerald-500/10 border border-emerald-400/40 p-2.5 space-y-2">
                  <p className="text-[11px] font-bold text-emerald-100 leading-snug">
                    {tr(
                      'لمعرفة الرقم الذي أتصل به وإظهار بيانات الزبون',
                      'Pour identifier le numéro composé et afficher le client'
                    )}
                  </p>
                  <p className="text-[10px] text-gray-300 leading-snug">
                    {tr(
                      'سيطلب التطبيق صلاحية المكالمات الصادرة فقط الآن. لا يُخزَّن سجل المكالمات ويُقرأ الرقم محلياً لحظة المطابقة فقط، وتبقى الواردة تعمل كما هي إن رفضت.',
                      "L'application demande les autorisations sortantes uniquement maintenant. Aucun historique n'est enregistré."
                    )}
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleConfirmEnableOutgoing()}
                      className="flex-1 min-h-[34px] rounded-lg bg-emerald-500/25 border border-emerald-400/60 text-emerald-100 text-[11px] font-extrabold hover:bg-emerald-500/30 transition-colors disabled:opacity-50"
                    >
                      {tr('متابعة وتفعيل الصادرة', 'Continuer et activer')}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setShowOutgoingPrompt(false)}
                      className="px-3 min-h-[34px] rounded-lg bg-navy-800 border border-navy-600 text-gray-300 text-[11px] font-semibold hover:bg-navy-700 transition-colors disabled:opacity-50"
                    >
                      {tr('إلغاء', 'Annuler')}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Overlay permission prompt when feature is enabled & permission not granted */}
          {enabled && !overlayGranted && (
            <div className="rounded-xl bg-cyan-500/12 border border-cyan-400/50 p-3 mb-3 space-y-2">
              <div className="flex items-start gap-2">
                <Layers size={15} className="text-cyan-300 shrink-0 mt-0.5" />
                <div className="min-w-0 space-y-0.5">
                  <p className="text-xs font-extrabold text-cyan-100">
                    {tr('لإظهار اسم الزبون فوق شاشة المكالمة', 'Afficher le client au-dessus de l’appel')}
                  </p>
                  <p className="text-[10.5px] text-gray-300 leading-snug">
                    {tr(
                      'اسمح لتطبيق NAVIO بـ «العرض فوق التطبيقات الأخرى» لتظهر البطاقة العائمة القابلة للسحب. وإن لم تُمنح الصلاحية فتبقى الميزة تعمل بالإشعار العادي كبديل.',
                      'Autorisez « Afficher par-dessus les autres applications ». Sinon, la notification normale reste active.'
                    )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleOpenOverlaySettings()}
                className="w-full min-h-[38px] rounded-xl bg-cyan-500/25 border border-cyan-400/65 text-cyan-100 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 hover:bg-cyan-500/30 transition-colors"
              >
                <Layers size={14} />
                <span>{tr('فتح إعدادات «العرض فوق التطبيقات الأخرى»', 'Ouvrir les paramètres de superposition')}</span>
              </button>
            </div>
          )}

          {/* Privacy & behavior summary */}
          <div className="rounded-xl bg-navy-900/70 border border-navy-700/60 p-3 space-y-1.5 text-[11px] mb-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-gray-400">{tr('الحالة', 'Statut')}</span>
              <span className={`font-bold ${enabled ? 'text-emerald-400' : 'text-gray-500'}`}>
                {enabled
                  ? overlayGranted
                    ? tr('مفعّلة (بطاقة عائمة)', 'Activée (carte flottante)')
                    : tr('مفعّلة (إشعار عادي بديل)', 'Activée (notification)')
                  : tr('معطّلة (القاعدة محذوفة)', 'Désactivée (base supprimée)')}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-gray-400">{tr('الأرقام المفهرسة محلياً', 'Numéros indexés')}</span>
              <span className="font-bold text-gray-200 tabular-nums">{status?.indexedCount ?? 0}</span>
            </div>
            <div className="flex items-center gap-1.5 pt-1 text-[10px] text-gray-400 border-t border-navy-700/50">
              <Lock size={12} className="text-cyan-400 shrink-0" />
              <span>
                {tr(
                  'كل شيء محلي ولا يُحفَظ سجل المكالمات أو جهات الاتصال. عند قفل الهاتف لا يظهر الاسم ولا البطاقة العائمة، ويُكتفى بـ «زبون عطل» في الإشعار العادي.',
                  'Tout reste local sans historique d’appels ni contacts. Téléphone verrouillé : seul « زبون عطل » s’affiche.'
                )}
              </span>
            </div>
          </div>

          {/* Privacy toggle: Hide full name in card */}
          <div className="rounded-xl bg-navy-900/60 border border-navy-700/60 px-3 py-2.5 mb-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <EyeOff size={15} className="text-cyan-400 shrink-0" />
              <div className="min-w-0">
                <p className="text-[11.5px] font-bold text-gray-200 truncate">
                  {tr('إخفاء الاسم الكامل في البطاقة', 'Masquer le nom complet')}
                </p>
                <p className="text-[10px] text-gray-400 truncate">
                  {tr('يعرض الحي والصندوق فقط', 'Affiche la zone et le PBO uniquement')}
                </p>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={hideFullName}
              disabled={busy}
              aria-label={tr('إخفاء الاسم الكامل في البطاقة', 'Masquer le nom complet')}
              onClick={() => void handleToggleHideName()}
              className={`relative w-10 h-6 rounded-full transition-colors shrink-0 disabled:opacity-45 ${
                hideFullName ? 'bg-cyan-500' : 'bg-navy-700 border border-navy-600'
              }`}
            >
              <span
                className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-all ${
                  hideFullName ? 'end-0.5' : 'start-0.5'
                }`}
              />
            </button>
          </div>

          {/* Permissions status list */}
          <div className="rounded-xl bg-navy-900/50 border border-navy-700/60 p-3 mb-3 space-y-2">
            <p className="text-[11px] font-bold text-gray-300">
              {tr('حالة الصلاحيات', 'État des autorisations')}
            </p>
            {permissionItems.map((perm) => (
              <div key={perm.key} className="flex items-center justify-between gap-2 text-[11px]">
                <span className="text-gray-400 truncate">{perm.label}</span>
                <span
                  className={`inline-flex items-center gap-1 font-bold shrink-0 ${
                    perm.granted ? 'text-emerald-400' : 'text-amber-400'
                  }`}
                >
                  {perm.granted ? <ShieldCheck size={13} /> : <ShieldAlert size={13} />}
                  {perm.granted ? tr('ممنوحة', 'Accordée') : tr('غير ممنوحة', 'Non accordée')}
                </span>
              </div>
            ))}

            <div className="flex flex-col gap-1.5 pt-1">
              {!overlayGranted && (
                <button
                  type="button"
                  onClick={() => void handleOpenOverlaySettings()}
                  className="w-full min-h-[36px] rounded-xl bg-cyan-500/12 border border-cyan-400/40 text-cyan-200 text-xs font-semibold inline-flex items-center justify-center gap-2 hover:bg-cyan-500/20 transition-colors"
                >
                  <Layers size={14} />
                  <span>{tr('تفعيل العرض فوق التطبيقات الأخرى', 'Activer la superposition')}</span>
                </button>
              )}
              {!allPermsGranted && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleRequestPermissions()}
                  className="w-full min-h-[36px] rounded-xl bg-amber-500/10 border border-amber-500/35 text-amber-200 text-xs font-semibold inline-flex items-center justify-center gap-2 hover:bg-amber-500/15 transition-colors disabled:opacity-50"
                >
                  <BellRing size={14} />
                  <span>{tr('منح الصلاحيات الناقصة', 'Accorder les autorisations')}</span>
                </button>
              )}
            </div>
          </div>

          {/* Battery & background settings button */}
          <button
            type="button"
            onClick={() => void handleOpenBatterySettings()}
            className="w-full mb-3 min-h-[40px] rounded-xl bg-navy-900/70 border border-navy-600/70 hover:border-cyan-500/40 text-gray-200 text-xs font-semibold px-3 flex items-center justify-between gap-2 transition-colors"
          >
            <span className="inline-flex items-center gap-2 min-w-0">
              <BatteryCharging size={15} className="text-cyan-400 shrink-0" />
              <span className="truncate">
                {tr('إعدادات البطارية والعمل في الخلفية', 'Batterie et arrière-plan')}
              </span>
            </span>
            <span
              className={`text-[10px] font-bold shrink-0 ${
                status?.ignoringBatteryOptimizations ? 'text-emerald-400' : 'text-amber-400'
              }`}
            >
              {status?.ignoringBatteryOptimizations
                ? tr('بدون قيود', 'Libre')
                : tr('مقيّدة', 'Restreinte')}
            </span>
          </button>

          {/* Test Lookup */}
          <div className="pt-3 border-t border-navy-700/60">
            <div className="flex items-center justify-between gap-2 mb-2">
              <p className="text-[11px] font-semibold text-gray-300">
                {tr('اختبار رقم (+213 أو 0)', 'Tester un numéro (+213 ou 0)')}
              </p>
              <div className="inline-flex rounded-lg bg-navy-900/80 border border-navy-700/70 p-0.5 text-[10px] font-bold">
                <button
                  type="button"
                  onClick={() => setTestOutgoing(false)}
                  className={`px-2 py-0.5 rounded-md transition-colors ${
                    !testOutgoing ? 'bg-cyan-500/25 text-cyan-200' : 'text-gray-400'
                  }`}
                >
                  {tr('واردة', 'Entrant')}
                </button>
                <button
                  type="button"
                  onClick={() => setTestOutgoing(true)}
                  className={`px-2 py-0.5 rounded-md transition-colors ${
                    testOutgoing ? 'bg-emerald-500/25 text-emerald-200' : 'text-gray-400'
                  }`}
                >
                  {tr('صادرة', 'Sortant')}
                </button>
              </div>
            </div>
            <div className="flex gap-2">
              <input
                type="tel"
                dir="ltr"
                value={testPhone}
                onChange={(e) => setTestPhone(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleTest();
                }}
                placeholder="+213550123456"
                className="flex-1 min-w-0 rounded-xl bg-navy-900/80 border border-navy-600/70 px-3 py-2 text-xs text-gray-100 placeholder:text-gray-500 focus:outline-none focus:border-cyan-400/70"
              />
              <button
                type="button"
                disabled={testing}
                onClick={() => void handleTest()}
                className="min-h-[38px] px-4 rounded-xl bg-cyan-500/20 border border-cyan-400/50 text-cyan-200 text-xs font-bold inline-flex items-center justify-center gap-1.5 hover:bg-cyan-500/25 transition-colors disabled:opacity-50 shrink-0"
              >
                <Search size={14} />
                <span>{testing ? tr('جارٍ...', '...') : tr('اختبار', 'Tester')}</span>
              </button>
            </div>
          </div>

          {feedback && (
            <div
              className={`mt-3 rounded-xl px-3 py-2.5 text-[11px] leading-relaxed border ${
                feedback.type === 'success'
                  ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-200'
                  : feedback.type === 'warning'
                    ? 'bg-amber-500/10 border-amber-500/35 text-amber-200'
                    : 'bg-red-500/10 border-red-500/35 text-red-200'
              }`}
            >
              {feedback.text}
            </div>
          )}
        </>
      )}
    </div>
  );
}
