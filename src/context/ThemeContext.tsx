import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  applyThemeToDocument,
  getThemePolarity,
  loadThemeSettings,
  resetThemeSettingsStorage,
  saveThemeSettings,
  THEME_STORAGE_KEY,
  type ThemeSettings,
} from '../lib/theme';

interface ThemeContextValue {
  savedSettings: ThemeSettings;
  activeSettings: ThemeSettings;
  polarity: 'dark' | 'light';
  isPreviewing: boolean;
  setPreview: (settings: ThemeSettings) => void;
  clearPreview: () => void;
  applyTheme: (settings: ThemeSettings) => void;
  resetTheme: () => ThemeSettings;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [savedSettings, setSavedSettings] = useState<ThemeSettings>(() => loadThemeSettings());
  const [previewSettings, setPreviewSettings] = useState<ThemeSettings | null>(null);

  const activeSettings = previewSettings ?? savedSettings;
  const polarity = useMemo(() => getThemePolarity(activeSettings), [activeSettings]);

  useEffect(() => {
    applyThemeToDocument(activeSettings);
  }, [activeSettings]);

  useEffect(() => {
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === THEME_STORAGE_KEY) {
        setSavedSettings(loadThemeSettings());
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const setPreview = useCallback((settings: ThemeSettings) => {
    setPreviewSettings(settings);
  }, []);

  const clearPreview = useCallback(() => {
    setPreviewSettings(null);
  }, []);

  const applyTheme = useCallback((settings: ThemeSettings) => {
    saveThemeSettings(settings);
    setSavedSettings(settings);
    setPreviewSettings(null);
  }, []);

  const resetTheme = useCallback(() => {
    const classic = resetThemeSettingsStorage();
    setSavedSettings(classic);
    setPreviewSettings(null);
    return classic;
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({
      savedSettings,
      activeSettings,
      polarity,
      isPreviewing: previewSettings !== null,
      setPreview,
      clearPreview,
      applyTheme,
      resetTheme,
    }),
    [savedSettings, activeSettings, polarity, previewSettings, setPreview, clearPreview, applyTheme, resetTheme]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useTheme must be used inside ThemeProvider');
  }
  return ctx;
}
