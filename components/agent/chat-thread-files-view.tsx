"use client";

import { useId, useState } from "react";
import {
  Ban,
  ChevronDown,
  CircleCheck,
  FileText,
  LoaderCircle,
  PencilLine,
} from "lucide-react";

import { PreviewModal } from "@/components/agent/preview-modal";
import {
  canEditPreviewRow,
  fileAwaitingApprovalLabel,
  fileCountLabel,
  shouldOpenPreviewOnKeyDown,
  type ChatThreadFileRow,
  type ChatThreadFileStatus,
} from "@/lib/chat-thread-files";

export type { ChatThreadFileRow, ChatThreadFileStatus };

type ChatThreadFilesViewProps = {
  rows: ChatThreadFileRow[];
  fileCount?: number;
  onProceed?: (row: ChatThreadFileRow) => void;
  onDownload?: (row: ChatThreadFileRow) => void;
  onEdit?: (row: ChatThreadFileRow) => void;
  onCancel?: (row: ChatThreadFileRow) => void;
  pendingRowIds?: Set<string>;
};

const STATUS_LABELS: Record<ChatThreadFileStatus, string> = {
  available: "Available",
  preparing: "Preparing",
  uploading: "Uploading",
  cancelled: "Cancelled",
  completed: "Completed",
};

const STATUS_STYLES: Record<ChatThreadFileStatus, string> = {
  available: "text-blue-600",
  preparing: "text-text-tertiary",
  uploading: "text-amber-600",
  cancelled: "text-danger-text",
  completed: "text-success-text",
};

const ACTION_BUTTON_CLASS =
  "inline-flex h-6 shrink-0 items-center rounded-full bg-primary px-2.5 text-[11px] leading-none font-medium text-primary-foreground transition-colors hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-ring/40 disabled:cursor-not-allowed disabled:opacity-50";

function isAwaitingApproval(row: ChatThreadFileRow) {
  return row.kind === "upload_candidate" && row.status === "available";
}

