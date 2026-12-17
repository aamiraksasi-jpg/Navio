import { normalizePhone, toAsciiDigits } from './smartSearch';
import { today, uid } from './repo';
import type { Fault, ScanRecord, ScanSheet, ScanSheetStatus } from './types';
import { pickLang, type AppLang } from './i18n';

export const CHATGPT_FORMAT_EXAMPLE = `{
  "format": "NAVIO_SCAN",
  "version": 1,
  "records": [
    {
      "date": "2026-12-14",
      "time": null,
      "landline": "029884512",
      "name": "OWNER NAME",
      "address": "PBO56/DYL1",
      "mobiles": [
        "0671806352",
        "0665911936"
      ]
    }
  ]
}`;

export const CHATGPT_PROMPT_TEMPLATE = `استخرج بيانات الأعطال من هذه الورقة أو الجدول وأرجع النتيجة بصيغة JSON فقط بدون أي نص إضافي خارج JSON، مع الالتزام التام بالقواعد التالية:
1) الصيغة الثابتة:
{
  "format": "NAVIO_SCAN",
  "version": 1,
  "records": [
    {
      "date": "YYYY-MM-DD أو null",
      "time": "HH:mm أو null",
      "landline": "رقم الهاتف الثابت من 9 أرقام مع الصفر الأول",
      "name": "اسم صاحب الخط كما ظهر",
      "address": "العنوان حرفياً كما ظهر أو null",
      "mobiles": ["أرقام الجوال من 10 أرقام مع الصفر الأول"]
    }
  ]
}
2) تجاهل عمود ETAT DERGT بالكامل بما فيه SOUDER وأي علامات فيه.
3) لا تخمّن التواريخ: إذا كان التاريخ غائباً تماماً ضعه null، وإذا كان مكتوباً لكنه ناقص اكتبه كما هو أو اتركه غير مكتمل. أضف time فقط إذا كانت الساعة واضحة.
4) انقل address كما ظهر حرفياً ولا تفسّر أو تفصل رموز الحي أو PBO.
5) لا تخترع أي معلومات غير موجودة ولا تضف أي حقول إضافية.`;

export const CHATGPT_PROMPT_TEMPLATE_FR = `Extrais les données de dérangements depuis cette feuille ou ce tableau et retourne UNIQUEMENT un JSON valide (aucun texte hors JSON), en respectant strictement ces règles :
1) Format fixe :
{
  "format": "NAVIO_SCAN",
  "version": 1,
  "records": [
    {
      "date": "YYYY-MM-DD ou null",
      "time": "HH:mm ou null",
      "landline": "Numéro fixe à 9 chiffres avec le 0 initial",
      "name": "Nom de l'abonné tel qu'écrit",
      "address": "Adresse littérale telle qu'écrite ou null",
      "mobiles": ["Numéros mobiles à 10 chiffres avec le 0 initial"]
    }
  ]
}
2) Ignore complètement la colonne ETAT DERGT y compris SOUDER et toute annotation dedans.
3) Ne devine jamais les dates : si la date est totalement absente mets null ; si elle est écrite mais incomplète laisse-la telle quelle ou incomplète. Ajoute time uniquement si l'heure est claire.
4) Copie address littéralement sans interpréter ni séparer les codes de zone ou PBO.
5) N'invente aucune information et n'ajoute aucun champ supplémentaire.`;

export function getChatGptPromptTemplate(lang: AppLang = 'ar'): string {
  return lang === 'fr' ? CHATGPT_PROMPT_TEMPLATE_FR : CHATGPT_PROMPT_TEMPLATE;
}

/**
 * Normalizes a fixed landline number:
 * - Converts Arabic/Persian digits to ASCII digits
 * - Strips non-digit characters
 * - Prepends '0' when 8 digits are present without leading zero (making 9 digits)
 */
export function normalizeLandline(raw: unknown): string {
  const digits = normalizePhone(raw);
  if (!digits) return '';
  if (digits.length === 8 && !digits.startsWith('0')) {
    return `0${digits}`;
  }
  return digits;
}

export function isValidLandline(landline: string): boolean {
  const norm = normalizeLandline(landline);
  return norm.length === 9 && norm.startsWith('0');
}

/**
 * Normalizes a mobile number:
 * - Converts Arabic/Persian digits to ASCII digits
 * - Strips non-digit characters
 * - Prepends '0' when 9 digits are present without leading zero (making 10 digits)
 */
