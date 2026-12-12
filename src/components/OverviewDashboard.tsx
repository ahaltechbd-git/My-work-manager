import React, { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertCircle,
  ArrowRight,
  Calendar,
  Database,
  FolderPlus,
  HardDrive,
  Upload,
} from 'lucide-react';
import { db } from '../db/database';
import { loadSampleBusinessData } from '../db/seed';
import { formatBytes } from '../services/fileStorage';

interface OverviewDashboardProps {
  currency: string;
  onNavigate: (view: 'projects' | 'customers' | 'payments' | 'documents' | 'work' | 'backup') => void;
}

export const OverviewDashboard: React.FC<OverviewDashboardProps> = ({ currency, onNavigate }) => {
  const projects = useLiveQuery(() => db.projects.toArray(), []) ?? [];
  const customers = useLiveQuery(() => db.customers.toArray(), []) ?? [];
  const payments = useLiveQuery(() => db.payments.toArray(), []) ?? [];
  const attachments = useLiveQuery(() => db.attachments.toArray(), []) ?? [];
  const issues = useLiveQuery(() => db.issues.toArray(), []) ?? [];
  const schedules = useLiveQuery(() => db.schedules.orderBy('scheduledDate').toArray(), []) ?? [];
  const activityLogs =
    useLiveQuery(() => db.activityLogs.orderBy('timestamp').reverse().limit(10).toArray(), []) ?? [];

  const [seeding, setSeeding] = useState(false);
  const [seedError, setSeedError] = useState<string | null>(null);

  const stats = useMemo(() => {
    const totalContract = projects.reduce((s, p) => s + p.budgetAmount, 0);
    const totalCollected = payments
      .filter((p) => p.status === 'paid' || p.status === 'partial')
      .reduce((s, p) => s + p.amount, 0);
    const outstanding = Math.max(0, totalContract - totalCollected);
    const activeProjects = projects.filter((p) => p.status === 'active').length;
    const attachmentBytes = attachments.reduce((s, a) => s + a.fileSize, 0);
    const openIssues = issues.filter((i) => i.status === 'open' || i.status === 'in_progress').length;
    const upcomingSchedules = schedules.filter((s) => s.status === 'scheduled').slice(0, 5);

    return {
      totalContract,
      totalCollected,
      outstanding,
      activeProjects,
      attachmentBytes,
      openIssues,
      upcomingSchedules,
    };
  }, [projects, payments, attachments, issues, schedules]);

  const handleLoadSample = async () => {
    setSeeding(true);
    setSeedError(null);
    try {
      await loadSampleBusinessData();
    } catch (err) {
      setSeedError(err instanceof Error ? err.message : 'Unable to load sample data.');
    } finally {
      setSeeding(false);
    }
  };

  if (projects.length === 0 && customers.length === 0) {
    return (
      <div className="space-y-6">
        <div className="rounded-xl border border-slate-200 bg-white p-8 dark:border-slate-800 dark:bg-slate-900">
          <div className="max-w-2xl">
            <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
              Welcome to My Work Manager
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              Your personal, completely offline business workspace. All projects, customer records, payment ledgers, and binary documents live inside <span className="font-mono">MyWorkManagerDB</span> on this device—with zero cloud accounts or external transmission.
            </p>

            {seedError && (
              <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
                {seedError}
              </div>
            )}

            <div className="mt-6 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => onNavigate('projects')}
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-sky-600 dark:hover:bg-sky-500"
              >
                <FolderPlus className="h-4 w-4" />
                Create First Project
              </button>

              <button
                type="button"
                onClick={() => onNavigate('backup')}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Upload className="h-4 w-4" />
                Restore .mwmbak Backup
              </button>

              <button
                type="button"
                onClick={handleLoadSample}
                disabled={seeding}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-800 dark:bg-slate-800 dark:text-slate-200"
              >
                <Database className="h-4 w-4" />
                {seeding ? 'Loading Sample Data...' : 'Load Sample Business Data'}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Workspace Overview</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Real-time financial calculations and operational summary from local IndexedDB storage.
        </p>
      </div>

      {/* 4-Column KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500 dark:text-slate-400">Total Contract Value</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            {currency} {stats.totalContract.toLocaleString(undefined, { minimumFractionDigits: 2 })}
          </div>
          <div className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            {projects.length} project(s) · {stats.activeProjects} active
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500 dark:text-slate-400">Collected Revenue</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
            {currency} {stats.totalCollected.toLocaleString(undefined, { minimumFractionDigits: 2 })}
          </div>
          <div className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            {payments.length} ledger entry(s)
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500 dark:text-slate-400">Outstanding Balance</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            {currency} {stats.outstanding.toLocaleString(undefined, { minimumFractionDigits: 2 })}
          </div>
          <div className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            {customers.length} client account(s)
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500 dark:text-slate-400">Local Document Vault</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            {attachments.length} files
          </div>
          <div className="mt-2 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span className="font-mono tabular-nums">{formatBytes(stats.attachmentBytes)}</span>
            <button
              type="button"
              onClick={() => onNavigate('documents')}
              className="font-medium text-sky-700 hover:underline dark:text-sky-400"
            >
              Open Vault
            </button>
          </div>
        </div>
      </div>

      {/* 2-Column Operational Detail */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Calendar className="h-4 w-4 text-slate-500" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Upcoming Schedules & Open Issues
              </h3>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('work')}
              className="inline-flex items-center gap-1 text-xs font-medium text-sky-700 hover:underline dark:text-sky-400"
            >
              Manage <ArrowRight className="h-3 w-3" />
            </button>
          </div>

          <div className="mt-3 flex items-center gap-4 border-b border-slate-100 pb-3 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-300">
            <span className="inline-flex items-center gap-1.5">
              <AlertCircle className="h-3.5 w-3.5 text-amber-600" />
              <span className="font-mono font-semibold tabular-nums">{stats.openIssues}</span> open issue(s)
            </span>
            <span aria-hidden="true">·</span>
            <span>
              <span className="font-mono font-semibold tabular-nums">{stats.upcomingSchedules.length}</span>{' '}
              upcoming appointment(s)
            </span>
          </div>

          {stats.upcomingSchedules.length === 0 ? (
            <p className="mt-4 text-xs text-slate-500 dark:text-slate-400">
              No upcoming scheduled items.
            </p>
          ) : (
            <ul className="mt-3 divide-y divide-slate-100 text-xs dark:divide-slate-800">
              {stats.upcomingSchedules.map((sch) => (
                <li key={sch.id} className="flex items-center justify-between py-2.5">
                  <span className="font-medium text-slate-800 dark:text-slate-200">{sch.title}</span>
                  <span className="font-mono tabular-nums text-slate-500">
                    {sch.scheduledDate} {sch.scheduledTime}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <HardDrive className="h-4 w-4 text-slate-500" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Recent Local Activity Log
              </h3>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('backup')}
              className="inline-flex items-center gap-1 text-xs font-medium text-sky-700 hover:underline dark:text-sky-400"
            >
              Backup Center <ArrowRight className="h-3 w-3" />
            </button>
          </div>

          {activityLogs.length === 0 ? (
            <p className="mt-4 text-xs text-slate-500 dark:text-slate-400">
              Activity logs will appear here as you manage projects, payments, documents, and backups.
            </p>
          ) : (
            <ul className="mt-3 divide-y divide-slate-100 text-xs dark:divide-slate-800">
              {activityLogs.map((log) => (
                <li key={log.id} className="flex items-start justify-between gap-3 py-2.5">
                  <span className="text-slate-700 dark:text-slate-300">{log.summary}</span>
                  <span className="shrink-0 font-mono tabular-nums text-slate-400">
                    {log.timestamp.slice(0, 10)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
};
