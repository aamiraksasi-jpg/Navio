import type { Area, IgnoredSuggestion, MergeRule, Pbo } from './types';

export const MERGE_RULES_STORAGE_KEY = 'navio_merge_rules_v1';
export const MERGE_RULES_EVENT = 'navio-merge-rules-change';
export const IGNORED_SUGGESTIONS_STORAGE_KEY = 'navio_ignored_suggestions_v1';
export const IGNORED_SUGGESTIONS_EVENT = 'navio-ignored-suggestions-change';

/**
 * Normalizes an area name STRICTLY for matching:
 * - removes combining diacritics (é -> e, è -> e, ç -> c, etc.)
 * - trims and collapses repeated whitespace
 * - converts to lowercase
 *
 * Any other difference (digits, dashes, phase labels, spelling like om grin vs Oum-Grine)
 * remains DISTINCT so areas are never merged implicitly.
 */
export function normalizeAreaKey(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function normalizePboKey(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').toLowerCase();
}

export type AddressExtractionRule = 'pbo_slash' | 'code_prefix_digits' | 'slash_area' | 'fallback_review' | 'empty';

export interface AddressExtractionResult {
  areaCode: string;
  pboNumber: string;
  rule: AddressExtractionRule;
  needsReview: boolean;
}

/**
 * Extracts Area and PBO from a literal address string, stopping at the FIRST matching rule:
 * 1) /^\s*PBO\s*([A-Za-z0-9-]+)\s*\/\s*(.+)$/i -> PBO = group 1, Area = group 2
 * 2) /^([A-Za-z]{2}[A-Za-z0-9])\d{8,}$/        -> Area = first 3 chars, no PBO
 * 3) Contains '/' and does not start with PBO   -> Area = text after '/', no PBO
 * 4) Fallback (non-empty)                       -> Area = entire text, no PBO, needsReview = true
 */
export function extractAreaAndPboFromAddress(rawAddress: string | null | undefined): AddressExtractionResult {
  const trimmed = (rawAddress ?? '').trim();
  if (!trimmed) {
    return { areaCode: '', pboNumber: '', rule: 'empty', needsReview: false };
  }

  // Rule 1: PBO<num>/<area>
  const pboMatch = /^\s*PBO\s*([A-Za-z0-9-]+)\s*\/\s*(.+)$/i.exec(trimmed);
  if (pboMatch) {
    const pboNumber = pboMatch[1].trim();
    const areaCode = pboMatch[2].trim();
    if (areaCode) {
      return { areaCode, pboNumber, rule: 'pbo_slash', needsReview: false };
    }
  }

  // Rule 2: 2 letters + 1 alphanumeric + 8 or more digits (e.g. GA1023010400116)
  const prefixMatch = /^([A-Za-z]{2}[A-Za-z0-9])\d{8,}$/.exec(trimmed);
  if (prefixMatch) {
    return { areaCode: prefixMatch[1], pboNumber: '', rule: 'code_prefix_digits', needsReview: false };
  }

  // Rule 3: Contains '/' and does not start with PBO
  if (trimmed.includes('/') && !/^\s*PBO/i.test(trimmed)) {
    const slashIdx = trimmed.indexOf('/');
    const afterSlash = trimmed.slice(slashIdx + 1).trim();
    if (afterSlash) {
      return { areaCode: afterSlash, pboNumber: '', rule: 'slash_area', needsReview: false };
    }
  }

  // Rule 4: Fallback — keep full text as area and mark for manual review
  return { areaCode: trimmed, pboNumber: '', rule: 'fallback_review', needsReview: true };
}

// ---------- LocalStorage persistence for Merge Rules (keeps DB_VERSION=3 untouched) ----------

export function loadMergeRules(): MergeRule[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(MERGE_RULES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is MergeRule =>
        Boolean(item) &&
        typeof item === 'object' &&
        (item.kind === 'area' || item.kind === 'pbo') &&
        typeof item.id === 'string' &&
        typeof item.oldKey === 'string' &&
        typeof item.oldName === 'string' &&
        typeof item.targetId === 'string' &&
        typeof item.targetName === 'string'
    );
  } catch {
    return [];
  }
}

