import { pickLang, type AppLang } from './i18n';

export interface ClipboardResult {
  ok: boolean;
  error?: string;
}

/**
 * Copies text to the device clipboard using navigator.clipboard.writeText where supported,
 * with a fallback textarea selection copy for Android WebView / non-permission contexts.
 */
export async function copyTextToClipboard(
  text: string,
  lang: AppLang = 'ar'
): Promise<ClipboardResult> {
  if (!text) {
    return {
      ok: false,
      error: pickLang(lang, 'لا يوجد نص محدد للنسخ.', 'Aucun texte à copier.'),
    };
  }

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return { ok: true };
    } catch (err) {
      // Fall through to execCommand fallback if Clipboard API permission was denied or unsupported
      if (typeof document === 'undefined') {
        return {
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : pickLang(lang, 'تعذر الوصول إلى الحافظة.', 'Accès au presse-papiers refusé.'),
        };
      }
    }
  }

  if (typeof document !== 'undefined') {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '0';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    const activeBefore = document.activeElement as HTMLElement | null;
    try {
      textarea.focus();
      textarea.select();
      textarea.setSelectionRange(0, textarea.value.length);
      const copied = document.execCommand('copy');
      if (copied) return { ok: true };
      return {
        ok: false,
        error: pickLang(
          lang,
          'رفض المتصفح أو الجهاز صلاحية النسخ إلى الحافظة.',
          'Permission du presse-papiers refusée ou non prise en charge.'
        ),
      };
    } catch {
      return {
        ok: false,
        error: pickLang(
          lang,
          'حدث خطأ أثناء النسخ إلى الحافظة.',
          'Erreur lors de la copie dans le presse-papiers.'
        ),
      };
    } finally {
      document.body.removeChild(textarea);
      if (activeBefore && typeof activeBefore.focus === 'function') {
        activeBefore.focus();
      }
    }
  }

  return {
    ok: false,
    error: pickLang(
      lang,
      'ميزة الحافظة غير مدعومة على هذا الجهاز.',
      'Le presse-papiers n’est pas pris en charge.'
    ),
  };
}
