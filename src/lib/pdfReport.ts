import { jsPDF } from 'jspdf';
import {
  formatDateOnlySlash,
  getFaultOriginTs,
  getFaultPeriodClosureTs,
  type PeriodRange,
} from './analytics';
import {
  isAndroidNativeApp,
  isPdfMagicValid,
  savePdfOnAndroidNative,
} from './nativePdfSave';
import { createRecordResolvers } from './smartSearch';
import { getFaultResolutionInfo, type FaultOutcomeKind } from './timeTracking';
import type { Area, Fault, Pbo } from './types';

export interface PdfExportResult {
  saved: boolean;
  platform: 'android' | 'browser';
  fileName: string;
  location: string;
  uri?: string;
  bytesWritten: number;
  method: string;
}

export interface FrenchPdfRow {
  faultId: string;
  client: string;
  telephone: string;
  mobile: string;
  adresse: string;
  dateSignalement: string;
  dateCloture: string;
  outcomeKind: FaultOutcomeKind;
  resultatLabel: string;
  hasCheckmark: boolean;
  signalDbmText: string | null;
  resultatDisplay: string;
  observations: string;
  isBacklogCarryover: boolean;
}

export interface FrenchPdfSummary {
  reportTitle: string;
  subtitle: string;
  periodLabel: string;
  shortPeriod: string;
  generatedDate: string;
  filename: string;
  totalRows: number;
  reportedInPeriodCount: number;
  handledTotalCount: number;
  directCompletedCount: number;
  stCount: number;
  actelCount: number;
  otherTransferCount: number;
  pendingBacklogCount: number;
  completionRate: number;
}

export interface FrenchPdfReportModel {
  summary: FrenchPdfSummary;
  rows: FrenchPdfRow[];
}

function buildObservationText(fault: Fault, activeTransferNotes?: string): string {
  const parts: string[] = [];
  const seen = new Set<string>();
  const push = (raw?: string) => {
    const clean = raw?.replace(/\s+/g, ' ').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    parts.push(clean);
  };

  push(fault.actualFaultType);
  if (!fault.actualFaultType?.trim()) {
    push(fault.faultType);
  }
  push(fault.solution);
  push(fault.completionNotes);
  push(activeTransferNotes);
  push(fault.notes);

  if (parts.length === 0) return '—';
  return parts.join(' — ');
}

function buildPdfFilename(period: PeriodRange): string {
  const tagMap: Record<PeriodRange['preset'], string> = {
    today: 'Quotidien',
    week: 'Hebdomadaire',
    month: 'Mensuel',
    custom: 'Personnalise',
  };
  const rangePart =
    period.fromIso === period.toIso ? period.fromIso : `${period.fromIso}_au_${period.toIso}`;
  return `NAVIO_Rapport_${tagMap[period.preset]}_${rangePart}.pdf`;
}

/**
 * Pure French PDF report model builder (DOM-free for reliable testing).
 * Rules:
 * - Date columns contain DATE ONLY (DD/MM/YYYY), never hours/minutes.
 * - Direct completion shows ✓ alongside dBm when recorded (e.g. `✓ -19 dBm`), or ✓ alone.
 * - ST and ACTEL transfers are clearly distinguished from direct `Terminé` repairs.
 * - Pending faults (`En attente`) appear in the report even when reported before the period.
 * - Missing fields always render as `—` (never fabricated).
 */
