import {
  areAreaNamesSimilar,
  isSuggestionIgnored,
  loadIgnoredSuggestions,
  loadMergeRules,
  normalizeAreaKey,
  normalizePboKey,
  saveIgnoredSuggestions,
  saveMergeRules,
} from './areaPboRules';
import { haversineMeters } from './mapNotes';
import { hasPboLocation, isValidLatLng } from './pboLocation';
import { uid } from './repo';
import type {
  Area,
  IgnoredSuggestion,
  MergeRule,
  MergeRuleDecision,
  Pbo,
  PboLocationStatus,
} from './types';

export const PBO_PROXIMITY_METERS = 15;
export const SUGGESTION_UNDO_STORAGE_KEY = 'navio_suggestion_undo_v1';

export type PboSuggestionReason =
  | 'similar_area'
  | 'same_number_similar_area'
  | 'proximity'
  | 'variant_number'
  | 'saved_naming_rule';

export interface PboSuggestionCandidate {
  id: string;
  areaCode: string;
  areaId?: string;
  pboNumber: string;
  lat?: number;
  lng?: number;
  accuracy?: number;
  capacity?: number;
  locationNote?: string;
  locationStatus?: PboLocationStatus;
  existingPboId?: string; // set when editing/inspecting an already-saved PBO (skip self)
}

export interface PboSimilaritySuggestion {
  key: string;
  kind: 'similar_pbo_pair' | 'proximity_pbo' | 'similar_areas';
  candidate: PboSuggestionCandidate;
  targetPbo?: Pbo;
  targetArea: Area;
  reasons: PboSuggestionReason[];
  distanceMeters?: number;
  likelyDifferent: boolean;
  matchedRule?: MergeRule;
  itemIds: string[];
  itemKeys: string[];
  itemLabels: string[];
  /** Pattern key used by "طبّق على المتشابهات المماثلة" */
  patternKey: string;
}

export type FieldSourceChoice = 'existing' | 'incoming' | 'custom';

export interface MergeFieldSelection {
  areaSource: FieldSourceChoice;
  areaCustom: string;
  numberSource: FieldSourceChoice;
  numberCustom: string;
  locationSource: FieldSourceChoice;
  locationCustomLat: string;
  locationCustomLng: string;
  capacitySource: FieldSourceChoice;
  capacityCustom: number;
  statusSource: FieldSourceChoice;
  statusCustom: PboLocationStatus | '';
  noteSource: FieldSourceChoice;
  noteCustom: string;
}

export interface SuggestionUndoSnapshot {
  createdAt: number;
  label: string;
  previousPbos: Pbo[];
  removedPboIds: string[];
  previousRules: MergeRule[];
}

export function extractBaseNumber(raw: string): string {
  const norm = normalizePboKey(raw);
  if (!norm) return '';
  const m = /^(\d+)(?:[-_/.\s][a-z0-9]+)+$/i.exec(norm);
  return m ? m[1] : norm;
}

/**
 * Returns true for base/suffix pairs like "299" vs "299-1" or "299-1" vs "299-2".
 * These are ALWAYS treated as distinct boxes ("غالباً مختلفان").
 */
export function isBaseSuffixVariant(numA: string, numB: string): boolean {
  const normA = normalizePboKey(numA);
  const normB = normalizePboKey(numB);
  if (!normA || !normB || normA === normB) return false;
  const baseA = extractBaseNumber(normA);
  const baseB = extractBaseNumber(normB);
  if (!baseA || !baseB || baseA !== baseB) return false;
  return /^\d+$/.test(baseA);
}

/**
 * Checks whether two area names are similar (case, whitespace, hyphen, diacritic, or typo)
 * while respecting digit/phase separation (e.g. GA1 vs GA2, VLS PH1 vs VLS PH2 stay distinct).
 */
