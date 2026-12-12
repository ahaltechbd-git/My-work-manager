import JSZip from 'jszip';
import { createId, db, logActivity, type MyWorkManagerDatabase } from '../db/database';
import type {
  ActivityLog,
  AppSetting,
  AttachmentRecord,
  Customer,
  Issue,
  NoteItem,
  Payment,
  Project,
  ScheduleItem,
} from '../db/types';
import { computeArrayBufferSha256, computeBlobSha256 } from './cryptoUtils';

export const APP_NAME = 'My Work Manager';
export const APP_VERSION = '1.0.0';
export const BACKUP_FORMAT_VERSION = '1.0';
export const SUPPORTED_BACKUP_VERSIONS = ['1.0'];

export interface BackupMetadata {
  appName: string;
  appVersion: string;
  backupFormatVersion: string;
  createdAt: string;
  totalProjects: number;
  totalCustomers: number;
  totalPayments: number;
  totalAttachments: number;
  totalIssues: number;
  totalSchedules: number;
  totalNotes: number;
  totalSettings: number;
  totalActivityLogs: number;
  totalAttachmentBytes: number;
  totalBackupSize: number;
}

export interface SerializedAttachmentMeta {
  attachmentId: string;
  projectId: string;
  originalFileName: string;
  displayName: string;
  mimeType: string;
  fileSize: number;
  uploadDate: string;
  description: string;
  sha256: string;
  archivePath: string;
}

export interface BackupDataPayload {
  projects: Project[];
  customers: Customer[];
  payments: Payment[];
  attachments: SerializedAttachmentMeta[];
  issues: Issue[];
  schedules: ScheduleItem[];
  notes: NoteItem[];
  settings: AppSetting[];
  activityLogs: ActivityLog[];
}

export interface BackupManifest {
  metadata: BackupMetadata;
  data: BackupDataPayload;
}

export interface BackupCreationResult {
  blob: Blob;
  fileName: string;
  manifest: BackupManifest;
  sizeBytes: number;
}

export interface BackupProgress {
  stage: string;
  percent: number;
}

export type MergeResolutionChoice = 'keep_existing' | 'overwrite_with_backup' | 'keep_both';

export type ConflictTableName =
  | 'projects'
  | 'customers'
  | 'payments'
  | 'attachments'
  | 'issues'
  | 'schedules'
  | 'notes'
  | 'settings'
  | 'activityLogs';

export interface MergeConflictItem {
  conflictKey: string; // `${table}:${recordId}`
  table: ConflictTableName;
  recordId: string;
  label: string;
  isFinancial: boolean;
  identical: boolean;
  existingSummary: string;
  incomingSummary: string;
  existingRecord: Record<string, unknown>;
  incomingRecord: Record<string, unknown>;
}

export interface VerifiedAttachmentEntry {
  meta: SerializedAttachmentMeta;
  blob: Blob;
  sha256Verified: boolean;
  computedSha256: string;
  sizeMatches: boolean;
}

export interface BackupInspectionResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  relationshipIssues: string[];
  manifest: BackupManifest | null;
  verifiedAttachments: VerifiedAttachmentEntry[];
  estimatedStorageBytes: number;
  conflicts: MergeConflictItem[];
  fileName: string;
  archiveSizeBytes: number;
}

export interface RestoreOutcome {
  success: boolean;
  mode: 'full_replace' | 'merge';
  safetyBackupBlob?: Blob;
  safetyBackupFileName?: string;
  restoredCounts: Record<ConflictTableName, number>;
  verificationPassed: boolean;
  verificationErrors: string[];
  error?: string;
}

function sanitizeZipSegment(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_');
}

function formatBackupFileName(prefix = 'MyWorkManager_Backup'): string {
  const d = new Date();
  const stamp = [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
    '_',
    String(d.getHours()).padStart(2, '0'),
    String(d.getMinutes()).padStart(2, '0'),
    String(d.getSeconds()).padStart(2, '0'),
  ].join('');
  return `${prefix}_${stamp}.mwmbak`;
}

/**
 * Creates a complete, non-destructive .mwmbak backup archive of MyWorkManagerDB.
 * Reads all 9 tables inside a read-only transaction so the live database is never mutated.
 */