export function buildFrenchPdfReportModel(
  faults: Fault[],
  areas: Area[],
  pbos: Pbo[],
  period: PeriodRange,
  nowMs = Date.now()
): FrenchPdfReportModel {
  const resolvers = createRecordResolvers(areas, pbos);
  const { start, end } = period;

  let reportedInPeriodCount = 0;
  let handledTotalCount = 0;
  let directCompletedCount = 0;
  let stCount = 0;
  let actelCount = 0;
  let otherTransferCount = 0;
  let pendingBacklogCount = 0;
  let openingBacklogCount = 0;

  interface SortableRow {
    row: FrenchPdfRow;
    sortRank: number;
    sortTs: number;
  }

  const collected: SortableRow[] = [];

  for (const fault of faults) {
    const origin = getFaultOriginTs(fault);
    const resolution = getFaultResolutionInfo(fault);
    const closureTs = getFaultPeriodClosureTs(fault, resolution);

    const isReportedInPeriod = origin >= start && origin <= end;
    const isResolvedInPeriod =
      resolution.isResolved && closureTs !== null && closureTs >= start && closureTs <= end;
    const isPendingVisible = resolution.kind === 'pending' && origin <= end;

    if (isReportedInPeriod) reportedInPeriodCount += 1;

    if (origin < start) {
      const closedBeforeStart =
        resolution.isResolved && closureTs !== null && closureTs < start;
      if (!closedBeforeStart) openingBacklogCount += 1;
    }

    if (isResolvedInPeriod) {
      handledTotalCount += 1;
      if (resolution.kind === 'direct_completed') directCompletedCount += 1;
      else if (resolution.kind === 'transferred_st') stCount += 1;
      else if (resolution.kind === 'transferred_actel') actelCount += 1;
      else if (resolution.kind === 'transferred_other') otherTransferCount += 1;
    }

    if (isPendingVisible) {
      pendingBacklogCount += 1;
    }

    if (!isReportedInPeriod && !isResolvedInPeriod && !isPendingVisible) {
      continue;
    }

    const { area, pbo } = resolvers.resolveFaultLinks(fault);
    const areaPart = area?.code || fault.address.trim();
    const pboRaw = pbo?.number || fault.pboNumber.trim();
    const pboPart = pboRaw ? `PBO ${pboRaw}` : '';
    const adresse = [areaPart, pboPart].filter(Boolean).join(' · ') || '—';

    const mobiles = [fault.phone, ...(fault.extraPhones ?? [])]
      .map((m) => m?.trim())
      .filter((m): m is string => Boolean(m));

    const hasSignal = typeof fault.signalDbm === 'number' && Number.isFinite(fault.signalDbm);
    const signalDbmText = hasSignal ? `${fault.signalDbm} dBm` : null;
    const hasCheckmark = resolution.kind === 'direct_completed';

    let resultatDisplay: string;
    if (resolution.kind === 'direct_completed') {
      resultatDisplay = signalDbmText ? `Rétabli ✓ ${signalDbmText}` : 'Rétabli ✓';
    } else if (resolution.kind === 'pending') {
      resultatDisplay = signalDbmText ? `En attente · ${signalDbmText}` : 'En attente';
    } else {
      resultatDisplay = signalDbmText
        ? `${resolution.frenchResult} · ${signalDbmText}`
        : resolution.frenchResult;
    }

    const dateSignalement = origin > 0 ? formatDateOnlySlash(origin) : '—';
    const dateCloture =
      resolution.isResolved && resolution.resolvedAt !== null
        ? formatDateOnlySlash(resolution.resolvedAt)
        : '—';

    const row: FrenchPdfRow = {
      faultId: fault.id,
      client: fault.customerName.trim() || '—',
      telephone: fault.phone2?.trim() || '—',
      mobile: mobiles.join(' / ') || '—',
      adresse,
      dateSignalement,
      dateCloture,
      outcomeKind: resolution.kind,
      resultatLabel: resolution.frenchResult,
      hasCheckmark,
      signalDbmText,
      resultatDisplay,
      observations: buildObservationText(fault, resolution.activeTransfer?.notes),
      isBacklogCarryover: origin < start,
    };

    // Order: resolved/handled in period first (newest closure first), then pending backlog (oldest first)
    const sortRank = resolution.isResolved ? 0 : 1;
    const sortTs = resolution.isResolved ? -(closureTs ?? origin) : origin;
    collected.push({ row, sortRank, sortTs });
  }

  collected.sort((a, b) => a.sortRank - b.sortRank || a.sortTs - b.sortTs);

  const periodWorkload = openingBacklogCount + reportedInPeriodCount;
  const completionRate =
    periodWorkload > 0 ? Math.min(100, Math.round((handledTotalCount / periodWorkload) * 100)) : 0;

  return {
    summary: {
      reportTitle: "Rapport d'activité FTTH",
      subtitle: 'NAVIO — FTTH Field Assistant',
      periodLabel: period.labelFr,
      shortPeriod: period.shortPeriodFr,
      generatedDate: formatDateOnlySlash(nowMs),
      filename: buildPdfFilename(period),
      totalRows: collected.length,
      reportedInPeriodCount,
      handledTotalCount,
      directCompletedCount,
      stCount,
      actelCount,
      otherTransferCount,
      pendingBacklogCount,
      completionRate,
    },
    rows: collected.map((c) => c.row),
  };
}

