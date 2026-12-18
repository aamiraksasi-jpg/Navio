import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load optional .env / .env.local if present in self-hosted/local setups (without logging values)
for (const envFile of ['.env.local', '.env']) {
  const fullPath = path.resolve(__dirname, envFile);
  if (fs.existsSync(fullPath) && typeof process.loadEnvFile === 'function') {
    try {
      process.loadEnvFile(fullPath);
    } catch {
      // Ignore malformed optional local env file
    }
  }
}

const PORT = Number(process.env.PORT) || 3000;
const PRIMARY_FREE_MODEL = 'gemini-4-hydrogen';
const FALLBACK_FREE_MODEL = 'gemini-3.5-flash-lite';
const FREE_MODEL = PRIMARY_FREE_MODEL;
const MAX_IMAGES_PER_REQUEST = 8;
const MAX_IMAGE_BASE64_LENGTH = 6_000_000; // ~4.5MB decoded per image
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

export type AiScanErrorCode =
  | 'MISSING_API_KEY'
  | 'INVALID_API_KEY'
  | 'MODEL_UNAVAILABLE'
  | 'MODEL_OVERLOADED'
  | 'QUOTA_EXHAUSTED'
  | 'RATE_LIMITED'
  | 'IMAGE_INVALID'
  | 'PAYLOAD_TOO_LARGE'
  | 'SERVER_ERROR';

const ERROR_MESSAGES: Record<AiScanErrorCode, { ar: string; fr: string }> = {
  MISSING_API_KEY: {
    ar: 'مفتاح GEMINI_API_KEY غير موجود على الخادم. أضف المفتاح المجاني في Settings > Secrets ثم أعد المحاولة.',
    fr: 'Clé GEMINI_API_KEY manquante sur le serveur. Ajoutez votre clé gratuite dans Settings > Secrets puis réessayez.',
  },
  INVALID_API_KEY: {
    ar: 'مفتاح GEMINI_API_KEY غير صالح أو مرفوض الصلاحية. تحقق من المفتاح في Settings > Secrets.',
    fr: 'Clé GEMINI_API_KEY invalide ou non autorisée. Vérifiez la clé dans Settings > Secrets.',
  },
  MODEL_UNAVAILABLE: {
    ar: `نموذج التحليل المجاني (${FREE_MODEL}) غير متاح حالياً أو غير مدعوم على هذا المفتاح.`,
    fr: `Le modèle gratuit (${FREE_MODEL}) est actuellement indisponible ou non pris en charge par cette clé.`,
  },
  MODEL_OVERLOADED: {
    ar: 'خوادم Gemini المجانية تشهد ضغطاً مرتفعاً مؤقتاً (503). انتظر قليلاً ثم أعد المحاولة.',
    fr: 'Les modèles gratuits Gemini connaissent une forte demande temporaire (503). Réessayez dans un instant.',
  },
  QUOTA_EXHAUSTED: {
    ar: 'تم استنفاد الحصة المجانية اليومية (Free Tier). سيتم استئناف الخدمة عند تجدد الحصة.',
    fr: 'Le quota quotidien gratuit (Free Tier) est épuisé. Le service reprendra lors du renouvellement du quota.',
  },
  RATE_LIMITED: {
    ar: 'تم تجاوز معدل الطلبات المسموح به في الدقيقة على الطبقة المجانية. انتظر 30 ثانية ثم أعد المحاولة.',
    fr: 'Limite de débit par minute dépassée sur le niveau gratuit. Patientez 30 secondes puis réessayez.',
  },
  IMAGE_INVALID: {
    ar: 'تعذر قبول أو قراءة الصورة المرسلة. تأكد من سلامة الصورة وصيغتها (JPEG / PNG / WEBP).',
    fr: 'L’image envoyée est invalide, corrompue ou dans un format non pris en charge (JPEG / PNG / WEBP).',
  },
  PAYLOAD_TOO_LARGE: {
    ar: 'حجم الصور المرسلة كبير جداً. جرّب قص الصورة أو تقليل عدد الصور في الدفعة الواحدة.',
    fr: 'Les images envoyées sont trop volumineuses. Recadrez ou réduisez le nombre d’images.',
  },
  SERVER_ERROR: {
    ar: 'حدث خطأ غير متوقع في الخادم أثناء تحليل الصورة. يرجى المحاولة لاحقاً.',
    fr: 'Erreur serveur inattendue lors de l’analyse. Veuillez réessayer plus tard.',
  },
};