export function areAreasClose(nameA: string, nameB: string): {
  equal: boolean;
  caseOrSpaceDiff: boolean;
  similar: boolean;
} {
  const trimA = nameA.trim();
  const trimB = nameB.trim();
  if (!trimA || !trimB) return { equal: false, caseOrSpaceDiff: false, similar: false };

  const normA = normalizeAreaKey(trimA);
  const normB = normalizeAreaKey(trimB);
  if (normA === normB) {
    return {
      equal: true,
      caseOrSpaceDiff: trimA !== trimB,
      similar: trimA !== trimB,
    };
  }

  const compactA = normA.replace(/[-_./\s]+/g, '');
  const compactB = normB.replace(/[-_./\s]+/g, '');
  const digitsA = (normA.match(/\d+/g) ?? []).join('|');
  const digitsB = (normB.match(/\d+/g) ?? []).join('|');
  if (digitsA === digitsB && compactA && compactA === compactB) {
    return { equal: false, caseOrSpaceDiff: true, similar: true };
  }

  const similar = areAreaNamesSimilar(trimA, trimB);
  return { equal: false, caseOrSpaceDiff: false, similar };
}

function buildPairSuggestionKey(
  kind: PboSimilaritySuggestion['kind'],
  candKey: string,
  targetId: string
): string {
  const pair = [candKey, targetId].sort().join('::');
  return `${kind}::${pair}`;
}

/**
 * Finds all active similarity/proximity/naming-rule suggestions for one candidate
 * (import draft row, import history box, or add/edit PBO form input).
 *
 * Guarantees:
 * - Same PBO number in completely DIFFERENT areas (> 15m apart) produces ZERO suggestions.
 * - "299" vs "299-1" is always flagged likelyDifferent = true ("غالباً مختلفان").
 * - Naming rules (mode === 'suggest') are surfaced as ready suggestions, never auto-applied.
 * - Permanently ignored suggestions (in existing navio_ignored_suggestions_v1) are skipped.
 */
