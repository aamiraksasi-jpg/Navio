export interface CropRectPct {
  x: number; // 0..100
  y: number; // 0..100
  w: number; // 5..100
  h: number; // 5..100
}

export const FULL_CROP_RECT: CropRectPct = { x: 0, y: 0, w: 100, h: 100 };

function loadImageFromBlob(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Failed to decode image'));
    };
    img.src = url;
  });
}

/**
 * Applies rotation (0 / 90 / 180 / 270) followed by rectangular crop (in percentage of rotated image),
 * downscales safely if huge so mobile uploads stay fast and legible for AI analysis.
 */
export async function renderPreparedImageBlob(
  sourceBlob: Blob,
  rotationDeg: number,
  cropRect: CropRectPct = FULL_CROP_RECT,
  maxDimension = 2048
): Promise<{ blob: Blob; mimeType: 'image/jpeg'; width: number; height: number }> {
  const img = await loadImageFromBlob(sourceBlob);
  const normRot = ((rotationDeg % 360) + 360) % 360;
  const rotatedW = normRot === 90 || normRot === 270 ? img.naturalHeight : img.naturalWidth;
  const rotatedH = normRot === 90 || normRot === 270 ? img.naturalWidth : img.naturalHeight;

  const rotCanvas = document.createElement('canvas');
  rotCanvas.width = rotatedW;
  rotCanvas.height = rotatedH;
  const rCtx = rotCanvas.getContext('2d');
  if (!rCtx) throw new Error('Canvas 2D unavailable');

  rCtx.save();
  rCtx.translate(rotatedW / 2, rotatedH / 2);
  rCtx.rotate((normRot * Math.PI) / 180);
  rCtx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
  rCtx.restore();

  const sx = Math.max(0, Math.round((cropRect.x / 100) * rotatedW));
  const sy = Math.max(0, Math.round((cropRect.y / 100) * rotatedH));
  const sw = Math.max(16, Math.min(rotatedW - sx, Math.round((cropRect.w / 100) * rotatedW)));
  const sh = Math.max(16, Math.min(rotatedH - sy, Math.round((cropRect.h / 100) * rotatedH)));

  const scale = Math.min(1, maxDimension / Math.max(sw, sh));
  const outW = Math.max(16, Math.round(sw * scale));
  const outH = Math.max(16, Math.round(sh * scale));

  const outCanvas = document.createElement('canvas');
  outCanvas.width = outW;
  outCanvas.height = outH;
  const oCtx = outCanvas.getContext('2d');
  if (!oCtx) throw new Error('Canvas 2D unavailable');

  oCtx.fillStyle = '#ffffff';
  oCtx.fillRect(0, 0, outW, outH);
  oCtx.drawImage(rotCanvas, sx, sy, sw, sh, 0, 0, outW, outH);

  const blob = await new Promise<Blob>((resolve, reject) => {
    outCanvas.toBlob(
      (b) => {
        if (b) resolve(b);
        else reject(new Error('Failed to encode prepared image'));
      },
      'image/jpeg',
      0.9
    );
  });

  return { blob, mimeType: 'image/jpeg', width: outW, height: outH };
}

export function blobToRawBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read image'));
    reader.readAsDataURL(blob);
  });
}