interface IncomingImagePayload {
  mimeType: string;
  data: string;
  name?: string;
}

export interface RawAiRecord {
  date: string | null;
  time: string | null;
  landline: string;
  name: string;
  address: string | null;
  mobiles: string[];
  unclearFields?: string[];
  notes?: string | null;
}

const SYSTEM_INSTRUCTION = `You are a high-precision document extraction specialist for Algérie Télécom FTTH (Fiber-to-the-Home) subscriber fault sheets and printed/handwritten service tables.

CRITICAL EXTRACTION RULES:
1. Languages & Orientation:
   - Sheets contain French, Arabic, Latin text, mixed RTL/LTR columns, and Arabic-Indic or Western digits.
   - Convert all digits (including Arabic-Indic ٠-٩ and Eastern Arabic ۰-۹) to standard ASCII digits 0-9.
   - Handle tilted, rotated, slightly blurry, multi-row, or tightly packed tables accurately. Never merge two different subscribers into one record, and never split one subscriber row into fake extra records.

2. Strict Field Separation:
   - landline: Fixed-line phone number (usually 9 digits in Algeria, e.g., 021..., 029..., 031..., 041..., 049...). NEVER put mobile numbers (05/06/07), PBO codes, port numbers, dossier/client IDs, or street numbers into landline. If a clear landline is missing the leading '0' (8 digits), prepend '0' to make 9 digits; otherwise keep only readable digits.
   - mobiles: ALWAYS return an array of strings. Include ALL mobile numbers (05..., 06..., 07..., 10 digits) belonging to that subscriber row. Never drop secondary or tertiary mobile numbers. If 9 digits starting with 5, 6, or 7 appear without leading 0, prepend '0'. Never put fixed landlines or IDs inside mobiles. Return [] if none exist.
   - name: Full subscriber name exactly as written (Arabic or French/Latin). Do not abbreviate, translate, or drop middle/last names.
   - address: Copy the address / neighborhood / PBO reference written in the address/location cell LITERALLY as it appears (or empty string "" if completely blank). NEVER treat dossier IDs / subscriber IDs as an address.
   - date: Return "YYYY-MM-DD" ONLY if a complete date is clearly readable on the row or document header. If no date is present, return empty string "". If written partially/ambiguously (e.g., missing year or smeared digits), preserve the partial text as written so the user can review it manually — NEVER guess or invent a date.
   - time: Return "HH:mm" ONLY if an explicit time is clearly legible; otherwise empty string "". Never guess.
   - IGNORE COMPLETELY: Any "ETAT DERGT" column and all values inside it (such as SOUDER, EN COURS, R, ticks, dashes, or handwritten marks in that status column). Never copy status column values into name or address.
   - unclearFields: List any field names among ["date","time","landline","name","address","mobiles"] that were blurry, partially occluded, or reconstructed so the technician reviews them manually. Return [] if everything was clearly readable.
   - notes: Short warning in Arabic or French only if something in the row needs manual attention, otherwise empty string "".

3. Anti-Hallucination:
   - Never invent missing digits, names, addresses, or dates.
   - Only output records visible in the provided document image(s).`;

// Use standard single-string JSON Schema types supported by Gemini Interactions API
const AI_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    format: { type: 'string', enum: ['NAVIO_SCAN'] },
    version: { type: 'integer', enum: [1] },
    records: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          date: {
            type: 'string',
            description: 'YYYY-MM-DD if complete date is readable, partial date as written if incomplete, or empty string if absent.',
          },
          time: {
            type: 'string',
            description: 'HH:mm if explicitly legible, or empty string if absent.',
          },
          landline: { type: 'string' },
          name: { type: 'string' },
          address: {
            type: 'string',
            description: 'Literal address from the address column, or empty string if absent.',
          },
          mobiles: {
            type: 'array',
            items: { type: 'string' },
          },
          unclearFields: {
            type: 'array',
            items: { type: 'string' },
          },
          notes: {
            type: 'string',
            description: 'Optional short warning if manual attention is needed, or empty string.',
          },
        },
        required: ['date', 'time', 'landline', 'name', 'address', 'mobiles'],
      },
    },
  },
  required: ['format', 'version', 'records'],
};