export async function createFullBackup(
  options: { filePrefix?: string; onProgress?: (p: BackupProgress) => void } = {},
  targetDb: MyWorkManagerDatabase = db
): Promise<BackupCreationResult> {
  const { filePrefix = 'MyWorkManager_Backup', onProgress } = options;
  onProgress?.({ stage: 'Reading local database tables...', percent: 10 });

  const snapshot = await targetDb.transaction(
    'r',
    [
      targetDb.projects,
      targetDb.customers,
      targetDb.payments,
      targetDb.attachments,
      targetDb.issues,
      targetDb.schedules,
      targetDb.notes,
      targetDb.settings,
      targetDb.activityLogs,
    ],
    async () => {
      const [projects, customers, payments, attachments, issues, schedules, notes, settings, activityLogs] =
        await Promise.all([
          targetDb.projects.toArray(),
          targetDb.customers.toArray(),
          targetDb.payments.toArray(),
          targetDb.attachments.toArray(),
          targetDb.issues.toArray(),
          targetDb.schedules.toArray(),
          targetDb.notes.toArray(),
          targetDb.settings.toArray(),
          targetDb.activityLogs.toArray(),
        ]);

      return { projects, customers, payments, attachments, issues, schedules, notes, settings, activityLogs };
    }
  );

  const zip = new JSZip();
  const serializedAttachments: SerializedAttachmentMeta[] = [];
  let totalAttachmentBytes = 0;

  const totalAtt = snapshot.attachments.length;
  for (let i = 0; i < totalAtt; i++) {
    const att = snapshot.attachments[i];
    onProgress?.({
      stage: `Hashing and packing attachment ${i + 1} of ${totalAtt}: ${att.originalFileName}`,
      percent: 15 + Math.round(((i + 1) / Math.max(totalAtt, 1)) * 55),
    });

    const buffer = await att.fileBlob.arrayBuffer();
    const sha256 = await computeArrayBufferSha256(buffer);
    const archivePath = `files/${att.attachmentId}/${sanitizeZipSegment(att.originalFileName)}`;

    zip.file(archivePath, buffer, { binary: true });
    totalAttachmentBytes += buffer.byteLength;

    serializedAttachments.push({
      attachmentId: att.attachmentId,
      projectId: att.projectId,
      originalFileName: att.originalFileName,
      displayName: att.displayName || att.originalFileName,
      mimeType: att.mimeType,
      fileSize: buffer.byteLength,
      uploadDate: att.uploadDate,
      description: att.description || '',
      sha256,
      archivePath,
    });
  }

  onProgress?.({ stage: 'Generating manifest and compressing .mwmbak archive...', percent: 75 });

  const basePayload: BackupDataPayload = {
    projects: snapshot.projects,
    customers: snapshot.customers,
    payments: snapshot.payments,
    attachments: serializedAttachments,
    issues: snapshot.issues,
    schedules: snapshot.schedules,
    notes: snapshot.notes,
    settings: snapshot.settings,
    activityLogs: snapshot.activityLogs,
  };

  const manifestDraft: BackupManifest = {
    metadata: {
      appName: APP_NAME,
      appVersion: APP_VERSION,
      backupFormatVersion: BACKUP_FORMAT_VERSION,
      createdAt: new Date().toISOString(),
      totalProjects: snapshot.projects.length,
      totalCustomers: snapshot.customers.length,
      totalPayments: snapshot.payments.length,
      totalAttachments: serializedAttachments.length,
      totalIssues: snapshot.issues.length,
      totalSchedules: snapshot.schedules.length,
      totalNotes: snapshot.notes.length,
      totalSettings: snapshot.settings.length,
      totalActivityLogs: snapshot.activityLogs.length,
      totalAttachmentBytes,
      totalBackupSize: 0,
    },
    data: basePayload,
  };

  const approxJsonBytes = new Blob([JSON.stringify(manifestDraft)]).size;
  manifestDraft.metadata.totalBackupSize = approxJsonBytes + totalAttachmentBytes;

  zip.file('manifest.json', JSON.stringify(manifestDraft, null, 2));

  const blob = await zip.generateAsync(
    {
      type: 'blob',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    },
    (meta) => {
      onProgress?.({
        stage: `Compressing archive (${Math.round(meta.percent)}%)...`,
        percent: 75 + Math.round(meta.percent * 0.24),
      });
    }
  );

  // Update metadata in returned manifest with exact compressed archive size
  manifestDraft.metadata.totalBackupSize = blob.size;
  onProgress?.({ stage: 'Backup archive ready', percent: 100 });

  return {
    blob,
    fileName: formatBackupFileName(filePrefix),
    manifest: manifestDraft,
    sizeBytes: blob.size,
  };
}

export async function recordBackupCompleted(
  fileName: string,
  sizeBytes: number,
  targetDb: MyWorkManagerDatabase = db
): Promise<void> {
  const now = new Date().toISOString();
  await targetDb.transaction('rw', [targetDb.settings, targetDb.activityLogs], async () => {
    const existing = await targetDb.settings.where('key').equals('lastBackupDate').first();
    if (existing) {
      await targetDb.settings.update(existing.id, { value: now, updatedAt: now });
    } else {
      await targetDb.settings.add({
        id: 'set_lastBackupDate',
        key: 'lastBackupDate',
        value: now,
        updatedAt: now,
      });
    }
    await logActivity(
      'backup',
      'archive',
      'backup',
      `Created local backup "${fileName}" (${sizeBytes} bytes)`,
      targetDb
    );
  });
}

function summarizeRecord(table: ConflictTableName, rec: Record<string, unknown>): string {
  switch (table) {
    case 'projects':
      return `${String(rec.title ?? '')} · Budget: ${Number(rec.budgetAmount ?? 0).toFixed(2)} · Status: ${String(rec.status ?? '')}`;
    case 'customers':
      return `${String(rec.name ?? '')} (${String(rec.company ?? 'Personal')})`;
    case 'payments':
      return `Amount: ${Number(rec.amount ?? 0).toFixed(2)} · ${String(rec.paymentDate ?? '')} · ${String(rec.status ?? '')} · Ref: ${String(rec.reference ?? '—')}`;
    case 'attachments':
      return `${String(rec.originalFileName ?? '')} (${Number(rec.fileSize ?? 0)} bytes)`;
    case 'issues':
      return `${String(rec.title ?? '')} · ${String(rec.priority ?? '')} · ${String(rec.status ?? '')}`;
    case 'schedules':
      return `${String(rec.title ?? '')} · ${String(rec.scheduledDate ?? '')} ${String(rec.scheduledTime ?? '')}`;
    case 'notes':
      return `${String(rec.title ?? '')}`;
    case 'settings':
      return `${String(rec.key ?? '')} = ${String(rec.value ?? '')}`;
    case 'activityLogs':
      return `${String(rec.summary ?? '')}`;
  }
}

