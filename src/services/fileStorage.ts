import { createId, db, logActivity, type MyWorkManagerDatabase } from '../db/database';
import type { AttachmentRecord } from '../db/types';
import { computeBlobSha256 } from './cryptoUtils';

export const SUPPORTED_EXTENSIONS = [
  'pdf',
  'doc',
  'docx',
  'xls',
  'xlsx',
  'csv',
  'jpg',
  'jpeg',
  'png',
  'webp',
  'zip',
  'txt',
] as const;

export type SupportedExtension = (typeof SUPPORTED_EXTENSIONS)[number];

const EXTENSION_MIME_MAP: Record<SupportedExtension, string> = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  zip: 'application/zip',
  txt: 'text/plain',
};

export type AttachmentCategory = 'all' | 'pdf' | 'image' | 'word' | 'spreadsheet' | 'archive' | 'text';

export function getFileExtension(fileName: string): string {
  const parts = fileName.toLowerCase().split('.');
  return parts.length > 1 ? parts.pop() || '' : '';
}

export function isSupportedFile(fileName: string): boolean {
  const ext = getFileExtension(fileName);
  return (SUPPORTED_EXTENSIONS as readonly string[]).includes(ext);
}

export function resolveMimeType(fileName: string, reportedMimeType: string): string {
  if (reportedMimeType && reportedMimeType !== 'application/octet-stream') {
    return reportedMimeType;
  }
  const ext = getFileExtension(fileName) as SupportedExtension;
  return EXTENSION_MIME_MAP[ext] || reportedMimeType || 'application/octet-stream';
}

export function getAttachmentCategory(mimeType: string, fileName: string): Exclude<AttachmentCategory, 'all'> {
  const ext = getFileExtension(fileName);
  if (mimeType === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (mimeType.startsWith('image/') || ['jpg', 'jpeg', 'png', 'webp'].includes(ext)) return 'image';
  if (['doc', 'docx'].includes(ext) || mimeType.includes('word')) return 'word';
  if (['xls', 'xlsx', 'csv'].includes(ext) || mimeType.includes('spreadsheet') || mimeType.includes('excel') || mimeType === 'text/csv') {
    return 'spreadsheet';
  }
  if (ext === 'zip' || mimeType.includes('zip')) return 'archive';
  return 'text';
}

export function isPreviewableAttachment(mimeType: string, fileName: string): 'image' | 'pdf' | 'text' | 'none' {
  const cat = getAttachmentCategory(mimeType, fileName);
  if (cat === 'image') return 'image';
  if (cat === 'pdf') return 'pdf';
  if (cat === 'text' || getFileExtension(fileName) === 'csv') return 'text';
  return 'none';
}

export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1);
  return `${(bytes / Math.pow(k, i)).toFixed(i === 0 ? 0 : 1)} ${sizes[i]}`;
}

export interface UploadProgressEvent {
  fileIndex: number;
  totalFiles: number;
  fileName: string;
  percent: number;
}

export interface UploadResult {
  uploaded: AttachmentRecord[];
  errors: Array<{ fileName: string; reason: string }>;
}

/**
 * Stores multiple files directly as Blob objects inside IndexedDB attachments table.
 * Validates project existence and supported extensions, computes SHA-256, and updates atomically.
 */
