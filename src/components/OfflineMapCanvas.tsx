import { useCallback, useEffect, useRef } from 'react';
import type { MapBBox, MapFeature } from '../lib/offlineMapDb';
import type { MapNote } from '../lib/mapNotes';
import type { Area, Pbo } from '../lib/types';
import { hasPboLocation } from '../lib/pboLocation';

export interface MapLayerVisibility {
  buildings: boolean;
  roads: boolean;
  labels: boolean;
  schools: boolean;
}

export interface MapViewportState {
  lat: number;
  lng: number;
  zoom: number;
}

export interface UserGpsPosition {
  lat: number;
  lng: number;
  accuracy?: number;
}

export const MEASURED_PBO_BORDER_COLOR = '#39FF14';
export const PBO_FULL_LABEL_ZOOM = 15.8;
export const PBO_SHOW_ALL_OVERLAPS_ZOOM = 18.0;

export const AREA_COLOR_PALETTE = [
  '#38bdf8', // sky
  '#f59e0b', // amber
  '#a78bfa', // violet
  '#fb7185', // rose
  '#2dd4bf', // teal
  '#f97316', // orange
  '#60a5fa', // blue
  '#e879f9', // fuchsia
  '#facc15', // yellow
  '#818cf8', // indigo
  '#94a3b8', // slate
  '#f43f5e', // crimson
] as const;

export function buildAreaColorMap(areas: Area[]): Map<string, string> {
  const sorted = [...areas].sort(
    (a, b) => a.code.localeCompare(b.code, 'en') || a.id.localeCompare(b.id, 'en')
  );
  const map = new Map<string, string>();
  sorted.forEach((area, idx) => {
    map.set(area.id, AREA_COLOR_PALETTE[idx % AREA_COLOR_PALETTE.length]);
  });
  return map;
}

export function formatPboMapLabel(
  areaCode: string | undefined,
  pboNumber: string | undefined,
  zoom: number,
  maxAreaLen = 10
): string {
  const num = (pboNumber || '?').trim();
  if (zoom < PBO_FULL_LABEL_ZOOM) return num;
  const cleanArea = (areaCode || '').trim().replace(/\s+/g, ' ');
  if (!cleanArea) return num;
  const shortArea =
    cleanArea.length > maxAreaLen
      ? `${cleanArea.slice(0, Math.max(2, maxAreaLen - 2)).trimEnd()}..`
      : cleanArea;
  return `${shortArea} ${num}`;
}

interface OfflineMapCanvasProps {
  features: MapFeature[];
  pbos: Pbo[];
  areas: Area[];
  notes: MapNote[];
  layers: MapLayerVisibility;
  viewport: MapViewportState;
  onViewportChange: (next: MapViewportState, visibleBBox: MapBBox) => void;
  userPosition: UserGpsPosition | null;
  selectedPboId: string | null;
  selectedNoteId: string | null;
  draggingPboId: string | null;
  dragPreviewCoords: { lat: number; lng: number } | null;
  onDragPreviewChange: (coords: { lat: number; lng: number } | null) => void;
  onSelectPbo: (pbo: Pbo) => void;
  onSelectNote: (note: MapNote) => void;
  onLongPress: (lat: number, lng: number) => void;
  onEmptyTap?: (lat: number, lng: number) => void;
  areaColorMap?: Map<string, string>;
  openFaultCountByPboId?: Map<string, number>;
  highlightedPlace?: { lat: number; lng: number; label: string } | null;
}

const MIN_ZOOM = 11.5;
const MAX_ZOOM = 19.5;
const TILE_SIZE = 256;

function lngToWorldX(lng: number, zoom: number): number {
  const scale = TILE_SIZE * Math.pow(2, zoom);
  return ((lng + 180) / 360) * scale;
}

function latToWorldY(lat: number, zoom: number): number {
  const clamped = Math.max(-85.0511, Math.min(85.0511, lat));
  const rad = (clamped * Math.PI) / 180;
  const scale = TILE_SIZE * Math.pow(2, zoom);
  return ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * scale;
}

function worldXToLng(x: number, zoom: number): number {
  const scale = TILE_SIZE * Math.pow(2, zoom);
  return (x / scale) * 360 - 180;
}

function worldYToLat(y: number, zoom: number): number {
  const scale = TILE_SIZE * Math.pow(2, zoom);
  const n = Math.PI - (2 * Math.PI * y) / scale;
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}

function clampLatLng(lat: number, lng: number): { lat: number; lng: number } {
  return {
    lat: Math.max(-85, Math.min(85, lat)),
    lng: Math.max(-180, Math.min(180, lng)),
  };
}

function noteKindColor(kind: MapNote['kind']): string {
  switch (kind) {
    case 'pole':
      return '#0ea5e9';
    case 'chamber':
      return '#8b5cf6';
    case 'cable':
      return '#14b8a6';
    case 'hazard':
      return '#ef4444';
    default:
      return '#f59e0b';
  }
}

