import { Wrench, type LucideIcon } from "lucide-react";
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
}: {
  toolName: string;
  Icon: LucideIcon;
  state: ActivityRowState;
}) {
  const label =
    state.running && !state.waiting ? (
      <ShimmerText>{state.labelText}</ShimmerText>
    ) : (
      state.labelText
    );

  return (
    <div className="flex items-center gap-2 text-[13px] leading-5">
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

  return (
    <ActivityRowLine
      toolName={toolName}
      Icon={Icon}
      state={state}
    />
  );
}
