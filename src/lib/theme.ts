export type ThemePresetId =
  | 'classic'
  | 'liquid-glass'
  | 'sage-soft'
  | 'modern'
  | 'professional'
  | 'dark';

export type FontScale = 'small' | 'medium' | 'large';
export type CornerRadiusStyle = 'simple' | 'medium' | 'rounded';
export type UiDensity = 'comfortable' | 'compact';

export interface ThemeColors {
  primary: string;
  secondary: string;
  background: string;
  card: string;
  text: string;
  button: string;
  border: string;
  icon: string;
}

export interface ThemeSettings {
  presetId: ThemePresetId;
  colors: ThemeColors;
  fontScale: FontScale;
  cornerRadius: CornerRadiusStyle;
  density: UiDensity;
  customized: boolean;
}

export interface ThemePresetDefinition {
  id: ThemePresetId;
  nameAr: string;
  nameFr: string;
  descriptionAr: string;
  descriptionFr: string;
  polarity: 'dark' | 'light';
  colors: ThemeColors;
  fontScale: FontScale;
  cornerRadius: CornerRadiusStyle;
  density: UiDensity;
}

export const THEME_STORAGE_KEY = 'navio-theme-settings-v1';

export const THEME_PRESETS: Record<ThemePresetId, ThemePresetDefinition> = {
  classic: {
    id: 'classic',
    nameAr: 'Classic — الأصلي',
    nameFr: 'Classic — Original',
    descriptionAr: 'التصميم الأصلي لتطبيق NAVIO بالأزرق الداكن والسيان',
    descriptionFr: 'Design original NAVIO bleu marine et cyan',
    polarity: 'dark',
    colors: {
      primary: '#06b6d4',
      secondary: '#168fe5',
      background: '#0a1121',
      card: '#111d33',
      text: '#f3f4f6',
      button: '#06b6d4',
      border: '#24405f',
      icon: '#22d3ee',
    },
    fontScale: 'medium',
    cornerRadius: 'rounded',
    density: 'comfortable',
  },
  'liquid-glass': {
    id: 'liquid-glass',
    nameAr: 'Liquid Glass — زجاجي فاتح',
    nameFr: 'Liquid Glass — Clair',
    descriptionAr: 'تصميم زجاجي فاتح شفاف بلمسات النعناع والأخضر الفسفوري الانتقائي',
    descriptionFr: 'Verre dépoli clair avec menthe douce et accents vert fluo sélectifs',
    polarity: 'light',
    colors: {
      primary: '#00b878',
      secondary: '#00e5a8',
      background: '#edf4f1',
      card: '#f7faf9',
      text: '#183b32',
      button: '#00b878',
      border: '#dce9e2',
      icon: '#00b878',
    },
    fontScale: 'medium',
    cornerRadius: 'rounded',
    density: 'comfortable',
  },
  'sage-soft': {
    id: 'sage-soft',
    nameAr: 'Sage Soft — عصري ناعم',
    nameFr: 'Sage Soft — Épuré moderne',
    descriptionAr: 'بطاقات بيضاء بارزة بظلال ناعمة مع لمسات المريمية والنعناع والزمردي الداكن',
    descriptionFr: 'Cartes blanches en relief, ombres douces, sauge, menthe et émeraude profond',
    polarity: 'light',
    colors: {
      primary: '#006e4e',
      secondary: '#87af9b',
      background: '#f2f6f5',
      card: '#ffffff',
      text: '#132b24',
      button: '#006e4e',
      border: '#dbe7e1',
      icon: '#006e4e',
    },
    fontScale: 'medium',
    cornerRadius: 'rounded',
    density: 'comfortable',
  },
  modern: {
    id: 'modern',
    nameAr: 'Modern — عصري',
    nameFr: 'Modern — Moderne',
    descriptionAr: 'مظهر فاتح أنيق وواضح بألوان الأزرق الملكي والتيل',
    descriptionFr: 'Thème clair épuré bleu cobalt et sarcelle',
    polarity: 'light',
    colors: {
      primary: '#2563eb',
      secondary: '#0d9488',
      background: '#f3f6fb',
      card: '#ffffff',
      text: '#0f172a',
      button: '#2563eb',
      border: '#d5deea',
      icon: '#2563eb',
    },
    fontScale: 'medium',
    cornerRadius: 'rounded',
    density: 'comfortable',
  },
  professional: {
    id: 'professional',
    nameAr: 'Professional — ميداني',
    nameFr: 'Professional — Terrain',
    descriptionAr: 'مظهر احترافي عالي التباين مناسب للعمل الميداني النهاري',
    descriptionFr: 'Contraste élevé pensé pour le travail terrain de jour',
    polarity: 'light',
    colors: {
      primary: '#0f766e',
      secondary: '#b45309',
      background: '#eaedf1',
      card: '#fcfcfd',
      text: '#111827',
      button: '#0f766e',
      border: '#c7d0dc',
      icon: '#0f766e',
    },
    fontScale: 'medium',
    cornerRadius: 'medium',
    density: 'compact',
  },
  dark: {
    id: 'dark',
    nameAr: 'Dark — داكن عميق',
    nameFr: 'Dark — Sombre profond',
    descriptionAr: 'مظهر داكن محايد ومريح للعين بلمسات الزمردي والأزرق السماوي',
    descriptionFr: 'Noir carbone neutre avec accents émeraude et ciel',
    polarity: 'dark',
    colors: {
      primary: '#10b981',
      secondary: '#38bdf8',
      background: '#090b0e',
      card: '#12161c',
      text: '#f1f5f9',
      button: '#10b981',
      border: '#262e3a',
      icon: '#34d399',
    },
    fontScale: 'medium',
    cornerRadius: 'medium',
    density: 'comfortable',
  },
};

