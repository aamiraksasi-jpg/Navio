import { put, remove } from './db';
import {
  listAreas,
  listCustomers,
  listFaults,
  listPbos,
  listScanSheets,
  uid,
} from './repo';
import {
  extractAreaAndPboFromAddress,
  loadMergeRules,
  normalizeAreaKey,
  normalizePboKey,
  resolveAreaThroughRules,
  resolvePboThroughRules,
  saveMergeRules,
} from './areaPboRules';
import type { Area, Customer, Fault, MergeRule, Pbo, ScanRecord, ScanSheet } from './types';

export interface ScanSourceMeta {
  sheetId: string;
  sheetDate: string;
}

export interface EnrichScanRecordsResult {
  records: ScanRecord[];
  createdAreasCount: number;
  createdPbosCount: number;
  appliedRulesCount: number;
  reviewFlaggedCount: number;
}

function normalizePhoneDigits(raw?: string): string {
  return (raw ?? '').replace(/\D+/g, '');
}

/**
 * Formats an Area or PBO source label for display next to its name.
 */
export function formatEntitySourceLabel(
  entity: { source?: 'manual' | 'scan_import'; sourceSheetDate?: string },
  tr: (ar: string, fr: string) => string
): string {
  if (entity.source === 'scan_import') {
    if (entity.sourceSheetDate?.trim()) {
      return tr(
        `مستورد من ورقة بتاريخ ${entity.sourceSheetDate.trim()}`,
        `Importé de feuille du ${entity.sourceSheetDate.trim()}`
      );
    }
    return tr('مستورد من ورقة', "Importé d'une feuille");
  }
  return tr('مُدخل يدويًا', 'Saisi manuellement');
}

/**
 * Auto-fills areaCode/areaId and pboNumber/pboId from each record's literal `address`
 * without ever modifying `address`, `date`, or manually entered/corrected area/PBO values.
 * Also provisions missing Areas and exact-missing PBOs directly in IndexedDB (deduping within the batch).
 * Never auto-attributes records to manually created Areas/PBOs (`source === 'manual'`).
 */
export async function enrichAndProvisionScanRecords(
  inputRecords: ScanRecord[],
  existingAreas: Area[],
  existingPbos: Pbo[],
  rules: MergeRule[],
  sourceMeta?: ScanSourceMeta
): Promise<EnrichScanRecordsResult> {
  const workingAreas: Area[] = [...existingAreas];
  const workingPbos: Pbo[] = [...existingPbos];
  let createdAreasCount = 0;
  let createdPbosCount = 0;
  let appliedRulesCount = 0;
  let reviewFlaggedCount = 0;

  const ensureArea = async (codeRaw: string): Promise<{ area?: Area; blockedByManual?: boolean }> => {
    const trimmed = codeRaw.trim();
    const norm = normalizeAreaKey(trimmed);
    const existing = workingAreas.find((a) => normalizeAreaKey(a.code) === norm);
    if (existing) {
      if (existing.source === 'manual') return { blockedByManual: true };
      return { area: existing };
    }
    const now = Date.now();
    const created: Area = {
      id: uid(),
      code: trimmed,
      source: 'scan_import',
      ...(sourceMeta?.sheetId ? { sourceSheetId: sourceMeta.sheetId } : {}),
      ...(sourceMeta?.sheetDate ? { sourceSheetDate: sourceMeta.sheetDate } : {}),
      createdAt: now,
      updatedAt: now,
    };
    await put('areas', created);
    workingAreas.push(created);
    createdAreasCount += 1;
    return { area: created };
  };

  const ensurePbo = async (
    areaId: string,
    numberRaw: string
  ): Promise<{ pbo?: Pbo; blockedByManual?: boolean }> => {
    const trimmed = numberRaw.trim();
    const existing = workingPbos.find(
      (p) => p.areaId === areaId && p.number.trim().toLowerCase() === trimmed.toLowerCase()
    );
    if (existing) {
      if (existing.source === 'manual') return { blockedByManual: true };
      return { pbo: existing };
    }
    const now = Date.now();
    const created: Pbo = {
      id: uid(),
      areaId,
      number: trimmed,
      capacity: 8,
      source: 'scan_import',
      ...(sourceMeta?.sheetId ? { sourceSheetId: sourceMeta.sheetId } : {}),
      ...(sourceMeta?.sheetDate ? { sourceSheetDate: sourceMeta.sheetDate } : {}),
      createdAt: now,
      updatedAt: now,
    };
    await put('pbos', created);
    workingPbos.push(created);
    createdPbosCount += 1;
    return { pbo: created };
  };

  const nonManualAreas = () => workingAreas.filter((a) => a.source !== 'manual');
  const nonManualPbos = () => workingPbos.filter((p) => p.source !== 'manual');

  const output: ScanRecord[] = [];

  for (const rec of inputRecords) {
    // Fixed rule: never touch rec.address, rec.date, rec.incompleteDate
    const areaManual =
      Boolean(rec.areaCode?.trim()) || rec.fieldMeta?.area?.status === 'corrected';
    const pboManual =
      Boolean(rec.pboNumber?.trim()) || rec.fieldMeta?.pbo?.status === 'corrected';

    const extracted = extractAreaAndPboFromAddress(rec.address);

    let nextAreaCode = rec.areaCode;
    let nextAreaId = rec.areaId;
    let nextOriginalAreaCode = rec.originalAreaCode;
    let nextOriginalAreaId = rec.originalAreaId;
    let nextPboNumber = rec.pboNumber;
    let nextPboId = rec.pboId;
    let nextOriginalPboNumber = rec.originalPboNumber;
    let nextOriginalPboId = rec.originalPboId;
    let nextNeedsAreaReview = rec.needsAreaReview;
    let nextFieldMeta = rec.fieldMeta ? { ...rec.fieldMeta } : undefined;

    let resolvedArea: Area | undefined;
    let appliedAreaRule: MergeRule | undefined;

    if (areaManual) {
      // Keep user/manual value untouched; only link areaId if not already linked
      const manualText = (rec.areaCode ?? '').trim();
      if (rec.areaId) {
        resolvedArea = workingAreas.find((a) => a.id === rec.areaId);
      } else if (manualText) {
        const res = resolveAreaThroughRules(manualText, workingAreas, rules);
        if (res.area && (res.area.source !== 'manual' || res.appliedRule)) {
          resolvedArea = res.area;
          nextAreaId = resolvedArea.id;
        }
      }
    } else if (extracted.areaCode) {
      // Match through rules across all areas (user explicitly confirmed merge rules),
      // otherwise only auto-match non-manual areas.
      const ruleRes = resolveAreaThroughRules(extracted.areaCode, workingAreas, rules);
      if (ruleRes.appliedRule && ruleRes.area) {
        resolvedArea = ruleRes.area;
        appliedAreaRule = ruleRes.appliedRule;
        nextAreaId = resolvedArea.id;
        nextAreaCode = resolvedArea.code;
        nextOriginalAreaCode = nextOriginalAreaCode ?? extracted.areaCode;
        nextOriginalAreaId = nextOriginalAreaId ?? appliedAreaRule.oldEntityId;
        appliedRulesCount += 1;
      } else {
        const nonManRes = resolveAreaThroughRules(extracted.areaCode, nonManualAreas(), rules);
        if (nonManRes.area) {
          resolvedArea = nonManRes.area;
          nextAreaId = resolvedArea.id;
          nextAreaCode = resolvedArea.code;
        } else {
          const provisioned = await ensureArea(extracted.areaCode);
          if (provisioned.area) {
            resolvedArea = provisioned.area;
            nextAreaId = resolvedArea.id;
            nextAreaCode = resolvedArea.code;
          } else {
            // Manual area with same name exists: leave unlinked for user review
            nextAreaCode = extracted.areaCode;
            nextNeedsAreaReview = true;
            reviewFlaggedCount += 1;
          }
        }
      }

      if (extracted.needsReview && !nextNeedsAreaReview) {
        nextNeedsAreaReview = true;
        reviewFlaggedCount += 1;
        nextFieldMeta = {
          ...nextFieldMeta,
          area: {
            ...nextFieldMeta?.area,
            status: 'ambiguous',
            originalText: nextFieldMeta?.area?.originalText ?? rec.address,
            reason: 'area_fallback_review',
          },
        };
      }
    }

    if (pboManual) {
      const manualPbo = (rec.pboNumber ?? '').trim();
      if (!rec.pboId && manualPbo && resolvedArea) {
        const areaCandidates = [
          { areaId: resolvedArea.id, areaCode: resolvedArea.code },
          ...(appliedAreaRule
            ? [{ areaId: appliedAreaRule.oldEntityId, areaCode: appliedAreaRule.oldName }]
            : []),
        ];
        const pboRes = resolvePboThroughRules(manualPbo, areaCandidates, workingPbos, rules);
        if (pboRes.pbo && (pboRes.pbo.source !== 'manual' || pboRes.appliedRule)) {
          nextPboId = pboRes.pbo.id;
        }
      }
    } else if (extracted.pboNumber) {
      if (resolvedArea) {
        const areaCandidates = [
          { areaId: resolvedArea.id, areaCode: resolvedArea.code },
          ...(appliedAreaRule
            ? [{ areaId: appliedAreaRule.oldEntityId, areaCode: appliedAreaRule.oldName }]
            : []),
        ];
        const rulePboRes = resolvePboThroughRules(
          extracted.pboNumber,
          areaCandidates,
          workingPbos,
          rules
        );
        if (rulePboRes.appliedRule && rulePboRes.pbo) {
          nextPboId = rulePboRes.pbo.id;
          nextPboNumber = rulePboRes.pbo.number;
          nextOriginalPboNumber = nextOriginalPboNumber ?? extracted.pboNumber;
          nextOriginalPboId = nextOriginalPboId ?? rulePboRes.appliedRule.oldEntityId;
          appliedRulesCount += 1;
        } else {
          const nonManPboRes = resolvePboThroughRules(
            extracted.pboNumber,
            areaCandidates,
            nonManualPbos(),
            rules
          );
          if (nonManPboRes.pbo) {
            nextPboId = nonManPboRes.pbo.id;
            nextPboNumber = nonManPboRes.pbo.number;
          } else if (resolvedArea.source !== 'manual') {
            const provisioned = await ensurePbo(resolvedArea.id, extracted.pboNumber);
            if (provisioned.pbo) {
              nextPboId = provisioned.pbo.id;
              nextPboNumber = provisioned.pbo.number;
            } else {
              nextPboNumber = extracted.pboNumber;
            }
          } else {
            nextPboNumber = extracted.pboNumber;
          }
        }
      } else {
        nextPboNumber = extracted.pboNumber;
      }
    }

    output.push({
      ...rec,
      ...(nextAreaCode !== undefined ? { areaCode: nextAreaCode } : {}),
      ...(nextAreaId !== undefined ? { areaId: nextAreaId } : {}),
      ...(nextOriginalAreaCode !== undefined ? { originalAreaCode: nextOriginalAreaCode } : {}),
      ...(nextOriginalAreaId !== undefined ? { originalAreaId: nextOriginalAreaId } : {}),
      ...(nextPboNumber !== undefined ? { pboNumber: nextPboNumber } : {}),
      ...(nextPboId !== undefined ? { pboId: nextPboId } : {}),
      ...(nextOriginalPboNumber !== undefined ? { originalPboNumber: nextOriginalPboNumber } : {}),
      ...(nextOriginalPboId !== undefined ? { originalPboId: nextOriginalPboId } : {}),
      ...(nextNeedsAreaReview !== undefined ? { needsAreaReview: nextNeedsAreaReview } : {}),
      ...(nextFieldMeta !== undefined ? { fieldMeta: nextFieldMeta } : {}),
    });
  }

  return {
    records: output,
    createdAreasCount,
    createdPbosCount,
    appliedRulesCount,
    reviewFlaggedCount,
  };
}

