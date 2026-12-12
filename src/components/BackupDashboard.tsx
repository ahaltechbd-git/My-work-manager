import React, { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  FileText,
  FlaskConical,
  HardDrive,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import { db, getSetting, setSetting } from '../db/database';
import type { BackupReminderFrequency } from '../db/types';
import {
  type BackupInspectionResult,
  type BackupProgress,
  type MergeResolutionChoice,
  type RestoreOutcome,
  createFullBackup,
  inspectBackupArchive,
  recordBackupCompleted,
  restoreFullReplace,
  restoreMerge,
} from '../services/backupService';
import { exportToCsv, exportToExcel, exportToPdf } from '../services/exportService';
import { formatBytes, triggerBlobDownload } from '../services/fileStorage';
import {
  evaluateBackupReminder,
  getBrowserNotificationPermission,
  requestBrowserNotificationPermission,
} from '../services/reminderService';
import {
  getStorageDiagnostics,
  requestPersistentStorage,
  type StorageDiagnostics,
} from '../services/storageService';
import { type E2ESuiteReport, runEndToEndVerificationSuite } from '../tests/e2eVerification';
import { ConfirmDialog } from './ConfirmDialog';

interface BackupDashboardProps {
  currency: string;
  onNavigateDocuments: () => void;
}

export const BackupDashboard: React.FC<BackupDashboardProps> = ({
  currency,
  onNavigateDocuments,
}) => {
  const projectsCount = useLiveQuery(() => db.projects.count(), []) ?? 0;
  const customersCount = useLiveQuery(() => db.customers.count(), []) ?? 0;
  const paymentsCount = useLiveQuery(() => db.payments.count(), []) ?? 0;
  const attachments = useLiveQuery(() => db.attachments.toArray(), []) ?? [];
  const settingsRows = useLiveQuery(() => db.settings.toArray(), []) ?? [];

  const [storageDiag, setStorageDiag] = useState<StorageDiagnostics | null>(null);
  const [progress, setProgress] = useState<BackupProgress | null>(null);
  const [statusBanner, setStatusBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  const [lastSafetyBackup, setLastSafetyBackup] = useState<{ blob: Blob; fileName: string } | null>(
    null
  );
  const [inspection, setInspection] = useState<BackupInspectionResult | null>(null);
  const [restoreMode, setRestoreMode] = useState<'full_replace' | 'merge'>('full_replace');
  const [mergeResolutions, setMergeResolutions] = useState<Record<string, MergeResolutionChoice>>({});
  const [confirmFullReplaceOpen, setConfirmFullReplaceOpen] = useState(false);
  const [lastRestoreOutcome, setLastRestoreOutcome] = useState<RestoreOutcome | null>(null);

  const [notifPermission, setNotifPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    getBrowserNotificationPermission()
  );

  const [e2eReport, setE2eReport] = useState<E2ESuiteReport | null>(null);
  const [runningTests, setRunningTests] = useState(false);

  const restoreInputRef = useRef<HTMLInputElement | null>(null);

  const lastBackupDate =
    settingsRows.find((s) => s.key === 'lastBackupDate')?.value || '';
  const reminderFrequency =
    (settingsRows.find((s) => s.key === 'backupReminderFrequency')?.value as BackupReminderFrequency) ||
    'weekly';

  const reminderEval = evaluateBackupReminder(reminderFrequency, lastBackupDate);

  const totalAttachmentBytes = attachments.reduce((s, a) => s + (a.fileSize || 0), 0);

  const refreshStorage = async () => {
    const diag = await getStorageDiagnostics();
    setStorageDiag(diag);
  };

  useEffect(() => {
    refreshStorage();
  }, [projectsCount, customersCount, paymentsCount, attachments.length]);

  const handleCreateFullBackup = async () => {
    setStatusBanner(null);
    try {
      const res = await createFullBackup({
        onProgress: (p) => setProgress(p),
      });
      triggerBlobDownload(res.blob, res.fileName);
      await recordBackupCompleted(res.fileName, res.sizeBytes);
      setProgress(null);
      setStatusBanner({
        type: 'success',
        text: `Downloaded full backup "${res.fileName}" (${formatBytes(res.sizeBytes)}) with ${res.manifest.metadata.totalAttachments} SHA-256 verified attachment(s).`,
      });
    } catch (err) {
      setProgress(null);
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to create backup archive.',
      });
    }
  };

  const handleDownloadSafetyBackup = async () => {
    setStatusBanner(null);
    try {
      const res = await createFullBackup({
        filePrefix: 'MyWorkManager_SafetyBackup',
        onProgress: (p) => setProgress(p),
      });
      setLastSafetyBackup({ blob: res.blob, fileName: res.fileName });
      triggerBlobDownload(res.blob, res.fileName);
      setProgress(null);
      setStatusBanner({
        type: 'success',
        text: `Safety backup "${res.fileName}" (${formatBytes(res.sizeBytes)}) created without altering your database.`,
      });
    } catch (err) {
      setProgress(null);
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to create safety backup.',
      });
    }
  };

  const handleSelectRestoreFile = async (file: File | undefined) => {
    if (!file) return;
    setStatusBanner(null);
    setLastRestoreOutcome(null);
    try {
      const result = await inspectBackupArchive(file, file.name, (p) => setProgress(p));
      setProgress(null);
      setInspection(result);

      // Pre-populate safe defaults for any conflicts: always 'keep_existing'
      const initialChoices: Record<string, MergeResolutionChoice> = {};
      for (const c of result.conflicts) {
        initialChoices[c.conflictKey] = 'keep_existing';
      }
      setMergeResolutions(initialChoices);
    } catch (err) {
      setProgress(null);
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to inspect selected backup file.',
      });
    }
  };

  const executeFullReplace = async () => {
    if (!inspection) return;
    setConfirmFullReplaceOpen(false);
    setStatusBanner(null);
    const outcome = await restoreFullReplace(inspection, {
      onProgress: (p) => setProgress(p),
    });
    setProgress(null);
    setLastRestoreOutcome(outcome);
    if (outcome.safetyBackupBlob && outcome.safetyBackupFileName) {
      setLastSafetyBackup({
        blob: outcome.safetyBackupBlob,
        fileName: outcome.safetyBackupFileName,
      });
    }

    if (outcome.success) {
      setInspection(null);
      setStatusBanner({
        type: 'success',
        text: `Full Replace Restore completed and verified (${outcome.restoredCounts.projects} projects, ${outcome.restoredCounts.payments} payments, ${outcome.restoredCounts.attachments} attachments).`,
      });
      await refreshStorage();
    } else {
      setStatusBanner({
        type: 'error',
        text: outcome.error || 'Restore failed. Previous database was preserved.',
      });
    }
  };

  const executeMergeRestore = async () => {
    if (!inspection) return;
    setStatusBanner(null);
    const outcome = await restoreMerge(inspection, mergeResolutions, {
      onProgress: (p) => setProgress(p),
    });
    setProgress(null);
    setLastRestoreOutcome(outcome);
    if (outcome.safetyBackupBlob && outcome.safetyBackupFileName) {
      setLastSafetyBackup({
        blob: outcome.safetyBackupBlob,
        fileName: outcome.safetyBackupFileName,
      });
    }

    if (outcome.success) {
      setInspection(null);
      setStatusBanner({
        type: 'success',
        text: `Merge Restore completed cleanly (added/updated: ${outcome.restoredCounts.projects} projects, ${outcome.restoredCounts.payments} payments, ${outcome.restoredCounts.attachments} attachments).`,
      });
      await refreshStorage();
    } else {
      setStatusBanner({
        type: 'error',
        text: outcome.error || 'Merge restore failed. Existing records remain intact.',
      });
    }
  };

  const handleExport = async (kind: 'excel' | 'csv' | 'pdf') => {
    setStatusBanner(null);
    try {
      let name = '';
      if (kind === 'excel') name = await exportToExcel();
      if (kind === 'csv') name = await exportToCsv();
      if (kind === 'pdf') name = await exportToPdf();
      setStatusBanner({
        type: 'success',
        text: `Exported ${kind.toUpperCase()} file "${name}" directly from local IndexedDB.`,
      });
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : `Failed to export ${kind.toUpperCase()}.`,
      });
    }
  };

  const handleReminderChange = async (freq: BackupReminderFrequency) => {
    await setSetting('backupReminderFrequency', freq);
    const current = await getSetting('backupReminderFrequency');
    if (current !== freq) {
      setStatusBanner({ type: 'error', text: 'Failed to save reminder preference.' });
    }
  };

  const handleRequestNotifications = async () => {
    const perm = await requestBrowserNotificationPermission();
    setNotifPermission(perm);
  };

  const handleRequestPersist = async () => {
    const res = await requestPersistentStorage();
    await refreshStorage();
    setStatusBanner({
      type: res.granted ? 'success' : 'error',
      text: res.granted
        ? 'Persistent storage granted by browser. Automatic eviction is minimized, though manual backups remain essential.'
        : 'Browser did not grant persistent storage right now (may require installing as PWA or higher site engagement).',
    });
  };

  const handleRunTests = async () => {
    setRunningTests(true);
    setE2eReport(null);
    try {
      const report = await runEndToEndVerificationSuite();
      setE2eReport(report);
    } finally {
      setRunningTests(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            Backup, Restore & Local Storage
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            100% offline local archives (.mwmbak) with SHA-256 attachment verification. Zero cloud servers or external transmission.
          </p>
        </div>
        <div className="text-xs text-slate-500 dark:text-slate-400">
          Last Backup:{' '}
          <span className="font-mono font-medium text-slate-800 dark:text-slate-200">
            {lastBackupDate ? new Date(lastBackupDate).toLocaleString() : 'Never'}
          </span>
        </div>
      </div>

      {/* Status & Progress */}
      {progress && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300">
            <span>{progress.stage}</span>
            <span className="font-mono tabular-nums">{progress.percent}%</span>
          </div>
          <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
            <div
              className="h-full bg-slate-900 transition-all duration-150 dark:bg-sky-500"
              style={{ width: `${progress.percent}%` }}
            />
          </div>
        </div>
      )}

      {statusBanner && (
        <div
          className={`flex items-start justify-between gap-3 rounded-xl border p-4 text-xs ${
            statusBanner.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200'
              : 'border-red-200 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {statusBanner.type === 'success' ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            ) : (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            )}
            <span>{statusBanner.text}</span>
          </div>
          {lastSafetyBackup && statusBanner.type === 'error' && (
            <button
              type="button"
              onClick={() => triggerBlobDownload(lastSafetyBackup.blob, lastSafetyBackup.fileName)}
              className="shrink-0 rounded-lg bg-white px-3 py-1.5 text-xs font-medium text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100"
            >
              Download Safety Backup
            </button>
          )}
        </div>
      )}

      {/* Database & Storage Metrics */}
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500 dark:text-slate-400">Projects</div>
          <div className="mt-1 font-mono text-xl font-semibold tabular-nums">{projectsCount}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500 dark:text-slate-400">Customers</div>
          <div className="mt-1 font-mono text-xl font-semibold tabular-nums">{customersCount}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500 dark:text-slate-400">Payments</div>
          <div className="mt-1 font-mono text-xl font-semibold tabular-nums">{paymentsCount}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500 dark:text-slate-400">Attachments</div>
          <div className="mt-1 font-mono text-xl font-semibold tabular-nums">{attachments.length}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500 dark:text-slate-400">Attachment Size</div>
          <div className="mt-1 font-mono text-xl font-semibold tabular-nums">
            {formatBytes(totalAttachmentBytes)}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500 dark:text-slate-400">Est. DB Size</div>
          <div className="mt-1 font-mono text-xl font-semibold tabular-nums">
            {storageDiag ? formatBytes(storageDiag.estimatedDbBytes) : '—'}
          </div>
        </div>
      </div>

      {/* Primary Action Bar (6 Required Buttons) */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Backup & Export Actions
        </h3>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleCreateFullBackup}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-sky-600 dark:hover:bg-sky-500 whitespace-nowrap shrink-0"
          >
            <Download className="h-4 w-4" />
            Create Full Backup
          </button>

          <input
            ref={restoreInputRef}
            type="file"
            accept=".mwmbak,.zip"
            onChange={(e) => {
              handleSelectRestoreFile(e.target.files?.[0]);
              e.target.value = '';
            }}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => restoreInputRef.current?.click()}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-xs font-medium text-slate-900 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
          >
            <Upload className="h-4 w-4" />
            Restore Backup
          </button>

          <button
            type="button"
            onClick={handleDownloadSafetyBackup}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <ShieldCheck className="h-4 w-4" />
            Download Safety Backup
          </button>

          <div className="h-6 w-px bg-slate-200 dark:bg-slate-800 hidden sm:block" />

          <button
            type="button"
            onClick={() => handleExport('excel')}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
            Export Excel
          </button>

          <button
            type="button"
            onClick={() => handleExport('csv')}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <FileText className="h-4 w-4 text-sky-600" />
            Export CSV
          </button>

          <button
            type="button"
            onClick={() => handleExport('pdf')}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <FileText className="h-4 w-4 text-red-600" />
            Export PDF
          </button>
        </div>

        {lastSafetyBackup && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-950">
            <span className="text-slate-600 dark:text-slate-300">
              Latest Safety Snapshot in memory: <span className="font-mono">{lastSafetyBackup.fileName}</span>
            </span>
            <button
              type="button"
              onClick={() => triggerBlobDownload(lastSafetyBackup.blob, lastSafetyBackup.fileName)}
              className="font-medium text-sky-700 hover:underline dark:text-sky-400"
            >
              Save Safety Copy to Device
            </button>
          </div>
        )}
      </div>

      {/* Restore Inspection & Conflict Resolution Wizard */}
      {inspection && (
        <div className="rounded-xl border border-slate-300 bg-white p-6 dark:border-slate-700 dark:bg-slate-900">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Pre-Restore Backup Verification
              </h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                File: <span className="font-mono">{inspection.fileName}</span> · Archive size:{' '}
                <span className="font-mono">{formatBytes(inspection.archiveSizeBytes)}</span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => setInspection(null)}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
            >
              Cancel Restore
            </button>
          </div>

          {!inspection.valid ? (
            <div className="mt-4 rounded-lg border border-red-200 bg-red-50 p-4 text-xs text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
              <div className="flex items-center gap-2 font-semibold">
                <XCircle className="h-4 w-4" />
                Backup validation failed. Restoration is blocked to protect your data.
              </div>
              <ul className="mt-2 list-disc space-y-1 pl-5">
                {inspection.errors.map((err, i) => (
                  <li key={i}>{err}</li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="mt-4 space-y-5">
              {/* Verification Summary */}
              <div className="grid grid-cols-2 gap-4 rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs sm:grid-cols-4 dark:border-slate-800 dark:bg-slate-950">
                <div>
                  <div className="text-slate-500">Created At</div>
                  <div className="mt-1 font-mono font-medium">
                    {new Date(inspection.manifest!.metadata.createdAt).toLocaleString()}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Format Version</div>
                  <div className="mt-1 font-mono font-medium">
                    v{inspection.manifest!.metadata.backupFormatVersion} (Verified)
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Records & Files</div>
                  <div className="mt-1 font-mono font-medium">
                    {inspection.manifest!.metadata.totalProjects} proj ·{' '}
                    {inspection.manifest!.metadata.totalPayments} pay ·{' '}
                    {inspection.verifiedAttachments.length} files
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Est. Storage Required</div>
                  <div className="mt-1 font-mono font-medium">
                    {formatBytes(inspection.estimatedStorageBytes)}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 text-xs text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="h-4 w-4" />
                <span>
                  JSON manifest validated · {inspection.verifiedAttachments.length}/
                  {inspection.verifiedAttachments.length} SHA-256 file hashes verified ·{' '}
                  {inspection.relationshipIssues.length === 0
                    ? 'All database relationships intact'
                    : `${inspection.relationshipIssues.length} relationship warning(s)`}
                </span>
              </div>

              {inspection.relationshipIssues.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
                  <div className="font-semibold">Relationship Warnings:</div>
                  <ul className="mt-1 list-disc pl-5">
                    {inspection.relationshipIssues.map((w, idx) => (
                      <li key={idx}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Restore Mode Selector */}
              <div>
                <div className="mb-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Select Restore Mode
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => setRestoreMode('full_replace')}
                    className={`rounded-lg border p-4 text-left transition-colors ${
                      restoreMode === 'full_replace'
                        ? 'border-slate-900 bg-slate-50 dark:border-sky-500 dark:bg-slate-800/60'
                        : 'border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/30'
                    }`}
                  >
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      A. Full Replace Restore
                    </div>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      Creates a safety backup first, replaces all 9 tables inside an atomic transaction, and verifies integrity.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setRestoreMode('merge')}
                    className={`rounded-lg border p-4 text-left transition-colors ${
                      restoreMode === 'merge'
                        ? 'border-slate-900 bg-slate-50 dark:border-sky-500 dark:bg-slate-800/60'
                        : 'border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/30'
                    }`}
                  >
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      B. Merge Restore ({inspection.conflicts.length} conflict(s) detected)
                    </div>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      Adds new records without deleting existing data. Lets you resolve conflicts per record; never silently overwrites financial records.
                    </p>
                  </button>
                </div>
              </div>

              {/* Merge Conflict Resolver */}
              {restoreMode === 'merge' && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      Conflict Resolution ({inspection.conflicts.filter((c) => !c.identical).length} differing,{' '}
                      {inspection.conflicts.filter((c) => c.identical).length} identical)
                    </h4>
                  </div>

                  {inspection.conflicts.length === 0 ? (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300">
                      No duplicate IDs detected. All records in this backup can be imported cleanly.
                    </div>
                  ) : (
                    <div className="max-h-72 space-y-2 overflow-y-auto rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                      {inspection.conflicts.map((conflict) => (
                        <div
                          key={conflict.conflictKey}
                          className="flex flex-col gap-2 border-b border-slate-100 pb-2.5 last:border-b-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800"
                        >
                          <div className="min-w-0 text-xs">
                            <div className="flex flex-wrap items-center gap-2 font-medium text-slate-900 dark:text-slate-100">
                              <span>{conflict.label}</span>
                              {conflict.isFinancial && (
                                <span className="font-semibold text-amber-600 dark:text-amber-400">
                                  · Financial Record Protected
                                </span>
                              )}
                              {conflict.identical && (
                                <span className="text-slate-400">· Identical</span>
                              )}
                            </div>
                            <div className="mt-0.5 text-slate-500 dark:text-slate-400">
                              Existing: {conflict.existingSummary}
                            </div>
                            {!conflict.identical && (
                              <div className="text-sky-700 dark:text-sky-400">
                                Backup: {conflict.incomingSummary}
                              </div>
                            )}
                          </div>

                          <select
                            value={mergeResolutions[conflict.conflictKey] || 'keep_existing'}
                            onChange={(e) =>
                              setMergeResolutions((prev) => ({
                                ...prev,
                                [conflict.conflictKey]: e.target.value as MergeResolutionChoice,
                              }))
                            }
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                          >
                            <option value="keep_existing">Keep Existing (Skip)</option>
                            {!conflict.identical && (
                              <option value="overwrite_with_backup">Overwrite with Backup</option>
                            )}
                            <option value="keep_both">Keep Both (New ID)</option>
                          </select>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="flex justify-end gap-3 pt-2">
                {restoreMode === 'full_replace' ? (
                  <button
                    type="button"
                    onClick={() => setConfirmFullReplaceOpen(true)}
                    className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-xs font-medium text-white hover:bg-red-700"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Proceed with Full Replace Restore
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={executeMergeRestore}
                    className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 dark:bg-sky-600"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Execute Merge Restore
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {lastRestoreOutcome && !lastRestoreOutcome.success && lastRestoreOutcome.safetyBackupBlob && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
          <div className="font-semibold">Recovery Option Available</div>
          <p className="mt-1">
            Because the restore did not complete, IndexedDB rolled back all changes automatically. You can also download the pre-restore safety backup created right before the attempt.
          </p>
          <button
            type="button"
            onClick={() =>
              triggerBlobDownload(
                lastRestoreOutcome.safetyBackupBlob!,
                lastRestoreOutcome.safetyBackupFileName || 'SafetyBackup.mwmbak'
              )
            }
            className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-amber-900 px-3 py-1.5 text-xs font-medium text-white"
          >
            <Download className="h-3.5 w-3.5" />
            Download Safety Backup
          </button>
        </div>
      )}

      {/* Storage Management & Local Backup Reminders */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Storage Management */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <HardDrive className="h-4 w-4 text-slate-600 dark:text-slate-300" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Browser Storage Management
              </h3>
            </div>
            <button
              type="button"
              onClick={handleRequestPersist}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              {storageDiag?.isPersisted ? 'Persistent Storage Active' : 'Request Persistent Storage'}
            </button>
          </div>

          {storageDiag && (
            <div className="mt-4 space-y-4">
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <div className="text-slate-500">Current Origin Usage</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums">
                    {storageDiag.usageBytes !== null ? formatBytes(storageDiag.usageBytes) : 'Unavailable'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Estimated Available Quota</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums">
                    {storageDiag.availableBytes !== null
                      ? formatBytes(storageDiag.availableBytes)
                      : 'Browser dependent'}
                  </div>
                </div>
              </div>

              {storageDiag.usagePercent !== null && (
                <div>
                  <div className="mb-1 flex justify-between text-xs text-slate-500">
                    <span>Quota Used</span>
                    <span className="font-mono tabular-nums">{storageDiag.usagePercent}%</span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                    <div
                      className={`h-full transition-all ${
                        storageDiag.warningLevel === 'critical'
                          ? 'bg-red-600'
                          : storageDiag.warningLevel === 'warning'
                          ? 'bg-amber-500'
                          : 'bg-slate-900 dark:bg-sky-500'
                      }`}
                      style={{ width: `${Math.max(2, storageDiag.usagePercent)}%` }}
                    />
                  </div>
                </div>
              )}

              {storageDiag.warningMessage && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
                  {storageDiag.warningMessage}
                </div>
              )}

              <div className="flex items-center justify-between border-t border-slate-100 pt-3 text-xs dark:border-slate-800">
                <span className="text-slate-600 dark:text-slate-300">
                  Attachment Blobs: {storageDiag.attachmentCount} files ({formatBytes(storageDiag.attachmentBytes)})
                </span>
                <button
                  type="button"
                  onClick={onNavigateDocuments}
                  className="inline-flex items-center gap-1 font-medium text-sky-700 hover:underline dark:text-sky-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Manage / Clean Attachments
                </button>
              </div>

              <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                Browser storage is not unlimited. Clearing browser site data removes IndexedDB records, and browsers may evict non-persistent storage when device disk space is low. Always keep external <span className="font-mono">.mwmbak</span> backups.
              </p>
            </div>
          )}
        </div>

        {/* Automatic Local Backup Reminders */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Bell className="h-4 w-4 text-slate-600 dark:text-slate-300" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Local Backup Reminders
              </h3>
            </div>
            {notifPermission !== 'granted' && notifPermission !== 'unsupported' && (
              <button
                type="button"
                onClick={handleRequestNotifications}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Enable Browser Alerts
              </button>
            )}
          </div>

          <div className="mt-4 space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                Reminder Schedule
              </label>
              <div className="grid grid-cols-4 gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                {(['daily', 'weekly', 'monthly', 'disabled'] as const).map((freq) => (
                  <button
                    key={freq}
                    type="button"
                    onClick={() => handleReminderChange(freq)}
                    className={`rounded-md py-1.5 text-xs font-medium capitalize transition-colors ${
                      reminderFrequency === freq
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-950 dark:text-slate-100'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                    }`}
                  >
                    {freq}
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300">
              <div className="font-medium">
                Status: {reminderEval.isDue ? 'Backup Reminder Due' : 'On Schedule'}
              </div>
              <p className="mt-1 text-slate-500 dark:text-slate-400">{reminderEval.reason}</p>
              <p className="mt-1.5 text-slate-500 dark:text-slate-400">
                Notification mode:{' '}
                {notifPermission === 'granted'
                  ? 'Browser notifications + In-app banner'
                  : 'In-app reminder banner (browser notifications unavailable or declined)'}
              </p>
            </div>

            <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              Backups are never uploaded automatically and never overwrite your previously saved <span className="font-mono">.mwmbak</span> files on disk.
            </p>
          </div>
        </div>
      </div>

      {/* Privacy, Cross-Device Transfer & Self-Verification */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 text-slate-600 dark:text-slate-300" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Privacy & Cross-Device Transfer
            </h3>
          </div>
          <ul className="mt-3 space-y-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            <li>
              • <strong>Strictly Local:</strong> Zero analytics, zero telemetry, and zero external network requests for business records or documents.
            </li>
            <li>
              • <strong>Separated PWA Cache:</strong> Service worker caches (<span className="font-mono">mwm-app-shell</span>) store only static UI assets and stay isolated from <span className="font-mono">MyWorkManagerDB</span>.
            </li>
            <li>
              • <strong>Same-Device Browser & Installed PWA:</strong> When using the same origin and browser profile on desktop or Android, browser mode and installed standalone mode share the exact same IndexedDB database.
            </li>
            <li>
              • <strong>Moving Between Devices:</strong> Export a <span className="font-mono">.mwmbak</span> file on Device A, transfer it manually (USB, local network, or personal drive), and restore it on Device B.
            </li>
          </ul>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <FlaskConical className="h-4 w-4 text-slate-600 dark:text-slate-300" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                End-to-End Integrity Verification
              </h3>
            </div>
            <button
              type="button"
              onClick={handleRunTests}
              disabled={runningTests}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-sky-600"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${runningTests ? 'animate-spin' : ''}`} />
              {runningTests ? 'Running Suite...' : 'Run Verification Tests'}
            </button>
          </div>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            Executes a non-destructive end-to-end test on an isolated temporary IndexedDB database covering Blob uploads, DB reopen persistence, SHA-256 backup/restore, merge financial conflict protection, interrupted rollback, and quota alerts.
          </p>

          {e2eReport && (
            <div className="mt-4 space-y-2">
              <div
                className={`text-xs font-semibold ${
                  e2eReport.allPassed
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-red-600 dark:text-red-400'
                }`}
              >
                {e2eReport.passedTests}/{e2eReport.totalTests} Verification Checks Passed
              </div>
              <div className="max-h-52 space-y-1.5 overflow-y-auto rounded-lg border border-slate-200 p-2.5 text-xs dark:border-slate-800">
                {e2eReport.results.map((r, i) => (
                  <div key={i} className="flex items-start justify-between gap-2 border-b border-slate-100 pb-1.5 last:border-b-0 last:pb-0 dark:border-slate-800">
                    <div>
                      <div className="font-medium text-slate-800 dark:text-slate-200">
                        {r.passed ? 'PASS' : 'FAIL'} · {r.name}
                      </div>
                      <div className="text-slate-500 dark:text-slate-400">{r.details}</div>
                    </div>
                    <span className="font-mono text-slate-400 shrink-0">{r.durationMs}ms</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirmFullReplaceOpen}
        title="Confirm Full Replace Restore"
        message="This will replace your current MyWorkManagerDB tables with the contents of this backup. A pre-restore Safety Backup will be created automatically before replacement begins."
        confirmLabel="Create Safety Backup & Restore"
        onConfirm={executeFullReplace}
        onCancel={() => setConfirmFullReplaceOpen(false)}
      />
    </div>
  );
};