export const THEME_PRESET_LIST: ThemePresetDefinition[] = [
  THEME_PRESETS.classic,
  THEME_PRESETS['liquid-glass'],
  THEME_PRESETS['sage-soft'],
  THEME_PRESETS.modern,
  THEME_PRESETS.professional,
  THEME_PRESETS.dark,
];

export const COLOR_FIELD_META: Array<{
  key: keyof ThemeColors;
  labelAr: string;
  labelFr: string;
}> = [
  { key: 'primary', labelAr: 'اللون الرئيسي', labelFr: 'Couleur principale' },
  { key: 'secondary', labelAr: 'اللون الثانوي', labelFr: 'Couleur secondaire' },
  { key: 'background', labelAr: 'لون الخلفية', labelFr: 'Arrière-plan' },
  { key: 'card', labelAr: 'لون البطاقات', labelFr: 'Cartes' },
  { key: 'text', labelAr: 'لون النصوص', labelFr: 'Texte' },
  { key: 'button', labelAr: 'لون الأزرار', labelFr: 'Boutons' },
  { key: 'border', labelAr: 'لون الحدود', labelFr: 'Bordures' },
  { key: 'icon', labelAr: 'لون الأيقونات', labelFr: 'Icônes' },
];

export function getPresetDefaultSettings(presetId: ThemePresetId): ThemeSettings {
  const preset = THEME_PRESETS[presetId] ?? THEME_PRESETS.classic;
  return {
    presetId: preset.id,
    colors: { ...preset.colors },
    fontScale: preset.fontScale,
    cornerRadius: preset.cornerRadius,
    density: preset.density,
    customized: false,
  };
}

export const DEFAULT_THEME_SETTINGS: ThemeSettings = getPresetDefaultSettings('classic');

interface Rgb {
  r: number;
  g: number;
  b: number;
}

export function normalizeHex(raw: string | undefined | null, fallback: string): string {
  if (!raw) return fallback;
  const trimmed = raw.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(trimmed)) {
    return `#${trimmed.toLowerCase()}`;
  }
  if (/^[0-9a-fA-F]{3}$/.test(trimmed)) {
    const expanded = trimmed
      .split('')
      .map((c) => c + c)
      .join('');
    return `#${expanded.toLowerCase()}`;
  }
  return fallback;
}