// ---------- Guaranteed ID Linking When Saving/Approving a Fault ----------

export interface EnsureLinksForFaultSaveInput {
  address: string;
  areaId?: string;
  pboId?: string;
  pboNumber?: string;
  landline?: string;
  explicitAreaSelection?: boolean;
  explicitPboSelection?: boolean;
  existingAreas: Area[];
  existingPbos: Pbo[];
  rules: MergeRule[];
  sourceMeta?: ScanSourceMeta;
}

export interface EnsureLinksForFaultSaveResult {
  areaId?: string;
  pboId?: string;
  pboNumber: string;
  originalAreaId?: string;
  originalAreaCode?: string;
  originalPboId?: string;
  originalPboNumber?: string;
}

/**
 * Guarantees that a fault saved from NAVIO SCAN approval or manual add/edit
 * is linked by ID (`areaId` and optional `pboId`) to the Area and PBO extracted
 * from its literal `address` (or explicitly selected by the user).
 * Never modifies `address`, and never auto-attaches to `source === 'manual'` Areas/PBOs
 * unless explicitly selected by the user or routed via a user-confirmed merge rule.
 */
export async function ensureLinksForFaultSave(
  input: EnsureLinksForFaultSaveInput
): Promise<EnsureLinksForFaultSaveResult> {
  const workingAreas: Area[] = [...input.existingAreas];
  const workingPbos: Pbo[] = [...input.existingPbos];
  const extracted = extractAreaAndPboFromAddress(input.address);
  const now = Date.now();
  const isFromScan = Boolean(input.sourceMeta);

  let resolvedArea = input.areaId ? workingAreas.find((a) => a.id === input.areaId) : undefined;
  let resolvedPbo = input.pboId ? workingPbos.find((p) => p.id === input.pboId) : undefined;
  let originalAreaId: string | undefined;
  let originalAreaCode: string | undefined;
  let originalPboId: string | undefined;
  let originalPboNumber: string | undefined;
  let appliedAreaRule: MergeRule | undefined;

  // 1) Resolve or create Area when not explicitly selected
  if (!resolvedArea && !input.explicitAreaSelection && extracted.areaCode) {
    // Only auto-create from structured rules when saving manually; from Scan allow all rules.
    const canCreate = isFromScan || extracted.rule !== 'fallback_review';
    const ruleRes = resolveAreaThroughRules(extracted.areaCode, workingAreas, input.rules);
    if (ruleRes.appliedRule && ruleRes.area) {
      resolvedArea = ruleRes.area;
      appliedAreaRule = ruleRes.appliedRule;
      originalAreaCode = extracted.areaCode;
      originalAreaId = appliedAreaRule.oldEntityId;
    } else {
      const nonMan = workingAreas.filter((a) => a.source !== 'manual');
      const existingMatch = resolveAreaThroughRules(extracted.areaCode, nonMan, input.rules);
      if (existingMatch.area) {
        resolvedArea = existingMatch.area;
      } else if (canCreate) {
        const norm = normalizeAreaKey(extracted.areaCode);
        const manualConflict = workingAreas.find(
          (a) => a.source === 'manual' && normalizeAreaKey(a.code) === norm
        );
        if (!manualConflict) {
          const createdArea: Area = {
            id: uid(),
            code: extracted.areaCode.trim(),
            source: isFromScan ? 'scan_import' : 'manual',
            ...(input.sourceMeta?.sheetId ? { sourceSheetId: input.sourceMeta.sheetId } : {}),
            ...(input.sourceMeta?.sheetDate ? { sourceSheetDate: input.sourceMeta.sheetDate } : {}),
            createdAt: now,
            updatedAt: now,
          };
          await put('areas', createdArea);
          workingAreas.push(createdArea);
          resolvedArea = createdArea;
        }
      }
    }
  }

  // Validate pboId belongs to resolvedArea (if both present)
  if (resolvedPbo && resolvedArea && resolvedPbo.areaId !== resolvedArea.id) {
    if (!input.explicitPboSelection) {
      resolvedPbo = undefined;
    }
  }

  // 2) Resolve or create PBO ONLY if address/input specifies a PBO number
  const candidatePboNum = (input.pboNumber?.trim() || extracted.pboNumber).trim();
  if (!resolvedPbo && !input.explicitPboSelection && candidatePboNum && resolvedArea) {
    const areaCandidates = [
      { areaId: resolvedArea.id, areaCode: resolvedArea.code },
      ...(appliedAreaRule
        ? [{ areaId: appliedAreaRule.oldEntityId, areaCode: appliedAreaRule.oldName }]
        : []),
    ];
    const rulePboRes = resolvePboThroughRules(candidatePboNum, areaCandidates, workingPbos, input.rules);
    if (rulePboRes.appliedRule && rulePboRes.pbo) {
      resolvedPbo = rulePboRes.pbo;
      originalPboNumber = candidatePboNum;
      originalPboId = rulePboRes.appliedRule.oldEntityId;
    } else {
      const nonManPbos = workingPbos.filter((p) => p.source !== 'manual');
      const existingPbo = resolvePboThroughRules(
        candidatePboNum,
        areaCandidates,
        nonManPbos,
        input.rules
      );
      if (existingPbo.pbo) {
        resolvedPbo = existingPbo.pbo;
      } else if (resolvedArea.source !== 'manual' || !isFromScan) {
        // Avoid auto-creating a PBO inside a pre-existing unrelated manual area unless user explicitly picked it
        const canCreateInArea = resolvedArea.source !== 'manual' || Boolean(input.explicitAreaSelection);
        const manualPboConflict = workingPbos.find(
          (p) =>
            p.areaId === resolvedArea!.id &&
            p.source === 'manual' &&
            p.number.trim().toLowerCase() === candidatePboNum.toLowerCase()
        );
        if (canCreateInArea && !manualPboConflict) {
          const createdPbo: Pbo = {
            id: uid(),
            areaId: resolvedArea.id,
            number: candidatePboNum,
            capacity: 8,
            source: isFromScan ? 'scan_import' : 'manual',
            ...(input.sourceMeta?.sheetId ? { sourceSheetId: input.sourceMeta.sheetId } : {}),
            ...(input.sourceMeta?.sheetDate ? { sourceSheetDate: input.sourceMeta.sheetDate } : {}),
            createdAt: now,
            updatedAt: now,
          };
          await put('pbos', createdPbo);
          workingPbos.push(createdPbo);
          resolvedPbo = createdPbo;
        }
      }
    }
  }

  // 3) Keep matching legacy Customer record linked by ID if it has the same landline and lacks IDs
  const llDigits = normalizePhoneDigits(input.landline);
  if (llDigits && resolvedArea) {
    const customers = await listCustomers();
    const matching = customers.filter(
      (c) => normalizePhoneDigits(c.phone2) === llDigits && (!c.areaId || (resolvedPbo && !c.pboId))
    );
    for (const c of matching) {
      const updatedCustomer: Customer = {
        ...c,
        areaId: c.areaId ?? resolvedArea.id,
        ...(resolvedPbo && !c.pboId ? { pboId: resolvedPbo.id, pboNumber: c.pboNumber || resolvedPbo.number } : {}),
        updatedAt: now,
      };
      await put('customers', updatedCustomer);
    }
  }

  return {
    areaId: resolvedArea?.id,
    pboId: resolvedPbo?.id,
    pboNumber: resolvedPbo?.number ?? (input.pboNumber?.trim() || extracted.pboNumber || ''),
    originalAreaId,
    originalAreaCode,
    originalPboId,
    originalPboNumber,
  };
}

