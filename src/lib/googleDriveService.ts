export const NAVIO_DRIVE_FOLDER_NAME = 'NAVIO';
export const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
export const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';

export type DriveAutoBackupIntervalDays = 1 | 3 | 7 | 14 | 30;
export const DRIVE_INTERVAL_OPTIONS: DriveAutoBackupIntervalDays[] = [1, 3, 7, 14, 30];

export const DRIVE_BACKUP_SETTINGS_KEY = 'navio_drive_backup_settings_v1';
export const DRIVE_BACKUP_SETTINGS_EVENT = 'navio-drive-backup-settings-change';

const DAY_MS = 24 * 60 * 60 * 1000;
const DRIVE_FILE_ID_RE = /^[A-Za-z0-9_-]+$/;

export interface DriveFolder {
  id: string;
  name: string;
}

export interface DriveBackupAppProperties {
  navioApp?: string;
  navioVersion?: string;
  sha256?: string;
  byteSize?: string;
  recordCount?: string;
}

export interface DriveBackupFile {
  id: string;
  name: string;
  mimeType?: string;
  size?: string;
  md5Checksum?: string;
  createdTime?: string;
  modifiedTime?: string;
  appProperties?: DriveBackupAppProperties;
}

export interface DriveBackupVerificationResult {
  folder: DriveFolder;
  file: DriveBackupFile;
  sha256: string;
  byteSize: number;
  recordCount: number;
  verified: boolean;
}

export interface DriveDownloadVerificationResult {
  blob: Blob;
  file: File;
  sha256: string;
  byteSize: number;
  recordCount: number;
  integrityStatus: 'verified' | 'size_only';
}

export interface DriveBackupSettings {
  autoBackupEnabled: boolean;
  intervalDays: DriveAutoBackupIntervalDays;
  lastCloudBackupAt: number | null;
  lastCloudBackupFileId: string | null;
  lastCloudBackupFileName: string | null;
  lastCloudBackupSha256: string | null;
  lastCloudBackupSize: number | null;
  lastCloudBackupRecordCount: number | null;
}

const DEFAULT_DRIVE_SETTINGS: DriveBackupSettings = {
  autoBackupEnabled: false,
  intervalDays: 7,
  lastCloudBackupAt: null,
  lastCloudBackupFileId: null,
  lastCloudBackupFileName: null,
  lastCloudBackupSha256: null,
  lastCloudBackupSize: null,
  lastCloudBackupRecordCount: null,
};

export class DriveAuthError extends Error {
  constructor(message = 'Google Drive session expired') {
    super(message);
    this.name = 'DriveAuthError';
  }
}

export class DriveOfflineError extends Error {
  constructor(message = 'Device is offline') {
    super(message);
    this.name = 'DriveOfflineError';
  }
}

export class DriveIntegrityError extends Error {
  public readonly uploadedFileId?: string;
  constructor(message: string, uploadedFileId?: string) {
    super(message);
    this.name = 'DriveIntegrityError';
    this.uploadedFileId = uploadedFileId;
  }
}

export function isBrowserOnline(): boolean {
  if (typeof navigator === 'undefined') return true;
  return navigator.onLine !== false;
}

function assertOnline(): void {
  if (!isBrowserOnline()) {
    throw new DriveOfflineError();
  }
}

export function isValidDriveFileId(fileId: string): boolean {
  return typeof fileId === 'string' && DRIVE_FILE_ID_RE.test(fileId);
}

export function escapeDriveQueryLiteral(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export async function computeSha256Hex(input: ArrayBuffer | Uint8Array): Promise<string> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('SHA-256 checksum unavailable in this environment');
  }
  const buffer: ArrayBuffer =
    input instanceof ArrayBuffer
      ? input
      : input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength) as ArrayBuffer;
  const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
  const hashBytes = new Uint8Array(hashBuffer);
  let hex = '';
  for (let i = 0; i < hashBytes.length; i++) {
    hex += hashBytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export function formatByteSize(bytes: number | string | undefined | null): string {
  const num = typeof bytes === 'string' ? Number(bytes) : typeof bytes === 'number' ? bytes : NaN;
  if (!Number.isFinite(num) || num < 0) return '—';
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
  return `${(num / (1024 * 1024)).toFixed(2)} MB`;
}

export function parseAndValidateBackupPayload(text: string): {
  valid: boolean;
  recordCount: number;
  exportedAt: number | null;
  error?: string;
} {
  try {
    const parsed = JSON.parse(text) as {
      app?: unknown;
      exportedAt?: unknown;
      data?: Record<string, unknown>;
    };
    if (!parsed || parsed.app !== 'fibernexa' || !parsed.data || typeof parsed.data !== 'object') {
      return { valid: false, recordCount: 0, exportedAt: null, error: 'invalid_schema' };
    }
    const keys = [
      'customers',
      'faults',
      'visits',
      'neighborhoods',
      'faultTypes',
      'areas',
      'pbos',
      'scanSheets',
    ];
    let recordCount = 0;
    for (const key of keys) {
      const value = parsed.data[key];
      if (value !== undefined && value !== null && !Array.isArray(value)) {
        return { valid: false, recordCount: 0, exportedAt: null, error: 'invalid_collection' };
      }
      if (Array.isArray(value)) {
        recordCount += value.length;
      }
    }
    const exportedAt =
      typeof parsed.exportedAt === 'number' && Number.isFinite(parsed.exportedAt)
        ? parsed.exportedAt
        : null;
    return { valid: true, recordCount, exportedAt };
  } catch {
    return { valid: false, recordCount: 0, exportedAt: null, error: 'invalid_json' };
  }
}

async function driveFetch(
  url: string,
  token: string,
  init: RequestInit = {}
): Promise<Response> {
  assertOnline();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);

  const response = await fetch(url, {
    ...init,
    headers,
  });

  if (response.status === 401) {
    throw new DriveAuthError();
  }
  return response;
}

