export const documentTableColumns =
  "grid-cols-[minmax(220px,1fr)_minmax(140px,140px)_minmax(92px,92px)_minmax(82px,82px)_minmax(82px,82px)_minmax(28px,28px)] gap-3";

const nameWidths = ["w-52", "w-36", "w-64", "w-44"];

export function DocumentRowSkeleton({ index = 0 }: { index?: number }) {
  const nameWidth = nameWidths[index % nameWidths.length];

  return (
    <div
      role="row"
      aria-hidden="true"
      className={`grid h-11 items-center ${documentTableColumns} rounded-lg px-2 text-xs`}
    >
      <div className="flex min-w-0 items-center gap-2">
        <span
          aria-hidden="true"
          className="size-4.5 shrink-0 animate-pulse rounded bg-border-muted"
        />
        <div
          className={`h-3.5 ${nameWidth} animate-pulse rounded bg-border-muted`}
        />
      </div>
      <div>
        <div className="h-3 w-20 animate-pulse rounded bg-border-muted" />
      </div>
      <div>
        <div className="h-3 w-8 animate-pulse rounded bg-border-muted" />
      </div>
      <div>
        <div className="h-3 w-12 animate-pulse rounded bg-border-muted" />
      </div>
      <div>
        <div className="h-3 w-12 animate-pulse rounded bg-border-muted" />
      </div>
      <span aria-hidden="true" />
    </div>
  );
}