// ---------- Safe, Idempotent Startup Migration ----------

export interface LinkMigrationResult {
  changed: boolean;
  taggedAreasCount: number;
  taggedPbosCount: number;
  createdAreasCount: number;
  createdPbosCount: number;
  linkedFaultsCount: number;
  linkedCustomersCount: number;
  linkedScanRecordsCount: number;
}

/**
 * Safely links pre-existing Faults, Customers, and ScanRecords to their Areas and PBOs
 * strictly by ID based on their saved literal `address`, and infers `scan_import` source
 * metadata for legacy Areas/PBOs proven to come from ScanSheets.
 *
 * Guarantees:
 * - Never modifies `address` or any other text/user field.
 * - Never alters or attaches records to any Area or PBO created manually (`source === 'manual'`).
 * - Idempotent: running again after completion performs zero writes.
 */
export async function migrateFaultAndLineLinks(): Promise<LinkMigrationResult> {
  const [areas, pbos, faults, customers, scanSheets] = await Promise.all([
    listAreas(),
    listPbos(),
    listFaults(),
    listCustomers(),
    listScanSheets(),
  ]);
  const rules = loadMergeRules();
  const now = Date.now();

  const workingAreas: Area[] = areas.map((a) => ({ ...a }));
  const workingPbos: Pbo[] = pbos.map((p) => ({ ...p }));
  const sheetById = new Map(scanSheets.map((s) => [s.id, s]));

  const areaById = () => new Map(workingAreas.map((a) => [a.id, a]));
  const pboById = () => new Map(workingPbos.map((p) => [p.id, p]));

  const dirtyAreaIds = new Set<string>();
  const dirtyPboIds = new Set<string>();
  const dirtyFaults: Fault[] = [];
  const dirtyCustomers: Customer[] = [];
  const dirtySheets: ScanSheet[] = [];

  let taggedAreasCount = 0;
  let taggedPbosCount = 0;
  let createdAreasCount = 0;
  let createdPbosCount = 0;
  let linkedFaultsCount = 0;
  let linkedCustomersCount = 0;
  let linkedScanRecordsCount = 0;

  // Step A: Infer scan_import source on legacy Areas/PBOs (only where source is undefined)
  const areaSheetRef = new Map<string, ScanSourceMeta>();
  const pboSheetRef = new Map<string, ScanSourceMeta>();
  const approvedFaultSheetRef = new Map<string, ScanSourceMeta>();

  for (const sheet of scanSheets) {
    const meta: ScanSourceMeta = { sheetId: sheet.id, sheetDate: sheet.scanDate };
    for (const r of sheet.records) {
      if (r.areaId && !areaSheetRef.has(r.areaId)) areaSheetRef.set(r.areaId, meta);
      if (r.pboId && !pboSheetRef.has(r.pboId)) pboSheetRef.set(r.pboId, meta);
      if (r.approvedFaultId && !approvedFaultSheetRef.has(r.approvedFaultId)) {
        approvedFaultSheetRef.set(r.approvedFaultId, meta);
      }
    }
  }
  for (const f of faults) {
    if (!f.scanSheetId) continue;
    const sheet = sheetById.get(f.scanSheetId);
    if (!sheet) continue;
    const meta: ScanSourceMeta = { sheetId: sheet.id, sheetDate: sheet.scanDate };
    if (f.areaId && !areaSheetRef.has(f.areaId)) areaSheetRef.set(f.areaId, meta);
    if (f.pboId && !pboSheetRef.has(f.pboId)) pboSheetRef.set(f.pboId, meta);
  }

  for (const a of workingAreas) {
    if (a.source !== undefined) continue;
    const ref = areaSheetRef.get(a.id);
    if (ref) {
      a.source = 'scan_import';
      a.sourceSheetId = ref.sheetId;
      a.sourceSheetDate = ref.sheetDate;
      dirtyAreaIds.add(a.id);
      taggedAreasCount += 1;
    }
  }
  for (const p of workingPbos) {
    if (p.source !== undefined) continue;
    const ref = pboSheetRef.get(p.id);
    if (ref) {
      p.source = 'scan_import';
      p.sourceSheetId = ref.sheetId;
      p.sourceSheetDate = ref.sheetDate;
      dirtyPboIds.add(p.id);
      taggedPbosCount += 1;
    }
  }

  // Step B: Backfill missing areaId / pboId on existing Faults from literal address
  const faultUpdatedById = new Map<string, Fault>();

  for (const f of faults) {
    const curAreas = areaById();
    const curPbos = pboById();
    const existingPbo = f.pboId ? curPbos.get(f.pboId) : undefined;
    const existingArea = f.areaId
      ? curAreas.get(f.areaId)
      : existingPbo
        ? curAreas.get(existingPbo.areaId)
        : undefined;

    // Never touch faults already explicitly attached to a manual Area/PBO
    if (existingArea?.source === 'manual' || existingPbo?.source === 'manual') {
      continue;
    }

    const extracted = extractAreaAndPboFromAddress(f.address);
    const sheetMeta =
      (f.scanSheetId && sheetById.get(f.scanSheetId)
        ? { sheetId: f.scanSheetId, sheetDate: sheetById.get(f.scanSheetId)!.scanDate }
        : undefined) ?? approvedFaultSheetRef.get(f.id);

    let nextArea = existingArea;
    let nextPbo = existingPbo;
    let origAreaId = f.originalAreaId;
    let origAreaCode = f.originalAreaCode;
    let origPboId = f.originalPboId;
    let origPboNumber = f.originalPboNumber;
    let appliedAreaRule: MergeRule | undefined;

    if (!nextArea && extracted.areaCode) {
      const ruleRes = resolveAreaThroughRules(extracted.areaCode, workingAreas, rules);
      if (ruleRes.appliedRule && ruleRes.area && ruleRes.area.source !== 'manual') {
        nextArea = ruleRes.area;
        appliedAreaRule = ruleRes.appliedRule;
        origAreaCode = origAreaCode ?? extracted.areaCode;
        origAreaId = origAreaId ?? appliedAreaRule.oldEntityId;
      } else {
        const nonMan = workingAreas.filter((a) => a.source !== 'manual');
        const match = resolveAreaThroughRules(extracted.areaCode, nonMan, rules);
        if (match.area) {
          nextArea = match.area;
        } else if (sheetMeta || extracted.rule !== 'fallback_review') {
          const norm = normalizeAreaKey(extracted.areaCode);
          const manualConflict = workingAreas.find(
            (a) => a.source === 'manual' && normalizeAreaKey(a.code) === norm
          );
          if (!manualConflict) {
            const created: Area = {
              id: uid(),
              code: extracted.areaCode.trim(),
              source: sheetMeta ? 'scan_import' : undefined,
              ...(sheetMeta ? { sourceSheetId: sheetMeta.sheetId, sourceSheetDate: sheetMeta.sheetDate } : {}),
              createdAt: now,
              updatedAt: now,
            };
            workingAreas.push(created);
            dirtyAreaIds.add(created.id);
            createdAreasCount += 1;
            nextArea = created;
          }
        }
      }
    }

    if (!nextPbo && extracted.pboNumber && nextArea && nextArea.source !== 'manual') {
      const areaCandidates = [
        { areaId: nextArea.id, areaCode: nextArea.code },
        ...(appliedAreaRule
          ? [{ areaId: appliedAreaRule.oldEntityId, areaCode: appliedAreaRule.oldName }]
          : []),
      ];
      const rulePbo = resolvePboThroughRules(extracted.pboNumber, areaCandidates, workingPbos, rules);
      if (rulePbo.appliedRule && rulePbo.pbo && rulePbo.pbo.source !== 'manual') {
        nextPbo = rulePbo.pbo;
        origPboNumber = origPboNumber ?? extracted.pboNumber;
        origPboId = origPboId ?? rulePbo.appliedRule.oldEntityId;
      } else {
        const nonManPbos = workingPbos.filter((p) => p.source !== 'manual');
        const matchPbo = resolvePboThroughRules(
          extracted.pboNumber,
          areaCandidates,
          nonManPbos,
          rules
        );
        if (matchPbo.pbo) {
          nextPbo = matchPbo.pbo;
        } else {
          const manualConflict = workingPbos.find(
            (p) =>
              p.areaId === nextArea!.id &&
              p.source === 'manual' &&
              p.number.trim().toLowerCase() === extracted.pboNumber.trim().toLowerCase()
          );
          if (!manualConflict) {
            const created: Pbo = {
              id: uid(),
              areaId: nextArea.id,
              number: extracted.pboNumber.trim(),
              capacity: 8,
              source: sheetMeta ? 'scan_import' : undefined,
              ...(sheetMeta ? { sourceSheetId: sheetMeta.sheetId, sourceSheetDate: sheetMeta.sheetDate } : {}),
              createdAt: now,
              updatedAt: now,
            };
            workingPbos.push(created);
            dirtyPboIds.add(created.id);
            createdPbosCount += 1;
            nextPbo = created;
          }
        }
      }
    }

    const areaChanged = Boolean(nextArea && nextArea.id !== f.areaId);
    const pboChanged = Boolean(nextPbo && nextPbo.id !== f.pboId);
    if (areaChanged || pboChanged) {
      const updated: Fault = {
        ...f,
        ...(nextArea ? { areaId: nextArea.id } : {}),
        ...(nextPbo ? { pboId: nextPbo.id, pboNumber: f.pboNumber || nextPbo.number } : {}),
        ...(origAreaId ? { originalAreaId: origAreaId } : {}),
        ...(origAreaCode ? { originalAreaCode: origAreaCode } : {}),
        ...(origPboId ? { originalPboId: origPboId } : {}),
        ...(origPboNumber ? { originalPboNumber: origPboNumber } : {}),
        updatedAt: now,
      };
      dirtyFaults.push(updated);
      faultUpdatedById.set(updated.id, updated);
      linkedFaultsCount += 1;

      // Also tag newly linked legacy area/pbo as scan_import if fault came from a scan sheet
      if (sheetMeta) {
        if (nextArea && nextArea.source === undefined) {
          nextArea.source = 'scan_import';
          nextArea.sourceSheetId = sheetMeta.sheetId;
          nextArea.sourceSheetDate = sheetMeta.sheetDate;
          dirtyAreaIds.add(nextArea.id);
          taggedAreasCount += 1;
        }
        if (nextPbo && nextPbo.source === undefined) {
          nextPbo.source = 'scan_import';
          nextPbo.sourceSheetId = sheetMeta.sheetId;
          nextPbo.sourceSheetDate = sheetMeta.sheetDate;
          dirtyPboIds.add(nextPbo.id);
          taggedPbosCount += 1;
        }
      }
    }
  }

  // Step C: Backfill missing areaId / pboId on existing Customers (never touching manual Areas/PBOs)
  const curAreas = areaById();
  const curPbos = pboById();
  const nonManAreas = workingAreas.filter((a) => a.source !== 'manual');
  const nonManPbos = workingPbos.filter((p) => p.source !== 'manual');

  for (const c of customers) {
    const existingPbo = c.pboId ? curPbos.get(c.pboId) : undefined;
    const existingArea = c.areaId
      ? curAreas.get(c.areaId)
      : existingPbo
        ? curAreas.get(existingPbo.areaId)
        : undefined;

    if (existingArea?.source === 'manual' || existingPbo?.source === 'manual') continue;

    let nextArea = existingArea;
    let nextPbo = existingPbo;

    if (!nextArea && c.address?.trim()) {
      const ext = extractAreaAndPboFromAddress(c.address);
      if (ext.areaCode) {
        nextArea = resolveAreaThroughRules(ext.areaCode, nonManAreas, rules).area;
      }
      if (!nextPbo && ext.pboNumber && nextArea) {
        nextPbo = resolvePboThroughRules(
          ext.pboNumber,
          [{ areaId: nextArea.id, areaCode: nextArea.code }],
          nonManPbos,
          rules
        ).pbo;
      }
    }
    if (!nextArea && c.neighborhood?.trim()) {
      nextArea = resolveAreaThroughRules(c.neighborhood, nonManAreas, rules).area;
    }

    const areaChanged = Boolean(nextArea && nextArea.id !== c.areaId);
    const pboChanged = Boolean(nextPbo && nextPbo.id !== c.pboId);
    if (areaChanged || pboChanged) {
      dirtyCustomers.push({
        ...c,
        ...(nextArea ? { areaId: nextArea.id } : {}),
        ...(nextPbo ? { pboId: nextPbo.id, pboNumber: c.pboNumber || nextPbo.number } : {}),
        updatedAt: now,
      });
      linkedCustomersCount += 1;
    }
  }

  // Step D: Sync ScanRecords referencing faults that were linked in Step B
  if (faultUpdatedById.size > 0) {
    for (const sheet of scanSheets) {
      let sheetChanged = false;
      const nextRecords = sheet.records.map((r) => {
        if (!r.approvedFaultId) return r;
        const linkedFault = faultUpdatedById.get(r.approvedFaultId);
        if (!linkedFault) return r;
        const needArea = Boolean(linkedFault.areaId && !r.areaId);
        const needPbo = Boolean(linkedFault.pboId && !r.pboId);
        if (!needArea && !needPbo) return r;
        sheetChanged = true;
        linkedScanRecordsCount += 1;
        return {
          ...r,
          ...(needArea ? { areaId: linkedFault.areaId } : {}),
          ...(needPbo ? { pboId: linkedFault.pboId, pboNumber: r.pboNumber || linkedFault.pboNumber } : {}),
        };
      });
      if (sheetChanged) {
        dirtySheets.push({ ...sheet, records: nextRecords, updatedAt: now });
      }
    }
  }

  const changed =
    dirtyAreaIds.size > 0 ||
    dirtyPboIds.size > 0 ||
    dirtyFaults.length > 0 ||
    dirtyCustomers.length > 0 ||
    dirtySheets.length > 0;

  if (changed) {
    const ops: Promise<unknown>[] = [];
    for (const id of dirtyAreaIds) {
      const a = workingAreas.find((x) => x.id === id);
      if (a) ops.push(put('areas', a));
    }
    for (const id of dirtyPboIds) {
      const p = workingPbos.find((x) => x.id === id);
      if (p) ops.push(put('pbos', p));
    }
    for (const f of dirtyFaults) ops.push(put('faults', f));
    for (const c of dirtyCustomers) ops.push(put('customers', c));
    for (const s of dirtySheets) ops.push(put('scanSheets', s));
    await Promise.all(ops);
  }

  return {
    changed,
    taggedAreasCount,
    taggedPbosCount,
    createdAreasCount,
    createdPbosCount,
    linkedFaultsCount,
    linkedCustomersCount,
    linkedScanRecordsCount,
  };
}