export function saveMergeRules(rules: MergeRule[]): MergeRule[] {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(MERGE_RULES_STORAGE_KEY, JSON.stringify(rules));
      window.dispatchEvent(new CustomEvent(MERGE_RULES_EVENT, { detail: rules }));
    } catch {
      // Ignore quota / private browsing errors
    }
  }
  return rules;
}

// ---------- LocalStorage persistence for Ignored Suggestions (alongside Merge Rules) ----------

export function sanitizeIgnoredSuggestions(raw: unknown): IgnoredSuggestion[] {
  if (!Array.isArray(raw)) return [];
  const validKinds = new Set([
    'similar_areas',
    'duplicate_pbo_same_area',
    'similar_pbo_pair',
    'proximity_pbo',
  ]);
  return raw.filter(
    (item): item is IgnoredSuggestion =>
      Boolean(item) &&
      typeof item === 'object' &&
      validKinds.has(item.kind) &&
      typeof item.key === 'string' &&
      Array.isArray(item.itemIds) &&
      item.itemIds.length >= 2 &&
      item.itemIds.every((id: unknown) => typeof id === 'string') &&
      Array.isArray(item.itemLabels) &&
      item.itemLabels.every((lbl: unknown) => typeof lbl === 'string') &&
      typeof item.ignoredAt === 'number'
  );
}

export function loadIgnoredSuggestions(): IgnoredSuggestion[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(IGNORED_SUGGESTIONS_STORAGE_KEY);
    if (!raw) return [];
    return sanitizeIgnoredSuggestions(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function saveIgnoredSuggestions(items: IgnoredSuggestion[]): IgnoredSuggestion[] {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(IGNORED_SUGGESTIONS_STORAGE_KEY, JSON.stringify(items));
      window.dispatchEvent(new CustomEvent(IGNORED_SUGGESTIONS_EVENT, { detail: items }));
    } catch {
      // Ignore quota / private browsing errors
    }
  }
  return items;
}

export function buildSimilarAreasSuggestionKey(areaAId: string, areaBId: string): string {
  const sorted = [areaAId, areaBId].sort();
  return `similar_areas::${sorted.join('::')}`;
}

export function buildDuplicatePboSuggestionKey(areaId: string, pboIds: string[]): string {
  const sorted = [...pboIds].sort();
  return `duplicate_pbo_same_area::${areaId}::${sorted.join('::')}`;
}

export function isSuggestionIgnored(
  candidate: {
    key: string;
    kind: IgnoredSuggestion['kind'];
    itemIds: string[];
    itemKeys?: string[];
    areaId?: string;
  },
  ignoredList: IgnoredSuggestion[]
): boolean {
  if (!ignoredList.length) return false;
  const candIdsSig = [...candidate.itemIds].sort().join('::');
  const candKeysSig = candidate.itemKeys ? [...candidate.itemKeys].sort().join('::') : '';

  return ignoredList.some((ig) => {
    if (ig.kind !== candidate.kind) return false;
    if (ig.key === candidate.key) return true;
    const igIdsSig = [...ig.itemIds].sort().join('::');
    if (igIdsSig === candIdsSig) return true;
    if (
      candKeysSig &&
      ig.itemKeys &&
      ig.itemKeys.length >= 2 &&
      (!candidate.areaId || !ig.areaId || ig.areaId === candidate.areaId) &&
      [...ig.itemKeys].sort().join('::') === candKeysSig
    ) {
      return true;
    }
    return false;
  });
}

// ---------- Rule Resolution ----------