async function readErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { error?: { message?: string } };
    if (body?.error?.message) return body.error.message;
  } catch {
    // Ignore non-JSON error bodies
  }
  return fallback;
}

export async function ensureNavioFolder(token: string): Promise<DriveFolder> {
  const escapedName = escapeDriveQueryLiteral(NAVIO_DRIVE_FOLDER_NAME);
  const query = `name='${escapedName}' and mimeType='application/vnd.google-apps.folder' and trashed=false`;
  const params = new URLSearchParams({
    q: query,
    spaces: 'drive',
    fields: 'files(id,name)',
    orderBy: 'createdTime asc',
    pageSize: '10',
  });

  const searchRes = await driveFetch(`${DRIVE_API_BASE}/files?${params.toString()}`, token);
  if (!searchRes.ok) {
    throw new Error(await readErrorMessage(searchRes, 'Failed to search for NAVIO folder'));
  }

  const data = (await searchRes.json()) as { files?: DriveFolder[] };
  if (Array.isArray(data.files) && data.files.length > 0 && data.files[0].id) {
    return data.files[0];
  }

  const createRes = await driveFetch(`${DRIVE_API_BASE}/files?fields=id,name`, token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: NAVIO_DRIVE_FOLDER_NAME,
      mimeType: 'application/vnd.google-apps.folder',
    }),
  });

  if (!createRes.ok) {
    throw new Error(await readErrorMessage(createRes, 'Failed to create NAVIO folder'));
  }

  const folder = (await createRes.json()) as DriveFolder;
  if (!folder?.id || !isValidDriveFileId(folder.id)) {
    throw new Error('Invalid folder ID returned by Google Drive');
  }
  return folder;
}

const FILE_LIST_FIELDS = 'id,name,mimeType,size,md5Checksum,createdTime,modifiedTime,appProperties';

