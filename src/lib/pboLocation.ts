import type { Pbo } from './types';

export interface ParsedCoordinates {
  lat: number;
  lng: number;
}

export type ParseCoordinatesResult =
  | { ok: true; lat: number; lng: number; source: 'manual' | 'google_maps_url' }
  | { ok: false; reason: 'empty' | 'short_link' | 'invalid' | 'out_of_range' };

export const PBO_ACCURACY_WARNING_METERS = 30;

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
 * Normalizes optional location fields on a Pbo record (used during backup restore).
 * Drops malformed coordinates while leaving valid coordinates and legacy records intact.
 */
export function sanitizePboRecord(pbo: Pbo): Pbo {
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
    return {
      ...pbo,
      lat: roundCoord(pbo.lat),
      lng: roundCoord(pbo.lng),
      ...(accuracy !== undefined ? { locationAccuracy: accuracy } : {}),
      ...(updatedAt !== undefined ? { locationUpdatedAt: updatedAt } : {}),
      ...(note !== undefined ? { locationNote: note } : {}),
    };
  }

  if (
    pbo.lat === undefined &&
    pbo.lng === undefined &&
    pbo.locationAccuracy === undefined &&
    pbo.locationUpdatedAt === undefined &&
    pbo.locationNote === undefined
  ) {
    return pbo;
  }

  const clean: Pbo = { ...pbo };
  delete clean.lat;
  delete clean.lng;
  delete clean.locationAccuracy;
  delete clean.locationUpdatedAt;
  delete clean.locationNote;
  return clean;
}
