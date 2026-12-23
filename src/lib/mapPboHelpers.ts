import { normalizeAreaKey, normalizePboKey } from './areaPboRules';
import { hasPboLocation } from './pboLocation';
import type { Area, Pbo } from './types';

export interface PboNumberSuggestion {
  pbo: Pbo;
  area: Area;
  hasLocation: boolean;
  matchRank: number;
}

/**
 * Loose search key that ignores combining diacritics, letter case,
 * whitespace, hyphens, underscores, dots, and slashes.
 * Used ONLY for dropdown filtering/suggestions (never for auto-merging).
 */
export function normalizeLooseSearch(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[\s\-_./]+/g, '');
}

/**
 * Finds an existing Area matching the typed name using the app's strict
 * normalizeAreaKey rule (case/diacritic/space only — digits/hyphens stay distinct).
 */
export function findExactAreaByText(text: string, areas: Area[]): Area | undefined {
  const key = normalizeAreaKey(text);
  if (!key) return undefined;
  return areas.find((a) => normalizeAreaKey(a.code) === key);
}

/**
 * Partial, case/space/hyphen-insensitive Area suggestions.
 */
export function filterAreaSuggestions(query: string, areas: Area[], limit = 25): Area[] {
  const qLoose = normalizeLooseSearch(query);
  const qNorm = normalizeAreaKey(query);
  if (!qLoose) {
    return [...areas].sort((a, b) => a.code.localeCompare(b.code, 'en')).slice(0, limit);
  }

  const scored: Array<{ area: Area; rank: number }> = [];
  for (const area of areas) {
    const codeNorm = normalizeAreaKey(area.code);
    const codeLoose = normalizeLooseSearch(area.code);
    let rank = -1;
    if (codeNorm === qNorm) rank = 0;
    else if (codeLoose === qLoose) rank = 1;
    else if (codeNorm.startsWith(qNorm)) rank = 2;
    else if (codeLoose.startsWith(qLoose)) rank = 3;
    else if (codeLoose.includes(qLoose)) rank = 4;
    if (rank >= 0) {
      scored.push({ area, rank });
    }
  }

  scored.sort(
    (a, b) => a.rank - b.rank || a.area.code.localeCompare(b.area.code, 'en')
  );
  return scored.slice(0, limit).map((s) => s.area);
}

/**
 * Finds an exact PBO inside a specific Area using strict normalizePboKey
 * (so "299" NEVER matches "299-1", and same number in another area never matches).
 */
export function findExactPboInArea(
  area: Area | undefined,
  pboNumber: string,
  pbos: Pbo[]
): Pbo | undefined {
  if (!area) return undefined;
  const numKey = normalizePboKey(pboNumber);
  if (!numKey) return undefined;
  return pbos.find(
    (p) => p.areaId === area.id && normalizePboKey(p.number) === numKey
  );
}

/**
 * Builds PBO number suggestions for the Map Add/Edit PBO modal:
 * - When an area is selected: restricts strictly to that area.
 * - When no area is selected: searches ALL areas and returns every box with its area name,
 *   keeping identical numbers in different areas on separate lines.
 */
export function findPboSuggestions(input: {
  area: Area | undefined;
  numberQuery: string;
  areas: Area[];
  pbos: Pbo[];
  excludePboId?: string;
  limit?: number;
}): { items: PboNumberSuggestion[]; hasExactMatchInArea: boolean } {
  const { area, numberQuery, areas, pbos, excludePboId, limit = 30 } = input;
  const areaById = new Map(areas.map((a) => [a.id, a]));
  const qNorm = normalizePboKey(numberQuery);
  const qLoose = normalizeLooseSearch(numberQuery);

  const items: PboNumberSuggestion[] = [];
  let hasExactMatchInArea = false;

  for (const pbo of pbos) {
    if (excludePboId && pbo.id === excludePboId) continue;
    if (area && pbo.areaId !== area.id) continue;
    const pboArea = areaById.get(pbo.areaId);
    if (!pboArea) continue;

    const pNorm = normalizePboKey(pbo.number);
    const pLoose = normalizeLooseSearch(pbo.number);

    if (area && qNorm && pNorm === qNorm) {
      hasExactMatchInArea = true;
    }

    let matchRank = -1;
    if (!qLoose) {
      matchRank = 5;
    } else if (pNorm === qNorm) {
      matchRank = 0;
    } else if (pNorm.startsWith(qNorm)) {
      matchRank = 1;
    } else if (pLoose.startsWith(qLoose)) {
      matchRank = 2;
    } else if (pNorm.includes(qNorm)) {
      matchRank = 3;
    } else if (pLoose.includes(qLoose)) {
      matchRank = 4;
    }

    if (matchRank >= 0) {
      items.push({
        pbo,
        area: pboArea,
        hasLocation: hasPboLocation(pbo),
        matchRank,
      });
    }
  }

  items.sort(
    (a, b) =>
      a.matchRank - b.matchRank ||
      a.pbo.number.localeCompare(b.pbo.number, 'en', { numeric: true }) ||
      a.area.code.localeCompare(b.area.code, 'en')
  );

  return {
    items: items.slice(0, limit),
    hasExactMatchInArea,
  };
}

/**
 * Filters PBO boxes that do not have valid coordinates, searchable by area name and PBO number.
 */
export function filterUnlocatedPbos(
  pbos: Pbo[],
  areas: Area[],
  query: string
): Array<{ pbo: Pbo; area: Area | undefined }> {
  const areaById = new Map(areas.map((a) => [a.id, a]));
  const qNorm = normalizeAreaKey(query);
  const qLoose = normalizeLooseSearch(query);
  const tokens = qNorm ? qNorm.split(' ').filter(Boolean) : [];

  const result: Array<{ pbo: Pbo; area: Area | undefined }> = [];
  for (const pbo of pbos) {
    if (hasPboLocation(pbo)) continue;
    const area = areaById.get(pbo.areaId);
    if (!qLoose) {
      result.push({ pbo, area });
      continue;
    }
    const areaCode = area?.code ?? '';
    const areaLoose = normalizeLooseSearch(areaCode);
    const numLoose = normalizeLooseSearch(pbo.number);
    const combinedLoose = `${areaLoose}${numLoose}`;
    const combinedNorm = normalizeAreaKey(`${areaCode} ${pbo.number}`);

    const matchesAllTokens =
      tokens.length > 0 &&
      tokens.every((t) => {
        const tl = normalizeLooseSearch(t);
        return (
          combinedNorm.includes(t) ||
          (tl.length > 0 && (areaLoose.includes(tl) || numLoose.includes(tl) || combinedLoose.includes(tl)))
        );
      });

    if (matchesAllTokens || areaLoose.includes(qLoose) || numLoose.includes(qLoose)) {
      result.push({ pbo, area });
    }
  }

  result.sort((a, b) => {
    const areaCmp = (a.area?.code ?? '').localeCompare(b.area?.code ?? '', 'en');
    if (areaCmp !== 0) return areaCmp;
    return a.pbo.number.localeCompare(b.pbo.number, 'en', { numeric: true });
  });

  return result;
}