function stripBase64Prefix(raw: string): string {
  const commaIdx = raw.indexOf(',');
  return commaIdx >= 0 ? raw.slice(commaIdx + 1).trim() : raw.trim();
}

function isValidBase64(str: string): boolean {
  if (!str || str.length > MAX_IMAGE_BASE64_LENGTH) return false;
  return /^[A-Za-z0-9+/]+={0,2}$/.test(str);
}

function sanitizeJsonText(text: string): string {
  const trimmed = text.trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fence ? fence[1].trim() : trimmed;
}

function redactSecret(text: string): string {
  return text.replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_KEY]');
}

interface ParsedUpstreamError {
  code?: number | string;
  status?: string;
  message?: string;
  details?: Array<{ reason?: string }>;
}

function extractParsedErrorBody(body: unknown): ParsedUpstreamError | null {
  let raw: unknown = null;
  if (typeof body === 'string' && body.trim()) {
    try {
      raw = JSON.parse(body) as unknown;
    } catch {
      return null;
    }
  } else if (body && typeof body === 'object') {
    raw = body;
  }
  const first = Array.isArray(raw) ? raw[0] : raw;
  if (!first || typeof first !== 'object') return null;
  const level1 = (first as { error?: unknown }).error ?? first;
  if (!level1 || typeof level1 !== 'object') return null;
  const level2 = (level1 as { error?: unknown }).error ?? level1;
  if (!level2 || typeof level2 !== 'object') return level1 as ParsedUpstreamError;
  return level2 as ParsedUpstreamError;
}

