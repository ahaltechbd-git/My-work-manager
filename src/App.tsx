import React, { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertTriangle,
  CheckSquare,
  CreditCard,
  Download,
  FileArchive,
  FolderKanban,
  HardDrive,
  LayoutDashboard,
  Menu,
  Moon,
  Sun,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import { db, ensureDefaultSettings, setSetting } from './db/database';
import type { BackupReminderFrequency } from './db/types';
import { useOnlineStatus, usePWAInstall } from './hooks/usePWAInstall';
import { evaluateBackupReminder, tryShowLocalNotification } from './services/reminderService';
import { createFullBackup, recordBackupCompleted } from './services/backupService';
import { triggerBlobDownload } from './services/fileStorage';
import { BackupDashboard } from './components/BackupDashboard';
import { CustomersView } from './components/CustomersView';
import { DocumentManager } from './components/DocumentManager';
import { OverviewDashboard } from './components/OverviewDashboard';
import { PaymentsView } from './components/PaymentsView';
import { ProjectsView } from './components/ProjectsView';
import { WorkNotesView } from './components/WorkNotesView';

type NavView = 'overview' | 'projects' | 'customers' | 'payments' | 'documents' | 'work' | 'backup';

const NAV_ITEMS: Array<{ id: NavView; label: string; icon: React.FC<{ className?: string }> }> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'projects', label: 'Projects', icon: FolderKanban },
  { id: 'customers', label: 'Customers', icon: Users },
  { id: 'payments', label: 'Payments', icon: CreditCard },
  { id: 'documents', label: 'Documents', icon: FileArchive },
  { id: 'work', label: 'Issues & Notes', icon: CheckSquare },
  { id: 'backup', label: 'Backup & Storage', icon: HardDrive },
];

