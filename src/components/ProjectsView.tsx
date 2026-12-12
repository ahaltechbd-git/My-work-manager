import React, { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, Edit3, FolderKanban, Plus, Search, Trash2, X } from 'lucide-react';
import { createId, db, deleteProjectCascade, logActivity } from '../db/database';
import type { Project, ProjectStatus } from '../db/types';
import { formatBytes } from '../services/fileStorage';
import { ConfirmDialog } from './ConfirmDialog';
import { DocumentManager } from './DocumentManager';

interface ProjectsViewProps {
  currency: string;
  onNavigate?: (view: string) => void;
}

const STATUS_LABELS: Record<ProjectStatus, string> = {
  planning: 'Planning',
  active: 'Active',
  on_hold: 'On Hold',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

const STATUS_COLORS: Record<ProjectStatus, string> = {
  planning: 'text-slate-600 dark:text-slate-400',
  active: 'text-emerald-600 dark:text-emerald-400',
  on_hold: 'text-amber-600 dark:text-amber-400',
  completed: 'text-sky-600 dark:text-sky-400',
  cancelled: 'text-red-600 dark:text-red-400',
};

export const ProjectsView: React.FC<ProjectsViewProps> = ({ currency }) => {
  const projects = useLiveQuery(() => db.projects.orderBy('updatedAt').reverse().toArray(), []) ?? [];
  const customers = useLiveQuery(() => db.customers.orderBy('name').toArray(), []) ?? [];
  const payments = useLiveQuery(() => db.payments.toArray(), []) ?? [];
  const attachments = useLiveQuery(() => db.attachments.toArray(), []) ?? [];
  const issues = useLiveQuery(() => db.issues.toArray(), []) ?? [];

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<ProjectStatus | 'all'>('all');
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editingProject, setEditingProject] = useState<Project | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Form fields
  const [title, setTitle] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState<ProjectStatus>('active');
  const [budgetAmount, setBudgetAmount] = useState('0');
  const [startDate, setStartDate] = useState(new Date().toISOString().slice(0, 10));
  const [dueDate, setDueDate] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const customerMap = useMemo(() => new Map(customers.map((c) => [c.id, c])), [customers]);

  const enrichedProjects = useMemo(() => {
    return projects.map((proj) => {
      const projPayments = payments.filter((p) => p.projectId === proj.id);
      const totalPaid = projPayments
        .filter((p) => p.status === 'paid' || p.status === 'partial')
        .reduce((sum, p) => sum + p.amount, 0);
      const balanceDue = Math.max(0, proj.budgetAmount - totalPaid);
      const collectionPercent =
        proj.budgetAmount > 0 ? Math.min(100, Math.round((totalPaid / proj.budgetAmount) * 100)) : 0;
      const projAttachments = attachments.filter((a) => a.projectId === proj.id);
      const attachmentBytes = projAttachments.reduce((s, a) => s + a.fileSize, 0);
      const openIssues = issues.filter(
        (i) => i.projectId === proj.id && i.status !== 'resolved' && i.status !== 'closed'
      ).length;

      return {
        project: proj,
        customerName: customerMap.get(proj.customerId)?.name || 'Personal / Unassigned',
        totalPaid,
        balanceDue,
        collectionPercent,
        attachmentCount: projAttachments.length,
        attachmentBytes,
        openIssues,
      };
    });
  }, [projects, payments, attachments, issues, customerMap]);

  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return enrichedProjects.filter((item) => {
      if (statusFilter !== 'all' && item.project.status !== statusFilter) return false;
      if (q) {
        return (
          item.project.title.toLowerCase().includes(q) ||
          item.customerName.toLowerCase().includes(q) ||
          item.project.description.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [enrichedProjects, searchQuery, statusFilter]);

  const activeDetail = useMemo(
    () => enrichedProjects.find((e) => e.project.id === selectedProjectId) || null,
    [enrichedProjects, selectedProjectId]
  );

  const openCreateForm = () => {
    setEditingProject(null);
    setTitle('');
    setCustomerId(customers[0]?.id || '');
    setDescription('');
    setStatus('active');
    setBudgetAmount('0');
    setStartDate(new Date().toISOString().slice(0, 10));
    setDueDate('');
    setFormError(null);
    setShowForm(true);
  };

  const openEditForm = (proj: Project) => {
    setEditingProject(proj);
    setTitle(proj.title);
    setCustomerId(proj.customerId);
    setDescription(proj.description);
    setStatus(proj.status);
    setBudgetAmount(String(proj.budgetAmount));
    setStartDate(proj.startDate);
    setDueDate(proj.dueDate);
    setFormError(null);
    setShowForm(true);
  };

  const handleSaveProject = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setFormError('Project title is required.');
      return;
    }
    const parsedBudget = Number(budgetAmount);
    if (Number.isNaN(parsedBudget) || parsedBudget < 0) {
      setFormError('Budget must be a valid non-negative number.');
      return;
    }

    const now = new Date().toISOString();
    await db.transaction('rw', [db.projects, db.activityLogs], async () => {
      if (editingProject) {
        await db.projects.update(editingProject.id, {
          title: trimmedTitle,
          customerId,
          description: description.trim(),
          status,
          budgetAmount: parsedBudget,
          startDate,
          dueDate,
          updatedAt: now,
        });
        await logActivity('project', editingProject.id, 'update', `Updated project "${trimmedTitle}"`);
      } else {
        const id = createId('proj');
        await db.projects.add({
          id,
          customerId,
          title: trimmedTitle,
          description: description.trim(),
          status,
          budgetAmount: parsedBudget,
          startDate,
          dueDate,
          createdAt: now,
          updatedAt: now,
        });
        await logActivity('project', id, 'create', `Created project "${trimmedTitle}"`);
      }
    });

    setShowForm(false);
  };

  const handleDeleteConfirmed = async () => {
    if (!confirmDeleteId) return;
    await deleteProjectCascade(confirmDeleteId);
    if (selectedProjectId === confirmDeleteId) setSelectedProjectId(null);
    setConfirmDeleteId(null);
  };

  if (activeDetail) {
    const { project, customerName, totalPaid, balanceDue, collectionPercent, attachmentCount, attachmentBytes } =
      activeDetail;
    const projectPayments = payments
      .filter((p) => p.projectId === project.id)
      .sort((a, b) => b.paymentDate.localeCompare(a.paymentDate));

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => setSelectedProjectId(null)}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to All Projects
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => openEditForm(project)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Edit3 className="h-3.5 w-3.5" />
              Edit Project
            </button>
            <button
              type="button"
              onClick={() => setConfirmDeleteId(project.id)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3.5 py-2 text-xs font-medium text-red-600 hover:bg-red-50 dark:border-red-900/60 dark:bg-slate-900 dark:text-red-400 dark:hover:bg-red-950/30"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete Project
            </button>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div>
              <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100">{project.title}</h2>
              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span className={`font-medium ${STATUS_COLORS[project.status]}`}>
                  {STATUS_LABELS[project.status]}
                </span>
                <span aria-hidden="true">·</span>
                <span>Client: {customerName}</span>
                <span aria-hidden="true">·</span>
                <span>
                  Timeline: {project.startDate || '—'} to {project.dueDate || 'Ongoing'}
                </span>
              </div>
              {project.description && (
                <p className="mt-3 max-w-2xl text-sm text-slate-600 dark:text-slate-300">
                  {project.description}
                </p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-6 border-t border-slate-100 pt-4 sm:grid-cols-4 lg:border-t-0 lg:pt-0 dark:border-slate-800">
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">Contract Budget</div>
                <div className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {currency} {project.budgetAmount.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">Collected</div>
                <div className="mt-1 font-mono text-base font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                  {currency} {totalPaid.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">Balance Due</div>
                <div className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {currency} {balanceDue.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">Documents</div>
                <div className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {attachmentCount} ({formatBytes(attachmentBytes)})
                </div>
              </div>
            </div>
          </div>

          <div className="mt-5">
            <div className="mb-1 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>Payment Collection Progress</span>
              <span className="font-mono tabular-nums">{collectionPercent}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
              <div className="h-full bg-slate-900 dark:bg-sky-500" style={{ width: `${collectionPercent}%` }} />
            </div>
          </div>
        </div>

        {/* Linked Project Payments */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Linked Payment Records ({projectPayments.length})
          </h3>
          {projectPayments.length === 0 ? (
            <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
              No payments logged for this project yet. Add payments from the Payments ledger.
            </p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                    <th className="py-2 pr-4">Date</th>
                    <th className="py-2 pr-4">Reference</th>
                    <th className="py-2 pr-4">Method</th>
                    <th className="py-2 pr-4">Status</th>
                    <th className="py-2 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {projectPayments.map((pay) => (
                    <tr key={pay.id}>
                      <td className="py-2.5 pr-4 font-mono tabular-nums">{pay.paymentDate}</td>
                      <td className="py-2.5 pr-4">{pay.reference || '—'}</td>
                      <td className="py-2.5 pr-4 capitalize">{pay.method.replace('_', ' ')}</td>
                      <td className="py-2.5 pr-4 capitalize">{pay.status}</td>
                      <td className="py-2.5 text-right font-mono font-medium tabular-nums">
                        {currency} {pay.amount.toFixed(2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Scoped Project Documents */}
        <DocumentManager scopedProjectId={project.id} />

        <ConfirmDialog
          open={confirmDeleteId !== null}
          title="Delete Project & Linked Records"
          message="Deleting this project will permanently remove its linked payments, local Blob documents, issues, schedules, and notes from MyWorkManagerDB inside a single transaction."
          confirmLabel="Delete Project"
          onConfirm={handleDeleteConfirmed}
          onCancel={() => setConfirmDeleteId(null)}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Projects</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Manage project budgets, client assignments, payment balances, and attached documents.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateForm}
          className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 dark:bg-sky-600 dark:hover:bg-sky-500 whitespace-nowrap shrink-0"
        >
          <Plus className="h-4 w-4" />
          New Project
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-900">
        <div className="relative max-w-xs flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search projects or clients..."
            className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pr-3 pl-9 text-sm text-slate-900 focus:border-slate-900 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
          {(['all', 'active', 'planning', 'on_hold', 'completed'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                statusFilter === st
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-950 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              {st === 'all' ? 'All' : STATUS_LABELS[st]}
            </button>
          ))}
        </div>
      </div>

      {/* Projects Table */}
      {filteredProjects.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-white px-6 py-14 text-center dark:border-slate-800 dark:bg-slate-900">
          <FolderKanban className="h-9 w-9 text-slate-300 dark:text-slate-600" />
          <p className="mt-3 text-sm font-medium text-slate-900 dark:text-slate-100">
            No projects found
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Create your first local project to track financials, documents, schedules, and issues.
          </p>
          <button
            type="button"
            onClick={openCreateForm}
            className="mt-4 inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 dark:bg-sky-600 dark:hover:bg-sky-500"
          >
            <Plus className="h-3.5 w-3.5" />
            Create First Project
          </button>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-950/50 dark:text-slate-400">
                <th className="px-4 py-3">Project & Client</th>
                <th className="px-3 py-3">Status</th>
                <th className="px-3 py-3 text-right">Budget</th>
                <th className="px-3 py-3 text-right">Paid</th>
                <th className="px-3 py-3 text-right">Balance</th>
                <th className="px-3 py-3 text-right">Docs</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredProjects.map((item) => (
                <tr
                  key={item.project.id}
                  className="transition-colors hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                >
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => setSelectedProjectId(item.project.id)}
                      className="text-left font-medium text-slate-900 hover:underline dark:text-slate-100"
                    >
                      {item.project.title}
                    </button>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                      <span>{item.customerName}</span>
                      {item.project.dueDate && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">Due {item.project.dueDate}</span>
                        </>
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-3 text-xs">
                    <span className={`font-medium ${STATUS_COLORS[item.project.status]}`}>
                      {STATUS_LABELS[item.project.status]}
                    </span>
                  </td>
                  <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-slate-800 dark:text-slate-200">
                    {currency} {item.project.budgetAmount.toFixed(2)}
                  </td>
                  <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-emerald-600 dark:text-emerald-400">
                    {currency} {item.totalPaid.toFixed(2)}
                  </td>
                  <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                    {currency} {item.balanceDue.toFixed(2)}
                  </td>
                  <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400">
                    {item.attachmentCount}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setSelectedProjectId(item.project.id)}
                        className="rounded-md px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        Open
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditForm(item.project)}
                        className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                        title="Edit project"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(item.project.id)}
                        className="rounded-md p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                        title="Delete project"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Create / Edit Modal */}
      {showForm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {editingProject ? 'Edit Project' : 'New Project'}
              </h3>
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveProject} className="mt-4 space-y-4">
              {formError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
                  {formError}
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Project Title
                </label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Customer
                  </label>
                  <select
                    value={customerId}
                    onChange={(e) => setCustomerId(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="">Personal / No Client</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} {c.company ? `(${c.company})` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Status
                  </label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as ProjectStatus)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    {Object.entries(STATUS_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Budget ({currency})
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={budgetAmount}
                    onChange={(e) => setBudgetAmount(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Start Date
                  </label>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Due Date
                  </label>
                  <input
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Description
                </label>
                <textarea
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowForm(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 dark:bg-sky-600 dark:hover:bg-sky-500"
                >
                  {editingProject ? 'Save Changes' : 'Create Project'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmDeleteId !== null}
        title="Delete Project & Linked Records"
        message="Deleting this project will permanently remove its linked payments, local Blob documents, issues, schedules, and notes from MyWorkManagerDB inside a single transaction."
        confirmLabel="Delete Project"
        onConfirm={handleDeleteConfirmed}
        onCancel={() => setConfirmDeleteId(null)}
      />
    </div>
  );
};
