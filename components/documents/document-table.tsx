"use client";

import { MoreHorizontal } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { showPreviewUnsupportedToast } from "@/lib/preview-errors";
import { useStableAgentFileSearch, DOCUMENTS_PAGE_SIZE } from "@/hooks/use-stable-paginated-query";
import { DocumentEmptyState, DocumentSearchEmptyState } from "@/components/documents/document-empty-state";
import { DocumentTableHeader } from "@/components/documents/document-table-header";
import { DocumentFileIcon } from "@/components/documents/document-file-icon";
import {
  DocumentRowSkeleton,
  documentTableColumns,
} from "@/components/documents/document-row-skeleton";
import { PreviewModal } from "@/components/agent/preview-modal";
import { isPreviewSupported } from "@/lib/file-types";
import {
  activeDocumentFilterCount,
  defaultDocumentFilters,
  type DocumentFilters,
} from "@/components/documents/document-filters";
import type { Doc } from "@/convex/_generated/dataModel";

const SIZE_UNITS = ["B", "KB", "MB", "GB", "TB"];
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
      className={`inline-flex w-fit items-center rounded-full px-2 py-0.5 text-[11px] font-medium leading-4 ${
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
  searchTerm,
  filters = defaultDocumentFilters,
  onClearSearch,
  onClearFilters,
}: {
  searchTerm: string;
  filters?: DocumentFilters;
  onClearSearch?: () => void;
  onClearFilters?: () => void;
}) {
  const { results, status, loadMore, searchTerm: shownTerm } =
    useStableAgentFileSearch(searchTerm, filters);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const [previewDoc, setPreviewDoc] = useState<PreviewDoc | null>(null);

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

  const hasSearch = shownTerm.trim().length > 0;
  const hasActiveFilters = activeDocumentFilterCount(filters) > 0;

  const openPreview = (file: Doc<"agentFiles">) => {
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
  };

  return (
    <>
      <div className="-mx-4.5 mt-5 w-[calc(100%+36px)] overflow-hidden text-ink">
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
                className={`group grid h-11 cursor-pointer items-center ${documentTableColumns} pl-15 pr-8 text-xs leading-4 text-[#3f4148] transition-colors hover:bg-[#f7f7f8]`}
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
                  <span className="truncate text-[13px] font-medium text-ink-soft">{file.name}</span>
                </button>
                <SourceBadge sourceKind={file.sourceKind} />
                <span>{getFileTypeLabel(file.name)}</span>
                <span>{file.size != null ? formatBytes(file.size) : "—"}</span>
                <span>{dateFormatter.format(file.lastActivityAt ?? file._creationTime)}</span>
                <button
                  type="button"
                  aria-label="Preview document"
                  onClick={(e) => {
                    e.stopPropagation();
                    openPreview(file);
                  }}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-md text-text-dim opacity-0 transition-[background-color,opacity] group-hover:opacity-100 focus-visible:opacity-100 hover:bg-[#f1f1f2] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
                >
                  <MoreHorizontal aria-hidden="true" className="size-4" strokeWidth={2.5} />
                </button>
              </div>
            ))}

            {results.length === 0 ? (
              hasSearch ? (
                <DocumentSearchEmptyState
                  term={shownTerm.trim()}
                  onClearSearch={onClearSearch}
                />
              ) : (
                <DocumentEmptyState
                  hasActiveFilters={hasActiveFilters}
                  onClearFilters={onClearFilters}
                />
              )
            ) : null}

            {status === "LoadingMore" ? (
              <div className="mx-2 flex h-9 items-center px-13 text-xs font-medium text-[#a0a2a8]">
                Loading…
              </div>
            ) : null}

            <div ref={sentinelRef} aria-hidden="true" className="h-px w-full" />
          </>
        )}
      </div>

      <PreviewModal
        storageKey={previewDoc?.storageKey ?? null}
        filename={previewDoc?.name ?? ""}
        mediaType={previewDoc?.type}
        onClose={() => setPreviewDoc(null)}
      />
    </>
  );
}