// ---------- Manual Area & PBO Merge (with undo metadata + saved rules) ----------

export interface MergeResult {
  mergedCount: number;
  movedPbosCount: number;
  updatedFaultsCount: number;
  updatedCustomersCount: number;
  updatedScanRecordsCount: number;
}

export type AreaMergePboDecision = 'merge' | 'separate';

export interface AreaMergePboCollision {
  key: string;
  numberLabel: string;
  numberKey: string;
  sourcePbo: Pbo;
  sourceAreaCode: string;
  targetPbo: Pbo;
  targetAreaCode: string;
}

/**
 * Finds PBO boxes from source area(s) that share the exact same normalized number
 * with a PBO box in the target area (or with an earlier colliding source box when
 * merging > 2 areas). Exact matching uses normalizePboKey (trim + collapse spaces + lowercase).
 */
export function findAreaMergePboCollisions(
  sourceAreaIds: string[],
  targetAreaId: string,
  pbos: Pbo[],
  areas: Area[]
): AreaMergePboCollision[] {
  const areaById = new Map(areas.map((a) => [a.id, a]));
  const targetIdSet = new Set([targetAreaId]);
  const toMergeIds = [...new Set(sourceAreaIds)].filter((id) => !targetIdSet.has(id));
  if (toMergeIds.length === 0) return [];

  const canonicalByNumber = new Map<string, Pbo>();
  for (const p of pbos) {
    if (p.areaId !== targetAreaId) continue;
    const key = normalizePboKey(p.number);
    if (!key) continue;
    if (!canonicalByNumber.has(key)) {
      canonicalByNumber.set(key, p);
    }
  }

  const collisions: AreaMergePboCollision[] = [];
  for (const srcAreaId of toMergeIds) {
    const srcPbos = pbos.filter((p) => p.areaId === srcAreaId);
    for (const srcPbo of srcPbos) {
      const key = normalizePboKey(srcPbo.number);
      if (!key) continue;
      const existing = canonicalByNumber.get(key);
      if (existing && existing.id !== srcPbo.id) {
        collisions.push({
          key: `${srcPbo.id}::${existing.id}`,
          numberLabel: srcPbo.number.trim(),
          numberKey: key,
          sourcePbo: srcPbo,
          sourceAreaCode: areaById.get(srcPbo.areaId)?.code ?? '',
          targetPbo: existing,
          targetAreaCode: areaById.get(existing.areaId)?.code ?? '',
        });
      } else if (!existing) {
        canonicalByNumber.set(key, srcPbo);
      }
    }
  }

  return collisions;
}

