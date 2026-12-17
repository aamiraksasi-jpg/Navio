import { exportBackup } from './repo';
import { recordBackupCompleted, type BackupReminderState } from './backupReminder';

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function buildBackupFileName(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `navio-backup-${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}.json`;
}

export async function exportAndDownloadBackup(totalRecords: number): Promise<{
  fileName: string;
  reminderState: BackupReminderState;
}> {
  const blob = await exportBackup();
  const fileName = buildBackupFileName();
  triggerBlobDownload(blob, fileName);
  const reminderState = recordBackupCompleted(totalRecords, fileName);
  return { fileName, reminderState };
}