export function normalizeMobile(raw: unknown): string {
  const digits = normalizePhone(raw);
  if (!digits) return '';
  if (digits.length === 9 && !digits.startsWith('0')) {
    return `0${digits}`;
  }
  return digits;
}

export function isValidMobile(mobile: string): boolean {
  const norm = normalizeMobile(mobile);
  return norm.length === 10 && norm.startsWith('0');
}

export function normalizeMobilesList(raw: unknown): string[] {
  const items: unknown[] = Array.isArray(raw)
    ? raw
    : typeof raw === 'string' && raw.trim() !== ''
      ? raw.split(/[/,،;\n]+/)
      : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const norm = normalizeMobile(item);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    out.push(norm);
  }
  return out;
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(year, month - 1, day);
  return d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day;
}

/**
 * Date extraction rule:
 * - If completely absent (null / undefined / empty string), use scanDate (today).
 * - If written but incomplete/partial, leave empty ('') and mark incompleteDate = true. Never guess.
 */
export function parseScanDate(
  raw: unknown,
  scanDate: string
): { date: string; incompleteDate: boolean } {
  if (raw === null || raw === undefined) {
    return { date: scanDate, incompleteDate: false };
  }
  if (typeof raw !== 'string') {
    return { date: '', incompleteDate: true };
  }
  const trimmed = toAsciiDigits(raw).trim();
  if (trimmed === '') {
    return { date: scanDate, incompleteDate: false };
  }

  // Strict YYYY-MM-DD
  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(trimmed);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (isValidCalendarDate(y, m, d)) {
      const pad = (n: number) => String(n).padStart(2, '0');
      return { date: `${y}-${pad(m)}-${pad(d)}`, incompleteDate: false };
    }
    return { date: '', incompleteDate: true };
  }

  // Strict complete DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(trimmed);
  if (dmyMatch) {
    const d = Number(dmyMatch[1]);
    const m = Number(dmyMatch[2]);
    const y = Number(dmyMatch[3]);
    if (isValidCalendarDate(y, m, d)) {
      const pad = (n: number) => String(n).padStart(2, '0');
      return { date: `${y}-${pad(m)}-${pad(d)}`, incompleteDate: false };
    }
    return { date: '', incompleteDate: true };
  }

  // Anything partial or incomplete is left empty (never guessed)
  return { date: '', incompleteDate: true };
}