export async function mergeAreasManual(
  sourceIds: string[],
  targetId: string,
  pboDecisions?: Record<string, AreaMergePboDecision>
): Promise<MergeResult> {
  const uniqueIds = [...new Set(sourceIds)];
  const toMergeIds = uniqueIds.filter((id) => id !== targetId);
  if (toMergeIds.length === 0) {
    throw new Error('need-two');
  }

  const [areas, pbos, faults, customers, scanSheets] = await Promise.all([
    listAreas(),
    listPbos(),
    listFaults(),
    listCustomers(),
    listScanSheets(),
  ]);

  const target = areas.find((a) => a.id === targetId);
  if (!target) throw new Error('target-missing');
  const sources = toMergeIds
    .map((id) => areas.find((a) => a.id === id))
    .filter((a): a is Area => Boolean(a));
  if (sources.length === 0) throw new Error('need-two');

  const now = Date.now();
  const nextRules: MergeRule[] = [...loadMergeRules()];
  const workingPbos: Pbo[] = [...pbos];
  const workingFaults: Fault[] = [...faults];
  const workingCustomers: Customer[] = [...customers];
  const workingSheets: ScanSheet[] = scanSheets.map((s) => ({
    ...s,
    records: s.records.map((r) => ({ ...r })),
  }));

  const dirtyPboIds = new Set<string>();
  const deletedPboIds = new Set<string>();
  const dirtyFaultIds = new Set<string>();
  const dirtyCustomerIds = new Set<string>();
  const dirtySheetIds = new Set<string>();

  let movedPbosCount = 0;
  let updatedFaultsCount = 0;
  let updatedCustomersCount = 0;
  let updatedScanRecordsCount = 0;

  for (const src of sources) {
    const oldKey = normalizeAreaKey(src.code);

    // Re-point any existing area merge rule that previously targeted src -> target
    for (let i = 0; i < nextRules.length; i += 1) {
      const r = nextRules[i];
      if (r.kind === 'area' && (r.targetId === src.id || normalizeAreaKey(r.targetName) === oldKey)) {
        nextRules[i] = { ...r, targetId: target.id, targetName: target.code };
      }
      if (r.kind === 'pbo' && r.areaId === src.id) {
        nextRules[i] = { ...r, areaId: target.id, areaCode: r.areaCode ?? src.code };
      }
    }

    // Save/replace rule for src -> target
    const existingRuleIdx = nextRules.findIndex((r) => r.kind === 'area' && r.oldKey === oldKey);
    const rule: MergeRule = {
      id: existingRuleIdx >= 0 ? nextRules[existingRuleIdx].id : uid(),
      kind: 'area',
      oldKey,
      oldName: src.code,
      oldEntityId: src.id,
      targetId: target.id,
      targetName: target.code,
      createdAt: now,
    };
    if (existingRuleIdx >= 0) nextRules[existingRuleIdx] = rule;
    else nextRules.push(rule);

    // Track PBOs that belonged to src
    const srcPbos = workingPbos.filter((p) => p.areaId === src.id && !deletedPboIds.has(p.id));
    const srcPboById = new Map(srcPbos.map((p) => [p.id, p]));
    const dedupPboMap = new Map<string, Pbo>(); // oldPboId -> surviving targetPbo

    for (const p of srcPbos) {
      const origAreaId = p.originalAreaId ?? src.id;
      const origAreaCode = p.originalAreaCode ?? src.code;
      const exactDupInTarget = workingPbos.find(
        (tp) =>
          !deletedPboIds.has(tp.id) &&
          tp.areaId === target.id &&
          tp.id !== p.id &&
          normalizePboKey(tp.number) === normalizePboKey(p.number)
      );
      // NEVER auto-merge colliding PBOs without explicit user choice === 'merge'.
      // If kept separate (or no decision passed), move the PBO cleanly with zero data loss.
      const shouldMergePbo = Boolean(exactDupInTarget && pboDecisions?.[p.id] === 'merge');
      if (shouldMergePbo && exactDupInTarget) {
        dedupPboMap.set(p.id, exactDupInTarget);
        deletedPboIds.add(p.id);
        movedPbosCount += 1;
      } else {
        p.areaId = target.id;
        p.originalAreaId = origAreaId;
        p.originalAreaCode = origAreaCode;
        p.updatedAt = now;
        dirtyPboIds.add(p.id);
        movedPbosCount += 1;
      }
    }

    // Update Faults linked to src area or src PBOs
    for (const f of workingFaults) {
      const linkedSrcPbo = f.pboId ? srcPboById.get(f.pboId) : undefined;
      const dedupTarget = f.pboId ? dedupPboMap.get(f.pboId) : undefined;
      if (f.areaId === src.id || linkedSrcPbo) {
        f.originalAreaId = f.originalAreaId ?? src.id;
        f.originalAreaCode = f.originalAreaCode ?? src.code;
        f.areaId = target.id;
        if (dedupTarget && linkedSrcPbo) {
          f.originalPboId = f.originalPboId ?? linkedSrcPbo.id;
          f.originalPboNumber = f.originalPboNumber ?? linkedSrcPbo.number;
          f.pboId = dedupTarget.id;
          f.pboNumber = dedupTarget.number;
        }
        f.updatedAt = now;
        dirtyFaultIds.add(f.id);
        updatedFaultsCount += 1;
      }
    }

    // Update Customers linked to src area or src PBOs
    for (const c of workingCustomers) {
      const linkedSrcPbo = c.pboId ? srcPboById.get(c.pboId) : undefined;
      const dedupTarget = c.pboId ? dedupPboMap.get(c.pboId) : undefined;
      const matchesAreaName =
        c.areaId === src.id || normalizeAreaKey(c.neighborhood ?? '') === oldKey;
      if (matchesAreaName || linkedSrcPbo) {
        c.originalNeighborhood = c.originalNeighborhood ?? (c.neighborhood || src.code);
        c.neighborhood = target.code;
        c.areaId = target.id;
        if (dedupTarget && linkedSrcPbo) {
          c.originalPboId = c.originalPboId ?? linkedSrcPbo.id;
          c.originalPboNumber = c.originalPboNumber ?? linkedSrcPbo.number;
          c.pboId = dedupTarget.id;
          c.pboNumber = dedupTarget.number;
        }
        c.updatedAt = now;
        dirtyCustomerIds.add(c.id);
        updatedCustomersCount += 1;
      }
    }

    // Update ScanRecords linked to src area or src PBOs
    for (const sheet of workingSheets) {
      let sheetChanged = false;
      for (const r of sheet.records) {
        const linkedSrcPbo = r.pboId ? srcPboById.get(r.pboId) : undefined;
        const dedupTarget = r.pboId ? dedupPboMap.get(r.pboId) : undefined;
        const matchesArea = r.areaId === src.id || normalizeAreaKey(r.areaCode ?? '') === oldKey;
        if (matchesArea || linkedSrcPbo) {
          r.originalAreaId = r.originalAreaId ?? src.id;
          r.originalAreaCode = r.originalAreaCode ?? (r.areaCode || src.code);
          r.areaId = target.id;
          r.areaCode = target.code;
          if (dedupTarget && linkedSrcPbo) {
            r.originalPboId = r.originalPboId ?? linkedSrcPbo.id;
            r.originalPboNumber = r.originalPboNumber ?? linkedSrcPbo.number;
            r.pboId = dedupTarget.id;
            r.pboNumber = dedupTarget.number;
          }
          sheetChanged = true;
          updatedScanRecordsCount += 1;
        }
      }
      if (sheetChanged) {
        sheet.updatedAt = now;
        dirtySheetIds.add(sheet.id);
      }
    }
  }

  // Persist IndexedDB changes
  const ops: Promise<unknown>[] = [];
  for (const id of dirtyPboIds) {
    if (deletedPboIds.has(id)) continue;
    const rec = workingPbos.find((p) => p.id === id);
    if (rec) ops.push(put('pbos', rec));
  }
  for (const id of deletedPboIds) ops.push(remove('pbos', id));
  for (const id of dirtyFaultIds) {
    const rec = workingFaults.find((f) => f.id === id);
    if (rec) ops.push(put('faults', rec));
  }
  for (const id of dirtyCustomerIds) {
    const rec = workingCustomers.find((c) => c.id === id);
    if (rec) ops.push(put('customers', rec));
  }
  for (const id of dirtySheetIds) {
    const rec = workingSheets.find((s) => s.id === id);
    if (rec) ops.push(put('scanSheets', rec));
  }
  for (const src of sources) ops.push(remove('areas', src.id));

  await Promise.all(ops);
  saveMergeRules(nextRules);

  return {
    mergedCount: sources.length,
    movedPbosCount,
    updatedFaultsCount,
    updatedCustomersCount,
    updatedScanRecordsCount,
  };
}