export async function getDriveFileMetadata(
  token: string,
  fileId: string
): Promise<DriveBackupFile> {
  if (!isValidDriveFileId(fileId)) {
    throw new Error('Invalid Drive file ID');
  }
  const params = new URLSearchParams({ fields: FILE_LIST_FIELDS });
  const res = await driveFetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?${params.toString()}`,
    token
  );
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, 'Failed to read backup metadata'));
  }
  return (await res.json()) as DriveBackupFile;
}

export async function uploadVerifiedBackupToDrive(
  token: string,
  blob: Blob,
  fileName: string,
  expectedRecordCount?: number
): Promise<DriveBackupVerificationResult> {
  // 1. Validate backup JSON structure and compute SHA-256 + byte size locally first.
  const arrayBuffer = await blob.arrayBuffer();
  const text = new TextDecoder().decode(arrayBuffer);
  const validation = parseAndValidateBackupPayload(text);
  if (!validation.valid) {
    throw new DriveIntegrityError('Backup JSON validation failed before upload');
  }

  const byteSize = arrayBuffer.byteLength;
  const sha256 = await computeSha256Hex(arrayBuffer);
  const recordCount =
    typeof expectedRecordCount === 'number' && Number.isFinite(expectedRecordCount)
      ? expectedRecordCount
      : validation.recordCount;

  // 2. Ensure dedicated NAVIO folder exists.
  const folder = await ensureNavioFolder(token);

  // 3. Build multipart/related body with metadata + JSON blob.
  const metadata = {
    name: fileName,
    mimeType: 'application/json',
    parents: [folder.id],
    appProperties: {
      navioApp: 'fibernexa',
      navioVersion: '1',
      sha256,
      byteSize: String(byteSize),
      recordCount: String(recordCount),
    },
  };

  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
  form.append('file', new Blob([arrayBuffer], { type: 'application/json' }), fileName);

  const uploadParams = new URLSearchParams({
    uploadType: 'multipart',
    fields: FILE_LIST_FIELDS,
  });

  const uploadRes = await driveFetch(
    `${DRIVE_UPLOAD_BASE}/files?${uploadParams.toString()}`,
    token,
    {
      method: 'POST',
      body: form,
    }
  );

  if (!uploadRes.ok) {
    throw new Error(await readErrorMessage(uploadRes, 'Failed to upload backup to Google Drive'));
  }

  const uploaded = (await uploadRes.json()) as DriveBackupFile;
  if (!uploaded?.id || !isValidDriveFileId(uploaded.id)) {
    throw new DriveIntegrityError('Google Drive did not return a valid file ID');
  }

  // 4. Verify completeness: confirm remote file size and stored SHA-256 property match exactly.
  const verifiedMeta =
    uploaded.size !== undefined && uploaded.appProperties?.sha256
      ? uploaded
      : await getDriveFileMetadata(token, uploaded.id);

  const remoteSize = Number(verifiedMeta.size);
  if (!Number.isFinite(remoteSize) || remoteSize !== byteSize) {
    throw new DriveIntegrityError(
      `Uploaded size mismatch (local ${byteSize} B vs Drive ${verifiedMeta.size ?? 'unknown'} B)`,
      uploaded.id
    );
  }

  if (verifiedMeta.appProperties?.sha256 && verifiedMeta.appProperties.sha256 !== sha256) {
    throw new DriveIntegrityError('Uploaded checksum metadata mismatch', uploaded.id);
  }

  return {
    folder,
    file: verifiedMeta,
    sha256,
    byteSize,
    recordCount,
    verified: true,
  };
}

export async function listDriveBackups(
  token: string,
  folderId: string
): Promise<DriveBackupFile[]> {
  if (!isValidDriveFileId(folderId)) {
    throw new Error('Invalid NAVIO folder ID');
  }
  const escapedId = escapeDriveQueryLiteral(folderId);
  const query = `'${escapedId}' in parents and mimeType='application/json' and trashed=false`;
  const params = new URLSearchParams({
    q: query,
    spaces: 'drive',
    fields: `files(${FILE_LIST_FIELDS})`,
    orderBy: 'createdTime desc',
    pageSize: '50',
  });

  const res = await driveFetch(`${DRIVE_API_BASE}/files?${params.toString()}`, token);
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, 'Failed to list Google Drive backups'));
  }
  const data = (await res.json()) as { files?: DriveBackupFile[] };
  return Array.isArray(data.files) ? data.files : [];
}

export async function downloadAndVerifyDriveBackup(
  token: string,
  fileMeta: DriveBackupFile
): Promise<DriveDownloadVerificationResult> {
  if (!isValidDriveFileId(fileMeta.id)) {
    throw new Error('Invalid Drive file ID');
  }

  const res = await driveFetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileMeta.id)}?alt=media`,
    token
  );
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, 'Failed to download backup from Google Drive'));
  }

  const arrayBuffer = await res.arrayBuffer();
  const downloadedSize = arrayBuffer.byteLength;

  if (fileMeta.size !== undefined) {
    const expectedSize = Number(fileMeta.size);
    if (Number.isFinite(expectedSize) && expectedSize !== downloadedSize) {
      throw new DriveIntegrityError(
        `Downloaded size mismatch (expected ${expectedSize} B, got ${downloadedSize} B)`
      );
    }
  }

  const sha256 = await computeSha256Hex(arrayBuffer);
  const expectedSha256 = fileMeta.appProperties?.sha256;
  let integrityStatus: 'verified' | 'size_only' = 'size_only';

  if (expectedSha256) {
    if (sha256 !== expectedSha256) {
      throw new DriveIntegrityError('Downloaded backup checksum does not match');
    }
    integrityStatus = 'verified';
  }

  const text = new TextDecoder().decode(arrayBuffer);
  const validation = parseAndValidateBackupPayload(text);
  if (!validation.valid) {
    throw new DriveIntegrityError('Downloaded file is not a valid NAVIO backup');
  }

  const blob = new Blob([arrayBuffer], { type: 'application/json' });
  const fileName = fileMeta.name || 'navio-drive-backup.json';
  const file = new File([blob], fileName, { type: 'application/json' });

  return {
    blob,
    file,
    sha256,
    byteSize: downloadedSize,
    recordCount: validation.recordCount,
    integrityStatus,
  };
}