function hexToRgb(hex: string): Rgb {
  const clean = normalizeHex(hex, '#000000').slice(1);
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

function toRgbTriplet(hex: string): string {
  const { r, g, b } = hexToRgb(hex);
  return `${r} ${g} ${b}`;
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function rgbToHex({ r, g, b }: Rgb): string {
  const hex = (v: number) => clampByte(v).toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

export function mixHex(hexA: string, hexB: string, weightB: number): string {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  const t = Math.max(0, Math.min(1, weightB));
  return rgbToHex({
    r: a.r + (b.r - a.r) * t,
    g: a.g + (b.g - a.g) * t,
    b: a.b + (b.b - a.b) * t,
  });
}

function channelLuminance(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

export function relativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  return 0.2126 * channelLuminance(r) + 0.7152 * channelLuminance(g) + 0.0722 * channelLuminance(b);
}

export function contrastRatio(hexA: string, hexB: string): number {
  const lumA = relativeLuminance(hexA);
  const lumB = relativeLuminance(hexB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

export function isLightColor(hex: string): boolean {
  return relativeLuminance(hex) > 0.45;
}

export function pickReadableOnColor(bgHex: string): string {
  const darkInk = '#070d1a';
  const lightInk = '#ffffff';
  return contrastRatio(bgHex, darkInk) >= contrastRatio(bgHex, lightInk) ? darkInk : lightInk;
}

export function getThemePolarity(settings: ThemeSettings): 'dark' | 'light' {
  if (!settings.customized && THEME_PRESETS[settings.presetId]) {
    return THEME_PRESETS[settings.presetId].polarity;
  }
  return isLightColor(settings.colors.background) ? 'light' : 'dark';
}

export function buildThemeCssVars(settings: ThemeSettings): Record<string, string> {
  const polarity = getThemePolarity(settings);
  const isLight = polarity === 'light';
  const isExactClassic =
    settings.presetId === 'classic' &&
    !settings.customized &&
    normalizeHex(settings.colors.primary, '#06b6d4') === '#06b6d4' &&
    normalizeHex(settings.colors.background, '#0a1121') === '#0a1121' &&
    normalizeHex(settings.colors.card, '#111d33') === '#111d33';
  const isLiquidGlass = settings.presetId === 'liquid-glass';
  const isSageSoft = settings.presetId === 'sage-soft';

  const bg = normalizeHex(settings.colors.background, THEME_PRESETS.classic.colors.background);
  const card = normalizeHex(settings.colors.card, THEME_PRESETS.classic.colors.card);
  const text = normalizeHex(settings.colors.text, THEME_PRESETS.classic.colors.text);
  const primary = normalizeHex(settings.colors.primary, THEME_PRESETS.classic.colors.primary);
  const secondary = normalizeHex(settings.colors.secondary, THEME_PRESETS.classic.colors.secondary);
  const button = normalizeHex(settings.colors.button, primary);
  const border = normalizeHex(settings.colors.border, THEME_PRESETS.classic.colors.border);
  const icon = normalizeHex(settings.colors.icon, primary);

  // Neutral surface ramp mapped cleanly to Tailwind's existing navy-* tokens.
  const navy950 = isExactClassic ? '#070d1a' : isLight ? mixHex(bg, '#000000', 0.05) : mixHex(bg, '#000000', 0.25);
  const navy900 = bg;
  const navy850 = isExactClassic ? '#0d1729' : mixHex(bg, card, 0.65);
  const navy800 = card;
  const navy750 = isExactClassic ? '#15243e' : isLight ? mixHex(card, border, 0.35) : mixHex(card, '#ffffff', 0.06);
  const navy700 = isExactClassic ? '#1a2c4a' : isLight ? mixHex(bg, border, 0.45) : mixHex(card, '#ffffff', 0.11);
  const navy600 = border;
  const navy500 = isExactClassic ? '#325277' : isLight ? mixHex(border, text, 0.22) : mixHex(border, '#ffffff', 0.16);

  // Text ramp mapped to Tailwind's existing gray-100..700 tokens.
  const text100 = isExactClassic ? '#f3f4f6' : text;
  const text200 = isExactClassic
    ? '#e5e7eb'
    : isLiquidGlass
      ? '#21493e'
      : isSageSoft
        ? '#1c3b32'
        : mixHex(text, card, 0.10);
  const text300 = isExactClassic
    ? '#d1d5db'
    : isLiquidGlass
      ? '#35594e'
      : isSageSoft
        ? '#2e4e44'
        : mixHex(text, card, 0.22);
  const text400 = isExactClassic
    ? '#9ca3af'
    : isLiquidGlass
      ? '#536c63'
      : isSageSoft
        ? '#48635a'
        : mixHex(text, card, 0.36);
  const text500 = isExactClassic
    ? '#6b7280'
    : isLiquidGlass
      ? '#647a72'
      : isSageSoft
        ? '#587269'
        : mixHex(text, card, 0.48);
  const text600 = isExactClassic
    ? '#4b5563'
    : isLiquidGlass
      ? '#7d948b'
      : isSageSoft
        ? '#738c83'
        : mixHex(text, card, 0.62);
  const text700 = isExactClassic
    ? '#374151'
    : isLiquidGlass
      ? '#9ab0a7'
      : isSageSoft
        ? '#94aba2'
        : mixHex(text, card, 0.72);

  // Accent ramp mapped to Tailwind's existing cyan-* tokens.
  // Light themes invert luminance direction so text-cyan-200/300/400 remain crisp on light cards.
  const accent50 = isExactClassic ? '#ecfeff' : isLight ? mixHex(primary, '#ffffff', 0.90) : mixHex(primary, '#ffffff', 0.85);
  const accent100 = isExactClassic ? '#cffafe' : isLight ? mixHex(primary, '#000000', 0.46) : mixHex(primary, '#ffffff', 0.72);
  const accent200 = isExactClassic ? '#a5f3fc' : isLight ? mixHex(primary, '#000000', 0.30) : mixHex(primary, '#ffffff', 0.52);
  const accent300 = isExactClassic ? '#67e8f9' : isLight ? mixHex(primary, '#000000', 0.16) : mixHex(primary, '#ffffff', 0.30);
  const accent400 = isExactClassic ? '#22d3ee' : isLight ? primary : mixHex(primary, '#ffffff', 0.16);
  const accent500 = isExactClassic ? '#06b6d4' : primary;
  const accent600 = isExactClassic ? '#0891b2' : isLight ? mixHex(primary, '#000000', 0.14) : mixHex(primary, '#000000', 0.18);
  const accent700 = isExactClassic ? '#0e7490' : mixHex(primary, '#000000', 0.28);

  const btnBg = button;
  const btnHover = isLight ? mixHex(button, '#000000', 0.12) : mixHex(button, '#ffffff', 0.16);
  const btnActive = isLight ? mixHex(button, '#000000', 0.22) : mixHex(button, '#000000', 0.16);
  const btnText = isExactClassic ? '#070d1a' : pickReadableOnColor(button);
  const onAccent = isExactClassic ? '#070d1a' : pickReadableOnColor(accent500);

  const shadowCard = isExactClassic
    ? '0 2px 12px rgba(0,0,0,0.35)'
    : isLiquidGlass
      ? '0 8px 30px rgba(24,59,50,0.09)'
      : isSageSoft
        ? '0 14px 32px rgba(17,58,46,0.09), 0 4px 10px rgba(17,58,46,0.04)'
        : isLight
          ? '0 2px 10px rgba(15,23,42,0.06)'
          : '0 2px 12px rgba(0,0,0,0.45)';
  const shadowGlow = isLiquidGlass
    ? '0 6px 22px rgba(0,184,120,0.18), 0 0 10px rgba(57,255,20,0.16)'
    : isSageSoft
      ? '0 10px 24px rgba(0,110,78,0.22)'
      : isLight
        ? `0 2px 14px rgba(${toRgbTriplet(primary).split(' ').join(',')},0.22)`
        : `0 0 16px rgba(${toRgbTriplet(accent400).split(' ').join(',')},0.25)`;

  const radiusCard =
    settings.cornerRadius === 'simple'
      ? '0.375rem'
      : settings.cornerRadius === 'medium'
        ? '0.625rem'
        : isLiquidGlass || isSageSoft
          ? '1.25rem'
          : '1rem';
  const radiusInput =
    settings.cornerRadius === 'simple'
      ? '0.25rem'
      : settings.cornerRadius === 'medium'
        ? '0.5rem'
        : isSageSoft
          ? '0.95rem'
          : isLiquidGlass
            ? '0.9rem'
            : '0.75rem';
  const radiusBtn =
    settings.cornerRadius === 'simple'
      ? '0.25rem'
      : settings.cornerRadius === 'medium'
        ? '0.5rem'
        : isSageSoft
          ? '9999px'
          : isLiquidGlass
            ? '0.9rem'
            : '0.75rem';

  const densityPadCard = settings.density === 'compact' ? '0.75rem' : '1rem';
  const densityPadY = settings.density === 'compact' ? '0.45rem' : '0.625rem';
  const densityPadX = settings.density === 'compact' ? '0.75rem' : '0.875rem';

  return {
    '--navio-navy-950': toRgbTriplet(navy950),
    '--navio-navy-900': toRgbTriplet(navy900),
    '--navio-navy-850': toRgbTriplet(navy850),
    '--navio-navy-800': toRgbTriplet(navy800),
    '--navio-navy-750': toRgbTriplet(navy750),
    '--navio-navy-700': toRgbTriplet(navy700),
    '--navio-navy-600': toRgbTriplet(navy600),
    '--navio-navy-500': toRgbTriplet(navy500),

    '--navio-text-100': toRgbTriplet(text100),
    '--navio-text-200': toRgbTriplet(text200),
    '--navio-text-300': toRgbTriplet(text300),
    '--navio-text-400': toRgbTriplet(text400),
    '--navio-text-500': toRgbTriplet(text500),
    '--navio-text-600': toRgbTriplet(text600),
    '--navio-text-700': toRgbTriplet(text700),

    '--navio-accent-50': toRgbTriplet(accent50),
    '--navio-accent-100': toRgbTriplet(accent100),
    '--navio-accent-200': toRgbTriplet(accent200),
    '--navio-accent-300': toRgbTriplet(accent300),
    '--navio-accent-400': toRgbTriplet(accent400),
    '--navio-accent-500': toRgbTriplet(accent500),
    '--navio-accent-600': toRgbTriplet(accent600),
    '--navio-accent-700': toRgbTriplet(accent700),
    '--navio-accent-glow': toRgbTriplet(accent400),

    '--navio-primary': primary,
    '--navio-secondary': secondary,
    '--navio-bg': bg,
    '--navio-card': card,
    '--navio-text': text,
    '--navio-border': border,
    '--navio-icon': icon,

    '--navio-btn-bg': btnBg,
    '--navio-btn-hover': btnHover,
    '--navio-btn-active': btnActive,
    '--navio-btn-text': btnText,
    '--navio-on-accent': onAccent,

    '--navio-shadow-card': shadowCard,
    '--navio-shadow-glow': shadowGlow,

    '--navio-radius-card': radiusCard,
    '--navio-radius-input': radiusInput,
    '--navio-radius-btn': radiusBtn,

    '--navio-density-card-pad': densityPadCard,
    '--navio-density-control-py': densityPadY,
    '--navio-density-control-px': densityPadX,

    // Liquid Glass Light centralized tokens
    '--navio-bg-secondary': isLiquidGlass ? '#f7faf9' : card,
    '--navio-bg-mint': isLiquidGlass ? '#d9f7e8' : mixHex(bg, secondary, 0.14),
    '--navio-neon-accent': '#39ff14',
    '--navio-divider': isLiquidGlass ? '#dce9e2' : border,
    '--glass-surface': 'rgba(255, 255, 255, 0.60)',
    '--glass-surface-strong': 'rgba(255, 255, 255, 0.85)',
    '--glass-border': 'rgba(255, 255, 255, 0.85)',
    '--glass-blur': '22px',
    '--glass-blur-soft': '12px',
    '--glass-radius': '20px',
    '--glass-shadow': '0 8px 30px rgba(24, 59, 50, 0.09)',

    // Sage Soft tactile elevated tokens
    '--sage-surface': '#87af9b',
    '--sage-mint-surface': '#ccf7e4',
    '--sage-emerald': '#006e4e',
    '--sage-emerald-deep': '#00563d',
    '--sage-shadow': '0 14px 32px rgba(17, 58, 46, 0.09), 0 4px 10px rgba(17, 58, 46, 0.04)',
    '--sage-shadow-inset': 'inset 0 2px 5px rgba(17, 58, 46, 0.07), inset 0 -1px 0 rgba(255, 255, 255, 0.9)',

    '--navio-color-scheme': isLight ? 'light' : 'dark',
  };
}

function sanitizeThemeSettings(raw: unknown): ThemeSettings {
  if (!raw || typeof raw !== 'object') {
    return getPresetDefaultSettings('classic');
  }
  const obj = raw as Partial<ThemeSettings> & { colors?: Partial<ThemeColors> };
  const presetId: ThemePresetId =
    obj.presetId === 'liquid-glass' ||
    obj.presetId === 'sage-soft' ||
    obj.presetId === 'modern' ||
    obj.presetId === 'professional' ||
    obj.presetId === 'dark' ||
    obj.presetId === 'classic'
      ? obj.presetId
      : 'classic';
  const base = THEME_PRESETS[presetId];
  const rawColors: Partial<ThemeColors> = obj.colors ?? {};

  const fontScale: FontScale =
    obj.fontScale === 'small' || obj.fontScale === 'large' || obj.fontScale === 'medium'
      ? obj.fontScale
      : base.fontScale;
  const cornerRadius: CornerRadiusStyle =
    obj.cornerRadius === 'simple' ||
    obj.cornerRadius === 'medium' ||
    obj.cornerRadius === 'rounded'
      ? obj.cornerRadius
      : base.cornerRadius;
  const density: UiDensity =
    obj.density === 'compact' || obj.density === 'comfortable' ? obj.density : base.density;

  return {
    presetId,
    colors: {
      primary: normalizeHex(rawColors.primary, base.colors.primary),
      secondary: normalizeHex(rawColors.secondary, base.colors.secondary),
      background: normalizeHex(rawColors.background, base.colors.background),
      card: normalizeHex(rawColors.card, base.colors.card),
      text: normalizeHex(rawColors.text, base.colors.text),
      button: normalizeHex(rawColors.button, base.colors.button),
      border: normalizeHex(rawColors.border, base.colors.border),
      icon: normalizeHex(rawColors.icon, base.colors.icon),
    },
    fontScale,
    cornerRadius,
    density,
    customized: Boolean(obj.customized),
  };
}

export function loadThemeSettings(): ThemeSettings {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return getPresetDefaultSettings('classic');
    }
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (!raw) return getPresetDefaultSettings('classic');
    return sanitizeThemeSettings(JSON.parse(raw));
  } catch {
    return getPresetDefaultSettings('classic');
  }
}

export function saveThemeSettings(settings: ThemeSettings): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify(sanitizeThemeSettings(settings)));
  } catch {
    // ignore storage failures
  }
}