function getRecordId(table: ConflictTableName, rec: Record<string, unknown>): string {
  return table === 'attachments' ? String(rec.attachmentId ?? '') : String(rec.id ?? '');
}

function areRecordsEqual(table: ConflictTableName, a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  if (table === 'attachments') {
    return (
      a.projectId === b.projectId &&
      a.originalFileName === b.originalFileName &&
      a.displayName === b.displayName &&
      a.mimeType === b.mimeType &&
      a.fileSize === b.fileSize &&
      a.description === b.description &&
      a.sha256 === b.sha256
    );
  }
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Inspects and validates a .mwmbak file BEFORE restoring:
 * - Parses ZIP & JSON manifest
 * - Checks backupFormatVersion
 * - Verifies all embedded attachment binaries & SHA-256 hashes
 * - Checks relational integrity across projects, customers, payments, attachments, issues, schedules, notes
 * - Detects merge conflicts against current database
 */
export async function inspectBackupArchive(
  file: Blob,
  fileName = 'backup.mwmbak',
  onProgress?: (p: BackupProgress) => void,
  targetDb: MyWorkManagerDatabase = db
): Promise<BackupInspectionResult> {
  const errors: string[] = [];
  const warnings: string[] = [];
  const relationshipIssues: string[] = [];
  const verifiedAttachments: VerifiedAttachmentEntry[] = [];
  const conflicts: MergeConflictItem[] = [];

  onProgress?.({ stage: 'Reading .mwmbak archive...', percent: 10 });

  let zip: JSZip;
  try {
    const buffer = await file.arrayBuffer();
    zip = await JSZip.loadAsync(buffer);
  } catch (err) {
    return {
      valid: false,
      errors: [
        `Invalid .mwmbak archive: ${err instanceof Error ? err.message : 'Unable to parse ZIP container.'}`,
      ],
      warnings,
      relationshipIssues,
      manifest: null,
      verifiedAttachments,
      estimatedStorageBytes: 0,
      conflicts,
      fileName,
      archiveSizeBytes: file.size,
    };
  }

  const manifestEntry = zip.file('manifest.json');
  if (!manifestEntry) {
    return {
      valid: false,
      errors: ['Missing manifest.json inside backup archive.'],
      warnings,
      relationshipIssues,
      manifest: null,
      verifiedAttachments,
      estimatedStorageBytes: 0,
      conflicts,
      fileName,
      archiveSizeBytes: file.size,
    };
  }

  onProgress?.({ stage: 'Validating manifest schema & version...', percent: 25 });

  let manifest: BackupManifest;
  try {
    const manifestRaw = await manifestEntry.async('string');
    manifest = JSON.parse(manifestRaw) as BackupManifest;
  } catch (err) {
    return {
      valid: false,
      errors: [`Corrupted manifest.json: ${err instanceof Error ? err.message : 'Invalid JSON.'}`],
      warnings,
      relationshipIssues,
      manifest: null,
      verifiedAttachments,
      estimatedStorageBytes: 0,
      conflicts,
      fileName,
      archiveSizeBytes: file.size,
    };
  }

  if (!manifest?.metadata || !manifest?.data) {
    return {
      valid: false,
      errors: ['Manifest is missing required "metadata" or "data" sections.'],
      warnings,
      relationshipIssues,
      manifest: null,
      verifiedAttachments,
      estimatedStorageBytes: 0,
      conflicts,
      fileName,
      archiveSizeBytes: file.size,
    };
  }

  if (!SUPPORTED_BACKUP_VERSIONS.includes(manifest.metadata.backupFormatVersion)) {
    errors.push(
      `Unsupported backup format version "${manifest.metadata.backupFormatVersion}". Supported: ${SUPPORTED_BACKUP_VERSIONS.join(', ')}.`
    );
  }

  const requiredTables: ConflictTableName[] = [
    'projects',
    'customers',
    'payments',
    'attachments',
    'issues',
    'schedules',
    'notes',
    'settings',
    'activityLogs',
  ];

  for (const tbl of requiredTables) {
    if (!Array.isArray(manifest.data[tbl])) {
      errors.push(`Manifest data table "${tbl}" is missing or malformed.`);
    }
  }

  if (errors.length > 0) {
    return {
      valid: false,
      errors,
      warnings,
      relationshipIssues,
      manifest,
      verifiedAttachments,
      estimatedStorageBytes: 0,
      conflicts,
      fileName,
      archiveSizeBytes: file.size,
    };
  }

  // Verify embedded attachment binaries & SHA-256 hashes
  const attList = manifest.data.attachments;
  let totalAttachmentBytes = 0;

  for (let i = 0; i < attList.length; i++) {
    const meta = attList[i];
    onProgress?.({
      stage: `Verifying attachment SHA-256 (${i + 1}/${attList.length}): ${meta.originalFileName}`,
      percent: 30 + Math.round(((i + 1) / Math.max(attList.length, 1)) * 45),
    });

    const zipFile = zip.file(meta.archivePath);
    if (!zipFile) {
      errors.push(`Missing attachment binary for "${meta.originalFileName}" (${meta.archivePath}).`);
      continue;
    }

    const buf = await zipFile.async('arraybuffer');
    const computedSha256 = await computeArrayBufferSha256(buf);
    const sha256Verified = computedSha256 === meta.sha256;
    const sizeMatches = buf.byteLength === meta.fileSize;

    if (!sha256Verified) {
      errors.push(
        `SHA-256 integrity mismatch for "${meta.originalFileName}" (expected ${meta.sha256.slice(0, 12)}..., got ${computedSha256.slice(0, 12)}...).`
      );
    }
    if (!sizeMatches) {
      errors.push(
        `Size mismatch for "${meta.originalFileName}" (manifest ${meta.fileSize} bytes vs archive ${buf.byteLength} bytes).`
      );
    }

    totalAttachmentBytes += buf.byteLength;
    verifiedAttachments.push({
      meta,
      blob: new Blob([buf], { type: meta.mimeType || 'application/octet-stream' }),
      sha256Verified,
      computedSha256,
      sizeMatches,
    });
  }

  // Relationship integrity checks inside manifest
  onProgress?.({ stage: 'Checking relational integrity & merge conflicts...', percent: 80 });

  const projectIds = new Set(manifest.data.projects.map((p) => p.id));
  const customerIds = new Set(manifest.data.customers.map((c) => c.id));

  for (const proj of manifest.data.projects) {
    if (proj.customerId && !customerIds.has(proj.customerId)) {
      relationshipIssues.push(
        `Project "${proj.title}" references missing customer ID "${proj.customerId}".`
      );
    }
  }
  for (const pay of manifest.data.payments) {
    if (!projectIds.has(pay.projectId)) {
      relationshipIssues.push(`Payment "${pay.id}" references missing project ID "${pay.projectId}".`);
    }
    if (pay.customerId && !customerIds.has(pay.customerId)) {
      relationshipIssues.push(`Payment "${pay.id}" references missing customer ID "${pay.customerId}".`);
    }
  }
  for (const att of manifest.data.attachments) {
    if (!projectIds.has(att.projectId)) {
      relationshipIssues.push(
        `Attachment "${att.originalFileName}" references missing project ID "${att.projectId}".`
      );
    }
  }
  for (const iss of manifest.data.issues) {
    if (!projectIds.has(iss.projectId)) {
      relationshipIssues.push(`Issue "${iss.title}" references missing project ID "${iss.projectId}".`);
    }
  }
  for (const sch of manifest.data.schedules) {
    if (!projectIds.has(sch.projectId)) {
      relationshipIssues.push(`Schedule "${sch.title}" references missing project ID "${sch.projectId}".`);
    }
  }
  for (const note of manifest.data.notes) {
    if (note.projectId && !projectIds.has(note.projectId)) {
      relationshipIssues.push(`Note "${note.title}" references missing project ID "${note.projectId}".`);
    }
  }

  if (relationshipIssues.length > 0) {
    warnings.push(
      `Detected ${relationshipIssues.length} relational reference warning(s) in archive.`
    );
  }

  // Estimate storage footprint in IndexedDB (JSON + Blobs + ~15% index overhead)
  const jsonBytes = new Blob([JSON.stringify(manifest.data)]).size;
  const estimatedStorageBytes = Math.round((jsonBytes + totalAttachmentBytes) * 1.15);

  // Detect conflicts against existing database for Merge Restore preview
  const existingMap: Record<ConflictTableName, Map<string, Record<string, unknown>>> = {
    projects: new Map(),
    customers: new Map(),
    payments: new Map(),
    attachments: new Map(),
    issues: new Map(),
    schedules: new Map(),
    notes: new Map(),
    settings: new Map(),
    activityLogs: new Map(),
  };

  await targetDb.transaction(
    'r',
    [
      targetDb.projects,
      targetDb.customers,
      targetDb.payments,
      targetDb.attachments,
      targetDb.issues,
      targetDb.schedules,
      targetDb.notes,
      targetDb.settings,
      targetDb.activityLogs,
    ],
    async () => {
      for (const r of await targetDb.projects.toArray()) existingMap.projects.set(r.id, r as unknown as Record<string, unknown>);
      for (const r of await targetDb.customers.toArray()) existingMap.customers.set(r.id, r as unknown as Record<string, unknown>);
      for (const r of await targetDb.payments.toArray()) existingMap.payments.set(r.id, r as unknown as Record<string, unknown>);
      for (const r of await targetDb.attachments.toArray()) existingMap.attachments.set(r.attachmentId, r as unknown as Record<string, unknown>);
      for (const r of await targetDb.issues.toArray()) existingMap.issues.set(r.id, r as unknown as Record<string, unknown>);
      for (const r of await targetDb.schedules.toArray()) existingMap.schedules.set(r.id, r as unknown as Record<string, unknown>);
      for (const r of await targetDb.notes.toArray()) existingMap.notes.set(r.id, r as unknown as Record<string, unknown>);
      for (const r of await targetDb.settings.toArray()) existingMap.settings.set(r.id, r as unknown as Record<string, unknown>);
      for (const r of await targetDb.activityLogs.toArray()) existingMap.activityLogs.set(r.id, r as unknown as Record<string, unknown>);
    }
  );

  for (const tbl of requiredTables) {
    const incomingRows = manifest.data[tbl] as unknown as Array<Record<string, unknown>>;
    for (const incoming of incomingRows) {
      const id = getRecordId(tbl, incoming);
      const existing = existingMap[tbl].get(id);
      if (existing) {
        const identical = areRecordsEqual(tbl, existing, incoming);
        conflicts.push({
          conflictKey: `${tbl}:${id}`,
          table: tbl,
          recordId: id,
          label: `${tbl.toUpperCase()} · ${id}`,
          isFinancial: tbl === 'payments' || (tbl === 'projects' && existing.budgetAmount !== incoming.budgetAmount),
          identical,
          existingSummary: summarizeRecord(tbl, existing),
          incomingSummary: summarizeRecord(tbl, incoming),
          existingRecord: existing,
          incomingRecord: incoming,
        });
      }
    }
  }

  onProgress?.({ stage: 'Inspection complete', percent: 100 });

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    relationshipIssues,
    manifest,
    verifiedAttachments,
    estimatedStorageBytes,
    conflicts,
    fileName,
    archiveSizeBytes: file.size,
  };
}

