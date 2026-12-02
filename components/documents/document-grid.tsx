"use client";

import { useEffect, useRef, useState } from "react";
import { showPreviewUnsupportedToast } from "@/lib/preview-errors";
import { useStableDocumentSearch, DOCUMENTS_PAGE_SIZE } from "@/hooks/use-stable-paginated-query";
import { DocumentEmptyState, DocumentSearchEmptyState } from "@/components/documents/document-empty-state";
import { DocumentGridSkeleton } from "@/components/documents/document-grid-skeleton";
import { AttachmentThumbnail } from "@/components/agent/attachment-thumbnail";
import { PreviewModal } from "@/components/agent/preview-modal";
import { isPreviewSupported } from "@/lib/file-types";
import {
  activeDocumentFilterCount,
  defaultDocumentFilters,
  type DocumentFilters,
} from "@/components/documents/document-filters";
import type { Doc } from "@/convex/_generated/dataModel";

type PreviewDoc = {
  storageKey: string;
  name: string;
  type: string;
};

function DocumentTile({
  doc,
  onPreview,
}: {
  doc: Doc<"documents">;
  onPreview: (doc: PreviewDoc) => void;
}) {
  const previewSupported = isPreviewSupported(doc.name, doc.type);
  return (
    <AttachmentThumbnail
      attachment={{
        key: doc.storageKey,
        name: doc.name,
        mediaType: doc.type,
      }}
      className="w-full"
      nameLines={2}
      onPreview={
        previewSupported
          ? () =>
              onPreview({
                storageKey: doc.storageKey,
                name: doc.name,
                type: doc.type,
              })
          : () =>
              showPreviewUnsupportedToast(doc.storageKey)
      }
    />
  );
}

export function DocumentGrid({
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
    useStableDocumentSearch(searchTerm, filters);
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
      { rootMargin: "120px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [loadMore, status]);

  if (status === "LoadingFirstPage") {
    return <DocumentGridSkeleton />;
  }

  const hasSearch = shownTerm.trim().length > 0;
  const hasActiveFilters = activeDocumentFilterCount(filters) > 0;
  const isEmpty = results.length === 0;

  return (
    <>
      {isEmpty ? (
        hasSearch ? (
          <DocumentSearchEmptyState
            term={shownTerm.trim()}
            onClearSearch={onClearSearch}
          />
        ) : (
          <DocumentEmptyState hasActiveFilters={hasActiveFilters} onClearFilters={onClearFilters} />
        )
      ) : (
        <ul
          aria-label="Documents"
          className="mt-4 grid grid-cols-1 list-none gap-x-4 gap-y-8 p-0 [--attachment-name-color:#24252a] [--attachment-name-leading:20px] [--attachment-name-size:14px] [--attachment-name-weight:500] [--preview-aspect-ratio:0.8] pointer-fine:[--attachment-name-leading:18px] pointer-fine:[--attachment-name-size:13px] max-md:pointer-fine:grid-cols-2 md:[--attachment-name-leading:18px] md:[--attachment-name-size:13px] md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5"
        >
          {results.map((doc) => (
            <li key={doc._id} className="w-full min-w-0">
              <DocumentTile doc={doc} onPreview={setPreviewDoc} />
            </li>
          ))}
        </ul>
      )}

      {status === "LoadingMore" ? (
        <div className="mt-4 text-xs font-medium text-[#a0a2a8]">Loading…</div>
      ) : null}

      <div ref={sentinelRef} aria-hidden="true" className="h-px w-full" />

      <PreviewModal
        storageKey={previewDoc?.storageKey ?? null}
        filename={previewDoc?.name ?? ""}
        mediaType={previewDoc?.type}
        onClose={() => setPreviewDoc(null)}
      />
    </>
  );
}