export function findSuggestionsForCandidate(
  candidate: PboSuggestionCandidate,
  areas: Area[],
  pbos: Pbo[],
  mergeRules: MergeRule[] = loadMergeRules(),
  ignoredList: IgnoredSuggestion[] = loadIgnoredSuggestions()
): PboSimilaritySuggestion[] {
  const candArea = candidate.areaCode.trim();
  const candNum = candidate.pboNumber.trim();
  const candAreaKey = normalizeAreaKey(candArea);
  const candNumKey = normalizePboKey(candNum);
  const hasCandCoords = isValidLatLng(candidate.lat, candidate.lng);
  const candKey = candidate.existingPboId || `cand:${candAreaKey}:${candNumKey}:${candidate.id}`;

  const areaById = new Map(areas.map((a) => [a.id, a]));
  const suggestRules = mergeRules.filter((r) => r.mode === 'suggest');

  const findMatchingAreaRule = (rawArea: string): MergeRule | undefined => {
    const key = normalizeAreaKey(rawArea);
    if (!key) return undefined;
    return suggestRules.find((r) => r.kind === 'area' && r.oldKey === key);
  };

  const findMatchingPboRule = (rawArea: string, rawNum: string): MergeRule | undefined => {
    const numKey = normalizePboKey(rawNum);
    if (!numKey) return undefined;
    const areaKey = normalizeAreaKey(rawArea);
    return suggestRules.find((r) => {
      if (r.kind !== 'pbo' || r.oldKey !== numKey) return false;
      if (!r.areaCode) return true;
      const rKey = normalizeAreaKey(r.areaCode);
      return rKey === areaKey || areAreasClose(rawArea, r.areaCode).similar;
    });
  };

  const matchedAreaRule = candArea ? findMatchingAreaRule(candArea) : undefined;
  const matchedPboRule = candNum ? findMatchingPboRule(candArea, candNum) : undefined;

  const suggestions: PboSimilaritySuggestion[] = [];
  const seenKeys = new Set<string>();
  const matchedAreaOnlyIds = new Set<string>();

  // 1) Compare candidate against existing PBO boxes
  if (candNum || hasCandCoords) {
    for (const p of pbos) {
      if (candidate.existingPboId && p.id === candidate.existingPboId) continue;
      const targetArea = areaById.get(p.areaId);
      if (!targetArea) continue;

      const areaRel = candArea
        ? areAreasClose(candArea, targetArea.code)
        : { equal: false, caseOrSpaceDiff: false, similar: false };
      const isSameAreaId = Boolean(candidate.areaId && candidate.areaId === p.areaId);
      const areaSame = isSameAreaId || areaRel.equal;
      const areaSimilar = areaRel.similar && !areaSame;

      const sameNum = Boolean(candNumKey && normalizePboKey(p.number) === candNumKey);
      const variantNum = Boolean(candNumKey && isBaseSuffixVariant(candNum, p.number));

      let distMeters: number | undefined;
      let isCloseByGps = false;
      if (hasCandCoords && hasPboLocation(p)) {
        distMeters = haversineMeters(
          candidate.lat as number,
          candidate.lng as number,
          p.lat as number,
          p.lng as number
        );
        if (distMeters < PBO_PROXIMITY_METERS) {
          isCloseByGps = true;
        }
      }

      // Skip identical exact box in exact same area only when not checking for conflicts in preview
      // (Wait: if editing an existing PBO it's already excluded by existingPboId; if adding/importing,
      // same area + same number is exact match — skip case-identical unless GPS diff or rule/variant.)
      const reasons: PboSuggestionReason[] = [];
      if (areaSimilar && sameNum) reasons.push('same_number_similar_area');
      if (areaSimilar && !sameNum && variantNum) {
        reasons.push('similar_area');
        reasons.push('variant_number');
      }
      if (areaSame && variantNum) {
        reasons.push('variant_number');
      }
      if (areaSame && areaRel.caseOrSpaceDiff && sameNum) {
        reasons.push('similar_area');
      }
      if (isCloseByGps && (!areaSame || !sameNum)) {
        reasons.push('proximity');
      }
      if (
        matchedPboRule &&
        (matchedPboRule.targetId === p.id ||
          normalizePboKey(matchedPboRule.targetName) === normalizePboKey(p.number))
      ) {
        reasons.push('saved_naming_rule');
      } else if (
        matchedAreaRule &&
        (matchedAreaRule.targetId === targetArea.id ||
          normalizeAreaKey(matchedAreaRule.targetName) === normalizeAreaKey(targetArea.code)) &&
        sameNum
      ) {
        reasons.push('saved_naming_rule');
      }

      // Enforce: same PBO number in completely DIFFERENT areas (> 15m) => ZERO suggestion.
      if (reasons.length === 0) continue;

      const isProximityOnly = reasons.length === 1 && reasons[0] === 'proximity';
      const kind: PboSimilaritySuggestion['kind'] = isProximityOnly
        ? 'proximity_pbo'
        : 'similar_pbo_pair';

      const key = buildPairSuggestionKey(kind, candKey, p.id);
      if (seenKeys.has(key)) continue;

      const itemIds = [candKey, p.id].sort();
      const itemKeys = [
        `${candAreaKey}::${candNumKey}`,
        `${normalizeAreaKey(targetArea.code)}::${normalizePboKey(p.number)}`,
      ].sort();
      const itemLabels = [
        `${candArea || '—'} PBO ${candNum || '—'}`,
        `${targetArea.code} PBO ${p.number}`,
      ];

      if (
        isSuggestionIgnored(
          { key, kind, itemIds, itemKeys, areaId: targetArea.id },
          ignoredList
        )
      ) {
        continue;
      }

      seenKeys.add(key);
      if (areaSimilar) matchedAreaOnlyIds.add(targetArea.id);

      const matchedRule =
        reasons.includes('saved_naming_rule') ? matchedPboRule ?? matchedAreaRule : undefined;
      const patternKey = areaSimilar
        ? `area::${candAreaKey}->${targetArea.id}`
        : isCloseByGps
          ? `prox::${targetArea.id}`
          : `pbo::${targetArea.id}::${normalizePboKey(p.number)}`;

      suggestions.push({
        key,
        kind,
        candidate,
        targetPbo: p,
        targetArea,
        reasons,
        distanceMeters: distMeters !== undefined ? Math.round(distMeters * 10) / 10 : undefined,
        likelyDifferent: variantNum,
        matchedRule,
        itemIds,
        itemKeys,
        itemLabels,
        patternKey,
      });
    }
  }

  // 2) Area-only similarity (even when candidate PBO number is empty or unique in the similar area)
  if (candArea) {
    for (const a of areas) {
      if (matchedAreaOnlyIds.has(a.id)) continue;
      if (candidate.areaId && candidate.areaId === a.id && candArea === a.code) continue;
      const rel = areAreasClose(candArea, a.code);
      const isRuleTarget =
        Boolean(matchedAreaRule) &&
        (matchedAreaRule!.targetId === a.id ||
          normalizeAreaKey(matchedAreaRule!.targetName) === normalizeAreaKey(a.code));

      if (!rel.similar && !isRuleTarget) continue;

      const key = buildPairSuggestionKey('similar_areas', `area:${candAreaKey}`, a.id);
      if (seenKeys.has(key)) continue;

      const itemIds = [`area:${candAreaKey}`, a.id].sort();
      const itemKeys = [candAreaKey, normalizeAreaKey(a.code)].sort();
      const itemLabels = [candArea, a.code];

      if (isSuggestionIgnored({ key, kind: 'similar_areas', itemIds, itemKeys }, ignoredList)) {
        continue;
      }

      const reasons: PboSuggestionReason[] = [];
      if (rel.similar) reasons.push('similar_area');
      if (isRuleTarget) reasons.push('saved_naming_rule');

      seenKeys.add(key);
      suggestions.push({
        key,
        kind: 'similar_areas',
        candidate,
        targetArea: a,
        reasons,
        likelyDifferent: false,
        matchedRule: isRuleTarget ? matchedAreaRule : undefined,
        itemIds,
        itemKeys,
        itemLabels,
        patternKey: `area::${candAreaKey}->${a.id}`,
      });
    }
  }

  // Prioritize: saved naming rules first, then exact-num/area matches, then proximity, likelyDifferent last.
  return suggestions.sort((a, b) => {
    const score = (s: PboSimilaritySuggestion) => {
      if (s.matchedRule) return 100;
      if (s.likelyDifferent) return 10;
      if (s.reasons.includes('same_number_similar_area')) return 80;
      if (s.reasons.includes('proximity')) return 60;
      return 40;
    };
    return score(b) - score(a);
  });
}

