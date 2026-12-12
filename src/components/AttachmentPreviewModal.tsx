import React, { useEffect, useState } from 'react';
import { Download, FileText, X } from 'lucide-react';
import type { AttachmentRecord } from '../db/types';
import { formatBytes, isPreviewableAttachment, triggerBlobDownload } from '../services/fileStorage';

interface AttachmentPreviewModalProps {
  attachment: AttachmentRecord | null;
  projectTitle?: string;
  onClose: () => void;
}

export const AttachmentPreviewModal: React.FC<AttachmentPreviewModalProps> = ({
  attachment,
  projectTitle,
  onClose,
}) => {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [textContent, setTextContent] = useState<string | null>(null);

  useEffect(() => {
    if (!attachment) {
      setObjectUrl(null);
      setTextContent(null);
      return;
    }

    const previewKind = isPreviewableAttachment(attachment.mimeType, attachment.originalFileName);
    let url: string | null = null;
    let cancelled = false;

    if (previewKind === 'image' || previewKind === 'pdf') {
      url = URL.createObjectURL(attachment.fileBlob);
      setObjectUrl(url);
      setTextContent(null);
    } else if (previewKind === 'text') {
      setObjectUrl(null);
      attachment.fileBlob.text().then((txt) => {
        if (!cancelled) {
          setTextContent(txt.slice(0, 200000));
        }
      });
    } else {
      setObjectUrl(null);
      setTextContent(null);
    }

    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [attachment]);

  if (!attachment) return null;

  const previewKind = isPreviewableAttachment(attachment.mimeType, attachment.originalFileName);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${attachment.displayName}`}
    >
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="min-w-0">
            <h3 className="truncate text-base font-semibold text-slate-900 dark:text-slate-100">
              {attachment.displayName}
            </h3>
            <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="truncate">{attachment.originalFileName}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{formatBytes(attachment.fileSize)}</span>
              {projectTitle && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="truncate">{projectTitle}</span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => triggerBlobDownload(attachment.fileBlob, attachment.originalFileName)}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 dark:bg-sky-600 dark:hover:bg-sky-500 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              Download Original
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
              aria-label="Close preview"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-auto bg-slate-100 p-4 dark:bg-slate-950">
          {previewKind === 'image' && objectUrl && (
            <div className="flex min-h-[320px] items-center justify-center">
              <img
                src={objectUrl}
                alt={attachment.displayName}
                referrerPolicy="no-referrer"
                className="max-h-[70vh] rounded-lg border border-slate-200 object-contain shadow-sm dark:border-slate-800"
              />
            </div>
          )}

          {previewKind === 'pdf' && objectUrl && (
            <iframe
              src={objectUrl}
              title={attachment.displayName}
              className="h-[70vh] w-full rounded-lg border border-slate-200 bg-white dark:border-slate-800"
            />
          )}

          {previewKind === 'text' && textContent !== null && (
            <pre className="max-h-[70vh] overflow-auto rounded-lg border border-slate-200 bg-white p-4 font-mono text-xs leading-relaxed text-slate-800 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200">
              {textContent}
            </pre>
          )}

          {previewKind === 'none' && (
            <div className="flex min-h-[260px] flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-white p-8 text-center dark:border-slate-700 dark:bg-slate-900">
              <FileText className="h-10 w-10 text-slate-400" />
              <p className="mt-3 text-sm font-medium text-slate-900 dark:text-slate-100">
                Inline preview is not available for this file format
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {attachment.mimeType} · Stored safely as an offline Blob in IndexedDB
              </p>
              <button
                type="button"
                onClick={() => triggerBlobDownload(attachment.fileBlob, attachment.originalFileName)}
                className="mt-4 inline-flex items-center gap-2 rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Download className="h-3.5 w-3.5" />
                Download to Open Locally
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-5 py-2.5 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
          <span>{attachment.description || 'No description provided'}</span>
          {attachment.sha256 && (
            <span className="font-mono">SHA-256: {attachment.sha256.slice(0, 16)}…</span>
          )}
        </div>
      </div>
    </div>
  );
};
