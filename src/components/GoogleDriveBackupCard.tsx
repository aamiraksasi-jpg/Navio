import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Cloud,
  CloudOff,
  CloudUpload,
  Copy,
  Download,
  FolderCheck,
  Loader2,
  LogOut,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
  TriangleAlert,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { exportBackup, restoreBackup } from '../lib/repo';
import { buildBackupFileName } from '../lib/backupExport';
import { getSavedLanguage } from '../lib/i18n';
import { recordBackupCompleted, type BackupReminderState } from '../lib/backupReminder';
import {
  GoogleDriveAuthError,
  clearGoogleDriveAccessToken,
  getGoogleDriveAccessToken,
  googleDriveSignIn,
  googleDriveSignOut,
  initGoogleDriveAuth,
  type GoogleDriveAccount,
} from '../lib/googleDriveAuth';
import {
  DRIVE_BACKUP_SETTINGS_EVENT,
  DRIVE_INTERVAL_OPTIONS,
  DriveAuthError,
  DriveIntegrityError,
  DriveOfflineError,
  NAVIO_DRIVE_FOLDER_NAME,
  deleteDriveBackup,
  downloadAndVerifyDriveBackup,
  ensureNavioFolder,
  formatByteSize,
  isBrowserOnline,
  isDriveAutoBackupDue,
  listDriveBackups,
  loadDriveBackupSettings,
  recordDriveBackupSuccess,
  updateDriveBackupSettings,
  uploadVerifiedBackupToDrive,
  type DriveAutoBackupIntervalDays,
  type DriveBackupFile,
  type DriveBackupSettings,
  type DriveFolder,
} from '../lib/googleDriveService';

interface GoogleDriveBackupCardProps {
  totalRecords: number;
  onRestored: () => Promise<void>;
  onBackupCompleted?: (nextReminder: BackupReminderState) => void;
}

function triggerFileDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function formatDateTime(value: string | number | undefined | null, lang: 'ar' | 'fr'): string {
  if (!value) return '—';
  const date = typeof value === 'number' ? new Date(value) : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  try {
    return new Intl.DateTimeFormat(lang === 'fr' ? 'fr-FR' : 'ar-u-nu-latn', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  } catch {
    return date.toLocaleString();
  }
}

function GoogleLogoSvg() {
  return (
    <svg
      version="1.1"
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 48 48"
      className="w-[18px] h-[18px] shrink-0 block"
      aria-hidden="true"
    >
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
      <path fill="none" d="M0 0h48v48H0z" />
    </svg>
  );
}

export function GoogleDriveBackupCard({
  totalRecords,
  onRestored,
  onBackupCompleted,
}: GoogleDriveBackupCardProps) {
  const { lang, setLang, t, tr } = useLanguage();

  const [isOnline, setIsOnline] = useState<boolean>(() => isBrowserOnline());
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [user, setUser] = useState<GoogleDriveAccount | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [isSigningIn, setIsSigningIn] = useState(false);

  const [folder, setFolder] = useState<DriveFolder | null>(null);
  const [backups, setBackups] = useState<DriveBackupFile[]>([]);
  const [isLoadingList, setIsLoadingList] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [needsReconnect, setNeedsReconnect] = useState(false);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [authDiagnostic, setAuthDiagnostic] = useState<{ packageName: string; sha1: string } | null>(null);
  const [copiedSha1, setCopiedSha1] = useState(false);
  const [incompleteUploadId, setIncompleteUploadId] = useState<string | null>(null);

  const [settings, setSettings] = useState<DriveBackupSettings>(() => loadDriveBackupSettings());

  // Mandatory explicit confirmation dialogs before mutating Drive or replacing local DB
  const [confirmRestoreFile, setConfirmRestoreFile] = useState<DriveBackupFile | null>(null);
  const [confirmDeleteFile, setConfirmDeleteFile] = useState<DriveBackupFile | null>(null);
  const [confirmDeleteIncompleteId, setConfirmDeleteIncompleteId] = useState<string | null>(null);

  const autoBackupAttemptedRef = useRef(false);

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
    const syncSettings = () => setSettings(loadDriveBackupSettings());
    window.addEventListener(DRIVE_BACKUP_SETTINGS_EVENT, syncSettings);
    window.addEventListener('storage', syncSettings);
    return () => {
      window.removeEventListener(DRIVE_BACKUP_SETTINGS_EVENT, syncSettings);
      window.removeEventListener('storage', syncSettings);
    };
  }, []);

  const handleAuthExpired = useCallback(() => {
    clearGoogleDriveAccessToken();
    setToken(null);
    setFolder(null);
    setNeedsReconnect(true);
    setFeedback({
      type: 'error',
      text: tr(
        'انتهت صلاحية جلسة Google Drive. أعد تسجيل الدخول للمتابعة (العمل المحلي مستمر دون انقطاع).',
        'La session Google Drive a expiré. Reconnectez-vous pour continuer (le mode local reste actif).'
      ),
    });
  }, [tr]);

  const loadFolderAndBackups = useCallback(
    async (activeToken: string) => {
      if (!isBrowserOnline()) {
        setListError(
          tr(
            'أنت غير متصل بالإنترنت حالياً. تستمر قاعدة البيانات المحلية بالعمل بشكل طبيعي.',
            'Vous êtes hors ligne. La base locale continue de fonctionner normalement.'
          )
        );
        return;
      }
      setIsLoadingList(true);
      setListError(null);
      try {
        const navioFolder = await ensureNavioFolder(activeToken);
        setFolder(navioFolder);
        const files = await listDriveBackups(activeToken, navioFolder.id);
        setBackups(files);
        setNeedsReconnect(false);
      } catch (err) {
        if (err instanceof DriveAuthError) {
          handleAuthExpired();
        } else if (err instanceof DriveOfflineError) {
          setListError(
            tr(
              'لا يوجد اتصال بالإنترنت لعرض نسخ Google Drive.',
              'Pas de connexion Internet pour afficher les sauvegardes Drive.'
            )
          );
        } else {
          setListError(
            tr(
              'تعذّر قراءة مجلد NAVIO في Google Drive. حاول التحديث مرة أخرى.',
              'Impossible de lire le dossier NAVIO sur Google Drive. Réessayez.'
            )
          );
        }
      } finally {
        setIsLoadingList(false);
      }
    },
    [handleAuthExpired, tr]
  );

  useEffect(() => {
    const unsubscribe = initGoogleDriveAuth(
      (signedInUser, accessToken) => {
        setUser(signedInUser);
        setToken(accessToken);
        setNeedsReconnect(false);
        setIsCheckingAuth(false);
      },
      () => {
        setToken(null);
        setFolder(null);
        setIsCheckingAuth(false);
      }
    );
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (token && isOnline) {
      void loadFolderAndBackups(token);
    }
  }, [token, isOnline, loadFolderAndBackups]);

  const handleSignIn = async () => {
    if (!isOnline) {
      setFeedback({
        type: 'error',
        text: tr(
          'الاتصال بالإنترنت مطلوب لربط حساب Google Drive.',
          'Une connexion Internet est requise pour connecter Google Drive.'
        ),
      });
      return;
    }
    setIsSigningIn(true);
    setFeedback(null);
    setAuthDiagnostic(null);
    setCopiedSha1(false);
    setNeedsReconnect(false);
    try {
      const result = await googleDriveSignIn();
      setUser(result.user);
      setToken(result.accessToken);
      autoBackupAttemptedRef.current = false;
      setFeedback({
        type: 'success',
        text: tr(
          'تم ربط حساب Google Drive بنجاح وتجهيز الوصول لمجلد NAVIO فقط.',
          'Compte Google Drive connecté avec succès (accès limité au dossier NAVIO).'
        ),
      });
    } catch (err) {
      if (err instanceof GoogleDriveAuthError) {
        const codeTag =
          typeof err.statusCode === 'number' && err.statusCode >= 0
            ? `[${err.code} / ${err.statusCode}]`
            : `[${err.code}]`;
        if (err.code === 'DEVELOPER_ERROR') {
          if (err.sha1) {
            setAuthDiagnostic({
              packageName: err.packageName || 'com.fibernexa.app',
              sha1: err.sha1,
            });
          }
          setFeedback({
            type: 'error',
            text: tr(
              `يتطلب تطبيق Android تسجيل معرّف OAuth من نوع Android في Google Cloud لنطاق com.fibernexa.app مع بصمة SHA-1 أدناه وتفعيل Google Drive API. ${codeTag}`,
              `L’APK Android nécessite un ID client OAuth Android dans Google Cloud pour com.fibernexa.app avec l’empreinte SHA-1 ci-dessous et Google Drive API activée. ${codeTag}`
            ),
          });
        } else if (err.code === 'CANCELLED') {
          if (err.sha1) {
            setAuthDiagnostic({
              packageName: err.packageName || 'com.fibernexa.app',
              sha1: err.sha1,
            });
            setFeedback({
              type: 'error',
              text: tr(
                `تم إلغاء تسجيل الدخول أو رفضه من Google Play Services ${codeTag}. إن لم تقم بالإلغاء، تأكد في Google Cloud (مشروع lateral-store-q5zxv) من تفعيل Google Drive API، وإضافة معرّف OAuth Android باسم الحزمة وبصمة SHA-1 أدناه، وإضافة بريدك ضمن Test users.`,
                `Connexion annulée ou refusée par Google Play Services ${codeTag}. Vérifiez dans Google Cloud (lateral-store-q5zxv) que Google Drive API est activée, que le client OAuth Android utilise le package/SHA-1 ci-dessous et que votre compte est dans Test users.`
              ),
            });
          } else {
            setFeedback({
              type: 'error',
              text: tr(
                `تم إلغاء تسجيل الدخول إلى Google Drive. ${codeTag}`,
                `Connexion à Google Drive annulée. ${codeTag}`
              ),
            });
          }
        } else if (err.code === 'PLAY_SERVICES_UNAVAILABLE') {
          setFeedback({
            type: 'error',
            text: tr(
              `خدمات Google Play غير متوفرة أو تحتاج إلى تحديث على هذا الجهاز. ${codeTag}`,
              `Google Play Services indisponible ou obsolète sur cet appareil. ${codeTag}`
            ),
          });
        } else if (err.code === 'POPUP_BLOCKED') {
          setFeedback({
            type: 'error',
            text: tr(
              `تم حظر النافذة المنبثقة. اسمح بالنوافذ المنبثقة في المتصفح وحاول مرة أخرى. ${codeTag}`,
              `Fenêtre pop-up bloquée. Autorisez les pop-ups puis réessayez. ${codeTag}`
            ),
          });
        } else if (err.code === 'NETWORK_ERROR') {
          setFeedback({
            type: 'error',
            text: tr(
              `تعذّر الاتصال بخدمة تسجيل الدخول بسبب مشكلة في الشبكة. ${codeTag}`,
              `Impossible de joindre le service de connexion (erreur réseau). ${codeTag}`
            ),
          });
        } else if (err.code === 'PLUGIN_UNAVAILABLE') {
          setFeedback({
            type: 'error',
            text: tr(
              `وحدة تسجيل الدخول الأصلية لـ Android غير مدمجة في هذه النسخة من الـ APK. أعد بناء APK وتثبيته. ${codeTag}`,
              `Le module natif Google Auth n’est pas présent dans cet APK. Reconstruisez et réinstallez l’APK. ${codeTag}`
            ),
          });
        } else {
          if (err.sha1) {
            setAuthDiagnostic({
              packageName: err.packageName || 'com.fibernexa.app',
              sha1: err.sha1,
            });
          }
          setFeedback({
            type: 'error',
            text: tr(
              `تعذّر ربط Google Drive ${codeTag}. تحقق من إعدادات Google Cloud وحاول مرة أخرى.`,
              `Impossible de connecter Google Drive ${codeTag}. Vérifiez la configuration et réessayez.`
            ),
          });
        }
      } else {
        setFeedback({
          type: 'error',
          text: tr(
            'تعذّر إتمام تسجيل الدخول إلى Google Drive. حاول مرة أخرى.',
            'Échec de la connexion à Google Drive. Veuillez réessayer.'
          ),
        });
      }
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    setBusyAction('signout');
    try {
      await googleDriveSignOut();
      setUser(null);
      setToken(null);
      setFolder(null);
      setBackups([]);
      setListError(null);
      setNeedsReconnect(false);
      setIncompleteUploadId(null);
      autoBackupAttemptedRef.current = false;
      setFeedback({
        type: 'info',
        text: tr(
          'تم قطع الاتصال بـ Google Drive. تبقى جميع بياناتك المحلية محفوظة على هذا الجهاز.',
          'Google Drive déconnecté. Toutes vos données locales restent intactes sur cet appareil.'
        ),
      });
    } finally {
      setBusyAction(null);
    }
  };

  const runCloudBackup = useCallback(
    async (mode: 'manual' | 'auto') => {
      const activeToken = getGoogleDriveAccessToken() ?? token;
      if (!activeToken) {
        if (mode === 'manual') {
          setNeedsReconnect(true);
          setFeedback({
            type: 'error',
            text: tr(
              'يرجى تسجيل الدخول إلى Google Drive أولاً.',
              'Veuillez d’abord vous connecter à Google Drive.'
            ),
          });
        }
        return;
      }
      if (!isBrowserOnline()) {
        if (mode === 'manual') {
          setFeedback({
            type: 'error',
            text: tr(
              'أنت غير متصل بالإنترنت حالياً. سيتم الحفاظ على بياناتك محلياً حتى عودة الاتصال.',
              'Vous êtes hors ligne. Vos données restent enregistrées localement.'
            ),
          });
        }
        return;
      }

      setBusyAction(mode === 'auto' ? 'auto-backup' : 'backup');
      setIncompleteUploadId(null);
      if (mode === 'manual') setFeedback(null);

      try {
        const blob = await exportBackup();
        const fileName = buildBackupFileName();
        const result = await uploadVerifiedBackupToDrive(activeToken, blob, fileName, totalRecords);

        setFolder(result.folder);
        const nextSettings = recordDriveBackupSuccess(result);
        setSettings(nextSettings);

        const nextReminder = recordBackupCompleted(result.recordCount, result.file.name);
        onBackupCompleted?.(nextReminder);

        const files = await listDriveBackups(activeToken, result.folder.id);
        setBackups(files);

        setFeedback({
          type: 'success',
          text:
            mode === 'auto'
              ? tr(
                  `تم تنفيذ النسخ التلقائي والتحقق من سلامته (${formatByteSize(result.byteSize)} • SHA-256 مطابق).`,
                  `Sauvegarde automatique vérifiée (${formatByteSize(result.byteSize)} • SHA-256 conforme).`
                )
              : tr(
                  `تم رفع النسخة الاحتياطية إلى مجلد NAVIO والتحقق من اكتمالها وسلامتها (${formatByteSize(result.byteSize)} • SHA-256 مطابق).`,
                  `Sauvegarde envoyée dans NAVIO et vérifiée (${formatByteSize(result.byteSize)} • SHA-256 conforme).`
                ),
        });
      } catch (err) {
        if (err instanceof DriveAuthError) {
          handleAuthExpired();
        } else if (err instanceof DriveOfflineError) {
          setFeedback({
            type: 'error',
            text: tr(
              'انقطع الاتصال بالإنترنت قبل اكتمال النسخ الاحتياطي.',
              'Connexion perdue avant la fin de la sauvegarde.'
            ),
          });
        } else if (err instanceof DriveIntegrityError) {
          if (err.uploadedFileId) {
            setIncompleteUploadId(err.uploadedFileId);
          }
          setFeedback({
            type: 'error',
            text: tr(
              'فشل التحقق من سلامة النسخة أو اكتمال رفعها، ولم تُعتمد كنسخة احتياطية صالحة.',
              'La vérification d’intégrité a échoué ; la sauvegarde n’a pas été validée.'
            ),
          });
        } else {
          setFeedback({
            type: 'error',
            text: tr(
              'تعذّر رفع النسخة الاحتياطية إلى Google Drive. حاول مرة أخرى.',
              'Échec de l’envoi vers Google Drive. Veuillez réessayer.'
            ),
          });
        }
      } finally {
        setBusyAction(null);
      }
    },
    [handleAuthExpired, onBackupCompleted, token, totalRecords, tr]
  );

  // Run automatic backup once per connected session when enabled, online, and due.
  useEffect(() => {
    if (
      autoBackupAttemptedRef.current ||
      !token ||
      !isOnline ||
      busyAction !== null ||
      !isDriveAutoBackupDue(settings, totalRecords)
    ) {
      return;
    }
    autoBackupAttemptedRef.current = true;
    void runCloudBackup('auto');
  }, [token, isOnline, busyAction, settings, totalRecords, runCloudBackup]);

  const handleToggleAutoBackup = () => {
    const next = updateDriveBackupSettings({ autoBackupEnabled: !settings.autoBackupEnabled });
    setSettings(next);
    if (next.autoBackupEnabled) {
      autoBackupAttemptedRef.current = false;
    }
  };

  const handleIntervalChange = (intervalDays: DriveAutoBackupIntervalDays) => {
    const next = updateDriveBackupSettings({ intervalDays });
    setSettings(next);
    autoBackupAttemptedRef.current = false;
  };

  const handleDownloadBackup = async (fileMeta: DriveBackupFile) => {
    const activeToken = getGoogleDriveAccessToken() ?? token;
    if (!activeToken) {
      handleAuthExpired();
      return;
    }
    setBusyAction(`download-${fileMeta.id}`);
    setFeedback(null);
    try {
      const result = await downloadAndVerifyDriveBackup(activeToken, fileMeta);
      triggerFileDownload(result.blob, result.file.name);
      setFeedback({
        type: 'success',
        text:
          result.integrityStatus === 'verified'
            ? tr(
                `تم تنزيل النسخة والتحقق من سلامتها الكاملة (SHA-256 • ${formatByteSize(result.byteSize)}).`,
                `Sauvegarde téléchargée et vérifiée (SHA-256 • ${formatByteSize(result.byteSize)}).`
              )
            : tr(
                `تم تنزيل النسخة والتحقق من حجمها وصلاحية JSON (${formatByteSize(result.byteSize)}).`,
                `Sauvegarde téléchargée (taille et JSON valides • ${formatByteSize(result.byteSize)}).`
              ),
      });
    } catch (err) {
      if (err instanceof DriveAuthError) {
        handleAuthExpired();
      } else if (err instanceof DriveIntegrityError) {
        setFeedback({
          type: 'error',
          text: tr(
            'فشل التحقق من سلامة الملف المُنزّل. لم يتم اعتماده.',
            'La vérification d’intégrité du fichier téléchargé a échoué.'
          ),
        });
      } else {
        setFeedback({
          type: 'error',
          text: tr('تعذّر تنزيل الملف من Google Drive.', 'Échec du téléchargement depuis Google Drive.'),
        });
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmRestore = async () => {
    if (!confirmRestoreFile) return;
    const activeToken = getGoogleDriveAccessToken() ?? token;
    if (!activeToken) {
      setConfirmRestoreFile(null);
      handleAuthExpired();
      return;
    }
    const target = confirmRestoreFile;
    setBusyAction(`restore-${target.id}`);
    setFeedback(null);
    try {
      const verified = await downloadAndVerifyDriveBackup(activeToken, target);
      await restoreBackup(verified.file);
      const restoredLang = getSavedLanguage();
      if (restoredLang !== lang) {
        setLang(restoredLang);
      }
      await onRestored();
      setFeedback({
        type: 'success',
        text: tr(
          `تمت استعادة النسخة الاحتياطية (${target.name}) بعد التحقق من سلامتها بنجاح.`,
          `Sauvegarde (${target.name}) vérifiée et restaurée avec succès.`
        ),
      });
    } catch (err) {
      if (err instanceof DriveAuthError) {
        handleAuthExpired();
      } else if (err instanceof DriveIntegrityError) {
        setFeedback({
          type: 'error',
          text: tr(
            'فشل التحقق من سلامة النسخة السحابية. لم تُعدّل بياناتك المحلية.',
            'Vérification d’intégrité échouée. Vos données locales n’ont pas été modifiées.'
          ),
        });
      } else {
        setFeedback({
          type: 'error',
          text: tr(
            'تعذّرت استعادة النسخة الاحتياطية. بقيت بياناتك المحلية كما هي.',
            'Échec de la restauration. Vos données locales restent intactes.'
          ),
        });
      }
    } finally {
      setBusyAction(null);
      setConfirmRestoreFile(null);
    }
  };

  const handleConfirmDelete = async () => {
    const targetId = confirmDeleteFile?.id ?? confirmDeleteIncompleteId;
    if (!targetId) return;
    const activeToken = getGoogleDriveAccessToken() ?? token;
    if (!activeToken) {
      setConfirmDeleteFile(null);
      setConfirmDeleteIncompleteId(null);
      handleAuthExpired();
      return;
    }

    setBusyAction(`delete-${targetId}`);
    setFeedback(null);
    try {
      await deleteDriveBackup(activeToken, targetId);
      if (confirmDeleteIncompleteId) {
        setIncompleteUploadId(null);
      }
      if (folder) {
        const files = await listDriveBackups(activeToken, folder.id);
        setBackups(files);
      }
      setFeedback({
        type: 'success',
        text: tr('تم حذف الملف من مجلد NAVIO في Google Drive.', 'Fichier supprimé du dossier NAVIO.'),
      });
    } catch (err) {
      if (err instanceof DriveAuthError) {
        handleAuthExpired();
      } else {
        setFeedback({
          type: 'error',
          text: tr('تعذّر حذف الملف من Google Drive.', 'Impossible de supprimer le fichier sur Google Drive.'),
        });
      }
    } finally {
      setBusyAction(null);
      setConfirmDeleteFile(null);
      setConfirmDeleteIncompleteId(null);
    }
  };

  const isConnected = Boolean(token && user && !needsReconnect);

  return (
    <div className="card p-4 mb-4">
      {/* Header */}
      <div className="flex items-start justify-between gap-3 mb-3">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
              isConnected ? 'bg-cyan-500/15 text-cyan-400' : 'bg-navy-800 text-gray-300'
            }`}
          >
            {isConnected ? <Cloud size={19} /> : <CloudOff size={19} />}
          </div>
          <div className="min-w-0">
            <p className="text-sm font-bold text-gray-100">
              {tr('النسخ الاحتياطي عبر Google Drive', 'Sauvegarde Google Drive')}
            </p>
            <p className="text-[11px] text-gray-400 mt-0.5 leading-snug">
              {tr(
                `حفظ تلقائي ويدوي مشفّر التحقق داخل مجلد ${NAVIO_DRIVE_FOLDER_NAME}`,
                `Sauvegarde vérifiée dans le dossier dédié ${NAVIO_DRIVE_FOLDER_NAME}`
              )}
            </p>
          </div>
        </div>

        <span
          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-bold shrink-0 border ${
            isOnline
              ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-300'
              : 'bg-amber-500/10 border-amber-500/35 text-amber-300'
          }`}
        >
          {isOnline ? <Wifi size={11} /> : <WifiOff size={11} />}
          <span>{isOnline ? tr('متصل', 'En ligne') : tr('دون إنترنت', 'Hors ligne')}</span>
        </span>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`rounded-xl border p-3 mb-3 flex items-start gap-2.5 text-[11px] leading-relaxed ${
            feedback.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-200'
              : feedback.type === 'error'
                ? 'bg-red-500/10 border-red-500/35 text-red-200'
                : 'bg-cyan-500/10 border-cyan-500/30 text-cyan-200'
          }`}
        >
          {feedback.type === 'success' ? (
            <ShieldCheck size={16} className="text-emerald-400 shrink-0 mt-0.5" />
          ) : (
            <TriangleAlert
              size={16}
              className={`${feedback.type === 'error' ? 'text-red-400' : 'text-cyan-400'} shrink-0 mt-0.5`}
            />
          )}
          <div className="min-w-0 flex-1">
            <p>{feedback.text}</p>
            {authDiagnostic && (
              <div className="mt-2 rounded-lg bg-navy-950/70 border border-red-500/25 p-2.5 space-y-1.5 text-[10px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-gray-400">Package:</span>
                  <span className="font-mono text-gray-200 select-all" dir="ltr">
                    {authDiagnostic.packageName}
                  </span>
                </div>
                <div className="space-y-1">
                  <span className="text-gray-400 block">SHA-1:</span>
                  <code className="block font-mono text-[10px] text-cyan-300 break-all select-all" dir="ltr">
                    {authDiagnostic.sha1}
                  </code>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(authDiagnostic.sha1).then(() => {
                      setCopiedSha1(true);
                      window.setTimeout(() => setCopiedSha1(false), 2000);
                    });
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-cyan-500/40 bg-cyan-500/10 px-2 py-1 font-bold text-cyan-200 hover:bg-cyan-500/20"
                >
                  {copiedSha1 ? <Check size={11} /> : <Copy size={11} />}
                  <span>
                    {copiedSha1
                      ? tr('تم نسخ SHA-1', 'SHA-1 copié')
                      : tr('نسخ بصمة SHA-1', 'Copier SHA-1')}
                  </span>
                </button>
              </div>
            )}
            {incompleteUploadId && (
              <button
                type="button"
                onClick={() => setConfirmDeleteIncompleteId(incompleteUploadId)}
                className="mt-2 inline-flex items-center gap-1.5 text-[11px] font-bold text-red-300 underline hover:text-red-200"
              >
                <Trash2 size={12} />
                <span>{tr('حذف الملف غير المكتمل من Google Drive', 'Supprimer le fichier incomplet')}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Offline note */}
      {!isOnline && (
        <div className="rounded-xl bg-navy-900/70 border border-amber-500/25 p-3 mb-3 text-[11px] text-amber-200/90 leading-relaxed">
          {tr(
            'التطبيق يعمل محلياً بشكل كامل دون إنترنت. تتوقف فقط عمليات الرفع والاستعراض السحابية حتى يعود الاتصال.',
            'L’application reste 100 % fonctionnelle hors ligne. Seuls les transferts Drive attendent la reconnexion.'
          )}
        </div>
      )}

      {isCheckingAuth ? (
        <div className="rounded-xl bg-navy-900/60 border border-navy-700/60 p-4 flex items-center justify-center gap-2 text-xs text-gray-400">
          <Loader2 size={15} className="animate-spin" />
          <span>{tr('جارٍ التحقق من حالة الربط...', 'Vérification de la connexion...')}</span>
        </div>
      ) : !isConnected ? (
        /* Signed-Out / Reconnect State */
        <div className="rounded-xl bg-navy-900/70 border border-navy-700/60 p-4 space-y-3">
          <div className="text-[11px] text-gray-300 leading-relaxed space-y-1.5">
            <p className="font-semibold text-gray-100">
              {needsReconnect
                ? tr(
                    'أعد ربط حساب Google Drive لمتابعة النسخ السحابي:',
                    'Reconnectez Google Drive pour reprendre vos sauvegardes :'
                  )
                : tr('ماذا يتيح ربط Google Drive؟', 'Ce que débloque Google Drive :')}
            </p>
            <ul className="space-y-1 text-gray-400 list-disc ps-4">
              <li>
                {tr(
                  `إنشاء مجلد مخصص باسم ${NAVIO_DRIVE_FOLDER_NAME} فقط (لا يطلع التطبيق على بقية ملفاتك).`,
                  `Crée un dossier dédié ${NAVIO_DRIVE_FOLDER_NAME} uniquement (aucun accès à vos autres fichiers).`
                )}
              </li>
              <li>
                {tr(
                  'نسخ جميع السجلات والصور والمرفقات وقواعد الدمج والإعدادات مع تحقق SHA-256.',
                  'Sauvegarde complète (fiches, photos, règles et paramètres) vérifiée par SHA-256.'
                )}
              </li>
              <li>
                {tr(
                  'استعراض النسخ وتنزيلها واستعادتها أو حذفها بعد تأكيدك الصريح.',
                  'Parcourir, télécharger, restaurer ou supprimer avec confirmation explicite.'
                )}
              </li>
            </ul>
          </div>

          <button
            type="button"
            onClick={() => void handleSignIn()}
            disabled={isSigningIn || !isOnline}
            className="w-full min-h-[44px] rounded-xl bg-white hover:bg-gray-100 active:scale-[0.99] text-[#1f1f1f] border border-[#dadce0] px-4 py-2.5 font-medium text-sm transition-all flex items-center justify-center gap-3 shadow-sm disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {isSigningIn ? (
              <>
                <Loader2 size={17} className="animate-spin text-gray-600" />
                <span>{tr('جارٍ فتح تسجيل الدخول...', 'Connexion en cours...')}</span>
              </>
            ) : (
              <>
                <GoogleLogoSvg />
                <span>Sign in with Google</span>
              </>
            )}
          </button>

          <p className="text-[10px] text-gray-500 text-center leading-snug">
            {tr(
              'يبقى رمز الدخول في الذاكرة فقط ولا يُحفظ في المتصفح لحماية حسابك.',
              'Le jeton d’accès reste uniquement en mémoire et n’est jamais stocké localement.'
            )}
          </p>
        </div>
      ) : (
        /* Signed-In State */
        <div className="space-y-3">
          {/* Account & Folder Bar */}
          <div className="rounded-xl bg-navy-900/70 border border-navy-700/60 p-3 flex items-center justify-between gap-2.5">
            <div className="min-w-0">
              <p className="text-xs font-bold text-gray-100 truncate">
                {user?.displayName || tr('حساب Google متصل', 'Compte Google connecté')}
              </p>
              {user?.email && (
                <p className="text-[10px] text-cyan-300/90 font-mono truncate" dir="ltr">
                  {user.email}
                </p>
              )}
              <div className="flex items-center gap-1.5 mt-1 text-[10px] text-emerald-300">
                <FolderCheck size={12} />
                <span>
                  {folder
                    ? tr(`مجلد ${folder.name} جاهز`, `Dossier ${folder.name} prêt`)
                    : tr(`جارٍ التحقق من مجلد ${NAVIO_DRIVE_FOLDER_NAME}...`, `Vérification du dossier ${NAVIO_DRIVE_FOLDER_NAME}...`)}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              disabled={busyAction !== null}
              className="rounded-xl border border-navy-600/80 bg-navy-800/80 hover:border-red-500/40 hover:text-red-300 text-gray-300 px-3 py-2 text-[11px] font-semibold inline-flex items-center gap-1.5 shrink-0 transition-colors"
            >
              <LogOut size={13} />
              <span>{tr('قطع الاتصال', 'Déconnecter')}</span>
            </button>
          </div>

          {/* Last Cloud Backup Status */}
          <div className="rounded-xl bg-navy-900/60 border border-navy-700/50 p-3 space-y-1.5 text-[11px]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-gray-400">{tr('آخر نسخة سحابية معتمدة', 'Dernière sauvegarde Drive')}</span>
              <span className="font-semibold text-gray-200 tabular-nums">
                {settings.lastCloudBackupAt
                  ? formatDateTime(settings.lastCloudBackupAt, lang)
                  : tr('لا توجد بعد', 'Aucune encore')}
              </span>
            </div>
            {settings.lastCloudBackupFileName && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-gray-500">{tr('الملف', 'Fichier')}</span>
                <span className="text-cyan-300/90 font-mono text-[10px] truncate max-w-[190px]" dir="ltr">
                  {settings.lastCloudBackupFileName}
                </span>
              </div>
            )}
            {settings.lastCloudBackupSize !== null && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-gray-500">{tr('الحجم / السجلات', 'Taille / Fiches')}</span>
                <span className="text-emerald-300 font-semibold tabular-nums">
                  {formatByteSize(settings.lastCloudBackupSize)}
                  {settings.lastCloudBackupRecordCount !== null
                    ? ` • ${settings.lastCloudBackupRecordCount}`
                    : ''}
                </span>
              </div>
            )}
            {settings.lastCloudBackupSha256 && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-gray-500">{tr('التحقق SHA-256', 'Vérification SHA-256')}</span>
                <span className="text-emerald-400 font-mono text-[10px]" dir="ltr">
                  {settings.lastCloudBackupSha256.slice(0, 12)}…
                </span>
              </div>
            )}
          </div>

          {/* Manual Backup CTA */}
          <button
            type="button"
            onClick={() => void runCloudBackup('manual')}
            disabled={busyAction !== null || !isOnline}
            className="w-full min-h-[44px] rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/60 text-cyan-200 px-4 py-3 text-sm font-bold flex items-center justify-center gap-2 transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {busyAction === 'backup' || busyAction === 'auto-backup' ? (
              <>
                <Loader2 size={17} className="animate-spin" />
                <span>
                  {tr(
                    'جارٍ الرفع والتحقق من سلامة النسخة...',
                    'Envoi et vérification d’intégrité...'
                  )}
                </span>
              </>
            ) : (
              <>
                <CloudUpload size={18} />
                <span>{tr('نسخ احتياطي الآن إلى Google Drive', 'Sauvegarder sur Google Drive')}</span>
              </>
            )}
          </button>

          {/* Auto-Backup Toggle & Frequency */}
          <div className="rounded-xl bg-navy-900/60 border border-navy-700/50 p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-bold text-gray-200">
                  {tr('النسخ الاحتياطي التلقائي السحابي', 'Sauvegarde automatique Drive')}
                </p>
                <p className="text-[10px] text-gray-500 mt-0.5 leading-snug">
                  {tr(
                    'يعمل عند فتح التطبيق مع توفر الإنترنت وبقاء حساب Google متصلاً.',
                    'S’exécute à l’ouverture quand l’appareil est en ligne et connecté.'
                  )}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.autoBackupEnabled}
                aria-label={tr('تفعيل النسخ التلقائي إلى Google Drive', 'Activer la sauvegarde automatique Drive')}
                onClick={handleToggleAutoBackup}
                className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${
                  settings.autoBackupEnabled ? 'bg-cyan-500' : 'bg-navy-700 border border-navy-600'
                }`}
              >
                <span
                  className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-all ${
                    settings.autoBackupEnabled ? 'end-0.5' : 'start-0.5'
                  }`}
                />
              </button>
            </div>

            {settings.autoBackupEnabled && (
              <div>
                <p className="text-[10px] font-semibold text-gray-400 mb-1.5">
                  {tr('تنفيذ النسخ التلقائي كل:', 'Fréquence de sauvegarde :')}
                </p>
                <div className="grid grid-cols-5 gap-1.5">
                  {DRIVE_INTERVAL_OPTIONS.map((days) => {
                    const selected = settings.intervalDays === days;
                    return (
                      <button
                        key={days}
                        type="button"
                        onClick={() => handleIntervalChange(days)}
                        aria-pressed={selected}
                        className={`min-h-[34px] rounded-lg px-1 py-1 text-[11px] font-bold border transition-colors ${
                          selected
                            ? 'bg-cyan-500/15 border-cyan-400/70 text-cyan-300'
                            : 'bg-navy-900/70 border-navy-600/60 text-gray-300 hover:border-cyan-500/35'
                        }`}
                      >
                        {days === 1 ? tr('يوم', '1 j') : tr(`${days} أيام`, `${days} j`)}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Saved Backups Browser */}
          <div className="pt-1">
            <div className="flex items-center justify-between gap-2 mb-2">
              <p className="text-xs font-bold text-gray-200">
                {tr(
                  `النسخ المحفوظة في مجلد ${NAVIO_DRIVE_FOLDER_NAME} (${backups.length})`,
                  `Sauvegardes dans ${NAVIO_DRIVE_FOLDER_NAME} (${backups.length})`
                )}
              </p>
              <button
                type="button"
                onClick={() => token && void loadFolderAndBackups(token)}
                disabled={isLoadingList || !isOnline}
                className="rounded-lg border border-navy-600/70 px-2.5 py-1 text-[10px] font-semibold text-gray-300 hover:border-cyan-500/40 inline-flex items-center gap-1 transition-colors disabled:opacity-50"
              >
                <RefreshCw size={11} className={isLoadingList ? 'animate-spin' : ''} />
                <span>{tr('تحديث', 'Actualiser')}</span>
              </button>
            </div>

            {listError && (
              <div className="rounded-xl bg-red-500/10 border border-red-500/30 p-3 text-[11px] text-red-200 flex items-center justify-between gap-2">
                <span>{listError}</span>
                <button
                  type="button"
                  onClick={() => token && void loadFolderAndBackups(token)}
                  className="text-xs font-bold underline shrink-0"
                >
                  {tr('إعادة المحاولة', 'Réessayer')}
                </button>
              </div>
            )}

            {isLoadingList ? (
              <div className="space-y-2">
                {[0, 1].map((idx) => (
                  <div
                    key={idx}
                    className="h-[68px] rounded-xl bg-navy-900/60 border border-navy-700/40 animate-pulse"
                  />
                ))}
              </div>
            ) : !listError && backups.length === 0 ? (
              <div className="rounded-xl bg-navy-900/50 border border-dashed border-navy-600/70 p-4 text-center text-[11px] text-gray-400">
                {tr(
                  'لا توجد نسخ احتياطية محفوظة في Google Drive بعد. اضغط «نسخ احتياطي الآن» لإنشاء أول نسخة.',
                  'Aucune sauvegarde sur Google Drive pour le moment. Cliquez sur « Sauvegarder » pour commencer.'
                )}
              </div>
            ) : (
              <div className="space-y-2 max-h-[300px] overflow-y-auto pe-0.5">
                {backups.map((item) => {
                  const hasSha = Boolean(item.appProperties?.sha256);
                  const recCount = item.appProperties?.recordCount;
                  const isItemBusy =
                    busyAction === `download-${item.id}` ||
                    busyAction === `restore-${item.id}` ||
                    busyAction === `delete-${item.id}`;

                  return (
                    <div
                      key={item.id}
                      className="rounded-xl bg-navy-900/75 border border-navy-700/60 p-3 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p
                            className="text-[11px] font-mono font-bold text-gray-100 truncate"
                            dir="ltr"
                          >
                            {item.name}
                          </p>
                          <p className="text-[10px] text-gray-400 mt-0.5 tabular-nums">
                            {formatDateTime(item.createdTime || item.modifiedTime, lang)} •{' '}
                            {formatByteSize(item.size)}
                            {recCount ? ` • ${recCount} ${tr('سجل', 'fiches')}` : ''}
                          </p>
                        </div>
                        {hasSha && (
                          <span
                            title={tr('محمية ببصمة SHA-256', 'Vérifiée SHA-256')}
                            className="inline-flex items-center gap-1 rounded-md bg-emerald-500/10 border border-emerald-500/30 px-1.5 py-0.5 text-[9px] font-bold text-emerald-300 shrink-0"
                          >
                            <ShieldCheck size={10} />
                            <span>SHA</span>
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-3 gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleDownloadBackup(item)}
                          disabled={busyAction !== null || !isOnline}
                          className="min-h-[32px] rounded-lg bg-navy-800 hover:bg-navy-700 border border-navy-600/70 text-[10px] font-bold text-gray-200 inline-flex items-center justify-center gap-1 transition-colors disabled:opacity-50"
                        >
                          {busyAction === `download-${item.id}` ? (
                            <Loader2 size={12} className="animate-spin" />
                          ) : (
                            <Download size={12} />
                          )}
                          <span>{tr('تنزيل', 'Télécharger')}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setConfirmRestoreFile(item)}
                          disabled={busyAction !== null || !isOnline}
                          className="min-h-[32px] rounded-lg bg-orange-500/10 hover:bg-orange-500/20 border border-orange-500/35 text-[10px] font-bold text-orange-300 inline-flex items-center justify-center gap-1 transition-colors disabled:opacity-50"
                        >
                          <RotateCcw size={12} />
                          <span>{tr('استعادة', 'Restaurer')}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setConfirmDeleteFile(item)}
                          disabled={busyAction !== null || !isOnline}
                          className="min-h-[32px] rounded-lg bg-red-500/10 hover:bg-red-500/20 border border-red-500/35 text-[10px] font-bold text-red-300 inline-flex items-center justify-center gap-1 transition-colors disabled:opacity-50"
                        >
                          {isItemBusy && busyAction === `delete-${item.id}` ? (
                            <Loader2 size={12} className="animate-spin" />
                          ) : (
                            <Trash2 size={12} />
                          )}
                          <span>{tr('حذف', 'Supprimer')}</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Confirmation Modal: Restore from Google Drive */}
      {confirmRestoreFile &&
        (() => {
          const modal = (
            <div
              className="fixed inset-0 z-[80] flex items-center justify-center p-6"
              role="dialog"
              aria-modal="true"
              aria-label={tr('تأكيد الاستعادة من Google Drive', 'Confirmer la restauration Drive')}
            >
              <div
                className="absolute inset-0 z-0 bg-black/75 backdrop-blur-sm"
                onClick={() => busyAction === null && setConfirmRestoreFile(null)}
              />
              <div className="relative z-10 bg-navy-850 border border-navy-600/70 rounded-3xl p-6 w-full max-w-xs animate-scale-in shadow-2xl">
                <h3 className="text-base font-bold text-gray-100 mb-1.5">
                  {tr('تأكيد الاستعادة السحابية', 'Confirmer la restauration')}
                </h3>
                <p className="text-xs text-cyan-300 font-mono break-all mb-2" dir="ltr">
                  {confirmRestoreFile.name}
                </p>
                <p className="text-sm text-gray-400 leading-relaxed mb-5">
                  {tr(
                    'سيتم التحقق من سلامة النسخة ثم استبدال جميع البيانات المحلية الحالية بمحتواها. هل تريد المتابعة؟',
                    'La sauvegarde sera vérifiée puis remplacera toutes vos données locales actuelles. Continuer ?'
                  )}
                </p>
                <div className="flex gap-2.5">
                  <button
                    type="button"
                    onClick={() => void handleConfirmRestore()}
                    disabled={busyAction !== null}
                    className="btn-danger flex-1"
                  >
                    {busyAction === `restore-${confirmRestoreFile.id}`
                      ? tr('جارٍ التحقق والاستعادة...', 'Restauration...')
                      : tr('استعادة', 'Restaurer')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmRestoreFile(null)}
                    disabled={busyAction !== null}
                    className="btn-ghost flex-1"
                  >
                    {t.common.cancel}
                  </button>
                </div>
              </div>
            </div>
          );
          return typeof document !== 'undefined' ? createPortal(modal, document.body) : modal;
        })()}

      {/* Confirmation Modal: Delete Backup File on Google Drive */}
      {(confirmDeleteFile || confirmDeleteIncompleteId) &&
        (() => {
          const modal = (
            <div
              className="fixed inset-0 z-[80] flex items-center justify-center p-6"
              role="dialog"
              aria-modal="true"
              aria-label={tr('تأكيد حذف النسخة من Google Drive', 'Confirmer la suppression Drive')}
            >
              <div
                className="absolute inset-0 z-0 bg-black/75 backdrop-blur-sm"
                onClick={() => {
                  if (busyAction !== null) return;
                  setConfirmDeleteFile(null);
                  setConfirmDeleteIncompleteId(null);
                }}
              />
              <div className="relative z-10 bg-navy-850 border border-navy-600/70 rounded-3xl p-6 w-full max-w-xs animate-scale-in shadow-2xl">
                <h3 className="text-base font-bold text-gray-100 mb-1.5">
                  {tr('حذف من Google Drive', 'Supprimer de Google Drive')}
                </h3>
                {confirmDeleteFile?.name && (
                  <p className="text-xs text-red-300 font-mono break-all mb-2" dir="ltr">
                    {confirmDeleteFile.name}
                  </p>
                )}
                <p className="text-sm text-gray-400 leading-relaxed mb-5">
                  {confirmDeleteIncompleteId
                    ? tr(
                        'سيتم حذف الملف غير المكتمل الذي فشل التحقق من سلامته من مجلد NAVIO. هل تريد المتابعة؟',
                        'Le fichier incomplet qui a échoué à la vérification sera supprimé de NAVIO. Continuer ?'
                      )
                    : tr(
                        'سيتم حذف هذه النسخة الاحتياطية نهائياً من مجلد NAVIO في Google Drive (لن تتأثر بيانات جهازك). هل أنت متأكد؟',
                        'Cette sauvegarde sera supprimée définitivement de votre dossier NAVIO (vos données locales ne sont pas touchées). Confirmer ?'
                      )}
                </p>
                <div className="flex gap-2.5">
                  <button
                    type="button"
                    onClick={() => void handleConfirmDelete()}
                    disabled={busyAction !== null}
                    className="btn-danger flex-1"
                  >
                    {busyAction?.startsWith('delete-')
                      ? tr('جارٍ الحذف...', 'Suppression...')
                      : tr('حذف نهائي', 'Supprimer')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmDeleteFile(null);
                      setConfirmDeleteIncompleteId(null);
                    }}
                    disabled={busyAction !== null}
                    className="btn-ghost flex-1"
                  >
                    {t.common.cancel}
                  </button>
                </div>
              </div>
            </div>
          );
          return typeof document !== 'undefined' ? createPortal(modal, document.body) : modal;
        })()}
    </div>
  );
}