export function buildDefaultMergeSelection(
  suggestion: PboSimilaritySuggestion
): MergeFieldSelection {
  const existing = suggestion.targetPbo;
  const cand = suggestion.candidate;
  return {
    areaSource: 'existing',
    areaCustom: suggestion.targetArea.code,
    numberSource: 'existing',
    numberCustom: existing?.number ?? cand.pboNumber,
    locationSource: existing && hasPboLocation(existing) ? 'existing' : 'incoming',
    locationCustomLat:
      cand.lat !== undefined ? String(cand.lat) : existing?.lat !== undefined ? String(existing.lat) : '',
    locationCustomLng:
      cand.lng !== undefined ? String(cand.lng) : existing?.lng !== undefined ? String(existing.lng) : '',
    capacitySource: 'existing',
    capacityCustom: existing?.capacity ?? cand.capacity ?? 8,
    statusSource: existing?.locationStatus === 'measured' ? 'existing' : cand.locationStatus ? 'incoming' : 'existing',
    statusCustom: existing?.locationStatus ?? cand.locationStatus ?? '',
    noteSource: existing?.locationNote ? 'existing' : cand.locationNote ? 'incoming' : 'existing',
    noteCustom: existing?.locationNote ?? cand.locationNote ?? '',
  };
}

/**
 * Ignores a suggestion using the EXISTING navio_ignored_suggestions_v1 store.
 */
export function ignorePboSuggestion(suggestion: PboSimilaritySuggestion): IgnoredSuggestion[] {
  const current = loadIgnoredSuggestions();
  const record: IgnoredSuggestion = {
    key: suggestion.key,
    kind: suggestion.kind,
    itemIds: [...suggestion.itemIds],
    itemKeys: [...suggestion.itemKeys],
    itemLabels: [...suggestion.itemLabels],
    ...(suggestion.kind !== 'similar_areas'
      ? { areaId: suggestion.targetArea.id, areaCode: suggestion.targetArea.code }
      : {}),
    ignoredAt: Date.now(),
  };
  const next = [...current.filter((ig) => ig.key !== record.key), record];
  return saveIgnoredSuggestions(next);
}

/**
 * Saves a decision as a naming rule (mode: 'suggest') inside the EXISTING navio_merge_rules_v1 store.
 * It is NEVER applied silently; it is only presented as a ready suggestion in future checks.
 */
