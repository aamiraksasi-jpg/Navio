import { Capacitor, registerPlugin } from '@capacitor/core';

export interface NativePdfSaveResult {
  saved: boolean;
  uri: string;
  fileName: string;
  location: string;
  relativePath: string;
  bytesWritten: number;
  method: string;
}

interface NavioPdfExportPlugin {
  savePdf(options: { base64Data: string; fileName: string }): Promise<NativePdfSaveResult>;
  openPdf(options: { uri: string }): Promise<{ opened: boolean }>;
  sharePdf(options: { uri: string; title?: string }): Promise<{ shared: boolean }>;
}

const NavioPdfExport = registerPlugin<NavioPdfExportPlugin>('NavioPdfExport');

export function isAndroidNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export function isPdfMagicValid(bytes: Uint8Array): boolean {
  if (bytes.length < 8) return false;
  // ASCII "%PDF-"
  return (
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  );
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(''));
}

export async function savePdfOnAndroidNative(
  pdfBuffer: ArrayBuffer,
  fileName: string
): Promise<NativePdfSaveResult> {
  const bytes = new Uint8Array(pdfBuffer);
  if (!isPdfMagicValid(bytes)) {
    throw new Error('INVALID_PDF_BYTES');
  }
  if (!Capacitor.isPluginAvailable('NavioPdfExport')) {
    throw new Error('NATIVE_PLUGIN_UNAVAILABLE');
  }

  const base64Data = arrayBufferToBase64(pdfBuffer);
  const result = await NavioPdfExport.savePdf({ base64Data, fileName });

  if (!result || result.saved !== true || !result.fileName || !(result.bytesWritten > 0)) {
    throw new Error('SAVE_VERIFICATION_FAILED');
  }
  return result;
}

export async function openSavedPdfOnAndroid(uri: string): Promise<void> {
  if (!uri) throw new Error('INVALID_URI');
  await NavioPdfExport.openPdf({ uri });
}

export async function shareSavedPdfOnAndroid(uri: string, title?: string): Promise<void> {
  if (!uri) throw new Error('INVALID_URI');
  await NavioPdfExport.sharePdf({ uri, title });
}
