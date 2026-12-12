import type { BackupReminderFrequency } from '../db/types';

export interface ReminderEvaluation {
  frequency: BackupReminderFrequency;
  isDue: boolean;
  daysSinceLastBackup: number | null;
  nextDueDate: string | null;
  reason: string;
}

const FREQUENCY_DAYS: Record<Exclude<BackupReminderFrequency, 'disabled'>, number> = {
  daily: 1,
  weekly: 7,
  monthly: 30,
};

export function evaluateBackupReminder(
  frequency: BackupReminderFrequency,
  lastBackupDateIso: string,
  nowMs: number = Date.now()
): ReminderEvaluation {
  if (frequency === 'disabled') {
    return {
      frequency,
      isDue: false,
      daysSinceLastBackup: null,
      nextDueDate: null,
      reason: 'Local backup reminders are disabled.',
    };
  }

  const intervalDays = FREQUENCY_DAYS[frequency];
  if (!lastBackupDateIso) {
    return {
      frequency,
      isDue: true,
      daysSinceLastBackup: null,
      nextDueDate: new Date(nowMs).toISOString(),
      reason: 'No local backup has been created yet. Create a .mwmbak archive to protect your records.',
    };
  }

  const lastMs = new Date(lastBackupDateIso).getTime();
  if (Number.isNaN(lastMs)) {
    return {
      frequency,
      isDue: true,
      daysSinceLastBackup: null,
      nextDueDate: new Date(nowMs).toISOString(),
      reason: 'Last backup date could not be parsed. Please create a fresh backup.',
    };
  }

  const elapsedMs = Math.max(0, nowMs - lastMs);
  const daysSinceLastBackup = Math.floor(elapsedMs / 86400000);
  const nextDueMs = lastMs + intervalDays * 86400000;
  const isDue = nowMs >= nextDueMs;

  return {
    frequency,
    isDue,
    daysSinceLastBackup,
    nextDueDate: new Date(nextDueMs).toISOString(),
    reason: isDue
      ? `Your ${frequency} backup is due (${daysSinceLastBackup} day(s) since last backup).`
      : `Next ${frequency} reminder scheduled for ${new Date(nextDueMs).toLocaleDateString()}.`,
  };
}

export function getBrowserNotificationPermission(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return 'denied';
  }
}

export function tryShowLocalNotification(title: string, body: string): boolean {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return false;
  }
  if (Notification.permission === 'granted') {
    try {
      new Notification(title, { body, icon: `${import.meta.env.BASE_URL}pwa-192x192.png` });
      return true;
    } catch {
      return false;
    }
  }
  return false;
}