function noteKindShort(kind: MapNote['kind']): string {
  switch (kind) {
    case 'pole':
      return 'ع';
    case 'chamber':
      return 'غ';
    case 'cable':
      return 'ك';
    case 'hazard':
      return '!';
    default:
      return 'م';
  }
}

function intersects(a: MapBBox, b: MapBBox): boolean {
  return !(a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3]);
}

interface HitBox {
  x: number;
  y: number;
  r: number;
  type: 'pbo' | 'note';
  id: string;
}

interface LabelRect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

function rectsOverlap(a: LabelRect, b: LabelRect): boolean {
  return !(a.x2 < b.x1 || a.x1 > b.x2 || a.y2 < b.y1 || a.y1 > b.y2);
}

export function OfflineMapCanvas({
  features,
  pbos,
  areas,
  notes,
  layers,
  viewport,
  onViewportChange,
  userPosition,
  selectedPboId,
  selectedNoteId,
  draggingPboId,
  dragPreviewCoords,
  onDragPreviewChange,
  onSelectPbo,
  onSelectNote,
  onLongPress,
  onEmptyTap,
  areaColorMap,
  openFaultCountByPboId,
  highlightedPlace,
}: OfflineMapCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sizeRef = useRef<{ w: number; h: number }>({ w: 360, h: 520 });
  const hitBoxesRef = useRef<HitBox[]>([]);
  const rafRef = useRef<number | null>(null);

  const propsRef = useRef({
    features,
    pbos,
    areas,
    notes,
    layers,
    viewport,
    userPosition,
    selectedPboId,
    selectedNoteId,
    draggingPboId,
    dragPreviewCoords,
    onViewportChange,
    onDragPreviewChange,
    onSelectPbo,
    onSelectNote,
    onLongPress,
    onEmptyTap,
    areaColorMap,
    openFaultCountByPboId,
    highlightedPlace,
  });
  propsRef.current = {
    features,
    pbos,
    areas,
    notes,
    layers,
    viewport,
    userPosition,
    selectedPboId,
    selectedNoteId,
    draggingPboId,
    dragPreviewCoords,
    onViewportChange,
    onDragPreviewChange,
    onSelectPbo,
    onSelectNote,
    onLongPress,
    onEmptyTap,
    areaColorMap,
    openFaultCountByPboId,
    highlightedPlace,
  };

  const screenToLatLng = useCallback((sx: number, sy: number, vp: MapViewportState) => {
    const { w, h } = sizeRef.current;
    const cx = lngToWorldX(vp.lng, vp.zoom);
    const cy = latToWorldY(vp.lat, vp.zoom);
    const wx = cx + (sx - w / 2);
    const wy = cy + (sy - h / 2);
    return clampLatLng(worldYToLat(wy, vp.zoom), worldXToLng(wx, vp.zoom));
  }, []);

  const computeVisibleBBox = useCallback((vp: MapViewportState): MapBBox => {
    const { w, h } = sizeRef.current;
    const nw = screenToLatLng(0, 0, vp);
    const se = screenToLatLng(w, h, vp);
    return [se.lat, nw.lng, nw.lat, se.lng];
  }, [screenToLatLng]);

  const drawNow = useCallback(() => {
    rafRef.current = null;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const { w, h } = sizeRef.current;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const {
      features: feats,
      pbos: pboList,
      areas: areaList,
      notes: noteList,
      layers: vis,
      viewport: vp,
      userPosition: gps,
      selectedPboId: selPboId,
      selectedNoteId: selNoteId,
      draggingPboId: dragId,
      dragPreviewCoords: dragCoords,
      areaColorMap: propAreaColors,
      openFaultCountByPboId: propOpenFaults,
      highlightedPlace: hlPlace,
    } = propsRef.current;

    const zoom = vp.zoom;
    const centerX = lngToWorldX(vp.lng, zoom);
    const centerY = latToWorldY(vp.lat, zoom);
    const toX = (lng: number) => lngToWorldX(lng, zoom) - centerX + w / 2;
    const toY = (lat: number) => latToWorldY(lat, zoom) - centerY + h / 2;

    const viewBox = computeVisibleBBox(vp);

    // 1. OpenStreetMap-style light warm neutral background
    ctx.fillStyle = '#eef0f2';
    ctx.fillRect(0, 0, w, h);

    // Subtle schematic grid when zoomed in without downloaded data (helps orientation)
    if (feats.length === 0) {
      ctx.strokeStyle = '#dde2e7';
      ctx.lineWidth = 1;
      const stepDeg = zoom >= 16 ? 0.002 : zoom >= 14 ? 0.005 : 0.01;
      const startLat = Math.floor(viewBox[0] / stepDeg) * stepDeg;
      const startLng = Math.floor(viewBox[1] / stepDeg) * stepDeg;
      ctx.beginPath();
      for (let lat = startLat; lat <= viewBox[2] + stepDeg; lat += stepDeg) {
        const y = toY(lat);
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
      }
      for (let lng = startLng; lng <= viewBox[3] + stepDeg; lng += stepDeg) {
        const x = toX(lng);
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
      }
      ctx.stroke();
    }

    // Collect visible features once by layer
    const visibleBuildings: MapFeature[] = [];
    const visibleSchools: MapFeature[] = [];
    const visibleAmenities: MapFeature[] = [];
    const roadsT1: MapFeature[] = [];
    const roadsT2: MapFeature[] = [];
    const roadsT3: MapFeature[] = [];
    const labelCandidates: Array<{
      text: string;
      x: number;
      y: number;
      priority: number;
      color: string;
      bold?: boolean;
      normKey: string;
    }> = [];

    const drawBuildings = vis.buildings && zoom >= 13.4;
    const drawSchools = vis.schools && zoom >= 12.2;
    const drawAmenities = zoom >= 12.8;
    const drawLabels = vis.labels && zoom >= 13.6;
    const drawT2 = vis.roads && zoom >= 13.0;
    const drawT3 = vis.roads && zoom >= 14.6;

    const pushLabel = (
      text: string,
      x: number,
      y: number,
      priority: number,
      color: string,
      bold = false
    ) => {
      labelCandidates.push({
        text,
        x,
        y,
        priority,
        color,
        bold,
        normKey: text.replace(/\s+/g, ' ').trim().toLowerCase(),
      });
    };

    for (let i = 0; i < feats.length; i++) {
      const f = feats[i];
      if (!intersects(f.b, viewBox)) continue;

      if (f.k === 'b') {
        if (drawBuildings) {
          visibleBuildings.push(f);
          if (drawLabels && f.n && f.p && zoom >= 14.0) {
            pushLabel(f.n, toX(f.p[1]), toY(f.p[0]), 4, '#334155', false);
          }
        }
      } else if (f.k === 's') {
        if (drawSchools) {
          visibleSchools.push(f);
          if (drawLabels && f.n && f.p) {
            pushLabel(f.n, toX(f.p[1]), toY(f.p[0]), 5, '#78350f', true);
          }
        }
      } else if (f.k === 'a') {
        if (drawAmenities) {
          visibleAmenities.push(f);
          if (drawLabels && f.n && f.p) {
            if (f.t === 2) {
              pushLabel(f.n, toX(f.p[1]), toY(f.p[0]), 6, '#1e293b', true);
            } else if (f.t === 3) {
              pushLabel(f.n, toX(f.p[1]), toY(f.p[0]), 5, '#065f46', true);
            } else if (f.t === 4) {
              pushLabel(f.n, toX(f.p[1]), toY(f.p[0]), 5, '#1e3a8a', true);
            } else if (f.t === 5) {
              pushLabel(f.n, toX(f.p[1]), toY(f.p[0]), 5, '#881337', true);
            } else if (f.t === 6) {
              if (zoom >= 14.2) {
                pushLabel(f.n, toX(f.p[1]), toY(f.p[0]), 2, '#2f5d34', false);
              }
            } else if (zoom >= 14.8) {
              pushLabel(f.n, toX(f.p[1]), toY(f.p[0]), 3, '#334155', false);
            }
          }
        }
      } else if (f.k === 'r' && vis.roads) {
        if (f.t === 1) roadsT1.push(f);
        else if (f.t === 2 && drawT2) roadsT2.push(f);
        else if (f.t === 3 && drawT3) roadsT3.push(f);

        if (drawLabels && f.n && f.p && ((f.t === 1 && zoom >= 14.6) || (f.t === 2 && zoom >= 15.6))) {
          pushLabel(f.n, toX(f.p[1]), toY(f.p[0]), f.t === 1 ? 2 : 1, '#475569', false);
        }
      }
    }

    const tracePoly = (coords: number[]) => {
      ctx.beginPath();
      ctx.moveTo(toX(coords[1]), toY(coords[0]));
      for (let j = 2; j < coords.length; j += 2) {
        ctx.lineTo(toX(coords[j + 1]), toY(coords[j]));
      }
      ctx.closePath();
    };

    // 2. Parks, stadiums & cemeteries (under buildings/schools)
    const drawAmenityStyle = (subtype: number, fill: string, stroke: string, dotColor: string, dotR: number) => {
      const group = visibleAmenities.filter((a) => a.t === subtype);
      if (group.length === 0) return;
      ctx.fillStyle = fill;
      ctx.strokeStyle = stroke;
      ctx.lineWidth = subtype === 6 ? 0.9 : 1;
      for (const a of group) {
        if (a.pt) {
          if (subtype === 2 || subtype === 6) continue;
          const ax = toX(a.c[1]);
          const ay = toY(a.c[0]);
          ctx.beginPath();
          ctx.arc(ax, ay, dotR, 0, Math.PI * 2);
          ctx.fillStyle = dotColor;
          ctx.fill();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.1;
          ctx.stroke();
          ctx.fillStyle = fill;
          ctx.strokeStyle = stroke;
        } else {
          tracePoly(a.c);
          ctx.fill();
          ctx.stroke();
          if (a.p && subtype !== 6 && zoom >= 14.0) {
            ctx.beginPath();
            ctx.arc(toX(a.p[1]), toY(a.p[0]), dotR, 0, Math.PI * 2);
            ctx.fillStyle = dotColor;
            ctx.fill();
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1;
            ctx.stroke();
            ctx.fillStyle = fill;
            ctx.strokeStyle = stroke;
          }
        }
      }
    };

    drawAmenityStyle(6, '#d8ebd4', '#b2d1ac', '#2f5d34', 3.2);

    // 3. Schools (pale warm OSM-style footprint + clear amber marker)
    if (visibleSchools.length > 0) {
      for (const s of visibleSchools) {
        if (s.pt) {
          const sx = toX(s.c[1]);
          const sy = toY(s.c[0]);
          ctx.beginPath();
          ctx.arc(sx, sy, 4.4, 0, Math.PI * 2);
          ctx.fillStyle = '#b45309';
          ctx.fill();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.2;
          ctx.stroke();
        } else {
          tracePoly(s.c);
          ctx.fillStyle = '#f4e7ba';
          ctx.strokeStyle = '#cfb668';
          ctx.lineWidth = 1.1;
          ctx.fill();
          ctx.stroke();
          if (s.p && zoom >= 13.8) {
            ctx.beginPath();
            ctx.arc(toX(s.p[1]), toY(s.p[0]), 3.5, 0, Math.PI * 2);
            ctx.fillStyle = '#b45309';
            ctx.fill();
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1;
            ctx.stroke();
          }
        }
      }
    }

    // 4. Buildings (light gray polygons)
    if (visibleBuildings.length > 0) {
      ctx.fillStyle = '#d1d7de';
      ctx.strokeStyle = '#b4bec9';
      ctx.lineWidth = zoom >= 16.0 ? 0.9 : 0.55;
      ctx.beginPath();
      for (const b of visibleBuildings) {
        ctx.moveTo(toX(b.c[1]), toY(b.c[0]));
        for (let j = 2; j < b.c.length; j += 2) {
          ctx.lineTo(toX(b.c[j + 1]), toY(b.c[j]));
        }
        ctx.closePath();
      }
      ctx.fill();
      if (zoom >= 14.6) {
        ctx.stroke();
      }
    }

    // 5. Distinct institutional overlays drawn above generic gray buildings
    drawAmenityStyle(3, '#cde8df', '#5ca68e', '#047857', 4.0); // mosques
    drawAmenityStyle(4, '#d7e3f4', '#6a8ec2', '#1d4ed8', 3.8); // government & offices
    drawAmenityStyle(5, '#f7d8dc', '#d47482', '#be123c', 3.9); // hospitals, clinics & pharmacies
    drawAmenityStyle(1, '#dfe6ec', '#94a3b8', '#475569', 3.0); // general amenities & named shops

    // 6. Roads (casing then white center — exact OpenStreetMap schematic feel)
    const drawRoadGroup = (roads: MapFeature[], width: number, casingWidth: number, casingColor: string) => {
      if (roads.length === 0) return;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      ctx.beginPath();
      for (const r of roads) {
        ctx.moveTo(toX(r.c[1]), toY(r.c[0]));
        for (let j = 2; j < r.c.length; j += 2) {
          ctx.lineTo(toX(r.c[j + 1]), toY(r.c[j]));
        }
      }
      ctx.strokeStyle = casingColor;
      ctx.lineWidth = width + casingWidth;
      ctx.stroke();

      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = width;
      ctx.stroke();
    };

    const zoomFactor = Math.max(0.55, Math.min(2.4, Math.pow(1.22, zoom - 15)));
    drawRoadGroup(roadsT3, Math.max(1.2, 2.0 * zoomFactor), 1.0, '#d2d8de');
    drawRoadGroup(roadsT2, Math.max(1.8, 3.6 * zoomFactor), 1.4, '#c7cfd6');
    drawRoadGroup(roadsT1, Math.max(2.6, 5.4 * zoomFactor), 1.8, '#b3bec8');

    // 7. Small labels (Arabic-first, institution-prioritized, deduplicated & collision-checked)
    if (drawLabels && labelCandidates.length > 0) {
      labelCandidates.sort((a, b) => b.priority - a.priority);
      const placed: LabelRect[] = [];
      const placedTexts: Array<{ key: string; x: number; y: number }> = [];
      const maxLabels = zoom >= 15.5 ? 120 : 80;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';

      for (const lc of labelCandidates) {
        if (lc.x < -30 || lc.x > w + 30 || lc.y < -15 || lc.y > h + 15) continue;
        // Skip duplicate OSM node+way entries with the same name nearby
        let isDup = false;
        for (const pt of placedTexts) {
          if (pt.key === lc.normKey && Math.hypot(pt.x - lc.x, pt.y - lc.y) < 120) {
            isDup = true;
            break;
          }
        }
        if (isDup) continue;

        ctx.font = lc.bold
          ? '700 10.5px system-ui, -apple-system, sans-serif'
          : '600 10px system-ui, -apple-system, sans-serif';
        const text = lc.text.length > 34 ? `${lc.text.slice(0, 33)}…` : lc.text;
        const tw = ctx.measureText(text).width;
        const ly = lc.priority >= 5 ? lc.y - 10 : lc.y;
        const rect: LabelRect = {
          x1: lc.x - tw / 2 - 3,
          y1: ly - 7.5,
          x2: lc.x + tw / 2 + 3,
          y2: ly + 7.5,
        };
        let collides = false;
        for (const pr of placed) {
          if (rectsOverlap(rect, pr)) {
            collides = true;
            break;
          }
        }
        if (collides) continue;
        placed.push(rect);
        placedTexts.push({ key: lc.normKey, x: lc.x, y: lc.y });

        ctx.strokeStyle = 'rgba(255,255,255,0.94)';
        ctx.lineWidth = 3.2;
        ctx.strokeText(text, lc.x, ly);
        ctx.fillStyle = lc.color;
        ctx.fillText(text, lc.x, ly);
        if (placed.length >= maxLabels) break;
      }
    }

    // 7. Current GPS position (blue pulsing dot + accuracy circle)
    if (gps) {
      const gx = toX(gps.lng);
      const gy = toY(gps.lat);
      if (gps.accuracy && gps.accuracy > 0) {
        const metersPerPx =
          (156543.03392 * Math.cos((gps.lat * Math.PI) / 180)) / Math.pow(2, zoom);
        const radiusPx = Math.min(180, Math.max(8, gps.accuracy / Math.max(0.05, metersPerPx)));
        ctx.fillStyle = 'rgba(37, 99, 235, 0.14)';
        ctx.strokeStyle = 'rgba(37, 99, 235, 0.45)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(gx, gy, radiusPx, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(gx, gy, 8.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#2563eb';
      ctx.beginPath();
      ctx.arc(gx, gy, 6, 0, Math.PI * 2);
      ctx.fill();
    }

    const hitBoxes: HitBox[] = [];

    // 8. General map notes (distinct circular badge, separate from PBOs)
    ctx.font = '700 10px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const note of noteList) {
      const nx = toX(note.lng);
      const ny = toY(note.lat);
      if (nx < -30 || nx > w + 30 || ny < -30 || ny > h + 30) continue;
      const isSelected = note.id === selNoteId;
      const color = noteKindColor(note.kind);

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(nx, ny, isSelected ? 13 : 10.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(nx, ny, isSelected ? 10.5 : 8.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.fillText(noteKindShort(note.kind), nx, ny + 0.5);

      if (note.name && (zoom >= 14.5 || isSelected)) {
        const label = note.name.length > 18 ? `${note.name.slice(0, 17)}…` : note.name;
        ctx.font = '600 10px system-ui, -apple-system, sans-serif';
        ctx.strokeStyle = 'rgba(255,255,255,0.95)';
        ctx.lineWidth = 3;
        ctx.strokeText(label, nx, ny - (isSelected ? 19 : 16));
        ctx.fillStyle = '#1e293b';
        ctx.fillText(label, nx, ny - (isSelected ? 19 : 16));
        ctx.font = '700 10px system-ui, -apple-system, sans-serif';
      }

      hitBoxes.push({ x: nx, y: ny, r: 16, type: 'note', id: note.id });
    }

    // 8b. Highlighted offline map place from search
    if (hlPlace) {
      const hx = toX(hlPlace.lng);
      const hy = toY(hlPlace.lat);
      if (hx >= -60 && hx <= w + 60 && hy >= -60 && hy <= h + 60) {
        ctx.fillStyle = 'rgba(6, 182, 212, 0.22)';
        ctx.beginPath();
        ctx.arc(hx, hy, 20, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#06b6d4';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(hx, hy, 9, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        if (hlPlace.label) {
          const text = hlPlace.label.length > 26 ? `${hlPlace.label.slice(0, 25)}…` : hlPlace.label;
          ctx.font = '800 11px system-ui, -apple-system, sans-serif';
          const tw = Math.min(200, ctx.measureText(text).width + 14);
          const th = 22;
          const rx = hx - tw / 2;
          const ry = hy - th - 14;
          ctx.fillStyle = '#0f172a';
          ctx.strokeStyle = '#22d3ee';
          ctx.lineWidth = 1.6;
          const pr = 7;
          ctx.beginPath();
          ctx.moveTo(rx + pr, ry);
          ctx.lineTo(rx + tw - pr, ry);
          ctx.quadraticCurveTo(rx + tw, ry, rx + tw, ry + pr);
          ctx.lineTo(rx + tw, ry + th - pr);
          ctx.quadraticCurveTo(rx + tw, ry + th, rx + tw - pr, ry + th);
          ctx.lineTo(rx + pr, ry + th);
          ctx.quadraticCurveTo(rx, ry + th, rx, ry + th - pr);
          ctx.lineTo(rx, ry + pr);
          ctx.quadraticCurveTo(rx, ry, rx + pr, ry);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#e0f2fe';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(text, hx, ry + th / 2 + 0.5, 190);
        }
      }
    }

    // 9. PBO boxes: zoom-aware compact labels, fixed area border colors (#39FF14 for measured),
    // priority-ordered overlap suppression (open fault > selected > measured > others) until zoom >= 18.0
    const areaById = new Map(areaList.map((a) => [a.id, a]));
    const colorMap = propAreaColors ?? buildAreaColorMap(areaList);
    const maxPillWidth = 136;
    const hideOverlaps = zoom < PBO_SHOW_ALL_OVERLAPS_ZOOM;

    ctx.font = '800 10.5px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    interface PboDrawCandidate {
      pbo: Pbo;
      px: number;
      py: number;
      text: string;
      tw: number;
      th: number;
      rx: number;
      ry: number;
      rect: LabelRect;
      borderColor: string;
      isMeasured: boolean;
      isSelected: boolean;
      openFaults: number;
      priority: number;
    }

    const candidates: PboDrawCandidate[] = [];
    for (const pbo of pboList) {
      if (!hasPboLocation(pbo)) continue;
      const isDragging = pbo.id === dragId && dragCoords;
      const lat = isDragging ? dragCoords.lat : (pbo.lat as number);
      const lng = isDragging ? dragCoords.lng : (pbo.lng as number);
      const px = toX(lng);
      const py = toY(lat);
      if (px < -80 || px > w + 80 || py < -60 || py > h + 60) continue;

      const areaCode = areaById.get(pbo.areaId)?.code;
      const isSelected = pbo.id === selPboId || isDragging;
      const openFaults = propOpenFaults?.get(pbo.id) ?? 0;
      const isMeasured = pbo.locationStatus === 'measured';
      const borderColor = isMeasured
        ? MEASURED_PBO_BORDER_COLOR
        : colorMap.get(pbo.areaId) ?? '#38bdf8';

      // Enforce reasonable label width by truncating long area names with ".."
      let text = formatPboMapLabel(areaCode, pbo.number, zoom, 10);
      if (zoom >= PBO_FULL_LABEL_ZOOM && areaCode) {
        let len = 10;
        while (ctx.measureText(text).width + 12 > maxPillWidth && len > 4) {
          len -= 1;
          text = formatPboMapLabel(areaCode, pbo.number, zoom, len);
        }
      }

      const tw = Math.min(maxPillWidth, Math.max(22, ctx.measureText(text).width + 12));
      const th = isSelected ? 22 : 19;
      const rx = px - tw / 2;
      const ry = py - th - 5;
      const priority =
        openFaults > 0
          ? 100 + Math.min(20, openFaults)
          : isSelected
            ? 80
            : isMeasured
              ? 20
              : 10;

      candidates.push({
        pbo,
        px,
        py,
        text,
        tw,
        th,
        rx,
        ry,
        rect: { x1: rx - 2, y1: ry - 2, x2: rx + tw + 2, y2: py + 1 },
        borderColor,
        isMeasured,
        isSelected,
        openFaults,
        priority,
      });
    }

    // Sort highest priority first for collision checks, then draw lowest-to-highest so priority pills sit on top.
    candidates.sort((a, b) => b.priority - a.priority);
    const placedPboRects: LabelRect[] = [];
    const toDraw: PboDrawCandidate[] = [];
    for (const c of candidates) {
      if (hideOverlaps) {
        let overlaps = false;
        for (const pr of placedPboRects) {
          if (rectsOverlap(c.rect, pr)) {
            overlaps = true;
            break;
          }
        }
        if (overlaps) continue;
      }
      placedPboRects.push(c.rect);
      toDraw.push(c);
    }

    toDraw.reverse();
    for (const c of toDraw) {
      const { px, py, text, tw, th, rx, ry, borderColor, isMeasured, isSelected, openFaults, pbo } = c;

      // Subtle outer halo when selected so selection stands out without altering measured/area color meaning
      const rad = 7;
      const tracePill = () => {
        ctx.beginPath();
        ctx.moveTo(rx + rad, ry);
        ctx.lineTo(rx + tw - rad, ry);
        ctx.quadraticCurveTo(rx + tw, ry, rx + tw, ry + rad);
        ctx.lineTo(rx + tw, ry + th - rad);
        ctx.quadraticCurveTo(rx + tw, ry + th, rx + tw - rad, ry + th);
        ctx.lineTo(rx + rad, ry + th);
        ctx.quadraticCurveTo(rx, ry + th, rx, ry + th - rad);
        ctx.lineTo(rx, ry + rad);
        ctx.quadraticCurveTo(rx, ry, rx + rad, ry);
        ctx.closePath();
      };

      if (isSelected) {
        tracePill();
        ctx.strokeStyle = 'rgba(255,255,255,0.9)';
        ctx.lineWidth = 4.5;
        ctx.stroke();
      }

      // Pointer stem
      ctx.fillStyle = borderColor;
      ctx.beginPath();
      ctx.moveTo(px - 4.5, py - 6);
      ctx.lineTo(px + 4.5, py - 6);
      ctx.lineTo(px, py);
      ctx.closePath();
      ctx.fill();

      // Pill body
      tracePill();
      ctx.fillStyle = '#0f172a';
      ctx.fill();
      ctx.strokeStyle = borderColor;
      ctx.lineWidth = isSelected ? 2.4 : 1.8;
      ctx.stroke();

      ctx.fillStyle = isMeasured ? MEASURED_PBO_BORDER_COLOR : '#f8fafc';
      ctx.fillText(text, px, ry + th / 2 + 0.5, maxPillWidth - 8);

      // Tiny open-fault dot indicator
      if (openFaults > 0) {
        ctx.fillStyle = '#ef4444';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(rx + tw - 2, ry + 2, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      hitBoxes.push({ x: px, y: py - th / 2 - 2, r: Math.max(18, tw / 2 + 4), type: 'pbo', id: pbo.id });
    }

    hitBoxesRef.current = hitBoxes;
  }, [computeVisibleBBox]);

  const scheduleDraw = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(drawNow);
  }, [drawNow]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      sizeRef.current = { w: Math.max(100, rect.width), h: Math.max(100, rect.height) };
      scheduleDraw();
      const vp = propsRef.current.viewport;
      propsRef.current.onViewportChange(vp, computeVisibleBBox(vp));
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [computeVisibleBBox, scheduleDraw]);

  useEffect(() => {
    scheduleDraw();
  }, [
    features,
    pbos,
    areas,
    notes,
    layers,
    viewport,
    userPosition,
    selectedPboId,
    selectedNoteId,
    draggingPboId,
    dragPreviewCoords,
    areaColorMap,
    openFaultCountByPboId,
    highlightedPlace,
    scheduleDraw,
  ]);

  // Pointer interactions: pan, pinch-zoom, drag PBO, tap select, long-press
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const gestureRef = useRef<{
    startX: number;
    startY: number;
    startVp: MapViewportState;
    moved: boolean;
    longPressFired: boolean;
    draggingPbo: boolean;
    pinchStartDist: number;
    pinchStartZoom: number;
    pinchMidLatLng: { lat: number; lng: number } | null;
    longPressTimer: number | null;
  } | null>(null);

  const clearLongPress = () => {
    if (gestureRef.current?.longPressTimer != null) {
      window.clearTimeout(gestureRef.current.longPressTimer);
      gestureRef.current.longPressTimer = null;
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    pointersRef.current.set(e.pointerId, { x, y });

    const { viewport: vp, draggingPboId: dragId } = propsRef.current;

    if (pointersRef.current.size === 1) {
      let draggingPbo = false;
      if (dragId) {
        const hit = hitBoxesRef.current.find((hb) => hb.type === 'pbo' && hb.id === dragId);
        if (hit && Math.hypot(hit.x - x, hit.y - y) <= hit.r + 16) {
          draggingPbo = true;
        }
      }

      const timer = draggingPbo
        ? null
        : window.setTimeout(() => {
            const g = gestureRef.current;
            if (!g || g.moved || pointersRef.current.size !== 1) return;
            g.longPressFired = true;
            const ll = screenToLatLng(g.startX, g.startY, propsRef.current.viewport);
            propsRef.current.onLongPress(ll.lat, ll.lng);
          }, 550);

      gestureRef.current = {
        startX: x,
        startY: y,
        startVp: { ...vp },
        moved: false,
        longPressFired: false,
        draggingPbo,
        pinchStartDist: 0,
        pinchStartZoom: vp.zoom,
        pinchMidLatLng: null,
        longPressTimer: timer,
      };
    } else if (pointersRef.current.size === 2) {
      clearLongPress();
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      gestureRef.current = {
        startX: midX,
        startY: midY,
        startVp: { ...vp },
        moved: true,
        longPressFired: false,
        draggingPbo: false,
        pinchStartDist: Math.max(10, dist),
        pinchStartZoom: vp.zoom,
        pinchMidLatLng: screenToLatLng(midX, midY, vp),
        longPressTimer: null,
      };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    pointersRef.current.set(e.pointerId, { x, y });

    const g = gestureRef.current;
    if (!g) return;

    if (pointersRef.current.size === 1) {
      if (Math.hypot(x - g.startX, y - g.startY) > 8) {
        g.moved = true;
        clearLongPress();
      }
      if (!g.moved) return;

      if (g.draggingPbo) {
        const ll = screenToLatLng(x, y, propsRef.current.viewport);
        propsRef.current.onDragPreviewChange(ll);
        return;
      }

      const dx = x - g.startX;
      const dy = y - g.startY;
      const startCx = lngToWorldX(g.startVp.lng, g.startVp.zoom);
      const startCy = latToWorldY(g.startVp.lat, g.startVp.zoom);
      const nextCenter = clampLatLng(
        worldYToLat(startCy - dy, g.startVp.zoom),
        worldXToLng(startCx - dx, g.startVp.zoom)
      );
      const nextVp: MapViewportState = {
        lat: nextCenter.lat,
        lng: nextCenter.lng,
        zoom: g.startVp.zoom,
      };
      propsRef.current.onViewportChange(nextVp, computeVisibleBBox(nextVp));
    } else if (pointersRef.current.size === 2 && g.pinchStartDist > 0 && g.pinchMidLatLng) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      const scaleRatio = dist / g.pinchStartDist;
      const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, g.pinchStartZoom + Math.log2(scaleRatio)));

      const { w, h } = sizeRef.current;
      const anchorWx = lngToWorldX(g.pinchMidLatLng.lng, nextZoom);
      const anchorWy = latToWorldY(g.pinchMidLatLng.lat, nextZoom);
      const nextCenter = clampLatLng(
        worldYToLat(anchorWy - (midY - h / 2), nextZoom),
        worldXToLng(anchorWx - (midX - w / 2), nextZoom)
      );
      const nextVp: MapViewportState = {
        lat: nextCenter.lat,
        lng: nextCenter.lng,
        zoom: nextZoom,
      };
      propsRef.current.onViewportChange(nextVp, computeVisibleBBox(nextVp));
    }
  };

  const handlePointerUpOrCancel = (e: React.PointerEvent<HTMLCanvasElement>) => {
    pointersRef.current.delete(e.pointerId);
    const g = gestureRef.current;
    if (!g) return;
    clearLongPress();

    if (pointersRef.current.size === 0) {
      if (!g.moved && !g.longPressFired && !g.draggingPbo) {
        const rect = e.currentTarget.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        // Check PBOs first, then notes
        const hits = hitBoxesRef.current;
        let matched: HitBox | null = null;
        for (let i = hits.length - 1; i >= 0; i--) {
          const hb = hits[i];
          if (Math.hypot(hb.x - x, hb.y - y) <= hb.r) {
            matched = hb;
            break;
          }
        }
        if (matched?.type === 'pbo') {
          const p = propsRef.current.pbos.find((item) => item.id === matched.id);
          if (p) propsRef.current.onSelectPbo(p);
        } else if (matched?.type === 'note') {
          const n = propsRef.current.notes.find((item) => item.id === matched.id);
          if (n) propsRef.current.onSelectNote(n);
        } else {
          const ll = screenToLatLng(x, y, propsRef.current.viewport);
          propsRef.current.onEmptyTap?.(ll.lat, ll.lng);
        }
      }
      gestureRef.current = null;
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const vp = propsRef.current.viewport;
    const delta = e.deltaY < 0 ? 0.5 : -0.5;
    const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, vp.zoom + delta));
    const nextVp: MapViewportState = { ...vp, zoom: nextZoom };
    propsRef.current.onViewportChange(nextVp, computeVisibleBBox(nextVp));
  };

  return (
    <div ref={containerRef} className="relative w-full h-full overflow-hidden select-none touch-none bg-[#eef0f2]">
      <canvas
        ref={canvasRef}
        className="block w-full h-full touch-none cursor-grab active:cursor-grabbing"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUpOrCancel}
        onPointerCancel={handlePointerUpOrCancel}
        onWheel={handleWheel}
      />
      <div
        dir="ltr"
        className="pointer-events-none absolute bottom-2 left-2 rounded-md bg-white/85 border border-slate-300/70 px-1.5 py-0.5 text-[9.5px] font-medium text-slate-700"
      >
        © OpenStreetMap contributors
      </div>
    </div>
  );
}
