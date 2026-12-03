import { FileText } from "lucide-react";
import type { ReactNode } from "react";

function EmptyStateShell({
  icon,
  title,
  description,
}: {
  icon: ReactNode;
  title: ReactNode;
  description: string;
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
      </div>
    </div>
  );
}

export function DocumentEmptyState() {
  return (
    <EmptyStateShell
      icon={<FileText aria-hidden="true" className="size-5" strokeWidth={1.75} />}
      title="No agent files yet"
      description="Files the agent edits and browser run outputs will appear here."
    />
  );
}
