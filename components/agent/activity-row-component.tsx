import { useState } from "react";
import { ChevronDown, Wrench, type LucideIcon } from "lucide-react";
import { ShimmerText } from "@/components/agent/shimmer";
import {
  activityRowState,
  TOOL_ICONS,
  type ActivityRowState,
} from "./activity-row-utils";

function ActivityRowLine({
  toolName,
  Icon,
  state,
  detailOpen,
}: {
  toolName: string;
  Icon: LucideIcon;
  state: ActivityRowState;
  detailOpen: boolean;
}) {
  const label =
    state.running && !state.waiting ? (
      <ShimmerText>{state.labelText}</ShimmerText>
    ) : (
      state.labelText
    );

  return (
    <div
      className="flex items-center gap-2 text-[13px] leading-5"
      title={state.title}
    >
      <Icon
        aria-hidden="true"
        className="size-4 shrink-0 text-muted-foreground"
        strokeWidth={2}
      />
      <span className="font-mono text-[11px] text-muted-foreground">
        {toolName}
      </span>
      <span
        className={
          state.attention ? "text-[#d64545]" : "text-text-secondary"
        }
      >
        {label}
      </span>
      {state.detail ? (
        <ChevronDown
          aria-hidden="true"
          className={`size-3.5 shrink-0 text-muted-foreground transition-transform ${detailOpen ? "rotate-180" : ""}`}
          strokeWidth={2}
        />
      ) : null}
    </div>
  );
}

function ActivityRowDetails({
  toolName,
  Icon,
  state,
}: {
  toolName: string;
  Icon: LucideIcon;
  state: ActivityRowState;
}) {
  const [detailOpen, setDetailOpen] = useState(false);

  return (
    <div>
      <button
        type="button"
        aria-expanded={detailOpen}
        onClick={() => setDetailOpen((value) => !value)}
        className="w-full text-left"
      >
        <ActivityRowLine
          toolName={toolName}
          Icon={Icon}
          state={state}
          detailOpen={detailOpen}
        />
      </button>
      {detailOpen ? (
        <pre className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap rounded border border-border bg-muted/30 p-2 font-mono text-[11px] leading-4 text-text-secondary">
          {state.detail}
        </pre>
      ) : null}
    </div>
  );
}

export function ActivityRow({
  part,
  toolName,
  streaming = false,
}: {
  part: { [key: string]: unknown };
  toolName: string;
  streaming?: boolean;
}) {
  const state = activityRowState(part, toolName, streaming);
  const Icon = TOOL_ICONS[toolName] ?? Wrench;

  if (!state.detail) {
    return (
      <ActivityRowLine
        toolName={toolName}
        Icon={Icon}
        state={state}
        detailOpen={false}
      />
    );
  }

  return <ActivityRowDetails toolName={toolName} Icon={Icon} state={state} />;
}