/**
 * Verifies the live database after a restore operation.
 */
export async function verifyRestoredDatabase(
  expectedManifest?: BackupManifest,
  targetDb: MyWorkManagerDatabase = db
): Promise<{ passed: boolean; errors: string[] }> {
  const errors: string[] = [];

  const [projects, customers, payments, attachments, issues, schedules, notes] = await Promise.all([
    targetDb.projects.toArray(),
    targetDb.customers.toArray(),
    targetDb.payments.toArray(),
    targetDb.attachments.toArray(),
    targetDb.issues.toArray(),
    targetDb.schedules.toArray(),
    targetDb.notes.toArray(),
  ]);

  if (expectedManifest) {
    if (projects.length !== expectedManifest.data.projects.length) {
      errors.push(`Project count mismatch: expected ${expectedManifest.data.projects.length}, got ${projects.length}.`);
    }
    if (customers.length !== expectedManifest.data.customers.length) {
      errors.push(`Customer count mismatch: expected ${expectedManifest.data.customers.length}, got ${customers.length}.`);
    }
    if (payments.length !== expectedManifest.data.payments.length) {
      errors.push(`Payment count mismatch: expected ${expectedManifest.data.payments.length}, got ${payments.length}.`);
    }
    if (attachments.length !== expectedManifest.data.attachments.length) {
      errors.push(`Attachment count mismatch: expected ${expectedManifest.data.attachments.length}, got ${attachments.length}.`);
    }
  }

  // Verify every stored attachment Blob integrity
  for (const att of attachments) {
    if (!(att.fileBlob instanceof Blob)) {
      errors.push(`Attachment "${att.originalFileName}" is not stored as a valid Blob.`);
      continue;
    }
    if (att.fileBlob.size !== att.fileSize) {
      errors.push(`Attachment "${att.originalFileName}" Blob size mismatch (${att.fileBlob.size} vs ${att.fileSize}).`);
      continue;
    }
    if (att.sha256) {
      const actualHash = await computeBlobSha256(att.fileBlob);
      if (actualHash !== att.sha256) {
        errors.push(`Attachment "${att.originalFileName}" SHA-256 verification failed after restore.`);
      }
    }
  }

  // Verify relationships
  const projectIdSet = new Set(projects.map((p) => p.id));
  for (const pay of payments) {
    if (!projectIdSet.has(pay.projectId)) {
      errors.push(`Restored payment "${pay.id}" references missing project "${pay.projectId}".`);
    }
  }
  for (const att of attachments) {
    if (!projectIdSet.has(att.projectId)) {
      errors.push(`Restored attachment "${att.originalFileName}" references missing project "${att.projectId}".`);
    }
  }
  for (const iss of issues) {
    if (!projectIdSet.has(iss.projectId)) {
      errors.push(`Restored issue "${iss.id}" references missing project "${iss.projectId}".`);
    }
  }
  for (const sch of schedules) {
    if (!projectIdSet.has(sch.projectId)) {
      errors.push(`Restored schedule "${sch.id}" references missing project "${sch.projectId}".`);
    }
  }
  for (const n of notes) {
    if (n.projectId && !projectIdSet.has(n.projectId)) {
      errors.push(`Restored note "${n.id}" references missing project "${n.projectId}".`);
    }
  }

  return { passed: errors.length === 0, errors };
}

