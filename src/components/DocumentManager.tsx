import React, { useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Check,
  Download,
  Edit3,
  Eye,
  FileArchive,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { db } from '../db/database';
import type { AttachmentRecord } from '../db/types';
import {
  type AttachmentCategory,
  deleteAttachments,
  formatBytes,
  getAttachmentCategory,
  isPreviewableAttachment,
  renameAttachment,
  SUPPORTED_EXTENSIONS,
  triggerBlobDownload,
  uploadAttachmentsToProject,
  type UploadProgressEvent,
} from '../services/fileStorage';
import { AttachmentPreviewModal } from './AttachmentPreviewModal';
import { ConfirmDialog } from './ConfirmDialog';

interface DocumentManagerProps {
  scopedProjectId?: string;
}

export const DocumentManager: React.FC<DocumentManagerProps> = ({ scopedProjectId }) => {
  const projects = useLiveQuery(() => db.projects.orderBy('title').toArray(), []) ?? [];
  const attachments =
    useLiveQuery(
      () =>
        scopedProjectId
          ? db.attachments.where('projectId').equals(scopedProjectId).reverse().sortBy('uploadDate')
          : db.attachments.orderBy('uploadDate').reverse().toArray(),
      [scopedProjectId]
    ) ?? [];

  const [selectedProjectId, setSelectedProjectId] = useState<string>(scopedProjectId || '');
  const [uploadDescription, setUploadDescription] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<AttachmentCategory>('all');
  const [projectFilter, setProjectFilter] = useState<string>(scopedProjectId || 'all');
  const [uploadProgress, setUploadProgress] = useState<UploadProgressEvent | null>(null);
  const [uploadMessages, setUploadMessages] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );
  const [isDragging, setIsDragging] = useState(false);

  const [previewAttachment, setPreviewAttachment] = useState<AttachmentRecord | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editNameValue, setEditNameValue] = useState('');
  const [editDescValue, setEditDescValue] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmDeleteIds, setConfirmDeleteIds] = useState<string[] | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeUploadProjectId = scopedProjectId || selectedProjectId || projects[0]?.id || '';

  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id, p.title])), [projects]);

  const filteredAttachments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return attachments.filter((att) => {
      if (!scopedProjectId && projectFilter !== 'all' && att.projectId !== projectFilter) {
        return false;
      }
      if (categoryFilter !== 'all') {
        const cat = getAttachmentCategory(att.mimeType, att.originalFileName);
        if (cat !== categoryFilter) return false;
      }
      if (q) {
        const projName = (projectMap.get(att.projectId) || '').toLowerCase();
        return (
          att.displayName.toLowerCase().includes(q) ||
          att.originalFileName.toLowerCase().includes(q) ||
          att.description.toLowerCase().includes(q) ||
          projName.includes(q)
        );
      }
      return true;
    });
  }, [attachments, scopedProjectId, projectFilter, categoryFilter, searchQuery, projectMap]);

  const totalStorageBytes = useMemo(
    () => attachments.reduce((sum, att) => sum + (att.fileSize || 0), 0),
    [attachments]
  );

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    if (!activeUploadProjectId) {
      setUploadMessages({
        type: 'error',
        text: 'Create a project first before uploading documents.',
      });
      return;
    }

    setUploadMessages(null);
    const files = Array.from(fileList);
    try {
      const result = await uploadAttachmentsToProject(
        activeUploadProjectId,
        files,
        uploadDescription,
        (prog) => setUploadProgress(prog)
      );
      setUploadProgress(null);
      setUploadDescription('');

      if (result.errors.length > 0 && result.uploaded.length === 0) {
        setUploadMessages({
          type: 'error',
          text: result.errors.map((e) => `${e.fileName}: ${e.reason}`).join(' '),
        });
      } else if (result.errors.length > 0) {
        setUploadMessages({
          type: 'error',
          text: `Uploaded ${result.uploaded.length} file(s), ${result.errors.length} skipped: ${result.errors
            .map((e) => `${e.fileName} (${e.reason})`)
            .join('; ')}`,
        });
      } else {
        setUploadMessages({
          type: 'success',
          text: `Stored ${result.uploaded.length} document(s) locally in IndexedDB as binary Blobs.`,
        });
      }
    } catch (err) {
      setUploadProgress(null);
      setUploadMessages({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to store documents.',
      });
    }
  };

  const handleStartEdit = (att: AttachmentRecord) => {
    setEditingId(att.attachmentId);
    setEditNameValue(att.displayName);
    setEditDescValue(att.description || '');
  };

  const handleSaveEdit = async (attachmentId: string) => {
    try {
      await renameAttachment(attachmentId, editNameValue, editDescValue);
      setEditingId(null);
    } catch (err) {
      setUploadMessages({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to rename attachment.',
      });
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteIds) return;
    await deleteAttachments(confirmDeleteIds);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of confirmDeleteIds) next.delete(id);
      return next;
    });
    setConfirmDeleteIds(null);
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllVisible = () => {
    if (filteredAttachments.length === 0) return;
    const allSelected = filteredAttachments.every((a) => selectedIds.has(a.attachmentId));
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredAttachments.map((a) => a.attachmentId)));
    }
  };

  const renderCategoryIcon = (mimeType: string, fileName: string) => {
    const cat = getAttachmentCategory(mimeType, fileName);
    if (cat === 'image') return <ImageIcon className="h-4 w-4 text-sky-600 dark:text-sky-400" />;
    if (cat === 'spreadsheet')
      return <FileSpreadsheet className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />;
    if (cat === 'archive')
      return <FileArchive className="h-4 w-4 text-amber-600 dark:text-amber-400" />;
    return <FileText className="h-4 w-4 text-slate-600 dark:text-slate-300" />;
  };

  const categories: Array<{ id: AttachmentCategory; label: string }> = [
    { id: 'all', label: 'All' },
    { id: 'pdf', label: 'PDF' },
    { id: 'image', label: 'Images' },
    { id: 'word', label: 'Word' },
    { id: 'spreadsheet', label: 'Excel / CSV' },
    { id: 'archive', label: 'ZIP' },
    { id: 'text', label: 'TXT' },
  ];

  return (
    <div className="space-y-6">
      {/* Upload Dropzone & Project Binding */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Local Document Storage
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Files are saved directly inside IndexedDB as native Blob objects. Supported:{' '}
              {SUPPORTED_EXTENSIONS.map((e) => e.toUpperCase()).join(', ')}.
            </p>
          </div>
          <div className="text-xs text-slate-600 dark:text-slate-300">
            <span>Stored files: </span>
            <span className="font-mono font-semibold tabular-nums">{attachments.length}</span>
            <span className="mx-2 text-slate-300 dark:text-slate-700" aria-hidden="true">
              ·
            </span>
            <span>Attachment footprint: </span>
            <span className="font-mono font-semibold tabular-nums">
              {formatBytes(totalStorageBytes)}
            </span>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
          {!scopedProjectId && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                Target Project
              </label>
              <select
                value={activeUploadProjectId}
                onChange={(e) => setSelectedProjectId(e.target.value)}
                disabled={projects.length === 0}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                {projects.length === 0 ? (
                  <option value="">No projects available</option>
                ) : (
                  projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))
                )}
              </select>
            </div>
          )}

          <div className={scopedProjectId ? 'md:col-span-3' : 'md:col-span-2'}>
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Document Description (optional, applies to batch)
            </label>
            <input
              type="text"
              value={uploadDescription}
              onChange={(e) => setUploadDescription(e.target.value)}
              placeholder="e.g. Signed contract, architectural revision, invoice PDF"
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            handleFilesSelected(e.dataTransfer.files);
          }}
          className={`mt-4 flex flex-col items-center justify-center rounded-lg border-2 border-dashed px-6 py-7 text-center transition-colors ${
            isDragging
              ? 'border-sky-500 bg-sky-50/50 dark:border-sky-400 dark:bg-sky-950/30'
              : 'border-slate-200 bg-slate-50/60 dark:border-slate-700 dark:bg-slate-950/50'
          }`}
        >
          <Upload className="h-6 w-6 text-slate-400" />
          <p className="mt-2 text-sm font-medium text-slate-800 dark:text-slate-200">
            Drop multiple documents here or choose files from your device
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Stored offline in MyWorkManagerDB with SHA-256 verification
          </p>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept={SUPPORTED_EXTENSIONS.map((ext) => `.${ext}`).join(',')}
            onChange={(e) => {
              handleFilesSelected(e.target.files);
              e.target.value = '';
            }}
            className="hidden"
          />
          <button
            type="button"
            disabled={!activeUploadProjectId}
            onClick={() => fileInputRef.current?.click()}
            className="mt-4 inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-sky-600 dark:hover:bg-sky-500 whitespace-nowrap shrink-0"
          >
            <Upload className="h-3.5 w-3.5" />
            Select Multiple Files
          </button>
        </div>

        {uploadProgress && (
          <div className="mt-4 space-y-1.5">
            <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
              <span className="truncate">
                Storing ({uploadProgress.fileIndex}/{uploadProgress.totalFiles}):{' '}
                {uploadProgress.fileName}
              </span>
              <span className="font-mono tabular-nums">{uploadProgress.percent}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
              <div
                className="h-full bg-sky-600 transition-all duration-150"
                style={{ width: `${uploadProgress.percent}%` }}
              />
            </div>
          </div>
        )}

        {uploadMessages && (
          <div
            className={`mt-4 flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-xs ${
              uploadMessages.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300'
                : 'border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300'
            }`}
          >
            <span>{uploadMessages.text}</span>
            <button
              type="button"
              onClick={() => setUploadMessages(null)}
              className="shrink-0 opacity-70 hover:opacity-100"
              aria-label="Dismiss message"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Filter & Search Toolbar */}
      <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-3 border-b border-slate-200 p-4 dark:border-slate-800 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-1 flex-wrap items-center gap-2">
            <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search filenames, descriptions..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            {!scopedProjectId && (
              <select
                value={projectFilter}
                onChange={(e) => setProjectFilter(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
              >
                <option value="all">All Projects</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
              {categories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategoryFilter(cat.id)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    categoryFilter === cat.id
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-950 dark:text-slate-100'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            {selectedIds.size > 0 && (
              <button
                type="button"
                onClick={() => setConfirmDeleteIds(Array.from(selectedIds))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700 whitespace-nowrap shrink-0"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete Selected ({selectedIds.size})
              </button>
            )}
          </div>
        </div>

        {filteredAttachments.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
            <FolderOpen className="h-9 w-9 text-slate-300 dark:text-slate-600" />
            <p className="mt-3 text-sm font-medium text-slate-900 dark:text-slate-100">
              No documents match the current view
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Upload files above to store them securely inside your local IndexedDB database.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-950/50 dark:text-slate-400">
                  <th className="w-10 px-4 py-2.5">
                    <input
                      type="checkbox"
                      checked={
                        filteredAttachments.length > 0 &&
                        filteredAttachments.every((a) => selectedIds.has(a.attachmentId))
                      }
                      onChange={toggleSelectAllVisible}
                      aria-label="Select all visible documents"
                      className="rounded border-slate-300"
                    />
                  </th>
                  <th className="px-3 py-2.5">Document</th>
                  {!scopedProjectId && <th className="px-3 py-2.5">Project</th>}
                  <th className="px-3 py-2.5 text-right">Size</th>
                  <th className="px-3 py-2.5">Uploaded</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredAttachments.map((att) => {
                  const isEditing = editingId === att.attachmentId;
                  const canPreview =
                    isPreviewableAttachment(att.mimeType, att.originalFileName) !== 'none';
                  return (
                    <tr
                      key={att.attachmentId}
                      className="transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                    >
                      <td className="px-4 py-3 align-top">
                        <input
                          type="checkbox"
                          checked={selectedIds.has(att.attachmentId)}
                          onChange={() => toggleSelect(att.attachmentId)}
                          aria-label={`Select ${att.displayName}`}
                          className="mt-1 rounded border-slate-300"
                        />
                      </td>
                      <td className="px-3 py-3 align-top">
                        {isEditing ? (
                          <div className="space-y-2">
                            <input
                              type="text"
                              value={editNameValue}
                              onChange={(e) => setEditNameValue(e.target.value)}
                              className="w-full rounded border border-slate-300 px-2.5 py-1 text-sm dark:border-slate-700 dark:bg-slate-950"
                            />
                            <input
                              type="text"
                              value={editDescValue}
                              onChange={(e) => setEditDescValue(e.target.value)}
                              placeholder="Description..."
                              className="w-full rounded border border-slate-300 px-2.5 py-1 text-xs dark:border-slate-700 dark:bg-slate-950"
                            />
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => handleSaveEdit(att.attachmentId)}
                                className="inline-flex items-center gap-1 rounded bg-slate-900 px-2.5 py-1 text-xs font-medium text-white dark:bg-sky-600"
                              >
                                <Check className="h-3 w-3" /> Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingId(null)}
                                className="rounded border border-slate-200 px-2.5 py-1 text-xs text-slate-600 dark:border-slate-700 dark:text-slate-300"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-start gap-2.5">
                            <div className="mt-0.5 shrink-0">
                              {renderCategoryIcon(att.mimeType, att.originalFileName)}
                            </div>
                            <div className="min-w-0">
                              <div className="font-medium text-slate-900 dark:text-slate-100">
                                {att.displayName}
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                                <span className="truncate">{att.originalFileName}</span>
                                {att.description && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="truncate">{att.description}</span>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>
                        )}
                      </td>
                      {!scopedProjectId && (
                        <td className="px-3 py-3 align-top text-xs text-slate-600 dark:text-slate-300">
                          {projectMap.get(att.projectId) || 'Unlinked Project'}
                        </td>
                      )}
                      <td className="px-3 py-3 text-right align-top font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                        {formatBytes(att.fileSize)}
                      </td>
                      <td className="px-3 py-3 align-top font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                        {att.uploadDate.slice(0, 10)}
                      </td>
                      <td className="px-4 py-3 text-right align-top">
                        <div className="inline-flex items-center gap-1">
                          {canPreview && (
                            <button
                              type="button"
                              onClick={() => setPreviewAttachment(att)}
                              title="Preview document"
                              className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                            >
                              <Eye className="h-4 w-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => triggerBlobDownload(att.fileBlob, att.originalFileName)}
                            title="Download original"
                            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                          >
                            <Download className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleStartEdit(att)}
                            title="Rename display name"
                            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                          >
                            <Edit3 className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteIds([att.attachmentId])}
                            title="Delete document"
                            className="rounded-md p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600 dark:text-slate-400 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <AttachmentPreviewModal
        attachment={previewAttachment}
        projectTitle={previewAttachment ? projectMap.get(previewAttachment.projectId) : undefined}
        onClose={() => setPreviewAttachment(null)}
      />

      <ConfirmDialog
        open={confirmDeleteIds !== null}
        title="Delete Stored Document(s)"
        message={`Permanently delete ${confirmDeleteIds?.length ?? 0} document(s) from IndexedDB? This frees local storage immediately and cannot be undone unless you have a .mwmbak backup.`}
        confirmLabel="Delete Permanently"
        onConfirm={handleConfirmDelete}
        onCancel={() => setConfirmDeleteIds(null)}
      />
    </div>
  );
};