function needsCanvasText(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) > 255) return true;
  }
  return false;
}

function hasArabicScript(text: string): boolean {
  return /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(text);
}

function renderWrappedCanvasImage(
  text: string,
  widthPt: number,
  fontSizePt: number,
  lineHeightPt: number,
  color: string,
  bold = false
): { dataUrl: string; widthPt: number; heightPt: number; lineCount: number } | null {
  if (typeof document === 'undefined') return null;
  const scale = 3;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const isRtl = hasArabicScript(text);
  const fontFamily = 'Cairo, Tahoma, Arial, sans-serif';
  const fontSpec = `${bold ? '700' : '400'} ${fontSizePt * scale}px ${fontFamily}`;
  ctx.font = fontSpec;

  const maxW = Math.max(widthPt * scale, 24);
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const w of words) {
    const candidate = current ? `${current} ${w}` : w;
    if (ctx.measureText(candidate).width <= maxW) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      if (ctx.measureText(w).width <= maxW) {
        current = w;
      } else {
        // Hard-break overly long tokens
        let slice = '';
        for (const ch of w) {
          if (ctx.measureText(slice + ch).width <= maxW) {
            slice += ch;
          } else {
            if (slice) lines.push(slice);
            slice = ch;
          }
        }
        current = slice;
      }
    }
  }
  if (current) lines.push(current);
  if (lines.length === 0) lines.push('—');

  const heightPt = lines.length * lineHeightPt + 2;
  canvas.width = Math.ceil(widthPt * scale);
  canvas.height = Math.ceil(heightPt * scale);

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.font = fontSpec;
  ctx.fillStyle = color;
  ctx.textBaseline = 'top';
  ctx.direction = isRtl ? 'rtl' : 'ltr';
  ctx.textAlign = isRtl ? 'right' : 'left';

  const xPos = isRtl ? canvas.width - 2 : 0;
  lines.forEach((line, idx) => {
    ctx.fillText(line, xPos, Math.round(idx * lineHeightPt * scale + 1));
  });

  return {
    dataUrl: canvas.toDataURL('image/png'),
    widthPt,
    heightPt,
    lineCount: lines.length,
  };
}

function drawCheckmarkVector(doc: jsPDF, x: number, y: number, color: [number, number, number]) {
  doc.setDrawColor(color[0], color[1], color[2]);
  doc.setLineWidth(1.25);
  doc.line(x, y + 3.2, x + 2.1, y + 5.5);
  doc.line(x + 2.1, y + 5.5, x + 6.2, y + 0.6);
}

/**
 * Builds a real multi-page A4 landscape jsPDF document in 100% French.
 * Uses pure WinAnsi Helvetica for crisp French vector text, vector checkmark for ✓,
 * and high-DPI canvas strips strictly for cells containing non-Latin1/Arabic characters.
 */