/**
 * Mode A: FULL REPLACE RESTORE
 * - Creates a pre-restore safety backup first.
 * - Atomically clears & restores all 9 tables inside a single Dexie transaction.
 * - If interrupted or errored mid-transaction, IndexedDB aborts and rolls back all changes,
 *   preserving the original database + returning the safety backup Blob for recovery.
 */
export async function restoreFullReplace(
  inspection: BackupInspectionResult,
  options: {
    simulateInterruption?: boolean;
    onProgress?: (p: BackupProgress) => void;
  } = {},
  targetDb: MyWorkManagerDatabase = db
): Promise<RestoreOutcome> {
  const { simulateInterruption = false, onProgress } = options;

  if (!inspection.valid || !inspection.manifest) {
    return {
      success: false,
      mode: 'full_replace',
      restoredCounts: {
        projects: 0,
        customers: 0,
        payments: 0,
        attachments: 0,
        issues: 0,
        schedules: 0,
        notes: 0,
        settings: 0,
        activityLogs: 0,
      },
      verificationPassed: false,
      verificationErrors: inspection.errors,
      error: inspection.errors.join(' ') || 'Backup archive failed pre-restore validation.',
    };
  }

  // 1. Always create safety backup of existing data first
  onProgress?.({ stage: 'Creating pre-restore safety backup of existing data...', percent: 15 });
  const safety = await createFullBackup(
    { filePrefix: 'MyWorkManager_SafetyBackup' },
    targetDb
  );

  const manifest = inspection.manifest;
  const attachmentRecords: AttachmentRecord[] = inspection.verifiedAttachments.map((entry) => ({
    attachmentId: entry.meta.attachmentId,
    projectId: entry.meta.projectId,
    originalFileName: entry.meta.originalFileName,
    displayName: entry.meta.displayName || entry.meta.originalFileName,
    mimeType: entry.meta.mimeType,
    fileSize: entry.meta.fileSize,
    uploadDate: entry.meta.uploadDate,
    fileBlob: entry.blob,
    description: entry.meta.description || '',
    sha256: entry.meta.sha256,
  }));

  try {
    onProgress?.({ stage: 'Executing atomic database replacement transaction...', percent: 50 });

    await targetDb.transaction(
      'rw',
      [
        targetDb.projects,
        targetDb.customers,
        targetDb.payments,
        targetDb.attachments,
        targetDb.issues,
        targetDb.schedules,
        targetDb.notes,
        targetDb.settings,
        targetDb.activityLogs,
      ],
      async () => {
        await Promise.all([
          targetDb.projects.clear(),
          targetDb.customers.clear(),
          targetDb.payments.clear(),
          targetDb.attachments.clear(),
          targetDb.issues.clear(),
          targetDb.schedules.clear(),
          targetDb.notes.clear(),
          targetDb.settings.clear(),
          targetDb.activityLogs.clear(),
        ]);

        if (manifest.data.customers.length) await targetDb.customers.bulkAdd(manifest.data.customers);
        if (manifest.data.projects.length) await targetDb.projects.bulkAdd(manifest.data.projects);
        if (manifest.data.payments.length) await targetDb.payments.bulkAdd(manifest.data.payments);

        if (simulateInterruption) {
          throw new Error('SIMULATED_RESTORE_INTERRUPTION: Transaction aborted mid-restore.');
        }

        if (attachmentRecords.length) await targetDb.attachments.bulkAdd(attachmentRecords);
        if (manifest.data.issues.length) await targetDb.issues.bulkAdd(manifest.data.issues);
        if (manifest.data.schedules.length) await targetDb.schedules.bulkAdd(manifest.data.schedules);
        if (manifest.data.notes.length) await targetDb.notes.bulkAdd(manifest.data.notes);
        if (manifest.data.settings.length) await targetDb.settings.bulkAdd(manifest.data.settings);
        if (manifest.data.activityLogs.length) await targetDb.activityLogs.bulkAdd(manifest.data.activityLogs);

        await logActivity(
          'restore',
          'full_replace',
          'restore',
          `Full replace restore completed from "${inspection.fileName}"`,
          targetDb
        );
      }
    );

    onProgress?.({ stage: 'Verifying restored database integrity...', percent: 85 });
    const verification = await verifyRestoredDatabase(manifest, targetDb);
    onProgress?.({ stage: 'Restore complete', percent: 100 });

    return {
      success: verification.passed,
      mode: 'full_replace',
      safetyBackupBlob: safety.blob,
      safetyBackupFileName: safety.fileName,
      restoredCounts: {
        projects: manifest.data.projects.length,
        customers: manifest.data.customers.length,
        payments: manifest.data.payments.length,
        attachments: attachmentRecords.length,
        issues: manifest.data.issues.length,
        schedules: manifest.data.schedules.length,
        notes: manifest.data.notes.length,
        settings: manifest.data.settings.length,
        activityLogs: manifest.data.activityLogs.length,
      },
      verificationPassed: verification.passed,
      verificationErrors: verification.errors,
    };
  } catch (err) {
    // Dexie rolled back the entire transaction automatically — previous database is intact!
    return {
      success: false,
      mode: 'full_replace',
      safetyBackupBlob: safety.blob,
      safetyBackupFileName: safety.fileName,
      restoredCounts: {
        projects: 0,
        customers: 0,
        payments: 0,
        attachments: 0,
        issues: 0,
        schedules: 0,
        notes: 0,
        settings: 0,
        activityLogs: 0,
      },
      verificationPassed: false,
      verificationErrors: [],
      error:
        err instanceof Error
          ? `${err.message} Previous database was preserved via transaction rollback, and a pre-restore safety backup is available.`
          : 'Restore failed; previous database was preserved.',
    };
  }
}

