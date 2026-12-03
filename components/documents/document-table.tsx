"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useConvexAuth, useMutation } from "convex/react";
import { usePaginatedQuery } from "convex-helpers/react/cache/hooks";
import { toast } from "sonner";
import { showPreviewUnsupportedToast } from "@/lib/preview-errors";
import { ChatHistoryActionsPopover } from "@/components/chat-history/chat-history-actions-popover";
import { DocumentEmptyState } from "@/components/documents/document-empty-state";
import { DocumentTableHeader } from "@/components/documents/document-table-header";
import { DocumentFileIcon } from "@/components/documents/document-file-icon";
import {
  DocumentRowSkeleton,
  documentTableColumns,
} from "@/components/documents/document-row-skeleton";
import { PreviewModal } from "@/components/agent/preview-modal";
import { isPreviewSupported } from "@/lib/file-types";
import { api } from "@/convex/_generated/api";
import type { Doc } from "@/convex/_generated/dataModel";

const SIZE_UNITS = ["B", "KB", "MB", "GB", "TB"];
const DOCUMENTS_PAGE_SIZE = 50;
const dateFormatter = new Intl.DateTimeFormat("en-US", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

type PreviewDoc = {
  storageKey: string;
  name: string;
  type: string;
};

function formatBytes(size: number): string {
  if (size <= 0) return "0 B";
  let value = size;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < SIZE_UNITS.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${Math.round(value)} ${SIZE_UNITS[unitIndex]}`;
}

function getFileTypeLabel(name: string): string {
  const dotIndex = name.lastIndexOf(".");
  if (dotIndex === -1 || dotIndex === name.length - 1) return "File";
  return name.slice(dotIndex + 1).toLowerCase();
}

function SourceBadge({ sourceKind }: { sourceKind: Doc<"agentFiles">["sourceKind"] }) {
  const isBrowser = sourceKind === "browserFile";
  return (
    <span
      className={`inline-flex w-fit items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium leading-4 ${
        isBrowser
          ? "bg-[#eef2ff] text-[#4756d6]"
          : "bg-[#e8f5ee] text-[#1e7a46]"
      }`}
    >
      {isBrowser ? "Browser run" : "Edited by agent"}
    </span>
  );
}

export function DocumentTable({
  previewFile,
  onClearPreview,
}: {
  previewFile?: Doc<"agentFiles"> | null;
  onClearPreview?: () => void;
}) {
  const { isAuthenticated } = useConvexAuth();
  const deleteByKey = useMutation(api.agentFilesDb.deleteByKey);
  const { results, status, loadMore } = usePaginatedQuery(
    api.agentFilesDb.searchList,
    isAuthenticated ? { searchTerm: "" } : "skip",
    { initialNumItems: DOCUMENTS_PAGE_SIZE },
  );
  const sentinelRef = useRef<HTMLDivElement>(null);
  const [previewDoc, setPreviewDoc] = useState<PreviewDoc | null>(null);
  const [dismissedRouteKey, setDismissedRouteKey] = useState<string | null>(null);
  const [prevPreviewKey, setPrevPreviewKey] = useState<string | null>(null);
  const previewKey = previewFile?.key ?? null;
  if (previewKey !== prevPreviewKey) {
    // Route preview changed or was cleared; clear any earlier dismissal so
    // the same file can be reopened (e.g. from global search).
    setPrevPreviewKey(previewKey);
    setDismissedRouteKey(null);
  }

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || status !== "CanLoadMore") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          loadMore(DOCUMENTS_PAGE_SIZE);
        }
      },
      { rootMargin: "80px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [loadMore, status]);

  const handleDelete = useCallback(
    (file: Doc<"agentFiles">) => {
      void (async () => {
        try {
          const response = await fetch("/api/documents/object", {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ key: file.key }),
          });
          if (!response.ok) {
            const result = (await response
              .json()
              .catch(() => null)) as { error?: string } | null;
            throw new Error(result?.error ?? "Could not delete the document");
          }
        } catch (error: unknown) {
          toast.error(
            error instanceof Error
              ? error.message
              : "Could not delete the document",
          );
          return;
        }
        try {
          await deleteByKey({ key: file.key });
        } catch (error: unknown) {
          toast.error(
            error instanceof Error
              ? error.message
              : "Could not delete the document",
          );
        }
      })();
    },
    [deleteByKey],
  );

  const openPreview = useCallback((file: Doc<"agentFiles">) => {
    const mediaType = file.mediaType ?? "";
    if (isPreviewSupported(file.name, mediaType)) {
      setPreviewDoc({
        storageKey: file.key,
        name: file.name,
        type: mediaType,
      });
    } else {
      showPreviewUnsupportedToast(file.key);
    }
  }, []);

  const routedPreview = previewFile && dismissedRouteKey !== previewFile.key && isPreviewSupported(previewFile.name, previewFile.mediaType ?? "")
    ? { storageKey: previewFile.key, name: previewFile.name, type: previewFile.mediaType ?? "" }
    : null;
  const activePreview = previewDoc ?? routedPreview;

  return (
    <>
      <div className="w-full overflow-x-auto text-ink">
        <div className="min-w-[740px] px-2.5">
          <DocumentTableHeader columnsClassName={documentTableColumns} />

          {status === "LoadingFirstPage" ? (
            Array.from({ length: 4 }).map((_, index) => (
              <DocumentRowSkeleton key={index} index={index} />
            ))
          ) : (
            <>
              {results.map((file) => (
                <div
                  key={file._id}
                  role="row"
                  onClick={() => openPreview(file)}
                  className={`group grid h-11 cursor-pointer items-center ${documentTableColumns} rounded-lg px-2 text-xs leading-4 text-[#3f4148] transition-colors hover:bg-sidebar-hover/60`}
                >
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    openPreview(file);
                  }}
                  className="flex min-w-0 items-center gap-2 text-left focus-visible:outline-none focus-visible:underline"
                >
                  <DocumentFileIcon filename={file.name} />
                  <span className="min-w-0 flex-1 overflow-hidden whitespace-nowrap text-[13px] font-medium text-ink-soft md:text-ellipsis max-md:[mask-image:linear-gradient(to_right,black_calc(100%_-_24px),transparent_100%)] max-md:[-webkit-mask-image:linear-gradient(to_right,black_calc(100%_-_24px),transparent_100%)]">
                    {file.name}
                  </span>
                </button>
                <SourceBadge sourceKind={file.sourceKind} />
                <span className="whitespace-nowrap">{getFileTypeLabel(file.name)}</span>
                <span className="whitespace-nowrap">{file.size != null ? formatBytes(file.size) : "—"}</span>
                <span className="whitespace-nowrap">{dateFormatter.format(file.lastActivityAt ?? file._creationTime)}</span>
                <ChatHistoryActionsPopover
                  title={file.name}
                  onDelete={() => handleDelete(file)}
                />
              </div>
            ))}

            {results.length === 0 ? <DocumentEmptyState /> : null}

            {status === "LoadingMore" ? (
              <div className="flex h-9 items-center px-4.5 text-xs font-medium text-[#a0a2a8]">
                Loading…
              </div>
            ) : null}

            <div ref={sentinelRef} aria-hidden="true" className="h-px w-full" />
          </>
        )}
        </div>
      </div>

      <PreviewModal
        storageKey={activePreview?.storageKey ?? null}
        filename={activePreview?.name ?? ""}
        mediaType={activePreview?.type}
        onClose={() => {
          setPreviewDoc(null);
          if (routedPreview) {
            setDismissedRouteKey(routedPreview.storageKey);
            onClearPreview?.();
          }
        }}
      />
    </>
  );
}
