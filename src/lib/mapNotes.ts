import type { Area, Pbo } from './types';
import { hasPboLocation } from './pboLocation';

export type MapNoteKind = 'pole' | 'chamber' | 'cable' | 'hazard' | 'note';

export interface MapNote {
  id: string;
  lat: number;
  lng: number;
  name: string;
  note: string;
  kind: MapNoteKind;
  createdAt: number;
  updatedAt: number;
}

export const MAP_NOTES_STORAGE_KEY = 'navio_map_notes_v1';
export const MAP_NOTES_EVENT = 'navio-map-notes-changed';

function isValidKind(k: unknown): k is MapNoteKind {
  return k === 'pole' || k === 'chamber' || k === 'cable' || k === 'hazard' || k === 'note';
}

export function sanitizeMapNotes(raw: unknown): MapNote[] {
  if (!Array.isArray(raw)) return [];
  const out: MapNote[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Partial<MapNote>;
    if (
      typeof obj.id !== 'string' ||
      !obj.id.trim() ||
      typeof obj.lat !== 'number' ||
      typeof obj.lng !== 'number' ||
      !Number.isFinite(obj.lat) ||
      !Number.isFinite(obj.lng) ||
      obj.lat < -90 ||
      obj.lat > 90 ||
      obj.lng < -180 ||
      obj.lng > 180
    ) {
      continue;
    }
    const now = Date.now();
    out.push({
      id: obj.id,
      lat: Math.round(obj.lat * 1_000_000) / 1_000_000,
      lng: Math.round(obj.lng * 1_000_000) / 1_000_000,
      name: typeof obj.name === 'string' ? obj.name.trim() : '',
      note: typeof obj.note === 'string' ? obj.note.trim() : '',
      kind: isValidKind(obj.kind) ? obj.kind : 'note',
      createdAt: typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt) ? obj.createdAt : now,
      updatedAt: typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) ? obj.updatedAt : now,
    });
  }
  return out;
}

export function loadMapNotes(): MapNote[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(MAP_NOTES_STORAGE_KEY);
    if (!raw) return [];
    return sanitizeMapNotes(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function saveMapNotes(notes: MapNote[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const clean = sanitizeMapNotes(notes);
    window.localStorage.setItem(MAP_NOTES_STORAGE_KEY, JSON.stringify(clean));
    window.dispatchEvent(new CustomEvent(MAP_NOTES_EVENT, { detail: clean }));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function upsertMapNote(note: Omit<MapNote, 'id' | 'createdAt' | 'updatedAt'> & Partial<MapNote>): MapNote {
  const existing = loadMapNotes();
  const now = Date.now();
  const id = note.id ?? `mn-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const prev = existing.find((n) => n.id === id);
  const next: MapNote = {
    id,
    lat: Math.round(note.lat * 1_000_000) / 1_000_000,
    lng: Math.round(note.lng * 1_000_000) / 1_000_000,
    name: note.name.trim(),
    note: note.note.trim(),
    kind: isValidKind(note.kind) ? note.kind : 'note',
    createdAt: prev?.createdAt ?? now,
    updatedAt: now,
  };
  const updated = prev ? existing.map((item) => (item.id === id ? next : item)) : [next, ...existing];
  saveMapNotes(updated);
  return next;
}

export function deleteMapNote(id: string): void {
  const existing = loadMapNotes();
  saveMapNotes(existing.filter((n) => n.id !== id));
}

export function getMapNoteKindLabel(kind: MapNoteKind, lang: 'ar' | 'fr'): string {
  switch (kind) {
    case 'pole':
      return lang === 'fr' ? 'Poteau' : 'عمود';
    case 'chamber':
      return lang === 'fr' ? 'Chambre' : 'غرفة تفتيش';
    case 'cable':
      return lang === 'fr' ? 'Câble' : 'كابل / مسار';
    case 'hazard':
      return lang === 'fr' ? 'Alerte' : 'عائق / تنبيه';
    default:
      return lang === 'fr' ? 'Note' : 'ملاحظة عامة';
  }
}

export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export function formatDistance(meters: number, lang: 'ar' | 'fr'): string {
  if (!Number.isFinite(meters) || meters < 0) return '—';
  if (meters < 1000) {
    return `${Math.round(meters)} ${lang === 'fr' ? 'm' : 'م'}`;
  }
  return `${(meters / 1000).toFixed(meters < 10000 ? 2 : 1)} ${lang === 'fr' ? 'km' : 'كم'}`;
}

/**
 * Suggests the most likely Area for a newly dropped PBO pin based on the closest located PBO.
 */
export function suggestNearestArea(
  lat: number,
  lng: number,
  pbos: Pbo[],
  areas: Area[]
): { area: Area; distanceMeters: number } | null {
  const areaById = new Map(areas.map((a) => [a.id, a]));
  let best: { area: Area; distanceMeters: number } | null = null;
  for (const pbo of pbos) {
    if (!hasPboLocation(pbo) || typeof pbo.lat !== 'number' || typeof pbo.lng !== 'number') continue;
    const area = areaById.get(pbo.areaId);
    if (!area) continue;
    const d = haversineMeters(lat, lng, pbo.lat, pbo.lng);
    if (!best || d < best.distanceMeters) {
      best = { area, distanceMeters: d };
    }
  }
  return best;
}
