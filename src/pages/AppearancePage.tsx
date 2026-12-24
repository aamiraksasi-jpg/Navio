import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Palette,
  Check,
  RotateCcw,
  Type,
  Square,
  SlidersHorizontal,
  Wrench,
  Search,
  AlertTriangle,
  Undo2,
} from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { useTheme } from '../context/ThemeContext';
import { PageHeader } from '../components/PageHeader';
import {
  COLOR_FIELD_META,
  THEME_PRESET_LIST,
  THEME_PRESETS,
  contrastRatio,
  getPresetDefaultSettings,
  normalizeHex,
  pickReadableOnColor,
  themeSettingsEqual,
  type CornerRadiusStyle,
  type FontScale,
  type ThemeColors,
  type ThemePresetDefinition,
  type ThemePresetId,
  type ThemeSettings,
  type UiDensity,
} from '../lib/theme';

function PresetPreviewThumbnail({
  preset,
  selected,
  onSelect,
  lang,
}: {
  preset: ThemePresetDefinition;
  selected: boolean;
  onSelect: () => void;
  lang: 'ar' | 'fr';
}) {
  const { colors } = preset;
  const isLiquidGlass = preset.id === 'liquid-glass';
  const isSageSoft = preset.id === 'sage-soft';
  const radius =
    isLiquidGlass || isSageSoft
      ? '14px'
      : preset.cornerRadius === 'simple'
        ? '4px'
        : preset.cornerRadius === 'medium'
          ? '8px'
          : '12px';
  const onBtn = pickReadableOnColor(colors.button);
  const label = lang === 'fr' ? preset.nameFr : preset.nameAr;
  const desc = lang === 'fr' ? preset.descriptionFr : preset.descriptionAr;

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={`text-start w-full card p-2.5 transition-all active:scale-[0.98] ${
        selected
          ? 'border-cyan-400 ring-1 ring-cyan-400/50 shadow-glow'
          : 'border-navy-600/60 hover:border-cyan-500/40'
      }`}
    >
      {/* Real miniature NAVIO theme preview */}
      <div
        className="w-full p-2.5 mb-2 overflow-hidden"
        style={{
          backgroundColor: colors.background,
          backgroundImage: isLiquidGlass
            ? 'radial-gradient(90% 70% at 85% 0%, #D9F7E8 0%, rgba(237,244,241,0) 62%), radial-gradient(80% 60% at 10% 90%, rgba(0,229,168,0.22) 0%, rgba(237,244,241,0) 58%)'
            : isSageSoft
              ? 'radial-gradient(95% 65% at 88% 0%, rgba(204,247,228,0.55) 0%, rgba(242,246,245,0) 60%), linear-gradient(180deg, #F8FAF9 0%, #EDF3F1 100%)'
              : undefined,
          border: `1px solid ${isLiquidGlass ? 'rgba(255,255,255,0.9)' : isSageSoft ? '#E4EEE9' : colors.border}`,
          borderRadius: radius,
        }}
      >
        {isSageSoft ? (
          <>
            <div
              className="p-2 mb-1.5 flex items-center justify-between gap-1.5"
              style={{
                background: 'linear-gradient(145deg, #98BDA9 0%, #83AC97 100%)',
                borderRadius: '10px',
                boxShadow: '0 6px 14px rgba(65,110,88,0.22), inset 0 1px 0 rgba(255,255,255,0.35)',
              }}
            >
              <div className="min-w-0">
                <p className="text-[8px] font-bold text-white/85 leading-none mb-0.5">NAVIO</p>
                <p className="text-[11px] font-extrabold text-white leading-none tabular-nums">
                  14.0
                </p>
              </div>
              <span
                className="w-7 h-4 rounded-full p-0.5 flex items-center justify-end shrink-0"
                style={{
                  background: 'linear-gradient(180deg, #007D59 0%, #005D42 100%)',
                  boxShadow: 'inset 0 1px 2px rgba(0,0,0,0.22)',
                }}
              >
                <span className="w-3 h-3 rounded-full bg-white shadow-sm" />
              </span>
            </div>

            <div className="flex items-stretch gap-1.5">
              <div
                className="flex-1 p-1.5 flex items-end justify-between gap-0.5"
                style={{
                  backgroundColor: '#FFFFFF',
                  borderRadius: '9px',
                  boxShadow: '0 6px 14px rgba(17,58,46,0.09)',
                }}
              >
                {[38, 62, 86, 52, 74].map((h, i) => (
                  <span
                    key={i}
                    className="w-1.5 rounded-full"
                    style={{
                      height: `${Math.round((h / 100) * 18)}px`,
                      background:
                        i === 2
                          ? 'linear-gradient(180deg, #007D59 0%, #005D42 100%)'
                          : i === 4
                            ? '#006E4E'
                            : '#B7D9C9',
                    }}
                  />
                ))}
              </div>
              <div
                className="w-9 rounded-[9px] flex flex-col items-center justify-center p-1"
                style={{
                  background: 'linear-gradient(155deg, #D7FAEA 0%, #C1F3DC 100%)',
                  boxShadow: '0 6px 14px rgba(17,110,78,0.14)',
                }}
              >
                <span className="w-5 h-5 rounded-full border-[2.5px] border-[#006E4E] border-t-[#E2F7EC] flex items-center justify-center">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#006E4E]" />
                </span>
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center justify-between gap-1.5 mb-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span
                  className="w-4 h-4 flex items-center justify-center shrink-0"
                  style={{
                    backgroundColor: isLiquidGlass ? 'rgba(255,255,255,0.82)' : `${colors.primary}26`,
                    color: colors.icon,
                    border: isLiquidGlass ? '1px solid rgba(255,255,255,0.9)' : undefined,
                    borderRadius: '5px',
                  }}
                >
                  <Wrench size={10} />
                </span>
                <span
                  className="text-[10px] font-extrabold tracking-wide truncate"
                  style={{ color: colors.text }}
                >
                  NAVIO
                </span>
              </div>
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{
                  backgroundColor: isLiquidGlass ? '#39FF14' : colors.secondary,
                  boxShadow: isLiquidGlass ? '0 0 8px rgba(57,255,20,0.75)' : undefined,
                }}
              />
            </div>

            <div
              className="p-2 mb-1.5 flex items-center justify-between gap-1"
              style={{
                backgroundColor: isLiquidGlass ? 'rgba(255,255,255,0.68)' : colors.card,
                border: `1px solid ${isLiquidGlass ? 'rgba(255,255,255,0.92)' : colors.border}`,
                boxShadow: isLiquidGlass ? '0 4px 12px rgba(24,59,50,0.08)' : undefined,
                borderRadius: isLiquidGlass ? '10px' : radius,
              }}
            >
              <span className="text-[9px] font-bold truncate" style={{ color: colors.text }}>
                CARTAGE PBO 56
              </span>
              <span
                className="text-[9px] font-bold tabular-nums shrink-0"
                style={{ color: colors.primary }}
              >
                14
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <span
                className="flex-1 text-center text-[9px] font-bold py-1 truncate"
                style={{
                  backgroundColor: colors.button,
                  color: onBtn,
                  borderRadius: isLiquidGlass ? '9px' : radius,
                }}
              >
                {lang === 'fr' ? 'Nouveau' : 'جديد'}
              </span>
              <span
                className="w-6 h-5 flex items-center justify-center shrink-0"
                style={{
                  backgroundColor: isLiquidGlass ? 'rgba(255,255,255,0.78)' : colors.card,
                  border: `1px solid ${isLiquidGlass ? 'rgba(255,255,255,0.92)' : colors.border}`,
                  color: colors.icon,
                  borderRadius: isLiquidGlass ? '9px' : radius,
                }}
              >
                <Search size={10} />
              </span>
            </div>
          </>
        )}
      </div>

      <div className="flex items-start justify-between gap-2 px-0.5">
        <div className="min-w-0">
          <p className="text-xs font-extrabold text-gray-100 truncate">{label}</p>
          <p className="text-[10px] text-gray-400 mt-0.5 line-clamp-2 leading-snug">{desc}</p>
        </div>
        {selected && (
          <span className="w-5 h-5 rounded-full bg-cyan-500 navio-on-accent flex items-center justify-center shrink-0 mt-0.5">
            <Check size={12} strokeWidth={3} />
          </span>
        )}
      </div>
    </button>
  );
}

