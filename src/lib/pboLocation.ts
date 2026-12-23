import type { Pbo, PboLocationStatus } from './types';

export interface ParsedCoordinates {
  lat: number;
  lng: number;
}

export type ParseCoordinatesResult =
  | { ok: true; lat: number; lng: number; source: 'manual' | 'google_maps_url' }
  | { ok: false; reason: 'empty' | 'short_link' | 'invalid' | 'out_of_range' };

export const PBO_ACCURACY_WARNING_METERS = 30;
export const PBO_GPS_MEASURED_THRESHOLD_METERS = 15;

export const ALGERIA_BOUNDS = {
  minLat: 18.9,
  maxLat: 37.2,
  minLng: -8.8,
  maxLng: 12.1,
} as const;

export function isWithinAlgeriaBounds(lat: number, lng: number): boolean {
  return (
    isValidLatLng(lat, lng) &&
    lat >= ALGERIA_BOUNDS.minLat &&
    lat <= ALGERIA_BOUNDS.maxLat &&
    lng >= ALGERIA_BOUNDS.minLng &&
    lng <= ALGERIA_BOUNDS.maxLng
  );
}

export function normalizeLocationStatus(raw: unknown): PboLocationStatus | undefined {
  if (typeof raw !== 'string') return undefined;
  const v = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (v === 'measured' || v === 'مقاس' || v === 'mesure' || v === 'mesuré') return 'measured';
  if (
    v === 'estimated_low' ||
    v === 'estimatedlow' ||
    v === 'low' ||
    v === 'ضعيف' ||
    v === 'تقديري_ضعيف'
  ) {
    return 'estimated_low';
  }
  if (v === 'estimated' || v === 'تقديري' || v === 'estime' || v === 'estimé') return 'estimated';
  return undefined;
}

export function isMeasuredStatus(status: PboLocationStatus | undefined): boolean {
  return status === 'measured';
}

export function isEstimatedStatus(status: PboLocationStatus | undefined): boolean {
  return status === 'estimated' || status === 'estimated_low';
}

export function getLocationStatusDisplay(
  status: PboLocationStatus | undefined,
  lang: 'ar' | 'fr' = 'ar'
): { label: string; className: string } | null {
  if (status === 'measured') {
    return {
      label: lang === 'fr' ? 'Mesuré' : 'مقاس',
      className: 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300',
    };
  }
  if (status === 'estimated') {
    return {
      label: lang === 'fr' ? 'Estimé ±6 m' : 'تقديري ±6 م',
      className: 'bg-amber-500/15 border-amber-500/40 text-amber-300',
    };
  }
  if (status === 'estimated_low') {
    return {
      label: lang === 'fr' ? 'Estimé faible, vérifier sur terrain' : 'تقديري ضعيف، تحقق ميدانياً',
      className: 'bg-orange-500/15 border-orange-500/45 text-orange-300',
    };
  }
  return null;
}