export function resetThemeSettingsStorage(): ThemeSettings {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(THEME_STORAGE_KEY);
    }
  } catch {
    // ignore storage failures
  }
  return getPresetDefaultSettings('classic');
}

export function applyThemeToDocument(settings: ThemeSettings): void {
  if (typeof document === 'undefined') return;
  const html = document.documentElement;
  const clean = sanitizeThemeSettings(settings);
  const vars = buildThemeCssVars(clean);
  const polarity = getThemePolarity(clean);

  for (const [key, value] of Object.entries(vars)) {
    html.style.setProperty(key, value);
  }
  html.setAttribute('data-navio-theme', clean.presetId);
  html.setAttribute('data-navio-polarity', polarity);
  html.setAttribute('data-navio-radius', clean.cornerRadius);
  html.setAttribute('data-navio-density', clean.density);
  html.setAttribute('data-navio-font-scale', clean.fontScale);

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', clean.colors.background);
  }
}

export function themeSettingsEqual(a: ThemeSettings, b: ThemeSettings): boolean {
  return (
    a.presetId === b.presetId &&
    a.fontScale === b.fontScale &&
    a.cornerRadius === b.cornerRadius &&
    a.density === b.density &&
    a.customized === b.customized &&
    a.colors.primary === b.colors.primary &&
    a.colors.secondary === b.colors.secondary &&
    a.colors.background === b.colors.background &&
    a.colors.card === b.colors.card &&
    a.colors.text === b.colors.text &&
    a.colors.button === b.colors.button &&
    a.colors.border === b.colors.border &&
    a.colors.icon === b.colors.icon
  );
}