export async function mergePbosManual(sourceIds: string[], targetId: string): Promise<MergeResult> {
  const uniqueIds = [...new Set(sourceIds)];
  const toMergeIds = uniqueIds.filter((id) => id !== targetId);
  if (toMergeIds.length === 0) {
    throw new Error('need-two');
  }

  const [areas, pbos, faults, customers, scanSheets] = await Promise.all([
    listAreas(),
    listPbos(),
    listFaults(),
    listCustomers(),
    listScanSheets(),
  ]);

  const areaById = new Map(areas.map((a) => [a.id, a]));
  const target = pbos.find((p) => p.id === targetId);
  if (!target) throw new Error('target-missing');
  const targetArea = areaById.get(target.areaId);

  const sources = toMergeIds
    .map((id) => pbos.find((p) => p.id === id))
    .filter((p): p is Pbo => Boolean(p));
  if (sources.length === 0) throw new Error('need-two');

  // Strict rule: PBO merge is ONLY allowed between PBO boxes in the SAME area.
  if (sources.some((s) => s.areaId !== target.areaId)) {
    throw new Error('cross-area-pbo-merge');
  }

  const now = Date.now();
  const nextRules: MergeRule[] = [...loadMergeRules()];
  const workingFaults: Fault[] = [...faults];
  const workingCustomers: Customer[] = [...customers];
  const workingSheets: ScanSheet[] = scanSheets.map((s) => ({
    ...s,
    records: s.records.map((r) => ({ ...r })),
  }));

  const dirtyFaultIds = new Set<string>();
  const dirtyCustomerIds = new Set<string>();
  const dirtySheetIds = new Set<string>();

  let updatedFaultsCount = 0;
  let updatedCustomersCount = 0;
  let updatedScanRecordsCount = 0;

  for (const src of sources) {
    const srcArea = areaById.get(src.areaId);
    const oldKey = normalizePboKey(src.number);

    // Re-point existing PBO merge rules targeting src -> target
    for (let i = 0; i < nextRules.length; i += 1) {
      const r = nextRules[i];
      if (r.kind === 'pbo' && r.targetId === src.id) {
        nextRules[i] = { ...r, targetId: target.id, targetName: target.number };
      }
    }

    const existingRuleIdx = nextRules.findIndex(
      (r) =>
        r.kind === 'pbo' &&
        r.oldKey === oldKey &&
        ((r.areaId && r.areaId === src.areaId) ||
          (r.areaCode && srcArea && normalizeAreaKey(r.areaCode) === normalizeAreaKey(srcArea.code)) ||
          (!r.areaId && !r.areaCode))
    );
    const rule: MergeRule = {
      id: existingRuleIdx >= 0 ? nextRules[existingRuleIdx].id : uid(),
      kind: 'pbo',
      oldKey,
      oldName: src.number,
      oldEntityId: src.id,
      areaId: src.areaId,
      areaCode: srcArea?.code,
      oldCapacity: src.capacity,
      targetId: target.id,
      targetName: target.number,
      createdAt: now,
    };
    if (existingRuleIdx >= 0) nextRules[existingRuleIdx] = rule;
    else nextRules.push(rule);

    for (const f of workingFaults) {
      if (f.pboId === src.id) {
        f.originalPboId = f.originalPboId ?? src.id;
        f.originalPboNumber = f.originalPboNumber ?? src.number;
        if (target.areaId !== src.areaId) {
          f.originalAreaId = f.originalAreaId ?? src.areaId;
          f.originalAreaCode = f.originalAreaCode ?? srcArea?.code;
          f.areaId = target.areaId;
        }
        f.pboId = target.id;
        f.pboNumber = target.number;
        f.updatedAt = now;
        dirtyFaultIds.add(f.id);
        updatedFaultsCount += 1;
      }
    }

    for (const c of workingCustomers) {
      if (c.pboId === src.id) {
        c.originalPboId = c.originalPboId ?? src.id;
        c.originalPboNumber = c.originalPboNumber ?? src.number;
        if (targetArea && target.areaId !== src.areaId) {
          c.originalNeighborhood = c.originalNeighborhood ?? (c.neighborhood || srcArea?.code || '');
          c.neighborhood = targetArea.code;
          c.areaId = target.areaId;
        }
        c.pboId = target.id;
        c.pboNumber = target.number;
        c.updatedAt = now;
        dirtyCustomerIds.add(c.id);
        updatedCustomersCount += 1;
      }
    }

    for (const sheet of workingSheets) {
      let sheetChanged = false;
      for (const r of sheet.records) {
        if (r.pboId === src.id) {
          r.originalPboId = r.originalPboId ?? src.id;
          r.originalPboNumber = r.originalPboNumber ?? src.number;
          if (target.areaId !== src.areaId) {
            r.originalAreaId = r.originalAreaId ?? src.areaId;
            r.originalAreaCode = r.originalAreaCode ?? (r.areaCode || srcArea?.code);
            r.areaId = target.areaId;
            if (targetArea) r.areaCode = targetArea.code;
          }
          r.pboId = target.id;
          r.pboNumber = target.number;
          sheetChanged = true;
          updatedScanRecordsCount += 1;
        }
      }
      if (sheetChanged) {
        sheet.updatedAt = now;
        dirtySheetIds.add(sheet.id);
      }
    }
  }

  const ops: Promise<unknown>[] = [];
  for (const id of dirtyFaultIds) {
    const rec = workingFaults.find((f) => f.id === id);
    if (rec) ops.push(put('faults', rec));
  }
  for (const id of dirtyCustomerIds) {
    const rec = workingCustomers.find((c) => c.id === id);
    if (rec) ops.push(put('customers', rec));
  }
  for (const id of dirtySheetIds) {
    const rec = workingSheets.find((s) => s.id === id);
    if (rec) ops.push(put('scanSheets', rec));
  }
  for (const src of sources) ops.push(remove('pbos', src.id));

  await Promise.all(ops);
  saveMergeRules(nextRules);

  return {
    mergedCount: sources.length,
    movedPbosCount: sources.length,
    updatedFaultsCount,
    updatedCustomersCount,
    updatedScanRecordsCount,
  };
}