export function isValidLatLng(lat: unknown, lng: unknown): lat is number & number {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

export function hasPboLocation(pbo: Pick<Pbo, 'lat' | 'lng'> | undefined | null): boolean {
  return Boolean(pbo && isValidLatLng(pbo.lat, pbo.lng));
}

export function isAccuracyLow(accuracy: number | undefined | null): boolean {
  return (
    typeof accuracy === 'number' &&
    Number.isFinite(accuracy) &&
    accuracy > PBO_ACCURACY_WARNING_METERS
  );
}

export function roundCoord(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

export function formatCoords(lat: number, lng: number): string {
  return `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
}

export function buildGeoUri(lat: number, lng: number, label?: string): string {
  const latStr = lat.toFixed(6);
  const lngStr = lng.toFixed(6);
  const safeLabel = (label || 'PBO').trim();
  const encodedLabel = encodeURIComponent(safeLabel);
  return `geo:${latStr},${lngStr}?q=${latStr},${lngStr}(${encodedLabel})`;
}

function validatePair(latRaw: string, lngRaw: string, source: 'manual' | 'google_maps_url'): ParseCoordinatesResult {
  const lat = Number(latRaw);
  const lng = Number(lngRaw);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { ok: false, reason: 'invalid' };
  }
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return { ok: false, reason: 'out_of_range' };
  }
  return { ok: true, lat: roundCoord(lat), lng: roundCoord(lng), source };
}

function toAsciiInput(raw: string): string {
  return raw
    .replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (c) => String(c.charCodeAt(0) - 0x06f0))
    .replace(/\u066B/g, '.')
    .replace(/\u066C/g, ',')
    .trim();
}

/**
 * Parses direct "lat, lng" input or full Google Maps URLs containing coordinates.
 * Rejects shortened URLs (maps.app.goo.gl / goo.gl/maps) clearly because they cannot be resolved offline.
 */
export function parseCoordinatesInput(raw: string): ParseCoordinatesResult {
  const text = toAsciiInput(raw);
  if (!text) return { ok: false, reason: 'empty' };

  const looksLikeUrl = /^https?:\/\//i.test(text) || /google\.[a-z.]+\/maps|goo\.gl\/maps|maps\.app\.goo\.gl/i.test(text);

  if (looksLikeUrl) {
    if (/maps\.app\.goo\.gl|goo\.gl\/maps/i.test(text)) {
      return { ok: false, reason: 'short_link' };
    }

    let decoded = text;
    try {
      decoded = decodeURIComponent(text);
    } catch {
      // Keep raw URL string if malformed percent-encoding.
    }

    // Prefer exact pinned place coordinates (!3d<lat>!4d<lng>) when present.
    const dataPinMatch = decoded.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
    if (dataPinMatch) {
      return validatePair(dataPinMatch[1], dataPinMatch[2], 'google_maps_url');
    }

    // Query parameters: q=lat,lng | query=lat,lng | ll=lat,lng | destination=lat,lng | center=lat,lng
    const paramMatch = decoded.match(/[?&](?:q|query|ll|destination|center|loc)=(?:loc:)?(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/i);
    if (paramMatch) {
      return validatePair(paramMatch[1], paramMatch[2], 'google_maps_url');
    }

    // /search/lat,lng or /place/lat,lng or /dir//lat,lng
    const pathMatch = decoded.match(/\/(?:search|place|dir\/[^/]*)\/\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/i);
    if (pathMatch) {
      return validatePair(pathMatch[1], pathMatch[2], 'google_maps_url');
    }

    // @lat,lng,zoom
    const atMatch = decoded.match(/@(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
    if (atMatch) {
      return validatePair(atMatch[1], atMatch[2], 'google_maps_url');
    }

    return { ok: false, reason: 'invalid' };
  }

  // Direct manual coordinates: "34.11234, 2.10456" | "34.11234 2.10456" | "34.11234;2.10456"
  const manualMatch = text.match(/^(-?\d+(?:\.\d+)?)\s*[,;\s]+\s*(-?\d+(?:\.\d+)?)$/);
  if (manualMatch) {
    return validatePair(manualMatch[1], manualMatch[2], 'manual');
  }

  return { ok: false, reason: 'invalid' };
}

/**
 * Normalizes optional location & plan fields on a Pbo record (used during backup restore).
 * Drops malformed coordinates while leaving valid coordinates, optional plan metadata, and legacy records intact.
 */
export function sanitizePboRecord(pbo: Pbo): Pbo {
  const planSite =
    typeof pbo.plan_site === 'string' && pbo.plan_site.trim() ? pbo.plan_site.trim() : undefined;
  const planX =
    typeof pbo.plan_x_pt === 'number' && Number.isFinite(pbo.plan_x_pt) ? pbo.plan_x_pt : undefined;
  const planY =
    typeof pbo.plan_y_pt === 'number' && Number.isFinite(pbo.plan_y_pt) ? pbo.plan_y_pt : undefined;
  const planFields: Partial<Pbo> = {
    ...(planSite !== undefined ? { plan_site: planSite } : {}),
    ...(planX !== undefined ? { plan_x_pt: planX } : {}),
    ...(planY !== undefined ? { plan_y_pt: planY } : {}),
  };

  if (isValidLatLng(pbo.lat, pbo.lng)) {
    const accuracy =
      typeof pbo.locationAccuracy === 'number' &&
      Number.isFinite(pbo.locationAccuracy) &&
      pbo.locationAccuracy >= 0
        ? Math.round(pbo.locationAccuracy * 10) / 10
        : undefined;
    const updatedAt =
      typeof pbo.locationUpdatedAt === 'number' &&
      Number.isFinite(pbo.locationUpdatedAt) &&
      pbo.locationUpdatedAt > 0
        ? pbo.locationUpdatedAt
        : undefined;
    const note = typeof pbo.locationNote === 'string' && pbo.locationNote.trim() ? pbo.locationNote.trim() : undefined;
    const status = normalizeLocationStatus(pbo.locationStatus);
    const clean: Pbo = {
      ...pbo,
      lat: roundCoord(pbo.lat),
      lng: roundCoord(pbo.lng),
      ...planFields,
    };
    if (accuracy !== undefined) clean.locationAccuracy = accuracy;
    else delete clean.locationAccuracy;
    if (updatedAt !== undefined) clean.locationUpdatedAt = updatedAt;
    else delete clean.locationUpdatedAt;
    if (note !== undefined) clean.locationNote = note;
    else delete clean.locationNote;
    if (status !== undefined) clean.locationStatus = status;
    else delete clean.locationStatus;
    if (planSite === undefined) delete clean.plan_site;
    if (planX === undefined) delete clean.plan_x_pt;
    if (planY === undefined) delete clean.plan_y_pt;
    return clean;
  }

  if (
    pbo.lat === undefined &&
    pbo.lng === undefined &&
    pbo.locationAccuracy === undefined &&
    pbo.locationUpdatedAt === undefined &&
    pbo.locationNote === undefined &&
    pbo.locationStatus === undefined &&
    planSite === pbo.plan_site &&
    planX === pbo.plan_x_pt &&
    planY === pbo.plan_y_pt
  ) {
    return pbo;
  }

  const clean: Pbo = { ...pbo, ...planFields };
  delete clean.lat;
  delete clean.lng;
  delete clean.locationAccuracy;
  delete clean.locationUpdatedAt;
  delete clean.locationNote;
  delete clean.locationStatus;
  if (planSite === undefined) delete clean.plan_site;
  if (planX === undefined) delete clean.plan_x_pt;
  if (planY === undefined) delete clean.plan_y_pt;
  return clean;
}