export function rememberNamingRule(input: {
  kind: 'area' | 'pbo';
  oldName: string;
  targetId: string;
  targetName: string;
  areaId?: string;
  areaCode?: string;
  decision: MergeRuleDecision;
}): MergeRule[] {
  const current = loadMergeRules();
  const oldTrimmed = input.oldName.trim();
  const targetTrimmed = input.targetName.trim();
  if (!oldTrimmed) return current;

  const oldKey =
    input.kind === 'area' ? normalizeAreaKey(oldTrimmed) : normalizePboKey(oldTrimmed);

  const existingIdx = current.findIndex(
    (r) =>
      r.mode === 'suggest' &&
      r.kind === input.kind &&
      r.oldKey === oldKey &&
      (input.kind === 'area' || !input.areaCode || normalizeAreaKey(r.areaCode ?? '') === normalizeAreaKey(input.areaCode))
  );

  const rule: MergeRule = {
    id: existingIdx >= 0 ? current[existingIdx].id : uid(),
    kind: input.kind,
    oldKey,
    oldName: oldTrimmed,
    targetId: input.targetId,
    targetName: targetTrimmed,
    ...(input.areaId ? { areaId: input.areaId } : {}),
    ...(input.areaCode ? { areaCode: input.areaCode } : {}),
    mode: 'suggest',
    decision: input.decision,
    createdAt: Date.now(),
  };

  const next = [...current];
  if (existingIdx >= 0) next[existingIdx] = rule;
  else next.push(rule);
  return saveMergeRules(next);
}

export function updateMergeRuleEntry(
  ruleId: string,
  patch: {
    oldName?: string;
    targetName?: string;
    mode?: 'auto' | 'suggest';
    decision?: MergeRuleDecision;
    areaCode?: string;
  }
): MergeRule[] {
  const current = loadMergeRules();
  const next = current.map((r) => {
    if (r.id !== ruleId) return r;
    const oldName = patch.oldName !== undefined ? patch.oldName.trim() : r.oldName;
    const oldKey = r.kind === 'area' ? normalizeAreaKey(oldName) : normalizePboKey(oldName);
    return {
      ...r,
      oldName,
      oldKey,
      targetName: patch.targetName !== undefined ? patch.targetName.trim() : r.targetName,
      ...(patch.mode !== undefined ? { mode: patch.mode } : {}),
      ...(patch.decision !== undefined ? { decision: patch.decision } : {}),
      ...(patch.areaCode !== undefined ? { areaCode: patch.areaCode.trim() || undefined } : {}),
    };
  });
  return saveMergeRules(next);
}

export function deleteSuggestRuleOnly(ruleId: string): MergeRule[] {
  const current = loadMergeRules();
  return saveMergeRules(current.filter((r) => r.id !== ruleId));
}

export function formatSuggestionReasonLabel(
  reason: PboSuggestionReason,
  distanceMeters: number | undefined,
  lang: 'ar' | 'fr'
): string {
  if (reason === 'saved_naming_rule') {
    return lang === 'fr' ? 'Règle enregistrée (suggestion prête)' : 'قاعدة تسمية محفوظة (اقتراح جاهز)';
  }
  if (reason === 'proximity') {
    const d = distanceMeters !== undefined ? ` (${distanceMeters.toFixed(1)} m)` : '';
    return lang === 'fr' ? `Proche < 15 m${d}` : `موقع قريب أقل من 15 م${d}`;
  }
  if (reason === 'variant_number') {
    return lang === 'fr' ? 'Variante de numéro' : 'رقم متقارب بصيغة فرعية';
  }
  if (reason === 'same_number_similar_area') {
    return lang === 'fr' ? 'Même N° dans zone similaire' : 'نفس الرقم في حي متقارب الاسم';
  }
  return lang === 'fr' ? 'Nom de zone similaire' : 'اسم حي متقارب';
}

// ---------- Suggestion Batch Undo ----------

export function loadSuggestionUndo(): SuggestionUndoSnapshot | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(SUGGESTION_UNDO_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SuggestionUndoSnapshot;
    if (!parsed || !Array.isArray(parsed.previousPbos) || !Array.isArray(parsed.previousRules)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveSuggestionUndo(snap: SuggestionUndoSnapshot | null): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    if (snap) {
      window.localStorage.setItem(SUGGESTION_UNDO_STORAGE_KEY, JSON.stringify(snap));
    } else {
      window.localStorage.removeItem(SUGGESTION_UNDO_STORAGE_KEY);
    }
  } catch {
    // ignore quota errors
  }
}