export async function uploadAttachmentsToProject(
  projectId: string,
  files: File[] | Array<{ name: string; type: string; blob: Blob; description?: string }>,
  description = '',
  onProgress?: (progress: UploadProgressEvent) => void,
  targetDb: MyWorkManagerDatabase = db
): Promise<UploadResult> {
  const project = await targetDb.projects.get(projectId);
  if (!project) {
    throw new Error(`Project "${projectId}" does not exist. Cannot attach files to an unknown project.`);
  }

  const uploaded: AttachmentRecord[] = [];
  const errors: Array<{ fileName: string; reason: string }> = [];
  const totalFiles = files.length;

  for (let i = 0; i < totalFiles; i++) {
    const item = files[i];
    const fileName = item instanceof File ? item.name : item.name;
    const rawBlob: Blob = item instanceof File ? item : item.blob;
    const rawMime = item instanceof File ? item.type : item.type;
    const itemDesc = item instanceof File ? description : item.description ?? description;

    onProgress?.({
      fileIndex: i + 1,
      totalFiles,
      fileName,
      percent: Math.round((i / Math.max(totalFiles, 1)) * 100),
    });

    if (!isSupportedFile(fileName)) {
      errors.push({
        fileName,
        reason: `Unsupported file format (.${getFileExtension(fileName) || 'unknown'}). Allowed: ${SUPPORTED_EXTENSIONS.join(', ').toUpperCase()}.`,
      });
      continue;
    }

    try {
      const mimeType = resolveMimeType(fileName, rawMime);
      // Normalize into a standalone Blob with explicit MIME type so IndexedDB persists cleanly
      const buffer = await rawBlob.arrayBuffer();
      const storedBlob = new Blob([buffer], { type: mimeType });
      const sha256 = await computeBlobSha256(storedBlob);
      const attachmentId = createId('att');
      const now = new Date().toISOString();

      const record: AttachmentRecord = {
        attachmentId,
        projectId,
        originalFileName: fileName,
        displayName: fileName,
        mimeType,
        fileSize: storedBlob.size,
        uploadDate: now,
        fileBlob: storedBlob,
        description: itemDesc.trim(),
        sha256,
      };

      await targetDb.transaction('rw', [targetDb.attachments, targetDb.projects, targetDb.activityLogs], async () => {
        const currentProj = await targetDb.projects.get(projectId);
        if (!currentProj) {
          throw new Error(`Project "${projectId}" was deleted before upload completed.`);
        }
        await targetDb.attachments.add(record);
        await targetDb.projects.update(projectId, { updatedAt: now });
        await logActivity(
          'attachment',
          attachmentId,
          'create',
          `Uploaded "${fileName}" (${formatBytes(storedBlob.size)}) to project "${currentProj.title}"`,
          targetDb
        );
      });

      uploaded.push(record);
    } catch (err) {
      errors.push({
        fileName,
        reason: err instanceof Error ? err.message : 'Failed to store file in IndexedDB.',
      });
    }

    onProgress?.({
      fileIndex: i + 1,
      totalFiles,
      fileName,
      percent: Math.round(((i + 1) / Math.max(totalFiles, 1)) * 100),
    });
  }

  return { uploaded, errors };
}

export async function renameAttachment(
  attachmentId: string,
  newDisplayName: string,
  description?: string,
  targetDb: MyWorkManagerDatabase = db
): Promise<void> {
  const trimmed = newDisplayName.trim();
  if (!trimmed) {
    throw new Error('Display name cannot be empty.');
  }

  await targetDb.transaction('rw', [targetDb.attachments, targetDb.activityLogs], async () => {
    const existing = await targetDb.attachments.get(attachmentId);
    if (!existing) throw new Error('Attachment not found.');

    const updates: Partial<AttachmentRecord> = { displayName: trimmed };
    if (description !== undefined) {
      updates.description = description.trim();
    }

    await targetDb.attachments.update(attachmentId, updates);
    await logActivity(
      'attachment',
      attachmentId,
      'update',
      `Renamed attachment "${existing.displayName}" to "${trimmed}"`,
      targetDb
    );
  });
}

export async function deleteAttachments(
  attachmentIds: string[],
  targetDb: MyWorkManagerDatabase = db
): Promise<number> {
  if (attachmentIds.length === 0) return 0;

  let deletedCount = 0;
  await targetDb.transaction('rw', [targetDb.attachments, targetDb.activityLogs], async () => {
    for (const id of attachmentIds) {
      const existing = await targetDb.attachments.get(id);
      if (existing) {
        await targetDb.attachments.delete(id);
        await logActivity(
          'attachment',
          id,
          'delete',
          `Deleted attachment "${existing.originalFileName}" (${formatBytes(existing.fileSize)})`,
          targetDb
        );
        deletedCount++;
      }
    }
  });
  return deletedCount;
}

export function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