export function ChatThreadFilesView({
  rows,
  fileCount,
  onProceed,
  onDownload,
  onEdit,
  onCancel,
  pendingRowIds,
}: ChatThreadFilesViewProps) {
  const [isExpanded, setIsExpanded] = useState(() =>
    rows.some(
      (row) =>
        isAwaitingApproval(row) ||
        (row.kind === "upload_candidate" && row.status !== "available"),
    ),
  );
  const [previewRowId, setPreviewRowId] = useState<string | null>(null);
  const rowsId = useId();
  const previewRow = rows.find((row) => row.id === previewRowId) ?? null;
  const visibleFileCount = fileCount ?? rows.length;
  const awaitingCount = rows.filter(isAwaitingApproval).length;

  if (rows.length === 0) return null;

  return (
    <div className="w-full rounded-xl bg-white px-3.5 py-3 text-left">
      <div
        className={`flex items-center gap-2 text-xs font-medium ${
          awaitingCount > 0 ? "text-amber-700" : "text-text-tertiary"
        } ${isExpanded ? "mb-2" : ""}`}
      >
        <button
          type="button"
          aria-expanded={isExpanded}
          aria-controls={rowsId}
          aria-label={
            isExpanded ? "Collapse files list" : "Expand files list"
          }
          onClick={() => setIsExpanded((expanded) => !expanded)}
          className="flex w-full items-center gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
        >
          {awaitingCount > 0 ? (
            <>
              <span
                aria-hidden="true"
                className="relative flex size-3 shrink-0 items-center justify-center"
              >
                <span className="absolute inline-flex size-3 animate-ping rounded-full bg-amber-400 opacity-75 motion-reduce:animate-none" />
                <span className="relative inline-flex size-2 rounded-full bg-amber-500" />
              </span>
              <span>{fileAwaitingApprovalLabel(awaitingCount)}</span>
            </>
          ) : (
            <>
              <FileText
                aria-hidden="true"
                className="size-3.5 shrink-0"
                strokeWidth={2.25}
              />
              <span>{fileCountLabel(visibleFileCount)}</span>
            </>
          )}
          <ChevronDown
            aria-hidden="true"
            className={`ml-auto size-3.5 shrink-0 transition-transform duration-200 ease-in-out ${
              isExpanded ? "rotate-180" : ""
            }`}
            strokeWidth={2}
          />
        </button>
      </div>

      <div
        id={rowsId}
        aria-hidden={!isExpanded}
        inert={!isExpanded}
        className={`grid transition-[grid-template-rows,opacity] duration-200 ease-in-out ${
          isExpanded ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
        }`}
      >
        <div className="min-h-0 overflow-hidden">
          <div className="flex flex-col divide-y divide-border-soft">
            {rows.map((row) => {
              const canPreview = Boolean(row.storageKey);
              const pending = pendingRowIds?.has(row.id) ?? false;
              const isCandidate = row.kind === "upload_candidate";
              const statusLabel =
                row.status === "available" ? null : STATUS_LABELS[row.status];
              const showCandidateControls =
                isCandidate &&
                row.status === "available" &&
                Boolean(onProceed || onEdit || onCancel);
              const showDownload =
                !isCandidate &&
                row.status === "available" &&
                Boolean(row.storageKey) &&
                Boolean(onDownload);

              return (
                <div
                  key={row.id}
                  role={canPreview ? "button" : undefined}
                  tabIndex={canPreview ? 0 : undefined}
                  aria-label={
                    canPreview
                      ? `Preview ${row.name}${statusLabel ? `, ${statusLabel}` : ""}`
                      : undefined
                  }
                  onClick={() => {
                    if (canPreview) setPreviewRowId(row.id);
                  }}
                  onKeyDown={(event) => {
                    if (!canPreview || !shouldOpenPreviewOnKeyDown(event)) return;
                    event.preventDefault();
                    setPreviewRowId(row.id);
                  }}
                  className={`group flex items-center justify-between gap-3 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 ${
                    canPreview ? "cursor-pointer" : "cursor-default"
                  }`}
                >
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <div className="flex min-w-0 items-center gap-1.5 text-[13px] leading-[15.5px] font-medium tracking-normal text-sidebar-muted transition-colors group-hover:text-sidebar-foreground">
                      <FileText
                        aria-hidden="true"
                        className="size-3.5 shrink-0"
                        strokeWidth={2.25}
                      />
                      <span
                        className="min-w-0 flex-1 overflow-hidden whitespace-nowrap"
                        style={{
                          maskImage:
                            "linear-gradient(to right, black calc(100% - 24px), transparent 100%)",
                          WebkitMaskImage:
                            "linear-gradient(to right, black calc(100% - 24px), transparent 100%)",
                        }}
                      >
                        {row.name}
                      </span>
                    </div>
                    {row.error ? (
                      <span className="pl-5 text-[11px] leading-4 text-danger-text">
                        {row.error}
                      </span>
                    ) : null}
                  </div>

                  {showCandidateControls || showDownload ? (
                    <div
                      className="flex shrink-0 items-center gap-1.5"
                      onClick={(event) => event.stopPropagation()}
                    >
                      {showCandidateControls && statusLabel ? (
                        <span
                          className={`text-[11px] leading-none font-medium ${STATUS_STYLES[row.status]}`}
                        >
                          {statusLabel}
                        </span>
                      ) : null}
                      {showDownload ? (
                        <button
                          type="button"
                          aria-label={`Download ${row.name}`}
                          onClick={() => onDownload?.(row)}
                          className={ACTION_BUTTON_CLASS}
                        >
                          Download
                        </button>
                      ) : null}
                      {showCandidateControls && onProceed ? (
                        <button
                          type="button"
                          aria-label={`Proceed ${row.name}`}
                          disabled={pending}
                          onClick={() => onProceed(row)}
                          className={ACTION_BUTTON_CLASS}
                        >
                          Proceed
                        </button>
                      ) : null}
                      {showCandidateControls && onEdit ? (
                        <button
                          type="button"
                          aria-label={`Edit ${row.name}`}
                          title="Edit"
                          disabled={pending}
                          onClick={() => onEdit(row)}
                          className="inline-flex size-7 shrink-0 items-center justify-center rounded-full border border-border-muted text-text-secondary transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <PencilLine aria-hidden="true" className="size-3.5" strokeWidth={2} />
                        </button>
                      ) : null}
                      {showCandidateControls && onCancel ? (
                        <button
                          type="button"
                          aria-label={`Cancel ${row.name}`}
                          title="Cancel"
                          disabled={pending}
                          onClick={() => onCancel(row)}
                          className="inline-flex size-7 shrink-0 items-center justify-center rounded-full border border-border-muted text-danger-text transition-colors hover:bg-danger-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <Ban aria-hidden="true" className="size-3.5" strokeWidth={2} />
                        </button>
                      ) : null}
                    </div>
                  ) : statusLabel ? (
                    <div
                      className="flex shrink-0 items-center gap-1.5 text-[11px] leading-none font-medium"
                      onClick={(event) => event.stopPropagation()}
                    >
                      {row.status === "preparing" || row.status === "uploading" ? (
                        <LoaderCircle
                          aria-hidden="true"
                          className={`size-3.5 animate-spin ${STATUS_STYLES[row.status]}`}
                          strokeWidth={2.25}
                        />
                      ) : row.status === "cancelled" ? (
                        <Ban
                          aria-hidden="true"
                          className={`size-3.5 ${STATUS_STYLES[row.status]}`}
                          strokeWidth={2.25}
                        />
                      ) : (
                        <CircleCheck
                          aria-hidden="true"
                          className={`size-3.5 ${STATUS_STYLES[row.status]}`}
                          strokeWidth={2.25}
                        />
                      )}
                      <span className={STATUS_STYLES[row.status]}>
                        {statusLabel}
                      </span>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <PreviewModal
        storageKey={previewRow?.storageKey ?? null}
        filename={previewRow?.name ?? ""}
        mediaType={previewRow?.mediaType ?? undefined}
        allowEdit={canEditPreviewRow(previewRow)}
        onClose={() => setPreviewRowId(null)}
      />
    </div>
  );
}