export function resolveAreaThroughRules(
  rawAreaName: string,
  areas: Area[],
  rules: MergeRule[]
): { area?: Area; appliedRule?: MergeRule } {
  const startKey = normalizeAreaKey(rawAreaName);
  if (!startKey) return {};

  const areaById = new Map(areas.map((a) => [a.id, a]));
  const areaByNorm = new Map(areas.map((a) => [normalizeAreaKey(a.code), a]));
  // Naming/decision rules with mode === 'suggest' must NEVER be applied silently.
  const areaRules = rules.filter((r) => r.kind === 'area' && r.mode !== 'suggest');

  const direct = areaByNorm.get(startKey);
  // Check merge rules first (even if direct area somehow doesn't exist)
  const visited = new Set<string>();
  let currentKey = startKey;
  let firstRule: MergeRule | undefined;
  let resolvedArea: Area | undefined;

  while (!visited.has(currentKey)) {
    visited.add(currentKey);
    const rule = areaRules.find((r) => r.oldKey === currentKey);
    if (!rule) break;
    if (!firstRule) firstRule = rule;
    const byId = areaById.get(rule.targetId);
    if (byId) {
      resolvedArea = byId;
      currentKey = normalizeAreaKey(byId.code);
    } else {
      const targetKey = normalizeAreaKey(rule.targetName);
      const byName = areaByNorm.get(targetKey);
      if (byName) {
        resolvedArea = byName;
      }
      currentKey = targetKey;
    }
  }

  if (firstRule && resolvedArea) {
    return { area: resolvedArea, appliedRule: firstRule };
  }
  if (firstRule) {
    // Rule exists even if target entity was recreated by name
    const fallbackTarget = areaByNorm.get(normalizeAreaKey(firstRule.targetName));
    if (fallbackTarget) {
      return { area: fallbackTarget, appliedRule: firstRule };
    }
  }
  return { area: direct };
}

export function resolvePboThroughRules(
  rawPboNumber: string,
  areaCandidates: { areaId?: string; areaCode?: string }[],
  pbos: Pbo[],
  rules: MergeRule[]
): { pbo?: Pbo; appliedRule?: MergeRule } {
  const startKey = normalizePboKey(rawPboNumber);
  if (!startKey) return {};

  const pboById = new Map(pbos.map((p) => [p.id, p]));
  // Naming/decision rules with mode === 'suggest' must NEVER be applied silently.
  const pboRules = rules.filter((r) => r.kind === 'pbo' && r.mode !== 'suggest');

  const areaIdSet = new Set(areaCandidates.map((c) => c.areaId).filter(Boolean) as string[]);
  const areaKeySet = new Set(
    areaCandidates.map((c) => (c.areaCode ? normalizeAreaKey(c.areaCode) : '')).filter(Boolean)
  );

  const matchesArea = (rule: MergeRule): boolean => {
    if (!rule.areaId && !rule.areaCode) return true;
    if (rule.areaId && areaIdSet.has(rule.areaId)) return true;
    if (rule.areaCode && areaKeySet.has(normalizeAreaKey(rule.areaCode))) return true;
    return false;
  };

  const visited = new Set<string>();
  let currentKey = startKey;
  let firstRule: MergeRule | undefined;
  let resolvedPbo: Pbo | undefined;

  while (!visited.has(currentKey)) {
    visited.add(currentKey);
    const rule = pboRules.find((r) => r.oldKey === currentKey && matchesArea(r));
    if (!rule) break;
    if (!firstRule) firstRule = rule;
    const byId = pboById.get(rule.targetId);
    if (byId) {
      resolvedPbo = byId;
      currentKey = normalizePboKey(byId.number);
    } else {
      currentKey = normalizePboKey(rule.targetName);
      const byExact = pbos.find(
        (p) =>
          (areaIdSet.size === 0 || areaIdSet.has(p.areaId)) &&
          normalizePboKey(p.number) === currentKey
      );
      if (byExact) resolvedPbo = byExact;
    }
  }

  if (firstRule && resolvedPbo) {
    return { pbo: resolvedPbo, appliedRule: firstRule };
  }

  // Exact match inside target area(s) only (no implicit cross-format merge)
  const exactInArea = pbos.find(
    (p) =>
      (areaIdSet.size === 0 || areaIdSet.has(p.areaId)) &&
      p.number.trim().toLowerCase() === rawPboNumber.trim().toLowerCase()
  );
  return { pbo: exactInArea };
}

