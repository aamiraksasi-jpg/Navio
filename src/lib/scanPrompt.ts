/**
 * Single shared source of truth for the NAVIO_SCAN extraction prompt
 * (used by both the manual ChatGPT prompt box / copy button and server.ts Gemini calls)
 * and deterministic, model-independent post-extraction normalization helpers.
 *
 * NOTE: Keep this module dependency-free and Node 22 native TypeScript strip-able
 * (no enums, no browser/DOM globals, no external imports).
 */

export const NAVIO_SCAN_EXTRACTION_PROMPT = `استخرج بيانات الأعطال من هذه الورقة أو الجدول وأرجع النتيجة بصيغة JSON فقط بدون أي نص إضافي خارج JSON، مع الالتزام التام بالقواعد التالية:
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
2) تجاهل عمود ETAT DERGT بالكامل بما فيه SOUDER وأي علامات أو كتابات يدوية فيه، وتجاهل عمود Ticket No وأي عمود لا علاقة له بالحقول أعلاه.
3) حدّد الأعمدة بمحتواها لا بعناوينها (قد لا يطابق العنوان المحتوى): رقم من 8 أو 9 أرقام يمثّل الهاتف الثابت (رقم الخدمة)، ورقم من 9 أو 10 أرقام يبدأ بـ 5 أو 6 أو 7 (أو 05 أو 06 أو 07) هو الجوال، والأسماء هي اسم الزبون، ونص مثل PBO299-1/VLS PH2 أو رمز مثل GA1023010400116 أو اسم حي هو العنوان.
4) الصفر الأول: الورقة تحذف الصفر أحيانًا. فإن كان رقم الثابت 8 أرقام فأضف 0 في أوله ليصبح 9، وإن كان الجوال 9 أرقام فأضف 0 في أوله ليصبح 10. لا تضف غير الصفر الأول ولا تغيّر باقي الأرقام. وإن لم تقرأ رقمًا بوضوح فلا تخمّنه: اترك landline نصًا فارغًا "" أو احذف الرقم من mobiles.
5) التاريخ في الورقة بصيغة DD/MM/YYYY، حوّله إلى YYYY-MM-DD دون تغيير قيمته. لا تخمّن التواريخ: إذا كان التاريخ غائبًا ضع null، وإذا كان مكتوبًا بصيغة غير مفهومة (مثل 46368,60591) فضع null ولا تحوّله. أضف time فقط إذا كانت الساعة مكتوبة بوضوح.
6) انقل address كما ظهر حرفيًا بحروفه الكبيرة والصغيرة ومسافاته ولا تفسّر أو تفصل رموز الحي أو PBO ولا تختصر.
7) إن كُتب الاسم على سطرين فاجمعهما في اسم واحد. وإن تكرر الزبون في أكثر من سطر فانقل كل سطر كما هو دون دمج.
8) سطر واحد في الورقة يساوي سجلًا واحدًا، ولا تتجاوز أي سطر فيه بيانات.
9) لا تخترع أي معلومات غير موجودة ولا تضف أي حقول إضافية.`;

const PHONE_FORMAT_RE = /^[\d\s\-().]+$/;

export function toAsciiDigitsPure(input: string): string {
  return input
    .replace(/[٠-٩]/g, (ch) => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (ch) => String(ch.charCodeAt(0) - 0x06f0));
}

export function isValidCalendarDatePure(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(year, month - 1, day);
  return d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day;
}

export interface NormalizedDateResult {
  date: string | null;
  originalText?: string;
  wasAbsent: boolean;
  wasConverted: boolean;
  needsReview: boolean;
}

/**
 * Deterministic date normalization:
 * - YYYY-MM-DD (valid calendar date) => keep as YYYY-MM-DD
 * - DD/MM/YYYY (valid calendar date) => convert to YYYY-MM-DD
 * - null / undefined / '' => null (absent, never guessed)
 * - Anything else (e.g. "46368,60591", partial/invalid date) => null + needsReview = true
 */
