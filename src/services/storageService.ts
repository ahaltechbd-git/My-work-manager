import { db, type MyWorkManagerDatabase } from '../db/database';

export interface StorageDiagnostics {
  supported: boolean;
  quotaBytes: number | null;
  usageBytes: number | null;
  availableBytes: number | null;
  usagePercent: number | null;
  isPersisted: boolean;
  attachmentBytes: number;
  attachmentCount: number;
  estimatedDbBytes: number;
  warningLevel: 'normal' | 'warning' | 'critical';
  warningMessage: string | null;
}

export async function getStorageDiagnostics(
  options: { simulatedQuotaBytes?: number; simulatedUsageBytes?: number } = {},
  targetDb: MyWorkManagerDatabase = db
): Promise<StorageDiagnostics> {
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

  const attachmentBytes = attachments.reduce((sum, a) => sum + (a.fileSize || 0), 0);
  const metadataJsonBytes = new Blob([
    JSON.stringify({
      projects,
      customers,
      payments,
      issues,
      schedules,
      notes,
      settings,
      activityLogs,
      attachments: attachments.map((a) => ({ ...a, fileBlob: undefined })),
    }),
  ]).size;

  const estimatedDbBytes = attachmentBytes + metadataJsonBytes;

  let supported = false;
  let quotaBytes: number | null = null;
  let usageBytes: number | null = null;
  let isPersisted = false;

  if (typeof navigator !== 'undefined' && navigator.storage) {
    if (typeof navigator.storage.estimate === 'function') {
      try {
        const est = await navigator.storage.estimate();
        supported = true;
        quotaBytes = est.quota ?? null;
        usageBytes = est.usage ?? estimatedDbBytes;
      } catch {
        supported = false;
      }
    }
    if (typeof navigator.storage.persisted === 'function') {
      try {
        isPersisted = await navigator.storage.persisted();
      } catch {
        isPersisted = false;
      }
    }
  }

  if (options.simulatedQuotaBytes !== undefined) {
    supported = true;
    quotaBytes = options.simulatedQuotaBytes;
  }
  if (options.simulatedUsageBytes !== undefined) {
    usageBytes = options.simulatedUsageBytes;
  }

  const effectiveUsage = usageBytes ?? estimatedDbBytes;
  const availableBytes = quotaBytes !== null ? Math.max(0, quotaBytes - effectiveUsage) : null;
  const usagePercent =
    quotaBytes !== null && quotaBytes > 0
      ? Math.min(100, Math.round((effectiveUsage / quotaBytes) * 1000) / 10)
      : null;

  let warningLevel: StorageDiagnostics['warningLevel'] = 'normal';
  let warningMessage: string | null = null;

  if (usagePercent !== null && usagePercent >= 90) {
    warningLevel = 'critical';
    warningMessage = `Storage usage is critical (${usagePercent}% of browser quota). Export a full .mwmbak backup and remove unneeded attachments.`;
  } else if (usagePercent !== null && usagePercent >= 75) {
    warningLevel = 'warning';
    warningMessage = `Storage usage is approaching browser quota (${usagePercent}%). Consider archiving older project attachments.`;
  }

  return {
    supported,
    quotaBytes,
    usageBytes: effectiveUsage,
    availableBytes,
    usagePercent,
    isPersisted,
    attachmentBytes,
    attachmentCount: attachments.length,
    estimatedDbBytes,
    warningLevel,
    warningMessage,
  };
}

export async function requestPersistentStorage(): Promise<{
  supported: boolean;
  granted: boolean;
}> {
  if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.persist === 'function') {
    try {
      const granted = await navigator.storage.persist();
      return { supported: true, granted };
    } catch {
      return { supported: true, granted: false };
    }
  }
  return { supported: false, granted: false };
}