export function buildFrenchPdfDocument(model: FrenchPdfReportModel): jsPDF {
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'pt',
    format: 'a4',
  });

  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const marginX = 28;
  const marginTop = 28;
  const marginBottom = 28;
  const usableW = pageW - marginX * 2;

  const cols: { key: keyof FrenchPdfRow | 'resultat'; header: string; width: number }[] = [
    { key: 'client', header: 'Client', width: 94 },
    { key: 'telephone', header: 'Téléphone', width: 70 },
    { key: 'mobile', header: 'Mobile', width: 76 },
    { key: 'adresse', header: 'Adresse', width: 90 },
    { key: 'dateSignalement', header: 'Date de signalisation', width: 96 },
    { key: 'dateCloture', header: 'Date clôture', width: 68 },
    { key: 'resultat', header: 'Résultat', width: 96 },
    { key: 'observations', header: 'Observations', width: usableW - (94 + 70 + 76 + 90 + 96 + 68 + 96) },
  ];

  const drawReportHeader = () => {
    doc.setFillColor(10, 22, 42);
    doc.roundedRect(marginX, marginTop, usableW, 52, 4, 4, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.text(model.summary.reportTitle, marginX + 14, marginTop + 21);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(148, 210, 230);
    doc.text(`${model.summary.subtitle}  |  ${model.summary.periodLabel}`, marginX + 14, marginTop + 38);

    doc.setTextColor(226, 232, 240);
    doc.setFontSize(8.5);
    doc.text(`Généré le ${model.summary.generatedDate}`, pageW - marginX - 14, marginTop + 22, {
      align: 'right',
    });
    doc.text(`${model.summary.totalRows} intervention(s)`, pageW - marginX - 14, marginTop + 37, {
      align: 'right',
    });

    // 6-box French summary strip
    const kpis: { label: string; value: string; accent: [number, number, number] }[] = [
      { label: 'Signalés (période)', value: String(model.summary.reportedInPeriodCount), accent: [14, 116, 144] },
      { label: 'Rétabli (direct)', value: String(model.summary.directCompletedCount), accent: [5, 150, 105] },
      { label: 'Transféré ST', value: String(model.summary.stCount), accent: [2, 132, 199] },
      { label: 'Transféré ACTEL', value: String(model.summary.actelCount), accent: [37, 99, 235] },
      { label: 'En attente', value: String(model.summary.pendingBacklogCount), accent: [217, 119, 6] },
      { label: 'Taux résolution', value: `${model.summary.completionRate}%`, accent: [15, 23, 42] },
    ];

    const kpiY = marginTop + 60;
    const gap = 8;
    const boxW = (usableW - gap * (kpis.length - 1)) / kpis.length;
    kpis.forEach((k, idx) => {
      const bx = marginX + idx * (boxW + gap);
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.75);
      doc.roundedRect(bx, kpiY, boxW, 38, 3, 3, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(12);
      doc.setTextColor(k.accent[0], k.accent[1], k.accent[2]);
      doc.text(k.value, bx + boxW / 2, kpiY + 17, { align: 'center' });

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(71, 85, 105);
      doc.text(k.label, bx + boxW / 2, kpiY + 30, { align: 'center' });
    });

    return kpiY + 48;
  };

  const drawTableHeader = (y: number) => {
    const headerH = 22;
    doc.setFillColor(226, 236, 245);
    doc.setDrawColor(180, 196, 212);
    doc.setLineWidth(0.6);
    doc.rect(marginX, y, usableW, headerH, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(15, 23, 42);

    let cx = marginX;
    for (const col of cols) {
      doc.text(col.header, cx + 5, y + 14);
      cx += col.width;
      if (cx < marginX + usableW - 1) {
        doc.line(cx, y, cx, y + headerH);
      }
    }
    return y + headerH;
  };

  let y = drawReportHeader();
  y = drawTableHeader(y);

  const fontSize = 8;
  const lineH = 10.5;
  const cellPadX = 5;
  const cellPadY = 5;

  if (model.rows.length === 0) {
    doc.setDrawColor(203, 213, 225);
    doc.rect(marginX, y, usableW, 34);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(100, 116, 139);
    doc.text('Aucune intervention enregistrée pour cette période.', marginX + usableW / 2, y + 20, {
      align: 'center',
    });
  } else {
    model.rows.forEach((row, rowIndex) => {
      // Pre-compute cell heights
      type PreparedCell =
        | { kind: 'winansi'; lines: string[]; lineCount: number }
        | { kind: 'canvas'; img: NonNullable<ReturnType<typeof renderWrappedCanvasImage>> }
        | { kind: 'resultat' };

      const preparedCells: PreparedCell[] = cols.map((col) => {
        if (col.key === 'resultat') return { kind: 'resultat' };
        const raw = String(row[col.key] ?? '—');
        const innerW = col.width - cellPadX * 2;
        if (needsCanvasText(raw)) {
          const img = renderWrappedCanvasImage(raw, innerW, fontSize, lineH, '#1e293b', false);
          if (img) return { kind: 'canvas', img };
        }
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(fontSize);
        const lines = doc.splitTextToSize(raw, innerW) as string[];
        return { kind: 'winansi', lines, lineCount: Math.max(1, lines.length) };
      });

      const maxLines = preparedCells.reduce((m, cell) => {
        if (cell.kind === 'resultat') return Math.max(m, row.signalDbmText && row.outcomeKind !== 'direct_completed' ? 2 : 1);
        if (cell.kind === 'canvas') return Math.max(m, cell.img.lineCount);
        return Math.max(m, cell.lineCount);
      }, 1);

      const rowH = Math.max(21, maxLines * lineH + cellPadY * 2);

      // Page break if needed
      if (y + rowH > pageH - marginBottom - 16) {
        doc.addPage();
        y = marginTop;
        y = drawTableHeader(y);
      }

      if (rowIndex % 2 === 1) {
        doc.setFillColor(248, 250, 252);
        doc.rect(marginX, y, usableW, rowH, 'F');
      }

      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.5);
      doc.rect(marginX, y, usableW, rowH, 'S');

      let cx = marginX;
      cols.forEach((col, cIdx) => {
        const cell = preparedCells[cIdx];
        if (cIdx > 0) {
          doc.setDrawColor(203, 213, 225);
          doc.line(cx, y, cx, y + rowH);
        }

        if (cell.kind === 'resultat') {
          const tx = cx + cellPadX;
          const ty = y + cellPadY + 7.5;

          if (row.outcomeKind === 'direct_completed') {
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(8);
            doc.setTextColor(5, 150, 105);
            doc.text('Rétabli', tx, ty);
            const labelW = doc.getTextWidth('Rétabli');
            drawCheckmarkVector(doc, tx + labelW + 4, ty - 5.5, [5, 150, 105]);
            if (row.signalDbmText) {
              doc.setFont('helvetica', 'normal');
              doc.setFontSize(7.6);
              doc.setTextColor(15, 23, 42);
              doc.text(row.signalDbmText, tx + labelW + 13, ty);
            }
          } else if (row.outcomeKind === 'pending') {
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(8);
            doc.setTextColor(180, 83, 9);
            doc.text('En attente', tx, ty);
            if (row.signalDbmText) {
              doc.setFont('helvetica', 'normal');
              doc.setFontSize(7.4);
              doc.setTextColor(71, 85, 105);
              doc.text(row.signalDbmText, tx, ty + lineH);
            }
          } else {
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(8);
            doc.setTextColor(3, 105, 161);
            const label = needsCanvasText(row.resultatLabel) ? 'Transféré' : row.resultatLabel;
            doc.text(label, tx, ty);
            if (row.signalDbmText) {
              doc.setFont('helvetica', 'normal');
              doc.setFontSize(7.4);
              doc.setTextColor(71, 85, 105);
              doc.text(row.signalDbmText, tx, ty + lineH);
            }
          }
        } else if (cell.kind === 'canvas') {
          doc.addImage(
            cell.img.dataUrl,
            'PNG',
            cx + cellPadX,
            y + cellPadY,
            cell.img.widthPt,
            cell.img.heightPt
          );
        } else {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(fontSize);
          doc.setTextColor(30, 41, 59);
          cell.lines.forEach((line, lIdx) => {
            doc.text(line, cx + cellPadX, y + cellPadY + 7.5 + lIdx * lineH);
          });
        }

        cx += col.width;
      });

      y += rowH;
    });
  }

  // Footers on all pages
  const pageCount = doc.getNumberOfPages();
  for (let p = 1; p <= pageCount; p += 1) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `NAVIO — Rapport officiel généré le ${model.summary.generatedDate}`,
      marginX,
      pageH - 14
    );
    doc.text(`Page ${p} / ${pageCount}`, pageW - marginX, pageH - 14, { align: 'right' });
  }

  return doc;
}

