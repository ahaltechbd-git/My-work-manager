import React, { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { AlertCircle, Calendar, CheckCircle2, Pin, Plus, StickyNote, Trash2 } from 'lucide-react';
import { createId, db, logActivity } from '../db/database';
import type { IssuePriority, IssueStatus, ScheduleStatus } from '../db/types';
import { ConfirmDialog } from './ConfirmDialog';

type WorkTab = 'issues' | 'schedules' | 'notes';

export const WorkNotesView: React.FC = () => {
  const [activeTab, setActiveTab] = useState<WorkTab>('issues');

  const projects = useLiveQuery(() => db.projects.orderBy('title').toArray(), []) ?? [];
  const issues = useLiveQuery(() => db.issues.orderBy('createdAt').reverse().toArray(), []) ?? [];
  const schedules = useLiveQuery(() => db.schedules.orderBy('scheduledDate').toArray(), []) ?? [];
  const notes = useLiveQuery(() => db.notes.orderBy('updatedAt').reverse().toArray(), []) ?? [];

  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id, p.title])), [projects]);

  // Issue form
  const [issueTitle, setIssueTitle] = useState('');
  const [issueProjectId, setIssueProjectId] = useState('');
  const [issuePriority, setIssuePriority] = useState<IssuePriority>('medium');
  const [issueDueDate, setIssueDueDate] = useState('');

  // Schedule form
  const [schTitle, setSchTitle] = useState('');
  const [schProjectId, setSchProjectId] = useState('');
  const [schDate, setSchDate] = useState(new Date().toISOString().slice(0, 10));
  const [schTime, setSchTime] = useState('10:00');
  const [schDuration, setSchDuration] = useState('45');

  // Note form
  const [noteTitle, setNoteTitle] = useState('');
  const [noteProjectId, setNoteProjectId] = useState('');
  const [noteContent, setNoteContent] = useState('');

  const [pendingDelete, setPendingDelete] = useState<{ type: WorkTab; id: string } | null>(null);

  const handleAddIssue = async (e: React.FormEvent) => {
    e.preventDefault();
    const pid = issueProjectId || projects[0]?.id;
    if (!pid || !issueTitle.trim()) return;
    const now = new Date().toISOString();
    const id = createId('iss');

    await db.transaction('rw', [db.issues, db.activityLogs], async () => {
      await db.issues.add({
        id,
        projectId: pid,
        title: issueTitle.trim(),
        description: '',
        status: 'open',
        priority: issuePriority,
        dueDate: issueDueDate,
        createdAt: now,
        updatedAt: now,
      });
      await logActivity('issue', id, 'create', `Logged issue "${issueTitle.trim()}"`);
    });
    setIssueTitle('');
  };

  const handleIssueStatus = async (id: string, status: IssueStatus) => {
    await db.issues.update(id, { status, updatedAt: new Date().toISOString() });
  };

  const handleAddSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    const pid = schProjectId || projects[0]?.id;
    if (!pid || !schTitle.trim()) return;
    const now = new Date().toISOString();
    const id = createId('sch');

    await db.transaction('rw', [db.schedules, db.activityLogs], async () => {
      await db.schedules.add({
        id,
        projectId: pid,
        title: schTitle.trim(),
        description: '',
        scheduledDate: schDate,
        scheduledTime: schTime,
        durationMinutes: Number(schDuration) || 30,
        status: 'scheduled',
        createdAt: now,
        updatedAt: now,
      });
      await logActivity('schedule', id, 'create', `Scheduled "${schTitle.trim()}" for ${schDate}`);
    });
    setSchTitle('');
  };

  const handleScheduleStatus = async (id: string, status: ScheduleStatus) => {
    await db.schedules.update(id, { status, updatedAt: new Date().toISOString() });
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteTitle.trim()) return;
    const now = new Date().toISOString();
    const id = createId('note');

    await db.transaction('rw', [db.notes, db.activityLogs], async () => {
      await db.notes.add({
        id,
        projectId: noteProjectId,
        title: noteTitle.trim(),
        content: noteContent.trim(),
        pinned: 0,
        createdAt: now,
        updatedAt: now,
      });
      await logActivity('note', id, 'create', `Created note "${noteTitle.trim()}"`);
    });
    setNoteTitle('');
    setNoteContent('');
  };

  const handleTogglePin = async (id: string, current: number) => {
    await db.notes.update(id, { pinned: current ? 0 : 1, updatedAt: new Date().toISOString() });
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    if (pendingDelete.type === 'issues') await db.issues.delete(pendingDelete.id);
    if (pendingDelete.type === 'schedules') await db.schedules.delete(pendingDelete.id);
    if (pendingDelete.type === 'notes') await db.notes.delete(pendingDelete.id);
    setPendingDelete(null);
  };

  const sortedNotes = useMemo(
    () => [...notes].sort((a, b) => b.pinned - a.pinned || b.updatedAt.localeCompare(a.updatedAt)),
    [notes]
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            Issues, Schedules & Notes
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            All project tasks, appointments, and scratchpad notes stored in IndexedDB and included in full backups.
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
          <button
            type="button"
            onClick={() => setActiveTab('issues')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'issues'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-950 dark:text-slate-100'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
            }`}
          >
            <AlertCircle className="h-3.5 w-3.5" />
            Issues ({issues.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('schedules')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'schedules'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-950 dark:text-slate-100'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
            }`}
          >
            <Calendar className="h-3.5 w-3.5" />
            Schedules ({schedules.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('notes')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'notes'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-950 dark:text-slate-100'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
            }`}
          >
            <StickyNote className="h-3.5 w-3.5" />
            Notes ({notes.length})
          </button>
        </div>
      </div>

      {activeTab === 'issues' && (
        <div className="space-y-4">
          <form
            onSubmit={handleAddIssue}
            className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-12 dark:border-slate-800 dark:bg-slate-900"
          >
            <input
              type="text"
              required
              value={issueTitle}
              onChange={(e) => setIssueTitle(e.target.value)}
              placeholder="Describe issue or blocker..."
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm sm:col-span-5 dark:border-slate-700 dark:bg-slate-950"
            />
            <select
              value={issueProjectId || projects[0]?.id || ''}
              onChange={(e) => setIssueProjectId(e.target.value)}
              disabled={projects.length === 0}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm sm:col-span-3 dark:border-slate-700 dark:bg-slate-950"
            >
              {projects.length === 0 ? (
                <option value="">Create project first</option>
              ) : (
                projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))
              )}
            </select>
            <select
              value={issuePriority}
              onChange={(e) => setIssuePriority(e.target.value as IssuePriority)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm sm:col-span-2 dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
              <option value="critical">Critical</option>
            </select>
            <button
              type="submit"
              disabled={projects.length === 0}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 sm:col-span-2 dark:bg-sky-600"
            >
              <Plus className="h-3.5 w-3.5" />
              Log Issue
            </button>
          </form>

          <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
            {issues.length === 0 ? (
              <div className="px-6 py-10 text-center text-xs text-slate-500">
                No issues logged. Add an issue above to track blockers by project.
              </div>
            ) : (
              issues.map((iss) => (
                <div key={iss.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div>
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100">{iss.title}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span>{projectMap.get(iss.projectId) || 'Unlinked'}</span>
                      <span aria-hidden="true">·</span>
                      <span className="capitalize">Priority: {iss.priority}</span>
                      {iss.dueDate && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">Due {iss.dueDate}</span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <select
                      value={iss.status}
                      onChange={(e) => handleIssueStatus(iss.id, e.target.value as IssueStatus)}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs dark:border-slate-700 dark:bg-slate-950"
                    >
                      <option value="open">Open</option>
                      <option value="in_progress">In Progress</option>
                      <option value="resolved">Resolved</option>
                      <option value="closed">Closed</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => setPendingDelete({ type: 'issues', id: iss.id })}
                      className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {activeTab === 'schedules' && (
        <div className="space-y-4">
          <form
            onSubmit={handleAddSchedule}
            className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-12 dark:border-slate-800 dark:bg-slate-900"
          >
            <input
              type="text"
              required
              value={schTitle}
              onChange={(e) => setSchTitle(e.target.value)}
              placeholder="Meeting, site visit, or deadline..."
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm sm:col-span-4 dark:border-slate-700 dark:bg-slate-950"
            />
            <select
              value={schProjectId || projects[0]?.id || ''}
              onChange={(e) => setSchProjectId(e.target.value)}
              disabled={projects.length === 0}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm sm:col-span-3 dark:border-slate-700 dark:bg-slate-950"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
            <input
              type="date"
              value={schDate}
              onChange={(e) => setSchDate(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm sm:col-span-2 dark:border-slate-700 dark:bg-slate-950"
            />
            <input
              type="time"
              value={schTime}
              onChange={(e) => setSchTime(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm sm:col-span-1 dark:border-slate-700 dark:bg-slate-950"
            />
            <button
              type="submit"
              disabled={projects.length === 0}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 sm:col-span-2 dark:bg-sky-600"
            >
              <Plus className="h-3.5 w-3.5" />
              Schedule
            </button>
          </form>

          <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
            {schedules.length === 0 ? (
              <div className="px-6 py-10 text-center text-xs text-slate-500">
                No scheduled events. Add a milestone or appointment above.
              </div>
            ) : (
              schedules.map((sch) => (
                <div key={sch.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div>
                    <div className="flex items-center gap-2 text-sm font-medium text-slate-900 dark:text-slate-100">
                      {sch.status === 'completed' && (
                        <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                      )}
                      <span>{sch.title}</span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-mono tabular-nums">
                        {sch.scheduledDate} {sch.scheduledTime}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{projectMap.get(sch.projectId) || 'Unlinked'}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{sch.durationMinutes} min</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <select
                      value={sch.status}
                      onChange={(e) => handleScheduleStatus(sch.id, e.target.value as ScheduleStatus)}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs dark:border-slate-700 dark:bg-slate-950"
                    >
                      <option value="scheduled">Scheduled</option>
                      <option value="completed">Completed</option>
                      <option value="missed">Missed</option>
                      <option value="cancelled">Cancelled</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => setPendingDelete({ type: 'schedules', id: sch.id })}
                      className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {activeTab === 'notes' && (
        <div className="space-y-4">
          <form
            onSubmit={handleAddNote}
            className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <input
                type="text"
                required
                value={noteTitle}
                onChange={(e) => setNoteTitle(e.target.value)}
                placeholder="Note title..."
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm sm:col-span-2 dark:border-slate-700 dark:bg-slate-950"
              />
              <select
                value={noteProjectId}
                onChange={(e) => setNoteProjectId(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="">General Business Note</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
            </div>
            <textarea
              rows={3}
              value={noteContent}
              onChange={(e) => setNoteContent(e.target.value)}
              placeholder="Write project notes, meeting takeaways, or checklists..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <div className="flex justify-end">
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 dark:bg-sky-600"
              >
                <Plus className="h-3.5 w-3.5" />
                Save Note
              </button>
            </div>
          </form>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {sortedNotes.map((note) => (
              <div
                key={note.id}
                className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <h4 className="font-medium text-slate-900 dark:text-slate-100">{note.title}</h4>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleTogglePin(note.id, note.pinned)}
                        className={`rounded p-1 ${
                          note.pinned
                            ? 'text-sky-600 dark:text-sky-400'
                            : 'text-slate-400 hover:text-slate-700'
                        }`}
                        title={note.pinned ? 'Unpin note' : 'Pin note'}
                      >
                        <Pin className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingDelete({ type: 'notes', id: note.id })}
                        className="rounded p-1 text-slate-400 hover:text-red-600"
                        title="Delete note"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {note.projectId ? projectMap.get(note.projectId) || 'Unlinked' : 'General Note'}
                    <span className="mx-1.5" aria-hidden="true">
                      ·
                    </span>
                    <span className="font-mono tabular-nums">{note.updatedAt.slice(0, 10)}</span>
                  </div>
                  <p className="mt-3 whitespace-pre-wrap text-sm text-slate-700 dark:text-slate-300">
                    {note.content}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete Item"
        message="Permanently remove this item from your local database?"
        confirmLabel="Delete"
        onConfirm={handleConfirmDelete}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
};