/**
 * Mode B: MERGE RESTORE
 * - Never deletes existing records.
 * - Never silently overwrites existing records (especially financial records).
 * - Resolves every detected conflict using explicit user choices.
 */
export async function restoreMerge(
  inspection: BackupInspectionResult,
  resolutions: Record<string, MergeResolutionChoice> = {},
  options: {
    simulateInterruption?: boolean;
    onProgress?: (p: BackupProgress) => void;
  } = {},
  targetDb: MyWorkManagerDatabase = db
): Promise<RestoreOutcome> {
  const { simulateInterruption = false, onProgress } = options;

  if (!inspection.valid || !inspection.manifest) {
    return {
      success: false,
      mode: 'merge',
      restoredCounts: {
        projects: 0,
        customers: 0,
        payments: 0,
        attachments: 0,
        issues: 0,
        schedules: 0,
        notes: 0,
        settings: 0,
        activityLogs: 0,
      },
      verificationPassed: false,
      verificationErrors: inspection.errors,
      error: inspection.errors.join(' ') || 'Invalid backup archive.',
    };
  }

  onProgress?.({ stage: 'Creating pre-merge safety backup...', percent: 15 });
  const safety = await createFullBackup({ filePrefix: 'MyWorkManager_PreMergeBackup' }, targetDb);

  const manifest = inspection.manifest;
  const attachmentById = new Map(inspection.verifiedAttachments.map((v) => [v.meta.attachmentId, v]));

  const conflictMap = new Map(inspection.conflicts.map((c) => [c.conflictKey, c]));
  const counts: Record<ConflictTableName, number> = {
    projects: 0,
    customers: 0,
    payments: 0,
    attachments: 0,
    issues: 0,
    schedules: 0,
    notes: 0,
    settings: 0,
    activityLogs: 0,
  };

  // Maps for remapping child foreign keys when a parent customer or project uses 'keep_both'
  const remappedCustomerIds = new Map<string, string>();
  const remappedProjectIds = new Map<string, string>();

  try {
    onProgress?.({ stage: 'Merging records inside atomic transaction...', percent: 50 });

    await targetDb.transaction(
      'rw',
      [
        targetDb.projects,
        targetDb.customers,
        targetDb.payments,
        targetDb.attachments,
        targetDb.issues,
        targetDb.schedules,
        targetDb.notes,
        targetDb.settings,
        targetDb.activityLogs,
      ],
      async () => {
        // 1. Customers
        for (const cust of manifest.data.customers) {
          const key = `customers:${cust.id}`;
          const conflict = conflictMap.get(key);
          if (!conflict) {
            await targetDb.customers.add(cust);
            counts.customers++;
          } else {
            const choice = resolutions[key] ?? 'keep_existing';
            if (choice === 'overwrite_with_backup' && !conflict.identical) {
              await targetDb.customers.put(cust);
              counts.customers++;
            } else if (choice === 'keep_both') {
              const newId = createId('cust');
              remappedCustomerIds.set(cust.id, newId);
              await targetDb.customers.add({ ...cust, id: newId, name: `${cust.name} (Imported)` });
              counts.customers++;
            }
          }
        }

        // 2. Projects
        for (const proj of manifest.data.projects) {
          const key = `projects:${proj.id}`;
          const conflict = conflictMap.get(key);
          const customerId = remappedCustomerIds.get(proj.customerId) ?? proj.customerId;
          if (!conflict) {
            await targetDb.projects.add({ ...proj, customerId });
            counts.projects++;
          } else {
            const choice = resolutions[key] ?? 'keep_existing';
            if (choice === 'overwrite_with_backup' && !conflict.identical) {
              await targetDb.projects.put({ ...proj, customerId });
              counts.projects++;
            } else if (choice === 'keep_both') {
              const newId = createId('proj');
              remappedProjectIds.set(proj.id, newId);
              await targetDb.projects.add({
                ...proj,
                id: newId,
                customerId,
                title: `${proj.title} (Imported)`,
              });
              counts.projects++;
            }
          }
        }

        // 3. Payments (financial records: never silently overwrite!)
        for (const pay of manifest.data.payments) {
          const key = `payments:${pay.id}`;
          const conflict = conflictMap.get(key);
          const projectId = remappedProjectIds.get(pay.projectId) ?? pay.projectId;
          const customerId = remappedCustomerIds.get(pay.customerId) ?? pay.customerId;
          if (!conflict) {
            await targetDb.payments.add({ ...pay, projectId, customerId });
            counts.payments++;
          } else {
            const choice = resolutions[key] ?? 'keep_existing';
            if (choice === 'overwrite_with_backup' && !conflict.identical) {
              await targetDb.payments.put({ ...pay, projectId, customerId });
              counts.payments++;
            } else if (choice === 'keep_both') {
              const newId = createId('pay');
              await targetDb.payments.add({
                ...pay,
                id: newId,
                projectId,
                customerId,
                reference: pay.reference ? `${pay.reference}-IMP` : 'IMPORTED',
              });
              counts.payments++;
            }
          }
        }

        if (simulateInterruption) {
          throw new Error('SIMULATED_MERGE_INTERRUPTION: Transaction aborted mid-merge.');
        }

        // 4. Attachments
        for (const meta of manifest.data.attachments) {
          const verified = attachmentById.get(meta.attachmentId);
          if (!verified) continue;
          const key = `attachments:${meta.attachmentId}`;
          const conflict = conflictMap.get(key);
          const projectId = remappedProjectIds.get(meta.projectId) ?? meta.projectId;

          const record: AttachmentRecord = {
            attachmentId: meta.attachmentId,
            projectId,
            originalFileName: meta.originalFileName,
            displayName: meta.displayName || meta.originalFileName,
            mimeType: meta.mimeType,
            fileSize: meta.fileSize,
            uploadDate: meta.uploadDate,
            fileBlob: verified.blob,
            description: meta.description || '',
            sha256: meta.sha256,
          };

          if (!conflict) {
            await targetDb.attachments.add(record);
            counts.attachments++;
          } else {
            const choice = resolutions[key] ?? 'keep_existing';
            if (choice === 'overwrite_with_backup' && !conflict.identical) {
              await targetDb.attachments.put(record);
              counts.attachments++;
            } else if (choice === 'keep_both') {
              await targetDb.attachments.add({
                ...record,
                attachmentId: createId('att'),
                displayName: `${record.displayName} (Imported)`,
              });
              counts.attachments++;
            }
          }
        }

        // 5. Issues
        for (const iss of manifest.data.issues) {
          const key = `issues:${iss.id}`;
          const conflict = conflictMap.get(key);
          const projectId = remappedProjectIds.get(iss.projectId) ?? iss.projectId;
          if (!conflict) {
            await targetDb.issues.add({ ...iss, projectId });
            counts.issues++;
          } else {
            const choice = resolutions[key] ?? 'keep_existing';
            if (choice === 'overwrite_with_backup' && !conflict.identical) {
              await targetDb.issues.put({ ...iss, projectId });
              counts.issues++;
            } else if (choice === 'keep_both') {
              await targetDb.issues.add({ ...iss, id: createId('iss'), projectId });
              counts.issues++;
            }
          }
        }

        // 6. Schedules
        for (const sch of manifest.data.schedules) {
          const key = `schedules:${sch.id}`;
          const conflict = conflictMap.get(key);
          const projectId = remappedProjectIds.get(sch.projectId) ?? sch.projectId;
          if (!conflict) {
            await targetDb.schedules.add({ ...sch, projectId });
            counts.schedules++;
          } else {
            const choice = resolutions[key] ?? 'keep_existing';
            if (choice === 'overwrite_with_backup' && !conflict.identical) {
              await targetDb.schedules.put({ ...sch, projectId });
              counts.schedules++;
            } else if (choice === 'keep_both') {
              await targetDb.schedules.add({ ...sch, id: createId('sch'), projectId });
              counts.schedules++;
            }
          }
        }

        // 7. Notes
        for (const note of manifest.data.notes) {
          const key = `notes:${note.id}`;
          const conflict = conflictMap.get(key);
          const projectId = note.projectId ? remappedProjectIds.get(note.projectId) ?? note.projectId : '';
          if (!conflict) {
            await targetDb.notes.add({ ...note, projectId });
            counts.notes++;
          } else {
            const choice = resolutions[key] ?? 'keep_existing';
            if (choice === 'overwrite_with_backup' && !conflict.identical) {
              await targetDb.notes.put({ ...note, projectId });
              counts.notes++;
            } else if (choice === 'keep_both') {
              await targetDb.notes.add({ ...note, id: createId('note'), projectId });
              counts.notes++;
            }
          }
        }

        // 8. Settings (preserve current settings on conflict unless explicit overwrite)
        for (const setting of manifest.data.settings) {
          const existingByKey = await targetDb.settings.where('key').equals(setting.key).first();
          const key = `settings:${setting.id}`;
          if (!existingByKey && !conflictMap.has(key)) {
            await targetDb.settings.add(setting);
            counts.settings++;
          } else if (resolutions[key] === 'overwrite_with_backup') {
            await targetDb.settings.put(setting);
            counts.settings++;
          }
        }

        // 9. Activity Logs (append only non-duplicate IDs)
        for (const log of manifest.data.activityLogs) {
          const exists = await targetDb.activityLogs.get(log.id);
          if (!exists) {
            await targetDb.activityLogs.add(log);
            counts.activityLogs++;
          }
        }

        await logActivity(
          'restore',
          'merge',
          'restore',
          `Merge restore completed from "${inspection.fileName}"`,
          targetDb
        );
      }
    );

    onProgress?.({ stage: 'Verifying merged database...', percent: 90 });
    const verification = await verifyRestoredDatabase(undefined, targetDb);
    onProgress?.({ stage: 'Merge complete', percent: 100 });

    return {
      success: verification.passed,
      mode: 'merge',
      safetyBackupBlob: safety.blob,
      safetyBackupFileName: safety.fileName,
      restoredCounts: counts,
      verificationPassed: verification.passed,
      verificationErrors: verification.errors,
    };
  } catch (err) {
    return {
      success: false,
      mode: 'merge',
      safetyBackupBlob: safety.blob,
      safetyBackupFileName: safety.fileName,
      restoredCounts: counts,
      verificationPassed: false,
      verificationErrors: [],
      error:
        err instanceof Error
          ? `${err.message} Existing database remained untouched via transaction rollback.`
          : 'Merge failed; existing database preserved.',
    };
  }
}