/**
 * Generates and saves a verified real PDF file:
 * - On installed Android APK: writes real PDF bytes into the public Download folder via MediaStore.Downloads
 *   and verifies the file before returning saved location + content URI.
 * - On web browser: preserves direct browser Blob PDF download via jsPDF.
 */
export async function exportFrenchPdfReport(
  model: FrenchPdfReportModel
): Promise<PdfExportResult> {
  const doc = buildFrenchPdfDocument(model);
  const pdfBuffer = doc.output('arraybuffer');
  const bytes = new Uint8Array(pdfBuffer);

  if (!isPdfMagicValid(bytes)) {
    throw new Error('INVALID_PDF_BYTES');
  }

  if (isAndroidNativeApp()) {
    const saved = await savePdfOnAndroidNative(pdfBuffer, model.summary.filename);
    return {
      saved: true,
      platform: 'android',
      fileName: saved.fileName,
      location: saved.location,
      uri: saved.uri,
      bytesWritten: saved.bytesWritten,
      method: saved.method,
    };
  }

  doc.save(model.summary.filename);
  return {
    saved: true,
    platform: 'browser',
    fileName: model.summary.filename,
    location: 'Téléchargements du navigateur',
    bytesWritten: bytes.byteLength,
    method: 'browser-blob-download',
  };
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildFrenchPrintableHtml(model: FrenchPdfReportModel): string {
  const rowsHtml = model.rows
    .map((r) => {
      let badgeHtml = '';
      if (r.outcomeKind === 'direct_completed') {
        badgeHtml = `<span class="res res-done">Rétabli &#10003;${r.signalDbmText ? ` <span class="dbm">${escapeHtml(r.signalDbmText)}</span>` : ''}</span>`;
      } else if (r.outcomeKind === 'pending') {
        badgeHtml = `<span class="res res-wait">En attente${r.signalDbmText ? ` <span class="dbm">· ${escapeHtml(r.signalDbmText)}</span>` : ''}</span>`;
      } else {
        badgeHtml = `<span class="res res-tr">${escapeHtml(r.resultatLabel)}${r.signalDbmText ? ` <span class="dbm">· ${escapeHtml(r.signalDbmText)}</span>` : ''}</span>`;
      }
      return `<tr>
        <td>${escapeHtml(r.client)}</td>
        <td class="mono">${escapeHtml(r.telephone)}</td>
        <td class="mono">${escapeHtml(r.mobile)}</td>
        <td>${escapeHtml(r.adresse)}</td>
        <td class="mono">${escapeHtml(r.dateSignalement)}</td>
        <td class="mono">${escapeHtml(r.dateCloture)}</td>
        <td>${badgeHtml}</td>
        <td>${escapeHtml(r.observations)}</td>
      </tr>`;
    })
    .join('');

  return `<!doctype html>
<html lang="fr" dir="ltr">
<head>
<meta charset="UTF-8">
<title>${escapeHtml(model.summary.reportTitle)}</title>
<style>
  @page { size: A4 landscape; margin: 12mm; }
  * { box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; color: #0f172a; margin: 0; font-size: 10px; line-height: 1.45; }
  .header { background: #0a162a; color: #fff; padding: 14px 16px; border-radius: 6px; display: flex; justify-content: space-between; align-items: center; }
  .header h1 { margin: 0; font-size: 17px; }
  .header .sub { color: #94d2e6; font-size: 10px; margin-top: 3px; }
  .header .meta { text-align: right; font-size: 10px; color: #e2e8f0; }
  .kpis { display: grid; grid-template-columns: repeat(6, 1fr); gap: 8px; margin: 10px 0 14px; }
  .kpi { border: 1px solid #cbd5e1; background: #f8fafc; border-radius: 5px; padding: 7px 6px; text-align: center; }
  .kpi b { display: block; font-size: 14px; color: #0e7490; }
  .kpi span { font-size: 9px; color: #475569; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border: 1px solid #cbd5e1; padding: 5px 6px; vertical-align: top; text-align: left; overflow-wrap: anywhere; }
  th { background: #e2ecf5; font-weight: bold; color: #0f172a; font-size: 9.5px; }
  tbody tr:nth-child(even) { background: #f8fafc; }
  .mono { font-variant-numeric: tabular-nums; white-space: nowrap; }
  .res { font-weight: bold; }
  .res-done { color: #059669; }
  .res-tr { color: #0369a1; }
  .res-wait { color: #b45309; }
  .dbm { color: #0f172a; font-weight: normal; }
  .footer { margin-top: 10px; font-size: 8.5px; color: #64748b; display: flex; justify-content: space-between; }
</style>
</head>
<body>
  <div class="header">
    <div>
      <h1>${escapeHtml(model.summary.reportTitle)}</h1>
      <div class="sub">${escapeHtml(model.summary.subtitle)} — ${escapeHtml(model.summary.periodLabel)}</div>
    </div>
    <div class="meta">
      <div>Généré le ${escapeHtml(model.summary.generatedDate)}</div>
      <div>${model.summary.totalRows} intervention(s)</div>
    </div>
  </div>
  <div class="kpis">
    <div class="kpi"><b>${model.summary.reportedInPeriodCount}</b><span>Signalés (période)</span></div>
    <div class="kpi"><b>${model.summary.directCompletedCount}</b><span>Rétabli (direct)</span></div>
    <div class="kpi"><b>${model.summary.stCount}</b><span>Transféré ST</span></div>
    <div class="kpi"><b>${model.summary.actelCount}</b><span>Transféré ACTEL</span></div>
    <div class="kpi"><b>${model.summary.pendingBacklogCount}</b><span>En attente</span></div>
    <div class="kpi"><b>${model.summary.completionRate}%</b><span>Taux résolution</span></div>
  </div>
  <table>
    <thead>
      <tr>
        <th>Client</th>
        <th>Téléphone</th>
        <th>Mobile</th>
        <th>Adresse</th>
        <th>Date de signalisation</th>
        <th>Date clôture</th>
        <th>Résultat</th>
        <th>Observations</th>
      </tr>
    </thead>
    <tbody>${rowsHtml || '<tr><td colspan="8">Aucune intervention enregistrée pour cette période.</td></tr>'}</tbody>
  </table>
  <div class="footer">
    <span>NAVIO — Rapport officiel généré le ${escapeHtml(model.summary.generatedDate)}</span>
    <span>${escapeHtml(model.summary.shortPeriod)}</span>
  </div>
</body>
</html>`;
}

/**
 * Triggers native browser print dialog via a hidden iframe (avoids window.open & window.alert).
 */
export function printFrenchPdfReport(model: FrenchPdfReportModel): boolean {
  if (typeof document === 'undefined') return false;
  const html = buildFrenchPrintableHtml(model);
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.opacity = '0';
  iframe.setAttribute('aria-hidden', 'true');
  document.body.appendChild(iframe);

  let removed = false;
  const cleanup = () => {
    if (removed) return;
    removed = true;
    if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
  };

  iframe.onload = () => {
    const win = iframe.contentWindow;
    if (!win) {
      cleanup();
      return;
    }
    const timer = setTimeout(cleanup, 15000);
    win.addEventListener(
      'afterprint',
      () => {
        clearTimeout(timer);
        cleanup();
      },
      { once: true }
    );
    try {
      win.focus();
      win.print();
    } catch {
      clearTimeout(timer);
      cleanup();
    }
  };

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!doc) {
    cleanup();
    return false;
  }
  doc.open();
  doc.write(html);
  doc.close();
  return true;
}