export default function App() {
  const [activeView, setActiveView] = useState<NavView>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [reminderDismissed, setReminderDismissed] = useState(false);
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  const settingsRows = useLiveQuery(() => db.settings.toArray(), []) ?? [];
  const projectsCount = useLiveQuery(() => db.projects.count(), []) ?? 0;

  const isOnline = useOnlineStatus();
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();

  useEffect(() => {
    ensureDefaultSettings();
  }, []);

  const getSettingVal = (key: string, fallback: string) =>
    settingsRows.find((s) => s.key === key)?.value || fallback;

  const currency = getSettingVal('currency', 'USD');
  const theme = getSettingVal('theme', 'light');
  const lastBackupDate = getSettingVal('lastBackupDate', '');
  const reminderFrequency = getSettingVal('backupReminderFrequency', 'weekly') as BackupReminderFrequency;

  useEffect(() => {
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [theme]);

  const reminderEval = evaluateBackupReminder(reminderFrequency, lastBackupDate);

  // Optionally fire native Notification once when backup is due and records exist
  useEffect(() => {
    if (projectsCount > 0 && reminderEval.isDue) {
      tryShowLocalNotification('My Work Manager — Backup Reminder', reminderEval.reason);
    }
  }, [projectsCount, reminderEval.isDue, reminderEval.reason]);

  const handleToggleTheme = async () => {
    await setSetting('theme', theme === 'dark' ? 'light' : 'dark');
  };

  const handleQuickBackup = async () => {
    const res = await createFullBackup();
    triggerBlobDownload(res.blob, res.fileName);
    await recordBackupCompleted(res.fileName, res.sizeBytes);
  };

  const activeLabel = NAV_ITEMS.find((i) => i.id === activeView)?.label || 'Overview';

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-slate-200 bg-white lg:flex dark:border-slate-800 dark:bg-slate-900">
        <div className="flex h-16 items-center border-b border-slate-200 px-5 dark:border-slate-800">
          <span className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
            My Work Manager
          </span>
        </div>

        <nav className="flex-1 space-y-1 p-3" aria-label="Primary navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveView(item.id)}
                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white dark:bg-sky-600'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-200 p-4 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
          <div className="font-medium text-slate-700 dark:text-slate-300">Local Device Storage</div>
          <div className="mt-0.5 font-mono">MyWorkManagerDB (IndexedDB)</div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/50"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 flex w-64 flex-col bg-white dark:bg-slate-900">
            <div className="flex h-14 items-center justify-between border-b border-slate-200 px-4 dark:border-slate-800">
              <span className="font-display text-base font-bold">My Work Manager</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-lg p-1.5 text-slate-500"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <nav className="flex-1 space-y-1 p-3">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeView === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveView(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium ${
                      active
                        ? 'bg-slate-900 text-white dark:bg-sky-600'
                        : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar Contract: Breadcrumb on left, primary actions on right */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-slate-200 bg-white/95 px-4 backdrop-blur-xs sm:px-6 dark:border-slate-800 dark:bg-slate-900/95">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 lg:hidden dark:text-slate-300 dark:hover:bg-slate-800"
              aria-label="Open navigation menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 truncate text-sm">
              <span className="hidden text-slate-400 sm:inline">My Work Manager</span>
              <span className="hidden text-slate-300 sm:inline dark:text-slate-700">/</span>
              <span className="truncate font-semibold text-slate-900 dark:text-slate-100">
                {activeLabel}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {!isInstalled && isInstallable && (
              <button
                type="button"
                onClick={install}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5" />
                Install App
              </button>
            )}

            {!isInstalled && !isInstallable && isIOS && (
              <button
                type="button"
                onClick={() => setShowIOSGuide(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                Install on iOS
              </button>
            )}

            <select
              aria-label="Workspace currency"
              value={currency}
              onChange={(e) => setSetting('currency', e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
            >
              <option value="USD">USD</option>
              <option value="EUR">EUR</option>
              <option value="GBP">GBP</option>
              <option value="BDT">BDT</option>
              <option value="CAD">CAD</option>
              <option value="AUD">AUD</option>
            </select>

            <button
              type="button"
              onClick={handleToggleTheme}
              aria-label="Toggle color theme"
              className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={handleQuickBackup}
              className="hidden sm:inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-sky-600 dark:hover:bg-sky-500 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              Backup Now
            </button>
          </div>
        </header>

        {/* Main Content Viewport */}
        <main className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6">
          {/* Offline Connectivity Banner */}
          {!isOnline && (
            <div className="mb-4 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              <WifiOff className="h-4 w-4 shrink-0" />
              <span>
                Offline Mode — All business records, financial calculations, and documents operate locally from IndexedDB.
              </span>
            </div>
          )}

          {/* In-App Local Backup Reminder Banner */}
          {projectsCount > 0 && reminderEval.isDue && !reminderDismissed && activeView !== 'backup' && (
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              <div className="flex items-center gap-2.5">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>{reminderEval.reason}</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleQuickBackup}
                  className="rounded-lg bg-amber-900 px-3 py-1.5 font-medium text-white hover:bg-amber-800"
                >
                  Download .mwmbak Backup
                </button>
                <button
                  type="button"
                  onClick={() => setReminderDismissed(true)}
                  className="rounded-lg px-2 py-1 text-amber-800 hover:bg-amber-100 dark:text-amber-200 dark:hover:bg-amber-900/40"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {activeView === 'overview' && (
            <OverviewDashboard currency={currency} onNavigate={setActiveView} />
          )}
          {activeView === 'projects' && <ProjectsView currency={currency} />}
          {activeView === 'customers' && <CustomersView currency={currency} />}
          {activeView === 'payments' && <PaymentsView currency={currency} />}
          {activeView === 'documents' && <DocumentManager />}
          {activeView === 'work' && <WorkNotesView />}
          {activeView === 'backup' && (
            <BackupDashboard
              currency={currency}
              onNavigateDocuments={() => setActiveView('documents')}
            />
          )}
        </main>
      </div>

      {/* iOS Safari Install Guide */}
      {showIOSGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Install on iPhone / iPad
            </h3>
            <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              1. Tap the <strong>Share</strong> button in Safari toolbar.
              <br />
              2. Scroll down and tap <strong>Add to Home Screen</strong>.
            </p>
            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="mt-4 w-full rounded-lg bg-slate-900 py-2 text-xs font-medium text-white dark:bg-sky-600"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