// ---------- Warning Detection (Read-Only, never modifies data) ----------

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const prev = new Array<number>(n + 1);
  const curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j += 1) prev[j] = j;
  for (let i = 1; i <= m; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= n; j += 1) prev[j] = curr[j];
  }
  return prev[n];
}

function phoneticSkeleton(raw: string): string {
  let s = normalizeAreaKey(raw).replace(/[-_./\s]+/g, '');
  s = s
    .replace(/ou/g, 'u')
    .replace(/oo/g, 'u')
    .replace(/ph/g, 'f')
    .replace(/ee/g, 'i')
    .replace(/ie/g, 'i')
    .replace(/aa/g, 'a')
    .replace(/kh/g, 'k')
    .replace(/sh/g, 's')
    .replace(/ch/g, 's')
    .replace(/([a-z])\1+/g, '$1');
  if (s.length > 3 && s.endsWith('e')) {
    s = s.slice(0, -1);
  }
  return s;
}

function extractDigitGroups(raw: string): string {
  return (normalizeAreaKey(raw).match(/\d+/g) ?? []).join('|');
}

/**
 * Detects genuinely similar area names (e.g. "om grin" vs "Oum-Grine")
 * while NOT falsely flagging intentional phase/number variants like:
 * - "VLS" vs "VLS PH1" vs "VLS PH2"
 * - "DYL" vs "DYL1"
 * - "GA1" vs "GA2"
 */
export function areAreaNamesSimilar(nameA: string, nameB: string): boolean {
  const normA = normalizeAreaKey(nameA);
  const normB = normalizeAreaKey(nameB);
  if (!normA || !normB || normA === normB) return false;

  // Different numbers/phases => intentional distinct areas, do not flag as typos
  const digitsA = extractDigitGroups(normA);
  const digitsB = extractDigitGroups(normB);
  if (digitsA !== digitsB) return false;

  const compactA = normA.replace(/[-_./\s]+/g, '');
  const compactB = normB.replace(/[-_./\s]+/g, '');
  if (compactA === compactB) return true;

  const skelA = phoneticSkeleton(normA);
  const skelB = phoneticSkeleton(normB);
  if (!skelA || !skelB) return false;
  if (skelA === skelB) return true;

  const maxLen = Math.max(skelA.length, skelB.length);
  if (maxLen < 4) return false;

  const dist = levenshtein(skelA, skelB);
  const similarity = 1 - dist / maxLen;
  return (maxLen >= 5 && dist <= 2 && similarity >= 0.66) || (dist === 1 && similarity >= 0.72);
}

export interface DuplicatePboSameAreaWarning {
  kind: 'duplicate_pbo_same_area';
  key: string;
  area: Area;
  pbos: Pbo[];
  numberLabel: string;
  numberKey: string;
  itemIds: string[];
  itemKeys: string[];
  itemLabels: string[];
}

export interface SimilarAreasWarning {
  kind: 'similar_areas';
  key: string;
  areas: [Area, Area];
  itemIds: [string, string];
  itemKeys: [string, string];
  itemLabels: [string, string];
}

export interface OrganizationWarnings {
  duplicatePbosSameArea: DuplicatePboSameAreaWarning[];
  similarAreas: SimilarAreasWarning[];
  totalCount: number;
}

/**
 * Detects ONLY the two allowed organization suggestion types:
 * 1) Similar area names (e.g. "om grin" vs "Oum-Grine")
 * 2) Two or more PBO boxes with the EXACT same literal number inside the SAME area
 *    after casing/whitespace normalization only (so "299" NEVER matches "299-1",
 *    and same numbers across DIFFERENT areas are NEVER flagged).
 *
 * Excludes permanently ignored suggestions and session-skipped suggestion keys
 * from both the returned lists and `totalCount`.
 */
