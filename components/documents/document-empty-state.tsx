import { FileText, SearchX, SlidersHorizontal } from "lucide-react";
import type { ReactNode } from "react";

function EmptyStateShell({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode;
  title: ReactNode;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex min-h-125 w-full items-center justify-center px-4">
      <div className="flex flex-col items-center text-center">
        <div className="flex size-12 items-center justify-center rounded-full bg-secondary text-text-dim">
          {icon}
        </div>
        <h2 className="mt-4 text-[15px] font-medium tracking-[-0.02em] text-[#15161a]">
          {title}
        </h2>
        <p className="mt-1 max-w-xs text-[13px] leading-5 text-[#999a9e]">
          {description}
        </p>
        {action}
      </div>
    </div>
  );
}

function EmptyStateButton({
  label,
  onClick,
}: {
  label: string;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="mt-4 inline-flex h-8 items-center rounded-full border border-[#dedee3] px-3.5 text-[13px] font-medium text-[#5c5f67] transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-ring/40"
    >
      {label}
    </button>
  );
}

export function DocumentEmptyState({
  hasActiveFilters,
  onClearFilters,
}: {
  hasActiveFilters?: boolean;
  onClearFilters?: () => void;
}) {
  if (hasActiveFilters) {
    return (
      <EmptyStateShell
        icon={<SlidersHorizontal aria-hidden="true" className="size-5" strokeWidth={1.75} />}
        title="No files match your filters"
        description="Try adjusting or clearing your filters."
        action={
          onClearFilters ? <EmptyStateButton label="Clear filters" onClick={onClearFilters} /> : undefined
        }
      />
    );
  }

  return (
    <EmptyStateShell
      icon={<FileText aria-hidden="true" className="size-5" strokeWidth={1.75} />}
      title="No agent files yet"
      description="Files the agent edits and browser run outputs will appear here."
    />
  );
}

export function DocumentSearchEmptyState({
  term,
  onClearSearch,
}: {
  term: string;
  onClearSearch?: () => void;
}) {
  return (
    <EmptyStateShell
      icon={<SearchX aria-hidden="true" className="size-5" strokeWidth={1.75} />}
      title={<>No results for &ldquo;{term}&rdquo;</>}
      description="Check the spelling or try a different search."
      action={
        onClearSearch ? <EmptyStateButton label="Clear search" onClick={onClearSearch} /> : undefined
      }
    />
  );
}