export function classifyGeminiError(err: unknown): {
  status: number;
  code: AiScanErrorCode;
  messageAr: string;
  messageFr: string;
  diagnosticDetail: string;
} {
  const obj = (typeof err === 'object' && err !== null ? err : {}) as {
    status?: number;
    statusCode?: number;
    code?: number | string;
    message?: string;
    body?: unknown;
    error?: ParsedUpstreamError | { httpMeta?: unknown; error?: ParsedUpstreamError };
    cause?: { statusCode?: number; body?: unknown; error?: ParsedUpstreamError };
  };

  const parsedBody =
    extractParsedErrorBody(obj.body) ??
    extractParsedErrorBody(obj.error) ??
    extractParsedErrorBody(obj.cause?.body);

  const numericBodyCode =
    typeof parsedBody?.code === 'number' ? parsedBody.code : Number.NaN;
  const statusCode = Number(
    obj.statusCode ??
      obj.status ??
      obj.cause?.statusCode ??
      (Number.isFinite(numericBodyCode) ? numericBodyCode : 0)
  );

  const stringErrorCode =
    typeof parsedBody?.code === 'string'
      ? parsedBody.code
      : typeof obj.code === 'string'
        ? obj.code
        : '';
  const upstreamStatus = String(parsedBody?.status ?? '').toUpperCase();
  const detailReasons = (parsedBody?.details ?? [])
    .map((d) => d?.reason ?? '')
    .filter(Boolean)
    .join(' ');
  const bodyStr = typeof obj.body === 'string' ? obj.body : '';
  const rawMsg = String(
    parsedBody?.message ?? obj.message ?? bodyStr ?? upstreamStatus ?? stringErrorCode ?? ''
  );
  const upperMsg = `${rawMsg} ${upstreamStatus} ${stringErrorCode} ${detailReasons} ${bodyStr}`.toUpperCase();
  const safeDetail = redactSecret(
    `${statusCode || ''} ${upstreamStatus || stringErrorCode} ${rawMsg}`.trim()
  ).slice(0, 260);

  // 1. Invalid or unauthorized API key
  if (
    statusCode === 401 ||
    statusCode === 403 ||
    upstreamStatus === 'UNAUTHENTICATED' ||
    upstreamStatus === 'PERMISSION_DENIED' ||
    upperMsg.includes('API_KEY_INVALID') ||
    upperMsg.includes('API KEY NOT VALID') ||
    upperMsg.includes('INVALID API KEY') ||
    upperMsg.includes('PERMISSION_DENIED') ||
    upperMsg.includes('UNAUTHENTICATED')
  ) {
    return {
      status: 401,
      code: 'INVALID_API_KEY',
      messageAr: ERROR_MESSAGES.INVALID_API_KEY.ar,
      messageFr: ERROR_MESSAGES.INVALID_API_KEY.fr,
      diagnosticDetail: safeDetail,
    };
  }

  // 2. Model not found / unavailable
  if (
    statusCode === 404 ||
    upstreamStatus === 'NOT_FOUND' ||
    (upperMsg.includes('MODEL') &&
      (upperMsg.includes('NOT FOUND') ||
        upperMsg.includes('UNSUPPORTED') ||
        upperMsg.includes('NOT AVAILABLE')))
  ) {
    return {
      status: 404,
      code: 'MODEL_UNAVAILABLE',
      messageAr: ERROR_MESSAGES.MODEL_UNAVAILABLE.ar,
      messageFr: ERROR_MESSAGES.MODEL_UNAVAILABLE.fr,
      diagnosticDetail: safeDetail,
    };
  }

  // 3. Rate limit (RPM/TPM) vs Daily Free-tier quota exhausted (429 / RESOURCE_EXHAUSTED / too_many_requests)
  if (
    statusCode === 429 ||
    upstreamStatus === 'RESOURCE_EXHAUSTED' ||
    upperMsg.includes('TOO_MANY_REQUESTS') ||
    upperMsg.includes('RESOURCE_EXHAUSTED') ||
    upperMsg.includes('QUOTA') ||
    upperMsg.includes('RATE_LIMIT') ||
    upperMsg.includes('RATE LIMIT') ||
    upperMsg.includes('TOO MANY REQUESTS')
  ) {
    const isDailyOrTierQuota =
      upperMsg.includes('PER DAY') ||
      upperMsg.includes('DAILY') ||
      upperMsg.includes('RPD') ||
      upperMsg.includes('FREE_TIER') ||
      (upperMsg.includes('QUOTA EXCEEDED') && !upperMsg.includes('PER MINUTE'));

    const isPerMinuteRateLimit =
      upperMsg.includes('PER MINUTE') ||
      upperMsg.includes('RPM') ||
      upperMsg.includes('TPM');

    if (isPerMinuteRateLimit && !isDailyOrTierQuota) {
      return {
        status: 429,
        code: 'RATE_LIMITED',
        messageAr: ERROR_MESSAGES.RATE_LIMITED.ar,
        messageFr: ERROR_MESSAGES.RATE_LIMITED.fr,
        diagnosticDetail: safeDetail,
      };
    }

    if (isDailyOrTierQuota) {
      return {
        status: 429,
        code: 'QUOTA_EXHAUSTED',
        messageAr: ERROR_MESSAGES.QUOTA_EXHAUSTED.ar,
        messageFr: ERROR_MESSAGES.QUOTA_EXHAUSTED.fr,
        diagnosticDetail: safeDetail,
      };
    }

    return {
      status: 429,
      code: upperMsg.includes('RATE') ? 'RATE_LIMITED' : 'QUOTA_EXHAUSTED',
      messageAr: upperMsg.includes('RATE')
        ? ERROR_MESSAGES.RATE_LIMITED.ar
        : ERROR_MESSAGES.QUOTA_EXHAUSTED.ar,
      messageFr: upperMsg.includes('RATE')
        ? ERROR_MESSAGES.RATE_LIMITED.fr
        : ERROR_MESSAGES.QUOTA_EXHAUSTED.fr,
      diagnosticDetail: safeDetail,
    };
  }

  // 4. Temporary Gemini model overload / 503 high demand
  if (
    statusCode === 503 ||
    upstreamStatus === 'UNAVAILABLE' ||
    upperMsg.includes('SERVICE_UNAVAILABLE') ||
    upperMsg.includes('HIGH DEMAND') ||
    upperMsg.includes('OVERLOADED')
  ) {
    return {
      status: 503,
      code: 'MODEL_OVERLOADED',
      messageAr: ERROR_MESSAGES.MODEL_OVERLOADED.ar,
      messageFr: ERROR_MESSAGES.MODEL_OVERLOADED.fr,
      diagnosticDetail: safeDetail,
    };
  }

  // 5. Invalid image payload rejected upstream
  if (
    statusCode === 400 &&
    (upperMsg.includes('IMAGE') ||
      upperMsg.includes('MIME') ||
      upperMsg.includes('DECODE') ||
      upperMsg.includes('INVALID_ARGUMENT') ||
      upperMsg.includes('MULTIMODAL'))
  ) {
    return {
      status: 400,
      code: 'IMAGE_INVALID',
      messageAr: ERROR_MESSAGES.IMAGE_INVALID.ar,
      messageFr: ERROR_MESSAGES.IMAGE_INVALID.fr,
      diagnosticDetail: safeDetail,
    };
  }

  // 6. Server / network / upstream failure
  return {
    status: 502,
    code: 'SERVER_ERROR',
    messageAr: ERROR_MESSAGES.SERVER_ERROR.ar,
    messageFr: ERROR_MESSAGES.SERVER_ERROR.fr,
    diagnosticDetail: safeDetail,
  };
}