export function detectOrganizationWarnings(
  areas: Area[],
  pbos: Pbo[],
  filterAreaIds?: Set<string>,
  ignoredList: IgnoredSuggestion[] = [],
  skippedKeys?: Set<string>
): OrganizationWarnings {
  const areaById = new Map(areas.map((a) => [a.id, a]));
  const shouldIncludeArea = (id: string) =>
    !filterAreaIds || filterAreaIds.size === 0 || filterAreaIds.has(id);

  const isExcluded = (candidate: {
    key: string;
    kind: 'similar_areas' | 'duplicate_pbo_same_area';
    itemIds: string[];
    itemKeys?: string[];
    areaId?: string;
  }): boolean => {
    if (skippedKeys && skippedKeys.has(candidate.key)) return true;
    return isSuggestionIgnored(candidate, ignoredList);
  };

  // 1) Exact same PBO number inside the SAME area (normalizePboKey: trim + collapse spaces + lowercase)
  const byAreaExactPbo = new Map<string, { area: Area; numberKey: string; pbos: Pbo[] }>();
  for (const p of pbos) {
    const area = areaById.get(p.areaId);
    if (!area || !shouldIncludeArea(area.id)) continue;
    const numberKey = normalizePboKey(p.number);
    if (!numberKey) continue;
    const mapKey = `${area.id}::${numberKey}`;
    const existing = byAreaExactPbo.get(mapKey);
    if (!existing) {
      byAreaExactPbo.set(mapKey, { area, numberKey, pbos: [p] });
    } else {
      existing.pbos.push(p);
    }
  }

  const duplicatePbosSameArea: DuplicatePboSameAreaWarning[] = [];
  for (const group of byAreaExactPbo.values()) {
    if (group.pbos.length < 2) continue;
    const sortedPbos = [...group.pbos].sort((a, b) => a.id.localeCompare(b.id, 'en'));
    const itemIds = sortedPbos.map((p) => p.id);
    const key = buildDuplicatePboSuggestionKey(group.area.id, itemIds);
    const numberLabel = sortedPbos[0].number.trim();
    const itemKeys = sortedPbos.map((p) => normalizePboKey(p.number));
    const itemLabels = sortedPbos.map((p) => `PBO ${p.number.trim()}`);

    if (
      isExcluded({
        key,
        kind: 'duplicate_pbo_same_area',
        itemIds,
        itemKeys,
        areaId: group.area.id,
      })
    ) {
      continue;
    }

    duplicatePbosSameArea.push({
      kind: 'duplicate_pbo_same_area',
      key,
      area: group.area,
      pbos: sortedPbos,
      numberLabel,
      numberKey: group.numberKey,
      itemIds,
      itemKeys,
      itemLabels,
    });
  }

  // 2) Similar area names (e.g. om grin vs Oum-Grine)
  const similarAreas: SimilarAreasWarning[] = [];
  const sortedAreas = [...areas].sort((a, b) => a.code.localeCompare(b.code, 'en'));
  for (let i = 0; i < sortedAreas.length; i += 1) {
    for (let j = i + 1; j < sortedAreas.length; j += 1) {
      const a = sortedAreas[i];
      const b = sortedAreas[j];
      if (
        filterAreaIds &&
        filterAreaIds.size > 0 &&
        !filterAreaIds.has(a.id) &&
        !filterAreaIds.has(b.id)
      ) {
        continue;
      }
      if (!areAreaNamesSimilar(a.code, b.code)) continue;

      const key = buildSimilarAreasSuggestionKey(a.id, b.id);
      const itemIds: [string, string] = [a.id, b.id];
      const itemKeys: [string, string] = [normalizeAreaKey(a.code), normalizeAreaKey(b.code)];
      const itemLabels: [string, string] = [a.code, b.code];

      if (
        isExcluded({
          key,
          kind: 'similar_areas',
          itemIds,
          itemKeys,
        })
      ) {
        continue;
      }

      similarAreas.push({
        kind: 'similar_areas',
        key,
        areas: [a, b],
        itemIds,
        itemKeys,
        itemLabels,
      });
    }
  }

  return {
    duplicatePbosSameArea,
    similarAreas,
    totalCount: duplicatePbosSameArea.length + similarAreas.length,
  };
}
