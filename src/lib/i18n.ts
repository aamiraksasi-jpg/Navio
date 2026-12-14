export type AppLang = 'ar' | 'fr';

export const LANGUAGE_STORAGE_KEY = 'navio-lang-v1';

export function getSavedLanguage(): AppLang {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return 'ar';
    const v = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    return v === 'fr' ? 'fr' : 'ar';
  } catch {
    return 'ar';
  }
}

export function saveLanguage(lang: AppLang): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, lang);
  } catch {
    // ignore storage failures
  }
}

export function applyDocumentLanguage(lang: AppLang): void {
  if (typeof document === 'undefined') return;
  const html = document.documentElement;
  html.dir = 'rtl';
  html.lang = lang;

  const desc =
    lang === 'ar'
      ? 'NAVIO — المساعد الميداني الذكي لفني الألياف الضوئية FTTH'
      : 'NAVIO — Assistant terrain intelligent pour technicien FTTH';
  const metaDesc = document.querySelector('meta[name="description"]');
  if (metaDesc) {
    metaDesc.setAttribute('content', desc);
  }
}

export function pickLang<T>(lang: AppLang, ar: T, fr: T): T {
  return lang === 'ar' ? ar : fr;
}

export interface AppTranslations {
  brand: {
    subtitle: string;
    tagline: string;
    loading: string;
  };
  nav: {
    dashboard: string;
    search: string;
    faults: string;
    areas: string;
    stats: string;
  };
  status: {
    pending: string;
    in_progress: string;
    completed: string;
    all: string;
    open: string;
    transferredTo: string;
  };
  common: {
    back: string;
    cancel: string;
    save: string;
    saving: string;
    edit: string;
    delete: string;
    close: string;
    confirm: string;
    clear: string;
    add: string;
    loading: string;
    search: string;
    none: string;
    unknown: string;
    notes: string;
    photos: string;
    details: string;
    date: string;
    time: string;
    landline: string;
    mobile: string;
    address: string;
    area: string;
    pbo: string;
    call: string;
    today: string;
    allDates: string;
  };
  settings: {
    languageSettingLabel: string;
    languageSectionHint: string;
    arabicOption: string;
    frenchOption: string;
    rtlHint: string;
    ltrHint: string;
  };
  pdf: {
    directResult: string;
    pendingResult: string;
    reportDateHeader: string;
    teamSt: string;
    teamActel: string;
  };
}

export const TRANSLATIONS: Record<AppLang, AppTranslations> = {
  ar: {
    brand: {
      subtitle: 'FTTH FIELD ASSISTANT',
      tagline: 'Your Field. Your Guide.',
      loading: 'جاري تهيئة NAVIO...',
    },
    nav: {
      dashboard: 'الرئيسية',
      search: 'بحث',
      faults: 'الأعطال',
      areas: 'المناطق',
      stats: 'الإحصائيات',
    },
    status: {
      pending: 'في الانتظار',
      in_progress: 'جاري العمل',
      completed: 'تمت إعادة الخدمة',
      all: 'الكل',
      open: 'غير مكتملة',
      transferredTo: 'محوّل إلى',
    },
    common: {
      back: 'رجوع',
      cancel: 'إلغاء',
      save: 'حفظ',
      saving: 'جاري الحفظ...',
      edit: 'تعديل',
      delete: 'حذف',
      close: 'إغلاق',
      confirm: 'تأكيد',
      clear: 'مسح',
      add: 'إضافة',
      loading: 'جاري التحميل...',
      search: 'بحث',
      none: 'لا يوجد',
      unknown: 'غير محدد',
      notes: 'ملاحظات',
      photos: 'الصور',
      details: 'التفاصيل',
      date: 'التاريخ',
      time: 'الوقت',
      landline: 'الهاتف الثابت',
      mobile: 'الهاتف المحمول',
      address: 'العنوان',
      area: 'المنطقة',
      pbo: 'PBO',
      call: 'اتصال',
      today: 'عرض اليوم',
      allDates: 'كل التواريخ',
    },
    settings: {
      languageSettingLabel: 'اللغة / Langue',
      languageSectionHint: 'تغيير لغة الواجهة فقط دون تعديل أو ترجمة البيانات المسجّلة',
      arabicOption: 'العربية',
      frenchOption: 'Français',
      rtlHint: 'اتجاه من اليمين إلى اليسار (RTL)',
      ltrHint: 'اتجاه من اليسار إلى اليمين (LTR)',
    },
    pdf: {
      directResult: 'Rétabli',
      pendingResult: 'En attente',
      reportDateHeader: 'Date de signalisation',
      teamSt: 'ST',
      teamActel: 'ACTEL',
    },
  },
  fr: {
    brand: {
      subtitle: 'FTTH FIELD ASSISTANT',
      tagline: 'Your Field. Your Guide.',
      loading: 'Initialisation de NAVIO...',
    },
    nav: {
      dashboard: 'Accueil',
      search: 'Recherche',
      faults: 'Dérangements',
      areas: 'Zones',
      stats: 'Statistiques',
    },
    status: {
      pending: 'En attente',
      in_progress: 'En cours',
      completed: 'Rétabli',
      all: 'Tous',
      open: 'Non clôturés',
      transferredTo: 'Transféré vers',
    },
    common: {
      back: 'Retour',
      cancel: 'Annuler',
      save: 'Enregistrer',
      saving: 'Enregistrement...',
      edit: 'Modifier',
      delete: 'Supprimer',
      close: 'Fermer',
      confirm: 'Confirmer',
      clear: 'Effacer',
      add: 'Ajouter',
      loading: 'Chargement...',
      search: 'Rechercher',
      none: 'Aucun',
      unknown: 'Non spécifié',
      notes: 'Notes',
      photos: 'Photos',
      details: 'Détails',
      date: 'Date',
      time: 'Heure',
      landline: 'Téléphone fixe',
      mobile: 'Téléphone mobile',
      address: 'Adresse',
      area: 'Zone',
      pbo: 'PBO',
      call: 'Appeler',
      today: "Aujourd'hui",
      allDates: 'Toutes les dates',
    },
    settings: {
      languageSettingLabel: 'اللغة / Langue',
      languageSectionHint: "Modifie uniquement la langue de l'interface sans altérer les données enregistrées",
      arabicOption: 'العربية',
      frenchOption: 'Français',
      rtlHint: 'Sens droite à gauche (RTL)',
      ltrHint: 'Sens gauche à droite (LTR)',
    },
    pdf: {
      directResult: 'Rétabli',
      pendingResult: 'En attente',
      reportDateHeader: 'Date de signalisation',
      teamSt: 'ST',
      teamActel: 'ACTEL',
    },
  },
};

export function dateLocaleForLang(lang: AppLang): string {
  return lang === 'ar' ? 'ar-DZ' : 'fr-FR';
}

export function formatShortDateLocalized(ts: number, lang: AppLang): string {
  if (!Number.isFinite(ts) || ts <= 0) return '—';
  const d = new Date(ts);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return lang === 'ar' ? `${yyyy}/${mm}/${dd}` : `${dd}/${mm}/${yyyy}`;
}