// ---------- Delete Merge Rule & Undo/Restore ----------

export interface UndoMergeResult {
  restored: boolean;
  restoredPbosCount: number;
  restoredFaultsCount: number;
  restoredCustomersCount: number;
  restoredScanRecordsCount: number;
}

export async function deleteMergeRuleAndRestore(ruleId: string): Promise<UndoMergeResult> {
  const rules = loadMergeRules();
  const rule = rules.find((r) => r.id === ruleId);
  if (!rule) {
    return {
      restored: false,
      restoredPbosCount: 0,
      restoredCustomersCount: 0,
      restoredFaultsCount: 0,
      restoredScanRecordsCount: 0,
    };
  }

  const [areas, pbos, faults, customers, scanSheets] = await Promise.all([
    listAreas(),
    listPbos(),
    listFaults(),
    listCustomers(),
    listScanSheets(),
  ]);

  const now = Date.now();
  const ops: Promise<unknown>[] = [];
  let restoredPbosCount = 0;
  let restoredFaultsCount = 0;
  let restoredCustomersCount = 0;
  let restoredScanRecordsCount = 0;

  if (rule.kind === 'area') {
    const areaKey = normalizeAreaKey(rule.oldName);
    let restoredArea =
      (rule.oldEntityId ? areas.find((a) => a.id === rule.oldEntityId) : undefined) ??
      areas.find((a) => normalizeAreaKey(a.code) === areaKey);

    if (!restoredArea) {
      restoredArea = {
        id:
          rule.oldEntityId && !areas.some((a) => a.id === rule.oldEntityId)
            ? rule.oldEntityId
            : uid(),
        code: rule.oldName,
        createdAt: now,
        updatedAt: now,
      };
      ops.push(put('areas', restoredArea));
    }

    const workingPbos: Pbo[] = [...pbos];
    const ensureRestoredPbo = (origId: string | undefined, origNum: string): Pbo => {
      const existing = workingPbos.find(
        (p) =>
          p.areaId === restoredArea!.id &&
          p.number.trim().toLowerCase() === origNum.trim().toLowerCase()
      );
      if (existing) return existing;
      const created: Pbo = {
        id: origId && !workingPbos.some((p) => p.id === origId) ? origId : uid(),
        areaId: restoredArea!.id,
        number: origNum,
        capacity: 8,
        createdAt: now,
        updatedAt: now,
      };
      workingPbos.push(created);
      ops.push(put('pbos', created));
      restoredPbosCount += 1;
      return created;
    };

    const matchesRuleArea = (origAreaId?: string, origAreaCode?: string) =>
      Boolean(
        (rule.oldEntityId && origAreaId && origAreaId === rule.oldEntityId) ||
          (origAreaCode && normalizeAreaKey(origAreaCode) === areaKey)
      );

    // 1) Restore moved PBOs back to restoredArea
    for (const p of workingPbos) {
      if (matchesRuleArea(p.originalAreaId, p.originalAreaCode)) {
        const updated: Pbo = {
          ...p,
          areaId: restoredArea.id,
          originalAreaId: undefined,
          originalAreaCode: undefined,
          updatedAt: now,
        };
        ops.push(put('pbos', updated));
        restoredPbosCount += 1;
      }
    }

    // 2) Restore Faults
    for (const f of faults) {
      if (!matchesRuleArea(f.originalAreaId, f.originalAreaCode)) continue;
      let nextPboId = f.pboId;
      let nextPboNumber = f.pboNumber;
      let clearOrigPbo = false;
      if (f.originalPboNumber) {
        const restoredPbo = ensureRestoredPbo(f.originalPboId, f.originalPboNumber);
        nextPboId = restoredPbo.id;
        nextPboNumber = restoredPbo.number;
        clearOrigPbo = true;
      }
      const updated: Fault = {
        ...f,
        areaId: restoredArea.id,
        pboId: nextPboId,
        pboNumber: nextPboNumber,
        originalAreaId: undefined,
        originalAreaCode: undefined,
        ...(clearOrigPbo ? { originalPboId: undefined, originalPboNumber: undefined } : {}),
        updatedAt: now,
      };
      ops.push(put('faults', updated));
      restoredFaultsCount += 1;
    }

    // 3) Restore Customers
    for (const c of customers) {
      if (!c.originalNeighborhood || normalizeAreaKey(c.originalNeighborhood) !== areaKey) continue;
      let nextPboId = c.pboId;
      let nextPboNumber = c.pboNumber;
      let clearOrigPbo = false;
      if (c.originalPboNumber) {
        const restoredPbo = ensureRestoredPbo(c.originalPboId, c.originalPboNumber);
        nextPboId = restoredPbo.id;
        nextPboNumber = restoredPbo.number;
        clearOrigPbo = true;
      }
      const updated: Customer = {
        ...c,
        neighborhood: restoredArea.code,
        pboId: nextPboId,
        pboNumber: nextPboNumber,
        originalNeighborhood: undefined,
        ...(clearOrigPbo ? { originalPboId: undefined, originalPboNumber: undefined } : {}),
        updatedAt: now,
      };
      ops.push(put('customers', updated));
      restoredCustomersCount += 1;
    }

    // 4) Restore ScanRecords inside ScanSheets
    for (const sheet of scanSheets) {
      let sheetChanged = false;
      const nextRecords = sheet.records.map((r) => {
        if (!matchesRuleArea(r.originalAreaId, r.originalAreaCode)) return r;
        let nextPboId = r.pboId;
        let nextPboNumber = r.pboNumber;
        let clearOrigPbo = false;
        if (r.originalPboNumber) {
          const restoredPbo = ensureRestoredPbo(r.originalPboId, r.originalPboNumber);
          nextPboId = restoredPbo.id;
          nextPboNumber = restoredPbo.number;
          clearOrigPbo = true;
        }
        sheetChanged = true;
        restoredScanRecordsCount += 1;
        return {
          ...r,
          areaId: restoredArea!.id,
          areaCode: restoredArea!.code,
          pboId: nextPboId,
          pboNumber: nextPboNumber,
          originalAreaId: undefined,
          originalAreaCode: undefined,
          ...(clearOrigPbo ? { originalPboId: undefined, originalPboNumber: undefined } : {}),
        };
      });
      if (sheetChanged) {
        ops.push(put('scanSheets', { ...sheet, records: nextRecords, updatedAt: now }));
      }
    }
  } else {
    // kind === 'pbo'
    const pboKey = normalizePboKey(rule.oldName);
    const areaKey = rule.areaCode ? normalizeAreaKey(rule.areaCode) : '';

    let restoredArea =
      (rule.areaId ? areas.find((a) => a.id === rule.areaId) : undefined) ??
      (areaKey ? areas.find((a) => normalizeAreaKey(a.code) === areaKey) : undefined);

    if (!restoredArea && rule.areaCode) {
      restoredArea = {
        id: rule.areaId && !areas.some((a) => a.id === rule.areaId) ? rule.areaId : uid(),
        code: rule.areaCode,
        createdAt: now,
        updatedAt: now,
      };
      ops.push(put('areas', restoredArea));
    }

    let restoredPbo =
      (rule.oldEntityId ? pbos.find((p) => p.id === rule.oldEntityId) : undefined) ??
      pbos.find(
        (p) =>
          (!restoredArea || p.areaId === restoredArea.id) &&
          normalizePboKey(p.number) === pboKey
      );

    if (!restoredPbo && restoredArea) {
      restoredPbo = {
        id: rule.oldEntityId && !pbos.some((p) => p.id === rule.oldEntityId) ? rule.oldEntityId : uid(),
        areaId: restoredArea.id,
        number: rule.oldName,
        capacity: rule.oldCapacity === 16 ? 16 : 8,
        createdAt: now,
        updatedAt: now,
      };
      ops.push(put('pbos', restoredPbo));
      restoredPbosCount += 1;
    }

    const matchesRulePbo = (origPboId?: string, origPboNum?: string, origAreaId?: string, origAreaCode?: string) => {
      if (rule.oldEntityId && origPboId && origPboId === rule.oldEntityId) return true;
      if (!origPboNum || normalizePboKey(origPboNum) !== pboKey) return false;
      if (!rule.areaId && !areaKey) return true;
      if (origAreaId && rule.areaId && origAreaId === rule.areaId) return true;
      if (origAreaCode && areaKey && normalizeAreaKey(origAreaCode) === areaKey) return true;
      return !origAreaId && !origAreaCode;
    };

    for (const f of faults) {
      if (!matchesRulePbo(f.originalPboId, f.originalPboNumber, f.originalAreaId, f.originalAreaCode)) {
        continue;
      }
      const updated: Fault = {
        ...f,
        ...(restoredPbo ? { pboId: restoredPbo.id, pboNumber: restoredPbo.number } : { pboNumber: rule.oldName }),
        ...(restoredArea && f.originalAreaId ? { areaId: restoredArea.id, originalAreaId: undefined, originalAreaCode: undefined } : {}),
        originalPboId: undefined,
        originalPboNumber: undefined,
        updatedAt: now,
      };
      ops.push(put('faults', updated));
      restoredFaultsCount += 1;
    }

    for (const c of customers) {
      if (!matchesRulePbo(c.originalPboId, c.originalPboNumber, undefined, c.originalNeighborhood)) {
        continue;
      }
      const updated: Customer = {
        ...c,
        ...(restoredPbo ? { pboId: restoredPbo.id, pboNumber: restoredPbo.number } : { pboNumber: rule.oldName }),
        ...(restoredArea && c.originalNeighborhood ? { neighborhood: restoredArea.code, originalNeighborhood: undefined } : {}),
        originalPboId: undefined,
        originalPboNumber: undefined,
        updatedAt: now,
      };
      ops.push(put('customers', updated));
      restoredCustomersCount += 1;
    }

    for (const sheet of scanSheets) {
      let sheetChanged = false;
      const nextRecords = sheet.records.map((r) => {
        if (!matchesRulePbo(r.originalPboId, r.originalPboNumber, r.originalAreaId, r.originalAreaCode)) {
          return r;
        }
        sheetChanged = true;
        restoredScanRecordsCount += 1;
        return {
          ...r,
          ...(restoredPbo ? { pboId: restoredPbo.id, pboNumber: restoredPbo.number } : { pboNumber: rule.oldName }),
          ...(restoredArea && r.originalAreaId
            ? {
                areaId: restoredArea.id,
                areaCode: restoredArea.code,
                originalAreaId: undefined,
                originalAreaCode: undefined,
              }
            : {}),
          originalPboId: undefined,
          originalPboNumber: undefined,
        };
      });
      if (sheetChanged) {
        ops.push(put('scanSheets', { ...sheet, records: nextRecords, updatedAt: now }));
      }
    }
  }

  await Promise.all(ops);
  saveMergeRules(rules.filter((r) => r.id !== ruleId));

  return {
    restored: true,
    restoredPbosCount,
    restoredFaultsCount,
    restoredCustomersCount,
    restoredScanRecordsCount,
  };
}
