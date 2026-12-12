import Dexie, { type Table } from 'dexie';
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
} from './types';

export const DATABASE_NAME = 'MyWorkManagerDB';
export const CURRENT_DB_VERSION = 2;

export class MyWorkManagerDatabase extends Dexie {
  projects!: Table<Project, string>;
  customers!: Table<Customer, string>;
  payments!: Table<Payment, string>;
  attachments!: Table<AttachmentRecord, string>;
  issues!: Table<Issue, string>;
  schedules!: Table<ScheduleItem, string>;
  notes!: Table<NoteItem, string>;
  settings!: Table<AppSetting, string>;
  activityLogs!: Table<ActivityLog, string>;

  constructor(name: string = DATABASE_NAME) {
    super(name);

    // Version 1: Initial schema for all 9 local business tables
    this.version(1).stores({
      projects: 'id, customerId, status, dueDate, createdAt, updatedAt',
      customers: 'id, name, email, createdAt, updatedAt',
      payments: 'id, projectId, customerId, paymentDate, status, createdAt',
      attachments: 'attachmentId, projectId, originalFileName, mimeType, uploadDate, fileSize',
      issues: 'id, projectId, status, priority, createdAt',
      schedules: 'id, projectId, scheduledDate, status, createdAt',
      notes: 'id, projectId, pinned, updatedAt, createdAt',
      settings: 'id, &key, updatedAt',
      activityLogs: 'id, entityType, entityId, action, timestamp',
    });

    // Version 2: Adds compound indexes and migrates attachment displayName / sha256 fields
    this.version(2)
      .stores({
        projects: 'id, customerId, status, dueDate, createdAt, updatedAt, [customerId+status]',
        customers: 'id, name, email, createdAt, updatedAt',
        payments: 'id, projectId, customerId, paymentDate, status, createdAt, [projectId+status]',
        attachments:
          'attachmentId, projectId, originalFileName, displayName, mimeType, uploadDate, fileSize, [projectId+uploadDate]',
        issues: 'id, projectId, status, priority, createdAt, [projectId+status]',
        schedules: 'id, projectId, scheduledDate, status, createdAt, [projectId+scheduledDate]',
        notes: 'id, projectId, pinned, updatedAt, createdAt',
        settings: 'id, &key, updatedAt',
        activityLogs: 'id, entityType, entityId, action, timestamp',
      })
      .upgrade(async (tx) => {
        await tx
          .table('attachments')
          .toCollection()
          .modify((att: Partial<AttachmentRecord>) => {
            if (!att.displayName && att.originalFileName) {
              att.displayName = att.originalFileName;
            }
            if (!att.sha256) {
              att.sha256 = '';
            }
          });
      });
  }
}

export const db = new MyWorkManagerDatabase();

export function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export async function logActivity(
  entityType: ActivityLog['entityType'],
  entityId: string,
  action: ActivityLog['action'],
  summary: string,
  targetDb: MyWorkManagerDatabase = db
): Promise<void> {
  await targetDb.activityLogs.add({
    id: createId('log'),
    entityType,
    entityId,
    action,
    summary,
    timestamp: new Date().toISOString(),
  });
}

export async function getSetting(
  key: string,
  fallback = '',
  targetDb: MyWorkManagerDatabase = db
): Promise<string> {
  const rec = await targetDb.settings.where('key').equals(key).first();
  return rec ? rec.value : fallback;
}

export async function setSetting(
  key: string,
  value: string,
  targetDb: MyWorkManagerDatabase = db
): Promise<void> {
  const now = new Date().toISOString();
  const existing = await targetDb.settings.where('key').equals(key).first();
  if (existing) {
    await targetDb.settings.update(existing.id, { value, updatedAt: now });
  } else {
    await targetDb.settings.add({
      id: `set_${key}`,
      key,
      value,
      updatedAt: now,
    });
  }
}

export async function ensureDefaultSettings(targetDb: MyWorkManagerDatabase = db): Promise<void> {
  const defaults: Record<string, string> = {
    businessName: 'My Personal Studio',
    currency: 'USD',
    theme: 'light',
    backupReminderFrequency: 'weekly',
    lastBackupDate: '',
    lastReminderDismissedAt: '',
  };

  await targetDb.transaction('rw', targetDb.settings, async () => {
    const now = new Date().toISOString();
    for (const [key, value] of Object.entries(defaults)) {
      const existing = await targetDb.settings.where('key').equals(key).first();
      if (!existing) {
        await targetDb.settings.add({
          id: `set_${key}`,
          key,
          value,
          updatedAt: now,
        });
      }
    }
  });
}

/**
 * Deletes a project and all dependent records (payments, attachments, issues, schedules, notes)
 * atomically inside a single IndexedDB transaction.
 */
export async function deleteProjectCascade(
  projectId: string,
  targetDb: MyWorkManagerDatabase = db
): Promise<void> {
  await targetDb.transaction(
    'rw',
    [
      targetDb.projects,
      targetDb.payments,
      targetDb.attachments,
      targetDb.issues,
      targetDb.schedules,
      targetDb.notes,
      targetDb.activityLogs,
    ],
    async () => {
      const project = await targetDb.projects.get(projectId);
      if (!project) return;

      await targetDb.payments.where('projectId').equals(projectId).delete();
      await targetDb.attachments.where('projectId').equals(projectId).delete();
      await targetDb.issues.where('projectId').equals(projectId).delete();
      await targetDb.schedules.where('projectId').equals(projectId).delete();
      await targetDb.notes.where('projectId').equals(projectId).delete();
      await targetDb.projects.delete(projectId);

      await logActivity(
        'project',
        projectId,
        'delete',
        `Deleted project "${project.title}" and all linked records`,
        targetDb
      );
    }
  );
}