export function AppearancePage({ onBack }: { onBack: () => void }) {
  const { lang, tr } = useLanguage();
  const { savedSettings, setPreview, clearPreview, applyTheme, resetTheme } = useTheme();

  const [draft, setDraft] = useState<ThemeSettings>(() => ({
    ...savedSettings,
    colors: { ...savedSettings.colors },
  }));
  const [hexDrafts, setHexDrafts] = useState<Record<keyof ThemeColors, string>>(() => ({
    ...savedSettings.colors,
  }));
  const [feedback, setFeedback] = useState<{ type: 'success' | 'info'; text: string } | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  const committedRef = useRef(false);

  // Sync draft when saved settings change externally
  useEffect(() => {
    setDraft({
      ...savedSettings,
      colors: { ...savedSettings.colors },
    });
    setHexDrafts({ ...savedSettings.colors });
  }, [savedSettings]);

  // Clear uncommitted preview when leaving the page
  useEffect(() => {
    return () => {
      if (!committedRef.current) {
        clearPreview();
      }
    };
  }, [clearPreview]);

  const hasUnsavedChanges = useMemo(
    () => !themeSettingsEqual(draft, savedSettings),
    [draft, savedSettings]
  );

  const textCardContrast = useMemo(
    () => contrastRatio(draft.colors.text, draft.colors.card),
    [draft.colors.text, draft.colors.card]
  );
  const textBgContrast = useMemo(
    () => contrastRatio(draft.colors.text, draft.colors.background),
    [draft.colors.text, draft.colors.background]
  );
  const lowContrast = textCardContrast < 4.5 || textBgContrast < 4.5;

  const updateDraft = (next: ThemeSettings) => {
    committedRef.current = false;
    setDraft(next);
    setHexDrafts({ ...next.colors });
    setFeedback(null);
    setConfirmReset(false);
    setPreview(next);
  };

  const handleSelectPreset = (presetId: ThemePresetId) => {
    updateDraft(getPresetDefaultSettings(presetId));
  };

  const handleColorPickerChange = (key: keyof ThemeColors, value: string) => {
    const normalized = normalizeHex(value, draft.colors[key]);
    updateDraft({
      ...draft,
      colors: { ...draft.colors, [key]: normalized },
      customized: true,
    });
  };

  const handleHexInputChange = (key: keyof ThemeColors, raw: string) => {
    setHexDrafts((prev) => ({ ...prev, [key]: raw }));
    const cleaned = raw.trim();
    if (/^#?[0-9a-fA-F]{6}$/.test(cleaned)) {
      const normalized = normalizeHex(cleaned, draft.colors[key]);
      const next: ThemeSettings = {
        ...draft,
        colors: { ...draft.colors, [key]: normalized },
        customized: true,
      };
      committedRef.current = false;
      setDraft(next);
      setFeedback(null);
      setConfirmReset(false);
      setPreview(next);
    }
  };

  const handleResetSingleColor = (key: keyof ThemeColors) => {
    const presetColor = THEME_PRESETS[draft.presetId].colors[key];
    handleColorPickerChange(key, presetColor);
  };

  const handleApply = () => {
    committedRef.current = true;
    applyTheme(draft);
    setConfirmReset(false);
    setFeedback({
      type: 'success',
      text: tr(
        'تم تطبيق المظهر وحفظ الإعدادات محلياً بنجاح.',
        'Thème appliqué et enregistré localement avec succès.'
      ),
    });
  };

  const handleCancel = () => {
    committedRef.current = false;
    clearPreview();
    setDraft({
      ...savedSettings,
      colors: { ...savedSettings.colors },
    });
    setHexDrafts({ ...savedSettings.colors });
    setConfirmReset(false);
    setFeedback({
      type: 'info',
      text: tr('تم إلغاء التغييرات والعودة للمظهر المحفوظ.', 'Modifications annulées.'),
    });
  };

  const handleConfirmReset = () => {
    committedRef.current = true;
    const classic = resetTheme();
    setDraft({ ...classic, colors: { ...classic.colors } });
    setHexDrafts({ ...classic.colors });
    setConfirmReset(false);
    setFeedback({
      type: 'success',
      text: tr(
        'تمت استعادة التصميم الأصلي (Classic) فقط دون المساس ببيانات التطبيق.',
        'Design original (Classic) restauré sans toucher aux données.'
      ),
    });
  };

  const fontOptions: Array<{ id: FontScale; labelAr: string; labelFr: string }> = [
    { id: 'small', labelAr: 'صغير', labelFr: 'Petit' },
    { id: 'medium', labelAr: 'متوسط', labelFr: 'Moyen' },
    { id: 'large', labelAr: 'كبير', labelFr: 'Grand' },
  ];

  const radiusOptions: Array<{ id: CornerRadiusStyle; labelAr: string; labelFr: string }> = [
    { id: 'simple', labelAr: 'بسيط', labelFr: 'Simple' },
    { id: 'medium', labelAr: 'متوسط', labelFr: 'Moyen' },
    { id: 'rounded', labelAr: 'دائري', labelFr: 'Arrondi' },
  ];

  const densityOptions: Array<{ id: UiDensity; labelAr: string; labelFr: string }> = [
    { id: 'comfortable', labelAr: 'مريحة', labelFr: 'Confort' },
    { id: 'compact', labelAr: 'مضغوطة', labelFr: 'Compacte' },
  ];

  return (
    <div className="animate-fade-up pb-4">
      <PageHeader
        title={tr('المظهر والتصميم', 'Apparence & Thèmes')}
        subtitle={tr('NAVIO Themes & Appearance', 'Personnalisation complète de NAVIO')}
        icon={Palette}
        onBack={() => {
          clearPreview();
          onBack();
        }}
      />

      {feedback && (
        <div
          role="status"
          className={`card p-3.5 mb-4 flex items-center gap-2.5 ${
            feedback.type === 'success' ? 'border-emerald-500/40' : 'border-cyan-500/40'
          }`}
        >
          {feedback.type === 'success' ? (
            <Check size={17} className="text-emerald-400 shrink-0" />
          ) : (
            <Undo2 size={17} className="text-cyan-400 shrink-0" />
          )}
          <p className="text-xs font-semibold text-gray-200 leading-relaxed">{feedback.text}</p>
        </div>
      )}

      {/* 1. Preset Themes Grid */}
      <section className="mb-5">
        <div className="flex items-center justify-between gap-2 mb-2.5 px-1">
          <h2 className="text-xs font-bold text-gray-400">
            {tr('القوالب الجاهزة', 'Thèmes prédéfinis')}
          </h2>
          {hasUnsavedChanges && (
            <span className="text-[11px] font-semibold text-cyan-400">
              {tr('معاينة غير محفوظة', 'Aperçu non enregistré')}
            </span>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          {THEME_PRESET_LIST.map((preset) => (
            <PresetPreviewThumbnail
              key={preset.id}
              preset={preset}
              selected={draft.presetId === preset.id && !draft.customized}
              onSelect={() => handleSelectPreset(preset.id)}
              lang={lang}
            />
          ))}
        </div>
      </section>

      {/* 2. Live Preview Sample */}
      <section className="card p-4 mb-5">
        <div className="flex items-center justify-between gap-2 mb-3">
          <h2 className="text-xs font-bold text-gray-300">
            {tr('معاينة فورية', 'Aperçu en direct')}
          </h2>
          <span
            className={`text-[11px] font-semibold tabular-nums ${
              lowContrast ? 'text-amber-400' : 'text-emerald-400'
            }`}
          >
            {tr('التباين', 'Contraste')} {Math.min(textCardContrast, textBgContrast).toFixed(1)}:1
          </span>
        </div>

        <div className="rounded-xl bg-navy-900/80 border border-navy-600/60 p-3 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-cyan-500/15 border border-cyan-500/25 flex items-center justify-center shrink-0">
                <Wrench size={17} style={{ color: draft.colors.icon }} />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-bold text-gray-100 truncate">
                  {tr('عطل نموذجي · CARTAGE PBO 56', 'Panne test · CARTAGE PBO 56')}
                </p>
                <p className="text-[11px] text-gray-400 truncate">
                  {tr('معاينة البطاقة والألوان والخطوط مباشرة', 'Aperçu instantané des couleurs et du texte')}
                </p>
              </div>
            </div>
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: draft.colors.secondary }}
              aria-hidden="true"
            />
          </div>

          <input
            type="text"
            readOnly
            value={tr('مثال لحقل إدخال وبحث...', 'Exemple de champ de saisie...')}
            className="input text-xs"
            aria-label={tr('معاينة حقل الإدخال', 'Aperçu du champ')}
          />

          <div className="flex gap-2">
            <button type="button" className="btn-primary flex-1 text-xs">
              {tr('زر أساسي', 'Bouton principal')}
            </button>
            <button type="button" className="btn-ghost flex-1 text-xs">
              {tr('زر ثانوي', 'Bouton secondaire')}
            </button>
          </div>
        </div>

        {lowContrast && (
          <div className="mt-3 flex items-start gap-2 text-[11px] text-amber-400 leading-snug">
            <AlertTriangle size={14} className="shrink-0 mt-0.5" />
            <span>
              {tr(
                'تباين لون النص مع الخلفية أو البطاقة منخفض. يُنصح بتوضيح الألوان لتحسين القراءة.',
                'Contraste texte/fond faible. Ajustez les couleurs pour une meilleure lisibilité.'
              )}
            </span>
          </div>
        )}
      </section>

      {/* 3. Manual Color Controls */}
      <section className="card p-4 mb-5">
        <div className="flex items-center justify-between gap-2 mb-3">
          <h2 className="text-sm font-bold text-gray-100">
            {tr('تخصيص الألوان يدوياً', 'Personnalisation des couleurs')}
          </h2>
          {draft.customized && (
            <button
              type="button"
              onClick={() => handleSelectPreset(draft.presetId)}
              className="text-[11px] font-semibold text-cyan-400 hover:underline whitespace-nowrap"
            >
              {tr('إعادة ألوان القالب', 'Réinitialiser le thème')}
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {COLOR_FIELD_META.map(({ key, labelAr, labelFr }) => {
            const presetVal = THEME_PRESETS[draft.presetId].colors[key];
            const isModified = draft.colors[key].toLowerCase() !== presetVal.toLowerCase();
            return (
              <div
                key={key}
                className="flex items-center justify-between gap-2.5 p-2.5 rounded-xl bg-navy-900/60 border border-navy-600/50"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <label className="relative w-9 h-9 rounded-lg border border-navy-600 overflow-hidden shrink-0 cursor-pointer">
                    <input
                      type="color"
                      value={normalizeHex(draft.colors[key], presetVal)}
                      onChange={(e) => handleColorPickerChange(key, e.target.value)}
                      className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                      aria-label={tr(labelAr, labelFr)}
                    />
                    <span
                      className="block w-full h-full"
                      style={{ backgroundColor: draft.colors[key] }}
                    />
                  </label>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-gray-100 truncate">
                      {tr(labelAr, labelFr)}
                    </p>
                    {isModified && (
                      <button
                        type="button"
                        onClick={() => handleResetSingleColor(key)}
                        className="text-[10px] text-cyan-400 hover:underline"
                      >
                        {tr('إعادة الافتراضي', 'Défaut')}
                      </button>
                    )}
                  </div>
                </div>

                <input
                  type="text"
                  dir="ltr"
                  value={hexDrafts[key]}
                  onChange={(e) => handleHexInputChange(key, e.target.value)}
                  onBlur={() => setHexDrafts((prev) => ({ ...prev, [key]: draft.colors[key] }))}
                  maxLength={7}
                  className="w-[78px] text-center font-mono text-[11px] bg-navy-800 border border-navy-600/70 rounded-lg px-2 py-1.5 text-gray-200 focus:outline-none focus:border-cyan-400"
                  aria-label={`${tr(labelAr, labelFr)} HEX`}
                />
              </div>
            );
          })}
        </div>
      </section>

      {/* 4. Typography, Corners & Density */}
      <section className="card p-4 mb-5 space-y-4">
        <h2 className="text-sm font-bold text-gray-100">
          {tr('الخطوط والعناصر البصرية', 'Typographie et mise en page')}
        </h2>

        <div>
          <div className="flex items-center gap-2 mb-2">
            <Type size={15} className="text-cyan-400 shrink-0" />
            <span className="text-xs font-semibold text-gray-300">
              {tr('حجم الخط', 'Taille du texte')}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {fontOptions.map((opt) => {
              const active = draft.fontScale === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => updateDraft({ ...draft, fontScale: opt.id })}
                  aria-pressed={active}
                  className={`min-h-[42px] rounded-xl text-xs font-bold border transition-colors ${
                    active
                      ? 'bg-cyan-500/15 border-cyan-400/70 text-cyan-300'
                      : 'bg-navy-900/60 border-navy-600/60 text-gray-300 hover:border-cyan-500/35'
                  }`}
                >
                  {tr(opt.labelAr, opt.labelFr)}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <div className="flex items-center gap-2 mb-2">
            <Square size={15} className="text-cyan-400 shrink-0" />
            <span className="text-xs font-semibold text-gray-300">
              {tr('شكل زوايا البطاقات', 'Coins des cartes')}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {radiusOptions.map((opt) => {
              const active = draft.cornerRadius === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => updateDraft({ ...draft, cornerRadius: opt.id })}
                  aria-pressed={active}
                  className={`min-h-[42px] rounded-xl text-xs font-bold border transition-colors ${
                    active
                      ? 'bg-cyan-500/15 border-cyan-400/70 text-cyan-300'
                      : 'bg-navy-900/60 border-navy-600/60 text-gray-300 hover:border-cyan-500/35'
                  }`}
                >
                  {tr(opt.labelAr, opt.labelFr)}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <div className="flex items-center gap-2 mb-2">
            <SlidersHorizontal size={15} className="text-cyan-400 shrink-0" />
            <span className="text-xs font-semibold text-gray-300">
              {tr('كثافة الواجهة', "Densité de l'interface")}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {densityOptions.map((opt) => {
              const active = draft.density === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => updateDraft({ ...draft, density: opt.id })}
                  aria-pressed={active}
                  className={`min-h-[42px] rounded-xl text-xs font-bold border transition-colors ${
                    active
                      ? 'bg-cyan-500/15 border-cyan-400/70 text-cyan-300'
                      : 'bg-navy-900/60 border-navy-600/60 text-gray-300 hover:border-cyan-500/35'
                  }`}
                >
                  {tr(opt.labelAr, opt.labelFr)}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* 5. Apply / Cancel / Restore Original Actions */}
      <section className="card p-4 space-y-2.5">
        <div className="flex gap-2.5">
          <button
            type="button"
            onClick={handleApply}
            disabled={!hasUnsavedChanges}
            className="btn-primary flex-1 min-h-[44px]"
          >
            <Check size={17} />
            <span>{tr('تطبيق التغييرات', 'Appliquer')}</span>
          </button>
          <button
            type="button"
            onClick={handleCancel}
            disabled={!hasUnsavedChanges}
            className="btn-ghost flex-1 min-h-[44px]"
          >
            <Undo2 size={16} />
            <span>{tr('إلغاء التغييرات', 'Annuler')}</span>
          </button>
        </div>

        {!confirmReset ? (
          <button
            type="button"
            onClick={() => setConfirmReset(true)}
            className="w-full btn-danger min-h-[42px] text-xs"
          >
            <RotateCcw size={15} />
            <span>{tr('استعادة التصميم الأصلي (Classic)', 'Restaurer Classic')}</span>
          </button>
        ) : (
          <div className="rounded-xl bg-red-500/10 border border-red-500/30 p-3 space-y-2">
            <p className="text-xs text-gray-200 leading-relaxed">
              {tr(
                'سيتم إعادة ضبط المظهر فقط إلى القالب الأصلي Classic دون حذف أو تغيير أي بيانات من التطبيق.',
                'Seule l’apparence sera réinitialisée vers Classic. Aucune donnée ne sera supprimée.'
              )}
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleConfirmReset}
                className="btn-danger flex-1 text-xs min-h-[38px]"
              >
                {tr('تأكيد الاستعادة', 'Confirmer')}
              </button>
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="btn-ghost flex-1 text-xs min-h-[38px]"
              >
                {tr('تراجع', 'Annuler')}
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