export async function deleteDriveBackup(token: string, fileId: string): Promise<void> {
  if (!isValidDriveFileId(fileId)) {
    throw new Error('Invalid Drive file ID');
  }
  const res = await driveFetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`,
    token,
    { method: 'DELETE' }
  );
  if (!res.ok && res.status !== 204) {
    throw new Error(await readErrorMessage(res, 'Failed to delete backup from Google Drive'));
  }
}

// ---------- Drive Auto-Backup Settings (NO tokens stored here) ----------
function isValidDriveInterval(val: unknown): val is DriveAutoBackupIntervalDays {
  return val === 1 || val === 3 || val === 7 || val === 14 || val === 30;
}

export function sanitizeDriveBackupSettings(raw: unknown): DriveBackupSettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_DRIVE_SETTINGS };
  const p = raw as Partial<DriveBackupSettings>;
  return {
    autoBackupEnabled:
      typeof p.autoBackupEnabled === 'boolean'
        ? p.autoBackupEnabled
        : DEFAULT_DRIVE_SETTINGS.autoBackupEnabled,
    intervalDays: isValidDriveInterval(p.intervalDays)
      ? p.intervalDays
      : DEFAULT_DRIVE_SETTINGS.intervalDays,
    lastCloudBackupAt:
      typeof p.lastCloudBackupAt === 'number' && Number.isFinite(p.lastCloudBackupAt)
        ? p.lastCloudBackupAt
        : null,
    lastCloudBackupFileId:
      typeof p.lastCloudBackupFileId === 'string' && isValidDriveFileId(p.lastCloudBackupFileId)
        ? p.lastCloudBackupFileId
        : null,
    lastCloudBackupFileName:
      typeof p.lastCloudBackupFileName === 'string' && p.lastCloudBackupFileName.trim()
        ? p.lastCloudBackupFileName
        : null,
    lastCloudBackupSha256:
      typeof p.lastCloudBackupSha256 === 'string' && /^[a-f0-9]{64}$/i.test(p.lastCloudBackupSha256)
        ? p.lastCloudBackupSha256.toLowerCase()
        : null,
    lastCloudBackupSize:
      typeof p.lastCloudBackupSize === 'number' &&
      Number.isFinite(p.lastCloudBackupSize) &&
      p.lastCloudBackupSize >= 0
        ? p.lastCloudBackupSize
        : null,
    lastCloudBackupRecordCount:
      typeof p.lastCloudBackupRecordCount === 'number' &&
      Number.isFinite(p.lastCloudBackupRecordCount) &&
      p.lastCloudBackupRecordCount >= 0
        ? p.lastCloudBackupRecordCount
        : null,
  };
}

export function loadDriveBackupSettings(): DriveBackupSettings {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { ...DEFAULT_DRIVE_SETTINGS };
  }
  try {
    const raw = window.localStorage.getItem(DRIVE_BACKUP_SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_DRIVE_SETTINGS };
    return sanitizeDriveBackupSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_DRIVE_SETTINGS };
  }
}

export function saveDriveBackupSettings(next: DriveBackupSettings): DriveBackupSettings {
  const sanitized = sanitizeDriveBackupSettings(next);
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(DRIVE_BACKUP_SETTINGS_KEY, JSON.stringify(sanitized));
      window.dispatchEvent(new CustomEvent(DRIVE_BACKUP_SETTINGS_EVENT, { detail: sanitized }));
    } catch {
      // Ignore quota or private mode failures
    }
  }
  return sanitized;
}

export function updateDriveBackupSettings(
  patch: Partial<Pick<DriveBackupSettings, 'autoBackupEnabled' | 'intervalDays'>>
): DriveBackupSettings {
  const current = loadDriveBackupSettings();
  return saveDriveBackupSettings({
    ...current,
    ...patch,
    intervalDays:
      patch.intervalDays && isValidDriveInterval(patch.intervalDays)
        ? patch.intervalDays
        : current.intervalDays,
  });
}

export function recordDriveBackupSuccess(
  result: DriveBackupVerificationResult,
  now = Date.now()
): DriveBackupSettings {
  const current = loadDriveBackupSettings();
  return saveDriveBackupSettings({
    ...current,
    lastCloudBackupAt: now,
    lastCloudBackupFileId: result.file.id,
    lastCloudBackupFileName: result.file.name,
    lastCloudBackupSha256: result.sha256,
    lastCloudBackupSize: result.byteSize,
    lastCloudBackupRecordCount: result.recordCount,
  });
}

export function isDriveAutoBackupDue(
  settings: DriveBackupSettings,
  totalRecords: number,
  now = Date.now()
): boolean {
  if (!settings.autoBackupEnabled || totalRecords <= 0) return false;
  if (!settings.lastCloudBackupAt) return true;
  return now - settings.lastCloudBackupAt >= settings.intervalDays * DAY_MS;
}