function normalizeRecordOutput(rec: unknown): RawAiRecord | null {
  if (!rec || typeof rec !== 'object' || Array.isArray(rec)) return null;
  const r = rec as Record<string, unknown>;
  const strOrNull = (val: unknown): string | null => {
    if (val === null || val === undefined) return null;
    const s = String(val).trim();
    return s === '' || s.toLowerCase() === 'null' ? null : s;
  };
  const mobiles = Array.isArray(r.mobiles)
    ? r.mobiles.map((m) => String(m ?? '').trim()).filter(Boolean)
    : [];
  const unclearFields = Array.isArray(r.unclearFields)
    ? r.unclearFields.map((f) => String(f ?? '').trim()).filter(Boolean)
    : [];

  return {
    date: strOrNull(r.date),
    time: strOrNull(r.time),
    landline: typeof r.landline === 'string' ? r.landline.trim() : String(r.landline ?? '').trim(),
    name: typeof r.name === 'string' ? r.name.trim() : String(r.name ?? '').trim(),
    address: strOrNull(r.address),
    mobiles,
    unclearFields,
    notes: strOrNull(r.notes),
  };
}

function extractInteractionText(interaction: {
  output_text?: string;
  steps?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }>;
}): string {
  if (typeof interaction.output_text === 'string' && interaction.output_text.trim()) {
    return interaction.output_text;
  }
  if (!Array.isArray(interaction.steps)) return '';
  let combined = '';
  for (const step of interaction.steps) {
    if (step?.type === 'model_output' && Array.isArray(step.content)) {
      for (const part of step.content) {
        if (part?.type === 'text' && typeof part.text === 'string') {
          combined += part.text;
        }
      }
    }
  }
  return combined;
}

let primaryCooldownUntil = 0;

async function runFreeTierScan(
  ai: GoogleGenAI,
  contentBlocks: Array<
    { type: 'image'; mime_type: string; data: string } | { type: 'text'; text: string }
  >
): Promise<{ rawOutput: string; modelUsed: string; fallbackUsed: boolean }> {
  const invoke = async (model: string) => {
    const interaction = await ai.interactions.create({
      model,
      input: contentBlocks,
      system_instruction: SYSTEM_INSTRUCTION,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: AI_RESPONSE_SCHEMA,
      },
    });
    return extractInteractionText(
      interaction as {
        output_text?: string;
        steps?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }>;
      }
    );
  };

  if (Date.now() < primaryCooldownUntil) {
    try {
      const rawOutput = await invoke(FALLBACK_FREE_MODEL);
      return { rawOutput, modelUsed: FALLBACK_FREE_MODEL, fallbackUsed: true };
    } catch {
      // If fallback fails during cooldown window, clear cooldown and surface real error below
      primaryCooldownUntil = 0;
    }
  }

  try {
    const rawOutput = await invoke(PRIMARY_FREE_MODEL);
    return { rawOutput, modelUsed: PRIMARY_FREE_MODEL, fallbackUsed: false };
  } catch (primaryErr) {
    const classifiedPrimary = classifyGeminiError(primaryErr);
    console.warn(
      `[NAVIO AI SCAN] Primary model ${PRIMARY_FREE_MODEL} failed: code=${classifiedPrimary.code} status=${classifiedPrimary.status} detail="${classifiedPrimary.diagnosticDetail}"`
    );

    // Do not retry/fallback on auth errors or invalid image errors
    if (classifiedPrimary.code === 'INVALID_API_KEY' || classifiedPrimary.code === 'IMAGE_INVALID') {
      throw primaryErr;
    }

    // Automatic Free-Tier fallback (gemini-3.5-flash-lite — free tier only, never paid models)
    if (
      classifiedPrimary.code === 'MODEL_OVERLOADED' ||
      classifiedPrimary.code === 'QUOTA_EXHAUSTED' ||
      classifiedPrimary.code === 'RATE_LIMITED' ||
      classifiedPrimary.code === 'MODEL_UNAVAILABLE'
    ) {
      primaryCooldownUntil =
        Date.now() + (classifiedPrimary.code === 'QUOTA_EXHAUSTED' ? 300_000 : 60_000);
      const fallbackOutput = await invoke(FALLBACK_FREE_MODEL);
      return { rawOutput: fallbackOutput, modelUsed: FALLBACK_FREE_MODEL, fallbackUsed: true };
    }

    throw primaryErr;
  }
}