export function normalizeScanDateValue(raw: unknown): NormalizedDateResult {
  if (raw === null || raw === undefined) {
    return { date: null, wasAbsent: true, wasConverted: false, needsReview: false };
  }
  if (typeof raw !== 'string') {
    const rawText = String(raw).trim();
    if (!rawText || rawText.toLowerCase() === 'null') {
      return { date: null, wasAbsent: true, wasConverted: false, needsReview: false };
    }
    return {
      date: null,
      originalText: rawText,
      wasAbsent: false,
      wasConverted: false,
      needsReview: true,
    };
  }
  const trimmed = toAsciiDigitsPure(raw).trim();
  if (trimmed === '' || trimmed.toLowerCase() === 'null') {
    return { date: null, wasAbsent: true, wasConverted: false, needsReview: false };
  }

  const pad = (n: number) => String(n).padStart(2, '0');

  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(trimmed);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (isValidCalendarDatePure(y, m, d)) {
      return {
        date: `${y}-${pad(m)}-${pad(d)}`,
        wasAbsent: false,
        wasConverted: false,
        needsReview: false,
      };
    }
    return {
      date: null,
      originalText: raw.trim(),
      wasAbsent: false,
      wasConverted: false,
      needsReview: true,
    };
  }

  const dmyMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed);
  if (dmyMatch) {
    const d = Number(dmyMatch[1]);
    const m = Number(dmyMatch[2]);
    const y = Number(dmyMatch[3]);
    if (isValidCalendarDatePure(y, m, d)) {
      return {
        date: `${y}-${pad(m)}-${pad(d)}`,
        wasAbsent: false,
        wasConverted: true,
        needsReview: false,
      };
    }
    return {
      date: null,
      originalText: raw.trim(),
      wasAbsent: false,
      wasConverted: false,
      needsReview: true,
    };
  }

  return {
    date: null,
    originalText: raw.trim(),
    wasAbsent: false,
    wasConverted: false,
    needsReview: true,
  };
}

export interface NormalizedPhoneResult {
  value: string;
  originalText?: string;
  reconstructed: boolean;
  needsReview: boolean;
  missing: boolean;
}

/**
 * Deterministic landline normalization:
 * - 8 digits without leading 0 => prepend 0 (making 9 digits)
 * - 9 digits starting with 0 => leave as 9 digits
 * - Empty/null => '' (missing)
 * - Anything else => DO NOT modify raw value; mark needsReview = true
 */
export function normalizeLandlineValue(raw: unknown): NormalizedPhoneResult {
  if (raw === null || raw === undefined) {
    return { value: '', reconstructed: false, needsReview: false, missing: true };
  }
  const rawStr = typeof raw === 'string' ? raw : String(raw);
  const ascii = toAsciiDigitsPure(rawStr).trim();
  if (!ascii || ascii.toLowerCase() === 'null') {
    return { value: '', reconstructed: false, needsReview: false, missing: true };
  }

  if (PHONE_FORMAT_RE.test(ascii)) {
    const digits = ascii.replace(/\D/g, '');
    if (digits.length === 8 && !digits.startsWith('0')) {
      return {
        value: `0${digits}`,
        originalText: rawStr.trim(),
        reconstructed: true,
        needsReview: false,
        missing: false,
      };
    }
    if (digits.length === 9 && digits.startsWith('0')) {
      return {
        value: digits,
        reconstructed: false,
        needsReview: false,
        missing: false,
      };
    }
  }

  // Non-matching value: leave unchanged and flag for review
  return {
    value: rawStr,
    originalText: rawStr.trim(),
    reconstructed: false,
    needsReview: true,
    missing: false,
  };
}

/**
 * Deterministic mobile normalization:
 * - 9 digits without leading 0 => prepend 0 (making 10 digits)
 * - 10 digits starting with 0 => leave as 10 digits
 * - Anything else => DO NOT modify raw value; mark needsReview = true
 * Also flags needsReview if a 10-digit normalized mobile does not start with 05/06/07.
 */
