import { useCallback, useEffect, useState } from 'react';
import {
  PhoneIncoming,
  ShieldCheck,
  ShieldAlert,
  BatteryCharging,
  BellRing,
  Search,
  Lock,
} from 'lucide-react';
import { useData } from '../context/DataContext';
import { useLanguage } from '../context/LanguageContext';
import {
  CALLER_ID_STATUS_EVENT,
  getCallerIdStatus,
  isCallerIdAndroidNative,
  openCallerIdBatterySettings,
  rebuildCallerIdIndex,
  requestCallerIdPermissions,
  setCallerIdEnabled,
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
  const [testPhone, setTestPhone] = useState('');
  const [testing, setTesting] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);

  const loadStatus = useCallback(async () => {
    if (!isAndroid) return;
    const next = await getCallerIdStatus();
    if (next) setStatus(next);
  }, [isAndroid]);

  useEffect(() => {
    if (!isAndroid) return;
    void loadStatus();
    const onStatusEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<CallerIdNativeStatus | null>).detail;
      if (detail) {
        setStatus(detail);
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

  const handleToggle = async () => {
    if (!isAndroid || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const currentlyEnabled = Boolean(status?.enabled);
      if (currentlyEnabled) {
        const next = await setCallerIdEnabled(false);
        if (next) setStatus(next);
        setFeedback({
          type: 'success',
          text: tr(
            'تم تعطيل الميزة ومسح قاعدة الأرقام المحلية (navio_caller_id.db).',
            'Fonction désactivée et base locale (navio_caller_id.db) supprimée.'
          ),
        });
      } else {
        await requestCallerIdPermissions();
        const enabledStatus = await setCallerIdEnabled(true);
        const syncedStatus = await rebuildCallerIdIndex(faults, areas, pbos);
        const finalStatus = syncedStatus ?? enabledStatus;
        if (finalStatus) setStatus(finalStatus);

        const missingPerms =
          !finalStatus?.readPhoneState ||
          !finalStatus?.readCallLog ||
          !finalStatus?.postNotifications;

        if (missingPerms) {
          setFeedback({
            type: 'warning',
            text: tr(
              'تم تفعيل الميزة وبناء الفهرس، لكن بعض الصلاحيات غير ممنوحة بعد. راجع حالة الصلاحيات أدناه.',
              'Fonction activée et index créé, mais certaines autorisations manquent encore.'
            ),
          });
        } else {
          setFeedback({
            type: 'success',
            text: tr(
              `تم تفعيل الميزة وفهرسة ${finalStatus?.indexedCount ?? 0} رقماً محلياً بنجاح.`,
              `Fonction activée avec ${finalStatus?.indexedCount ?? 0} numéro(s) indexé(s).`
            ),
          });
        }
      }
    } catch {
      setFeedback({
        type: 'error',
        text: tr(
          'تعذّر تحديث حالة ميزة التعرّف على المتصل. حاول مرة أخرى.',
          "Impossible de mettre à jour l'identification d'appel. Réessayez."
        ),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRequestPermissions = async () => {
    if (!isAndroid || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const next = await requestCallerIdPermissions();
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
            "Une autorisation est toujours refusée. Activez-la dans les paramètres Android."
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
      const res = await testCallerIdNumber(raw);
      if (!res) return;
      if (!res.enabled) {
        setFeedback({
          type: 'warning',
          text: tr(
            'الميزة معطّلة حالياً. فعّلها أولاً ليتم بناء فهرس الأرقام المحلي.',
            "La fonction est désactivée. Activez-la d'abord pour créer l'index."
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
      } else if (!res.notificationPosted) {
        setFeedback({
          type: 'warning',
          text: tr(
            `تم العثور على الزبون (${res.customerName || 'زبون عطل'}) لكن إذن الإشعارات مرفوض.`,
            `Client trouvé (${res.customerName || 'زبون عطل'}), mais les notifications sont bloquées.`
          ),
        });
      } else {
        setFeedback({
          type: 'success',
          text: tr(
            `تم العثور على الرقم (${res.normalizedPhone}) وإرسال إشعار الاختبار بنجاح.`,
            `Numéro (${res.normalizedPhone}) trouvé et notification de test envoyée.`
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

  const enabled = Boolean(status?.enabled);
  const allPermsGranted = Boolean(
    status?.readPhoneState && status?.readCallLog && status?.postNotifications
  );

  const permissionItems = [
    {
      key: 'readPhoneState',
      label: tr('حالة المكالمات (READ_PHONE_STATE)', 'État d’appel (READ_PHONE_STATE)'),
      granted: Boolean(status?.readPhoneState),
    },
    {
      key: 'readCallLog',
      label: tr('معرفة الرقم الوارد (READ_CALL_LOG)', 'Numéro entrant (READ_CALL_LOG)'),
      granted: Boolean(status?.readCallLog),
    },
    {
      key: 'postNotifications',
      label: tr('إظهار الإشعارات (POST_NOTIFICATIONS)', 'Notifications (POST_NOTIFICATIONS)'),
      granted: Boolean(status?.postNotifications),
    },
  ];

  return (
    <div className="card p-4 mb-4">
      <div className="flex items-start justify-between gap-3 mb-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-cyan-500/15 text-cyan-400 flex items-center justify-center shrink-0">
            <PhoneIncoming size={19} />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-bold text-gray-100">
              {tr('التعرّف على المتصل من الأعطال', 'Identification des appels (pannes)')}
            </p>
            <p className="text-[11px] text-gray-400 mt-0.5 leading-snug">
              {tr(
                'إشعار محلي باسم الزبون والحي وPBO والحالة عند ورود مكالمة',
                'Notification locale avec client, zone, PBO et statut à l’appel'
              )}
            </p>
          </div>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          disabled={!isAndroid || busy}
          aria-label={tr('تفعيل التعرّف على المتصل', "Activer l'identification des appels")}
          onClick={() => void handleToggle()}
          className={`relative w-12 h-7 rounded-full transition-colors shrink-0 disabled:opacity-45 ${
            enabled ? 'bg-cyan-500' : 'bg-navy-700 border border-navy-600'
          }`}
        >
          <span
            className={`absolute top-1 w-5 h-5 rounded-full bg-white shadow transition-all ${
              enabled ? 'end-1' : 'start-1'
            }`}
          />
        </button>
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
          {/* Privacy & behavior summary */}
          <div className="rounded-xl bg-navy-900/70 border border-navy-700/60 p-3 space-y-1.5 text-[11px] mb-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-gray-400">{tr('الحالة', 'Statut')}</span>
              <span className={`font-bold ${enabled ? 'text-emerald-400' : 'text-gray-500'}`}>
                {enabled ? tr('مفعّلة', 'Activée') : tr('معطّلة (القاعدة محذوفة)', 'Désactivée (base supprimée)')}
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
                  'على شاشة القفل يظهر «زبون عطل» فقط دون الاسم. لا تعارض مع Truecaller.',
                  'Sur l’écran verrouillé, seul « زبون عطل » est affiché. Sans conflit avec Truecaller.'
                )}
              </span>
            </div>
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
                  {perm.granted ? tr('ممنوحة', 'Accordée') : tr('مرفوضة', 'Refusée')}
                </span>
              </div>
            ))}

            {!allPermsGranted && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRequestPermissions()}
                className="w-full mt-1 min-h-[36px] rounded-xl bg-amber-500/10 border border-amber-500/35 text-amber-200 text-xs font-semibold inline-flex items-center justify-center gap-2 hover:bg-amber-500/15 transition-colors disabled:opacity-50"
              >
                <BellRing size={14} />
                <span>{tr('منح الصلاحيات الناقصة', 'Accorder les autorisations')}</span>
              </button>
            )}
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
            <p className="text-[11px] font-semibold text-gray-300 mb-2">
              {tr('اختبار رقم وارد (+213 أو 0)', 'Tester un numéro (+213 ou 0)')}
            </p>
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