async function createApp() {
  const app = express();
  app.disable('x-powered-by');
  const ALLOWED_ORIGINS = new Set([
    'https://localhost',
    'capacitor://localhost',
    'http://localhost',
  ]);
  app.use('/api/navio-ai-scan', (req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    if (typeof origin === 'string' && ALLOWED_ORIGINS.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.setHeader('Access-Control-Max-Age', '86400');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });
  app.use(express.json({ limit: '28mb' }));

  app.get('/api/navio-ai-scan/status', (_req: Request, res: Response) => {
    const apiKey = process.env.GEMINI_API_KEY?.trim() ?? '';
    const available = apiKey.length > 0;
    res.json({
      available,
      model: PRIMARY_FREE_MODEL,
      fallbackModel: FALLBACK_FREE_MODEL,
      tier: 'free',
      reasonCode: available ? 'READY' : 'MISSING_API_KEY',
      messageAr: available ? null : ERROR_MESSAGES.MISSING_API_KEY.ar,
      messageFr: available ? null : ERROR_MESSAGES.MISSING_API_KEY.fr,
    });
  });

  app.post('/api/navio-ai-scan', async (req: Request, res: Response) => {
    const apiKey = process.env.GEMINI_API_KEY?.trim() ?? '';
    if (!apiKey) {
      console.warn('[NAVIO AI SCAN] Rejected request: MISSING_API_KEY (GEMINI_API_KEY not set)');
      res.status(503).json({
        code: 'MISSING_API_KEY',
        messageAr: ERROR_MESSAGES.MISSING_API_KEY.ar,
        messageFr: ERROR_MESSAGES.MISSING_API_KEY.fr,
      });
      return;
    }

    const body = req.body as {
      images?: unknown;
      lang?: unknown;
    } | null;

    if (!body || !Array.isArray(body.images) || body.images.length === 0) {
      res.status(400).json({
        code: 'IMAGE_INVALID',
        messageAr: ERROR_MESSAGES.IMAGE_INVALID.ar,
        messageFr: ERROR_MESSAGES.IMAGE_INVALID.fr,
      });
      return;
    }

    if (body.images.length > MAX_IMAGES_PER_REQUEST) {
      res.status(400).json({
        code: 'IMAGE_INVALID',
        messageAr: `الحد الأقصى هو ${MAX_IMAGES_PER_REQUEST} صور في الطلب الواحد.`,
        messageFr: `Maximum ${MAX_IMAGES_PER_REQUEST} images par analyse.`,
      });
      return;
    }

    const validatedImages: IncomingImagePayload[] = [];
    for (const item of body.images) {
      if (!item || typeof item !== 'object') {
        res.status(400).json({
          code: 'IMAGE_INVALID',
          messageAr: ERROR_MESSAGES.IMAGE_INVALID.ar,
          messageFr: ERROR_MESSAGES.IMAGE_INVALID.fr,
        });
        return;
      }
      const rawItem = item as { mimeType?: unknown; data?: unknown; name?: unknown };
      const rawMime = typeof rawItem.mimeType === 'string' ? rawItem.mimeType.trim().toLowerCase() : '';
      const mimeType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
      const cleanData = typeof rawItem.data === 'string' ? stripBase64Prefix(rawItem.data) : '';
      if (!ALLOWED_MIME_TYPES.has(mimeType) || !isValidBase64(cleanData)) {
        res.status(400).json({
          code: 'IMAGE_INVALID',
          messageAr: ERROR_MESSAGES.IMAGE_INVALID.ar,
          messageFr: ERROR_MESSAGES.IMAGE_INVALID.fr,
        });
        return;
      }
      validatedImages.push({
        mimeType,
        data: cleanData,
        name: typeof rawItem.name === 'string' ? rawItem.name.slice(0, 120) : undefined,
      });
    }

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });

      const contentBlocks: Array<
        | { type: 'image'; mime_type: string; data: string }
        | { type: 'text'; text: string }
      > = [];

      for (const img of validatedImages) {
        contentBlocks.push({
          type: 'image',
          mime_type: img.mimeType,
          data: img.data,
        });
      }

      contentBlocks.push({
        type: 'text',
        text:
          validatedImages.length === 1
            ? 'Extract all subscriber fault records from this document image strictly in NAVIO_SCAN v1 JSON format. Ignore ETAT DERGT / SOUDER completely. Do not invent unclear fields.'
            : `Extract all subscriber fault records across these ${validatedImages.length} document images in reading order, strictly in NAVIO_SCAN v1 JSON format. Ignore ETAT DERGT / SOUDER completely. Do not invent unclear fields.`,
      });

      const { rawOutput, modelUsed, fallbackUsed } = await runFreeTierScan(ai, contentBlocks);

      if (!rawOutput.trim()) {
        console.error('[NAVIO AI SCAN] Empty output returned from model', modelUsed);
        res.status(502).json({
          code: 'SERVER_ERROR',
          detail: `Empty text output returned by ${modelUsed}`,
          messageAr: ERROR_MESSAGES.SERVER_ERROR.ar,
          messageFr: ERROR_MESSAGES.SERVER_ERROR.fr,
        });
        return;
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(sanitizeJsonText(rawOutput));
      } catch {
        console.error('[NAVIO AI SCAN] Non-JSON output returned by model', modelUsed);
        res.status(502).json({
          code: 'SERVER_ERROR',
          detail: `Non-JSON response returned by ${modelUsed}`,
          messageAr: 'تعذر قراءة مخرجات التحليل بصيغة JSON صالحة. يرجى إعادة المحاولة.',
          messageFr: "La réponse de l'IA n'est pas un JSON valide. Veuillez réessayer.",
        });
        return;
      }

      const rawObj = (typeof parsed === 'object' && parsed !== null ? parsed : {}) as {
        records?: unknown;
      };
      const rawRecords = Array.isArray(rawObj.records) ? rawObj.records : [];
      const extracted = rawRecords
        .map(normalizeRecordOutput)
        .filter((r): r is RawAiRecord => r !== null);

      const strictRecords = extracted.map((r) => ({
        date: r.date,
        time: r.time,
        landline: r.landline,
        name: r.name,
        address: r.address,
        mobiles: r.mobiles,
      }));

      const reviewHints = extracted.map((r) => ({
        unclearFields: r.unclearFields ?? [],
        notes: r.notes ?? null,
      }));

      res.json({
        navioScan: {
          format: 'NAVIO_SCAN',
          version: 1,
          records: strictRecords,
        },
        reviewHints,
        model: modelUsed,
        fallbackUsed,
      });
    } catch (err) {
      const classified = classifyGeminiError(err);
      console.error(
        `[NAVIO AI SCAN] Gemini call failed: code=${classified.code} status=${classified.status} detail="${classified.diagnosticDetail}"`
      );
      res.status(classified.status).json({
        code: classified.code,
        detail: classified.diagnosticDetail,
        messageAr: classified.messageAr,
        messageFr: classified.messageFr,
      });
    }
  });

  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    const status = typeof (err as { status?: number })?.status === 'number'
      ? (err as { status: number }).status
      : 500;
    if (status === 413) {
      res.status(413).json({
        code: 'PAYLOAD_TOO_LARGE',
        messageAr: ERROR_MESSAGES.PAYLOAD_TOO_LARGE.ar,
        messageFr: ERROR_MESSAGES.PAYLOAD_TOO_LARGE.fr,
      });
      return;
    }
    res.status(500).json({
      code: 'SERVER_ERROR',
      messageAr: ERROR_MESSAGES.SERVER_ERROR.ar,
      messageFr: ERROR_MESSAGES.SERVER_ERROR.fr,
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.use((_req: Request, res: Response) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    const keyConfigured = Boolean(process.env.GEMINI_API_KEY?.trim());
    console.log(
      `NAVIO server listening on http://0.0.0.0:${PORT} (primary=${PRIMARY_FREE_MODEL}, fallback=${FALLBACK_FREE_MODEL}, GEMINI_API_KEY_SET=${keyConfigured})`
    );
  });
}

void createApp();
