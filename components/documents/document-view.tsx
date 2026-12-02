"use client";

import { useCallback, useEffect, useRef } from "react";
import { DocumentGrid } from "@/components/documents/document-grid";
import { DocumentToolbar } from "@/components/documents/document-toolbar";
import { useDocumentUrlState } from "@/components/documents/document-url-state";

export function DocumentView() {
  const { params, setParams, filters } = useDocumentUrlState();
  const searchTerm = params.q;
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleSearchChange = useCallback(
    (value: string) => {
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        void setParams({ q: value });
      }, 250);
    },
    [setParams],
  );

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  return (
    <section aria-label="Documents" className="min-h-0 flex-1 overflow-auto bg-agent-page-bg">
      <div className="w-full px-2 pt-2 pb-10">
        <DocumentToolbar
          onSearchChange={handleSearchChange}
          filters={filters}
          onFiltersChange={(next) => {
            void setParams({ kind: next.kind, size: next.size, date: next.date });
          }}
          searchValue={searchTerm}
        />
        <DocumentGrid
          searchTerm={searchTerm}
          filters={filters}
          onClearSearch={() => void setParams({ q: "" })}
          onClearFilters={() => void setParams({ kind: "all", size: "all", date: "all" })}
        />
      </div>
    </section>
  );
}
