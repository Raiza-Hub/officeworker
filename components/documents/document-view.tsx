"use client";

import { useCallback, useEffect } from "react";
import { useConvexAuth } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { DocumentTable } from "@/components/documents/document-table";
import { useDocumentUrlState } from "@/components/documents/document-url-state";
import { api } from "@/convex/_generated/api";

export function DocumentView() {
  const { params, setParams } = useDocumentUrlState();
  const { isAuthenticated } = useConvexAuth();
  const previewFile = useQuery(
    api.agentFilesDb.getForCurrentUser,
    isAuthenticated && params.preview ? { key: params.preview } : "skip",
  );

  const clearPreview = useCallback(() => {
    void setParams({ preview: null });
  }, [setParams]);

  useEffect(() => {
    if (params.preview && previewFile === null) clearPreview();
  }, [params.preview, previewFile, clearPreview]);

  return (
    <section aria-label="Documents" className="min-h-0 flex-1 overflow-auto bg-agent-page-bg">
      <div className="w-full pt-2 pb-10">
        <DocumentTable
          previewFile={previewFile ?? null}
          onClearPreview={clearPreview}
        />
      </div>
    </section>
  );
}