export function parseScanTime(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = toAsciiDigits(raw).trim();
  if (!trimmed) return null;
  const match = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(trimmed);
  if (!match) return null;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(hh)}:${pad(mm)}`;
}

function stripMarkdownJsonFence(input: string): string {
  const trimmed = input.trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fence ? fence[1].trim() : trimmed;
}

export type ParseScanResult =
  | { ok: true; records: ScanRecord[]; scanDate: string }
  | { ok: false; error: string };

export function parseNavioScanJson(
  rawText: string,
  scanDate = today(),
  lang: AppLang = 'ar'
): ParseScanResult {
  const cleaned = stripMarkdownJsonFence(rawText);
  if (!cleaned) {
    return {
      ok: false,
      error: pickLang(
        lang,
        'الرجاء لصق بيانات JSON أولاً قبل الضغط على Read & Import.',
        'Veuillez coller les données JSON avant de cliquer sur Read & Import.'
      ),
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return {
      ok: false,
      error: pickLang(
        lang,
        'تعذر قراءة النص: تأكد من أن البيانات المُلصقة بصيغة JSON صالحة بدون أخطاء في الأقواس أو الفواصل.',
        'Impossible de lire le texte : vérifiez que le JSON collé est valide sans erreur de syntaxe.'
      ),
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      error: pickLang(
        lang,
        'البنية الجذرية يجب أن تكون كائن JSON يبدأ بـ { وينتهي بـ }.',
        'La structure racine doit être un objet JSON commençant par { et finissant par }.'
      ),
    };
  }

  const root = parsed as Record<string, unknown>;
  if (root.format !== 'NAVIO_SCAN') {
    return {
      ok: false,
      error: pickLang(
        lang,
        'حقل "format" مفقود أو لا يساوي "NAVIO_SCAN".',
        'Le champ "format" est manquant ou différent de "NAVIO_SCAN".'
      ),
    };
  }
  if (root.version !== 1) {
    return {
      ok: false,
      error: pickLang(lang, 'حقل "version" يجب أن يكون 1.', 'Le champ "version" doit être égal à 1.'),
    };
  }
  if (!Array.isArray(root.records) || root.records.length === 0) {
    return {
      ok: false,
      error: pickLang(
        lang,
        'قائمة "records" مفقودة أو فارغة. يجب أن تحتوي على سجل واحد على الأقل.',
        'La liste "records" est manquante ou vide. Elle doit contenir au moins une fiche.'
      ),
    };
  }

  const records: ScanRecord[] = [];
  for (let i = 0; i < root.records.length; i += 1) {
    const item = root.records[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return {
        ok: false,
        error: pickLang(
          lang,
          `السجل رقم ${i + 1} غير صالح (يجب أن يكون كائن JSON).`,
          `La fiche n° ${i + 1} est invalide (objet JSON attendu).`
        ),
      };
    }
    const r = item as Record<string, unknown>;
    const hasKnownKey =
      'landline' in r || 'name' in r || 'address' in r || 'mobiles' in r || 'date' in r;
    if (!hasKnownKey) {
      return {
        ok: false,
        error: pickLang(
          lang,
          `السجل رقم ${i + 1} لا يحتوي على حقول NAVIO_SCAN المعروفة.`,
          `La fiche n° ${i + 1} ne contient pas les champs NAVIO_SCAN attendus.`
        ),
      };
    }

    // Explicitly extract ONLY allowed fields; ETAT DERGT / SOUDER / extra keys are discarded.
    const { date, incompleteDate } = parseScanDate(r.date, scanDate);
    const time = parseScanTime(r.time);
    const landline = normalizeLandline(r.landline);
    const name = typeof r.name === 'string' ? r.name.trim() : '';
    const address = typeof r.address === 'string' ? r.address.trim() : '';
    const mobiles = normalizeMobilesList(r.mobiles);

    records.push({
      id: uid(),
      date,
      time,
      landline,
      name,
      address,
      mobiles,
      ...(incompleteDate ? { incompleteDate: true } : {}),
    });
  }

  return { ok: true, records, scanDate };
}

export interface DuplicateGroup {
  landline: string;
  records: ScanRecord[];
  mergedMobilesPreview: string[];
  mobilesDiffer: boolean;
  nameDiffers: boolean;
  addressDiffers: boolean;
  distinctNames: string[];
  distinctAddresses: string[];
}

export interface DuplicateAnalysis {
  groups: DuplicateGroup[];
  duplicateRecordIds: Set<string>;
  existingFaultsByLandline: Map<string, Fault[]>;
}

export function analyzeSheetDuplicates(
  records: ScanRecord[],
  existingFaults: Fault[]
): DuplicateAnalysis {
  const byLandline = new Map<string, ScanRecord[]>();
  for (const r of records) {
    if (r.mergedIntoId || r.ignored) continue;
    const ll = normalizeLandline(r.landline);
    if (!ll) continue;
    const list = byLandline.get(ll) ?? [];
    list.push(r);
    byLandline.set(ll, list);
  }

  const groups: DuplicateGroup[] = [];
  const duplicateRecordIds = new Set<string>();

  for (const [landline, list] of byLandline.entries()) {
    if (list.length < 2) continue;
    for (const r of list) duplicateRecordIds.add(r.id);

    const distinctNames = [...new Set(list.map((r) => r.name.trim()).filter(Boolean))];
    const distinctAddresses = [...new Set(list.map((r) => r.address.trim()).filter(Boolean))];
    const nameDiffers = distinctNames.length > 1;
    const addressDiffers = distinctAddresses.length > 1;

    const mergedMobilesSet = new Set<string>();
    const mobileSignatures = new Set<string>();
    for (const r of list) {
      const cleaned = normalizeMobilesList(r.mobiles);
      for (const m of cleaned) mergedMobilesSet.add(m);
      mobileSignatures.add(cleaned.join(','));
    }
    const mobilesDiffer = mobileSignatures.size > 1;

    groups.push({
      landline,
      records: list,
      mergedMobilesPreview: [...mergedMobilesSet],
      mobilesDiffer,
      nameDiffers,
      addressDiffers,
      distinctNames,
      distinctAddresses,
    });
  }

  const existingFaultsByLandline = new Map<string, Fault[]>();
  for (const f of existingFaults) {
    const ll = normalizeLandline(f.phone2);
    if (!ll) continue;
    const arr = existingFaultsByLandline.get(ll) ?? [];
    arr.push(f);
    existingFaultsByLandline.set(ll, arr);
  }

  return { groups, duplicateRecordIds, existingFaultsByLandline };
}

export interface SheetMetrics {
  activeRecords: ScanRecord[];
  approvedRecords: ScanRecord[];
  ignoredRecords: ScanRecord[];
  unreviewedRecords: ScanRecord[];
  linkedFaults: Fault[];
  openLinkedFaultsCount: number;
  completedLinkedFaultsCount: number;
  effectiveStatus: ScanSheetStatus;
  canArchive: boolean;
  archiveReason: string;
}

export function computeSheetMetrics(
  sheet: ScanSheet,
  allFaults: Fault[],
  lang: AppLang = 'ar'
): SheetMetrics {
  const activeRecords = sheet.records.filter((r) => !r.mergedIntoId);
  const approvedRecords = activeRecords.filter((r) => Boolean(r.approvedFaultId));
  const ignoredRecords = activeRecords.filter((r) => Boolean(r.ignored && !r.approvedFaultId));
  const unreviewedRecords = activeRecords.filter((r) => !r.approvedFaultId && !r.ignored);

  const faultById = new Map(allFaults.map((f) => [f.id, f]));
  const linkedFaultMap = new Map<string, Fault>();

  for (const r of approvedRecords) {
    if (r.approvedFaultId) {
      const f = faultById.get(r.approvedFaultId);
      if (f) linkedFaultMap.set(f.id, f);
    }
  }
  for (const f of allFaults) {
    if (f.scanSheetId === sheet.id) {
      linkedFaultMap.set(f.id, f);
    }
  }

  const linkedFaults = [...linkedFaultMap.values()];
  const openLinkedFaultsCount = linkedFaults.filter((f) => f.status !== 'completed').length;
  const completedLinkedFaultsCount = linkedFaults.filter((f) => f.status === 'completed').length;

  let effectiveStatus: ScanSheetStatus;
  if (sheet.status === 'archived') {
    effectiveStatus = 'archived';
  } else if (activeRecords.length === 0) {
    effectiveStatus = 'under_review';
  } else if (unreviewedRecords.length === 0 && openLinkedFaultsCount === 0) {
    effectiveStatus = 'completed';
  } else if (approvedRecords.length > 0 || ignoredRecords.length > 0) {
    effectiveStatus = 'in_followup';
  } else {
    effectiveStatus = 'under_review';
  }

  const allReviewed = activeRecords.length > 0 && unreviewedRecords.length === 0;
  const allLinkedDone = linkedFaults.length > 0 && openLinkedFaultsCount === 0;
  const canArchive = sheet.status !== 'archived' && activeRecords.length > 0 && (allReviewed || allLinkedDone);

  let archiveReason = '';
  if (sheet.status === 'archived') {
    archiveReason = pickLang(lang, 'الملف مؤرشف', 'Fichier archivé');
  } else if (allLinkedDone && allReviewed) {
    archiveReason = pickLang(
      lang,
      'اكتملت مراجعة الملف وجميع المهام المرتبطة به',
      'Révision du fichier et toutes les tâches associées terminées'
    );
  } else if (allLinkedDone) {
    archiveReason = pickLang(
      lang,
      'اكتملت جميع المهام المرتبطة بالملف',
      'Toutes les tâches liées au fichier sont terminées'
    );
  } else if (allReviewed) {
    archiveReason = pickLang(
      lang,
      'تمت مراجعة جميع السجلات في الملف',
      'Toutes les fiches du fichier ont été vérifiées'
    );
  } else {
    archiveReason = pickLang(
      lang,
      `بقي ${unreviewedRecords.length} سجل قيد المراجعة`,
      `${unreviewedRecords.length} fiche(s) en attente de vérification`
    );
  }

  return {
    activeRecords,
    approvedRecords,
    ignoredRecords,
    unreviewedRecords,
    linkedFaults,
    openLinkedFaultsCount,
    completedLinkedFaultsCount,
    effectiveStatus,
    canArchive,
    archiveReason,
  };
}

export function buildFaultTimestampFromScan(
  dateStr: string,
  timeStr: string | null,
  fallbackMs: number
): number {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!iso) return fallbackMs;
  const y = Number(iso[1]);
  const m = Number(iso[2]);
  const d = Number(iso[3]);
  if (!isValidCalendarDate(y, m, d)) return fallbackMs;

  if (timeStr) {
    const tm = /^(\d{2}):(\d{2})$/.exec(timeStr.trim());
    if (tm) {
      return new Date(y, m - 1, d, Number(tm[1]), Number(tm[2]), 0, 0).getTime();
    }
  }
  const ref = new Date(fallbackMs);
  return new Date(y, m - 1, d, ref.getHours(), ref.getMinutes(), ref.getSeconds(), ref.getMilliseconds()).getTime();
}

export function formatScanTableHeaders(lang: AppLang = 'ar'): string[] {
  return lang === 'fr'
    ? ['Date', 'Fixe', 'Abonné', 'Zone', 'Adresse', 'PBO', 'Mobiles', 'Notes']
    : ['التاريخ', 'الثابت', 'المشترك', 'المنطقة', 'العنوان', 'PBO', 'المحمول', 'ملاحظات'];
}

export interface AiRawRecordInput {
  date?: string | null;
  time?: string | null;
  landline?: string | null;
  name?: string | null;
  address?: string | null;
  mobiles?: string[] | null;
}

export interface AiReviewHintInput {
  unclearFields?: string[];
  notes?: string | null;
}

export function buildStrictNavioScanJson(records: ScanRecord[]): string {
  const payload = {
    format: 'NAVIO_SCAN' as const,
    version: 1 as const,
    records: records.map((r) => ({
      date: r.date.trim() ? r.date.trim() : null,
      time: r.time && r.time.trim() ? r.time.trim() : null,
      landline: normalizeLandline(r.landline) || r.landline.trim(),
      name: r.name.trim(),
      address: r.address.trim() ? r.address.trim() : null,
      mobiles: normalizeMobilesList(r.mobiles),
    })),
  };
  return JSON.stringify(payload, null, 2);
}

export function parseAiScanRecords(
  rawRecords: AiRawRecordInput[],
  reviewHints: AiReviewHintInput[] = [],
  scanDate = today(),
  sourceImageIndex = 0
): ScanRecord[] {
  return rawRecords.map((raw, idx) => {
    const hint = reviewHints[idx];
    const unclearSet = new Set(
      (hint?.unclearFields ?? []).map((f) => String(f).trim().toLowerCase())
    );
    const fieldMeta: ScanRecord['fieldMeta'] = {};

    const rawDate = raw.date ?? null;
    const { date, incompleteDate } = parseScanDate(rawDate, scanDate);
    if (incompleteDate && typeof rawDate === 'string' && rawDate.trim()) {
      fieldMeta.date = {
        status: 'ambiguous',
        originalText: rawDate.trim(),
        sourceImageIndex,
      };
    } else if (unclearSet.has('date')) {
      fieldMeta.date = { status: 'ambiguous', sourceImageIndex };
    }

    const time = parseScanTime(raw.time);

    const rawLandlineStr = typeof raw.landline === 'string' ? raw.landline.trim() : '';
    const rawLandlineDigits = normalizePhone(rawLandlineStr);
    const landline = normalizeLandline(rawLandlineStr);
    const landlineReconstructed =
      rawLandlineDigits.length === 8 && !rawLandlineDigits.startsWith('0') && landline.length === 9;

    if (landlineReconstructed) {
      fieldMeta.landline = {
        status: 'reconstructed',
        originalText: rawLandlineStr,
        sourceImageIndex,
      };
    } else if (!isValidLandline(landline)) {
      fieldMeta.landline = {
        status: rawLandlineStr ? 'ambiguous' : 'missing',
        originalText: rawLandlineStr || undefined,
        sourceImageIndex,
      };
    } else if (unclearSet.has('landline')) {
      fieldMeta.landline = {
        status: 'ambiguous',
        originalText: rawLandlineStr || undefined,
        sourceImageIndex,
      };
    }

    const rawMobArray = Array.isArray(raw.mobiles) ? raw.mobiles : [];
    const mobiles = normalizeMobilesList(rawMobArray);
    const mobileHadLeadingZeroAdded = rawMobArray.some((m) => {
      const digits = normalizePhone(m);
      return digits.length === 9 && /^[567]/.test(digits);
    });
    const hasInvalidMobile = mobiles.some((m) => !isValidMobile(m));

    if (mobileHadLeadingZeroAdded) {
      fieldMeta.mobiles = {
        status: 'reconstructed',
        originalText: rawMobArray.join(' / '),
        sourceImageIndex,
      };
    } else if (hasInvalidMobile || unclearSet.has('mobiles')) {
      fieldMeta.mobiles = {
        status: 'ambiguous',
        originalText: rawMobArray.join(' / ') || undefined,
        sourceImageIndex,
      };
    }

    const name = typeof raw.name === 'string' ? raw.name.trim() : '';
    if (!name) {
      fieldMeta.name = { status: 'missing', sourceImageIndex };
    } else if (unclearSet.has('name')) {
      fieldMeta.name = { status: 'ambiguous', originalText: name, sourceImageIndex };
    }

    const address = typeof raw.address === 'string' ? raw.address.trim() : '';
    if (address && unclearSet.has('address')) {
      fieldMeta.address = { status: 'ambiguous', originalText: address, sourceImageIndex };
    }

    const notes = typeof hint?.notes === 'string' && hint.notes.trim() ? hint.notes.trim() : undefined;

    return {
      id: uid(),
      date,
      time,
      landline,
      name,
      address,
      mobiles,
      sourceRowNumber: idx + 1,
      sourceImageIndex,
      ...(incompleteDate ? { incompleteDate: true } : {}),
      ...(notes ? { notes } : {}),
      ...(Object.keys(fieldMeta).length > 0 ? { fieldMeta } : {}),
    };
  });
}

export interface ExistingFaultMergePlan {
  existingFault: Fault;
  existingMobiles: string[];
  missingMobiles: string[];
  mergedMobiles: string[];
  nameDiffers: boolean;
  addressDiffers: boolean;
}

function normalizeTextCompare(v: string | undefined): string {
  return (v ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function planExistingFaultMerge(
  existingFault: Fault,
  incomingName: string,
  incomingAddress: string,
  incomingMobiles: string[]
): ExistingFaultMergePlan {
  const existingMobiles = normalizeMobilesList([
    existingFault.phone,
    ...(existingFault.extraPhones ?? []),
  ]);
  const existingSet = new Set(existingMobiles);
  const cleanIncoming = normalizeMobilesList(incomingMobiles);
  const missingMobiles = cleanIncoming.filter((m) => !existingSet.has(m));
  const mergedMobiles = [...existingMobiles, ...missingMobiles];

  const exName = normalizeTextCompare(existingFault.customerName);
  const inName = normalizeTextCompare(incomingName);
  const exLandline = normalizeLandline(existingFault.phone2);
  const nameDiffers =
    Boolean(inName) &&
    Boolean(exName) &&
    inName !== exName &&
    inName !== normalizeTextCompare(exLandline);

  const exAddr = normalizeTextCompare(existingFault.address);
  const inAddr = normalizeTextCompare(incomingAddress);
  const addressDiffers = Boolean(inAddr) && Boolean(exAddr) && inAddr !== exAddr;

  return {
    existingFault,
    existingMobiles,
    missingMobiles,
    mergedMobiles,
    nameDiffers,
    addressDiffers,
  };
}

export function buildMergedFaultPatch(
  existingFault: Fault,
  missingMobiles: string[]
): Fault {
  const existingOrdered: string[] = [];
  const seen = new Set<string>();
  for (const raw of [existingFault.phone, ...(existingFault.extraPhones ?? [])]) {
    const norm = normalizeMobile(raw);
    const trimmed = raw?.trim() ?? '';
    const key = norm || trimmed;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    existingOrdered.push(norm || trimmed);
  }
  for (const raw of missingMobiles) {
    const norm = normalizeMobile(raw);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    existingOrdered.push(norm);
  }

  const primaryPhone = existingFault.phone?.trim()
    ? normalizeMobile(existingFault.phone) || existingFault.phone.trim()
    : existingOrdered[0] ?? '';
  const extraPhones = existingOrdered.filter((p) => p !== primaryPhone);

  return {
    ...existingFault,
    phone: primaryPhone,
    extraPhones: extraPhones.length > 0 ? extraPhones : undefined,
  };
}

