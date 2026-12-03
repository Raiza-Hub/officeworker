import { DocumentTableHeader } from "@/components/documents/document-table-header";
import {
  DocumentRowSkeleton,
  documentTableColumns,
} from "@/components/documents/document-row-skeleton";

export default function Loading() {
  return (
    <div className="flex h-full min-h-0 flex-col bg-agent-page-bg text-ink">
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-[#e9e9ec] px-4.5">
        <div className="h-4 w-20 animate-pulse rounded bg-border-muted" />
        <div className="flex shrink-0 items-center gap-1">
          <div className="h-7 w-28 animate-pulse rounded-md bg-secondary" />
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-auto bg-agent-page-bg">
        <div className="w-full px-4.5 pt-2 pb-10">
          <div className="flex h-8.5 w-full shrink-0 items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <div className="h-7 w-14 animate-pulse rounded-full bg-secondary" />
              <div className="h-7 w-16 animate-pulse rounded-full bg-secondary" />
            </div>
            <div className="flex items-center gap-1.5">
              <div className="size-7 animate-pulse rounded-full bg-secondary" />
              <div className="size-7 animate-pulse rounded-full bg-secondary" />
            </div>
          </div>

          <div className="-mx-4.5 w-[calc(100%+36px)] overflow-x-auto text-ink">
            <div className="min-w-[740px] px-2.5">
              <DocumentTableHeader columnsClassName={documentTableColumns} />
              <div role="rowgroup">
                {Array.from({ length: 4 }).map((_, index) => (
                  <DocumentRowSkeleton key={index} index={index} />
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
