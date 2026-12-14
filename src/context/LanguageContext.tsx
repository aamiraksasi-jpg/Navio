import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  applyDocumentLanguage,
  getSavedLanguage,
  pickLang,
  saveLanguage,
  TRANSLATIONS,
  type AppLang,
  type AppTranslations,
} from '../lib/i18n';

interface LanguageContextValue {
  lang: AppLang;
  dir: 'rtl' | 'ltr';
  isRtl: boolean;
  setLang: (lang: AppLang) => void;
  t: AppTranslations;
  tr: <T>(ar: T, fr: T) => T;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<AppLang>(() => {
    const initial = getSavedLanguage();
    applyDocumentLanguage(initial);
    return initial;
  });

  useEffect(() => {
    applyDocumentLanguage(lang);
  }, [lang]);

  const setLang = useCallback((next: AppLang) => {
    saveLanguage(next);
    applyDocumentLanguage(next);
    setLangState(next);
  }, []);

  const value = useMemo<LanguageContextValue>(
    () => ({
      lang,
      dir: 'rtl',
      isRtl: true,
      setLang,
      t: TRANSLATIONS[lang],
      tr: <T,>(ar: T, fr: T) => pickLang(lang, ar, fr),
    }),
    [lang, setLang]
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    throw new Error('useLanguage must be used within LanguageProvider');
  }
  return ctx;
}