export function normalizeMobileItem(raw: unknown): NormalizedPhoneResult {
  if (raw === null || raw === undefined) {
    return { value: '', reconstructed: false, needsReview: false, missing: true };
  }
  const rawStr = typeof raw === 'string' ? raw : String(raw);
  const ascii = toAsciiDigitsPure(rawStr).trim();
  if (!ascii || ascii.toLowerCase() === 'null') {
    return { value: '', reconstructed: false, needsReview: false, missing: true };
  }

  if (PHONE_FORMAT_RE.test(ascii)) {
    const digits = ascii.replace(/\D/g, '');
    if (digits.length === 9 && !digits.startsWith('0')) {
      const normalized = `0${digits}`;
      const validPrefix = /^0[567]/.test(normalized);
      return {
        value: normalized,
        originalText: rawStr.trim(),
        reconstructed: true,
        needsReview: !validPrefix,
        missing: false,
      };
    }
    if (digits.length === 10 && digits.startsWith('0')) {
      const validPrefix = /^0[567]/.test(digits);
      return {
        value: digits,
        ...(validPrefix ? {} : { originalText: rawStr.trim() }),
        reconstructed: false,
        needsReview: !validPrefix,
        missing: false,
      };
    }
  }

  // Non-matching value: leave unchanged and flag for review
  return {
    value: rawStr,
    originalText: rawStr.trim(),
    reconstructed: false,
    needsReview: true,
    missing: false,
  };
}

/**
 * Preserves address 100% verbatim (no trimming, no case changes, no space collapse).
 * Returns null only when absent/empty or literal "null".
 */
export function normalizeAddressVerbatim(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  if (raw === '' || raw.trim().toLowerCase() === 'null') return null;
  return raw;
}

export interface NormalizedExtractedRecord {
  date: string | null;
  time: string | null;
  landline: string;
  name: string;
  address: string | null;
  mobiles: string[];
  unclearFields: string[];
  notes: string | null;
}

/**
 * Full programmatic normalization applied to a single extracted record
 * immediately after receiving a Gemini response (and before sending to review).
 * Does not depend on the model obeying prompt formatting rules.
 */
export function normalizeRawExtractionRecord(rec: unknown): NormalizedExtractedRecord | null {
  if (!rec || typeof rec !== 'object' || Array.isArray(rec)) return null;
  const r = rec as Record<string, unknown>;

  const unclearSet = new Set<string>(
    Array.isArray(r.unclearFields)
      ? r.unclearFields.map((f) => String(f ?? '').trim().toLowerCase()).filter(Boolean)
      : []
  );
  const noteParts: string[] = [];
  if (typeof r.notes === 'string' && r.notes.trim() && r.notes.trim().toLowerCase() !== 'null') {
    noteParts.push(r.notes.trim());
  }

  const dateRes = normalizeScanDateValue(r.date);
  if (dateRes.needsReview) {
    unclearSet.add('date');
    if (dateRes.originalText) {
      noteParts.push(`تاريخ غير مفهوم: ${dateRes.originalText}`);
    }
  }

  const rawTime =
    r.time === null || r.time === undefined
      ? null
      : (() => {
          const s = String(r.time).trim();
          return s === '' || s.toLowerCase() === 'null' ? null : s;
        })();

  const landlineRes = normalizeLandlineValue(r.landline);
  if (landlineRes.needsReview) {
    unclearSet.add('landline');
  }

  const rawMobiles = Array.isArray(r.mobiles) ? r.mobiles : [];
  const mobiles: string[] = [];
  const seenMobiles = new Set<string>();
  let anyMobileNeedsReview = false;
  for (const item of rawMobiles) {
    const mRes = normalizeMobileItem(item);
    if (mRes.missing || !mRes.value) continue;
    if (mRes.needsReview) anyMobileNeedsReview = true;
    const dedupeKey = mRes.value;
    if (seenMobiles.has(dedupeKey)) continue;
    seenMobiles.add(dedupeKey);
    mobiles.push(mRes.value);
  }
  if (anyMobileNeedsReview) {
    unclearSet.add('mobiles');
  }

  const name = typeof r.name === 'string' ? r.name.trim() : String(r.name ?? '').trim();
  const address = normalizeAddressVerbatim(r.address);

  return {
    date: dateRes.date,
    time: rawTime,
    landline: landlineRes.value,
    name,
    address,
    mobiles,
    unclearFields: [...unclearSet],
    notes: noteParts.length > 0 ? noteParts.join(' · ') : null,
  };
}
