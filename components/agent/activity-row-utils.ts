import {
  FileSearch,
  FileText,
  Globe,
  Pencil,
  type LucideIcon,
} from "lucide-react";
import {
  isDeniedPart,
  isIncompletePart,
  isRunningPart,
  isWaitingForApprovalPart,
  partState,
  toolDetailText,
  toolProgressText,
} from "@/components/agent/parts";

export const TOOL_ICONS: Record<string, LucideIcon> = {
  browser_use: Globe,
  read_file: FileSearch,
  edit_file: Pencil,
  prepare_upload_candidate: FileText,
};

function stringArg(input: unknown, key: string): string {
  if (typeof input !== "object" || input === null) return "";
  const value = (input as Record<string, unknown>)[key];
  return typeof value === "string" ? value : "";
}

export function toolLabel(
  toolName: string,
  input: unknown,
): {
  active: string;
  done: string;
  failed: string;
  denied: string;
  stopped: string;
  waiting: string;
} {
  switch (toolName) {
    case "browser_use":
      return {
        active: "Running Browser Use…",
        done: "Ran Browser Use",
        failed: "Failed to run Browser Use",
        denied: "Denied Browser Use",
        stopped: "Browser Use stopped before completion",
        waiting: "Waiting for Browser Use approval…",
      };
    case "read_file": {
      const name = stringArg(input, "name") || "a file";
      return {
        active: `Reading ${name}…`,
        done: `Read ${name}`,
        failed: `Failed to read ${name}`,
        denied: `Denied reading ${name}`,
        stopped: `Reading ${name} stopped before completion`,
        waiting: `Waiting to read ${name}…`,
      };
    }
    case "edit_file": {
      const name = stringArg(input, "name") || "a file";
      return {
        active: `Editing ${name}…`,
        done: `Edited ${name}`,
        failed: `Failed to edit ${name}`,
        denied: `Denied editing ${name}`,
        stopped: `Editing ${name} stopped before completion`,
        waiting: `Waiting to edit ${name}…`,
      };
    }
    case "prepare_upload_candidate":
      return {
        active: "Preparing upload candidate…",
        done: "Prepared upload candidate",
        failed: "Failed to prepare upload candidate",
        denied: "Denied upload candidate",
        stopped: "Upload candidate stopped before completion",
        waiting: "Waiting to prepare upload candidate…",
      };
    default: {
      const name = toolName.replace(/_/g, " ");
      return {
        active: `Using ${name}…`,
        done: `Used ${name}`,
        failed: `Failed to use ${name}`,
        denied: `Denied ${name}`,
        stopped: `Stopped before using ${name}`,
        waiting: `Waiting to use ${name}…`,
      };
    }
  }
}

type ToolRowState = {
  running: boolean;
  waiting: boolean;
  errored: boolean;
  denied: boolean;
  incomplete: boolean;
  progressText: string;
};

export function toolRowLabel(
  labels: ReturnType<typeof toolLabel>,
  state: ToolRowState,
): string {
  if (state.denied) return labels.denied;
  if (state.errored) return labels.failed;
  if (state.waiting) return labels.waiting;
  if (state.incomplete) return labels.stopped;
  if (state.running) return state.progressText || labels.active;
  return labels.done;
}

export type ActivityRowState = ToolRowState & {
  detail: string;
  labelText: string;
  attention: boolean;
  title: string | undefined;
};

export function activityRowState(
  part: { [key: string]: unknown },
  toolName: string,
  streaming: boolean,
): ActivityRowState {
  const running = isRunningPart(part, streaming);
  const waiting = isWaitingForApprovalPart(part);
  const errored = partState(part) === "output-error";
  const denied = isDeniedPart(part);
  const incomplete = isIncompletePart(part, streaming);
  const labels = toolLabel(toolName, part.input);
  const progressText = running ? toolProgressText(part.output) : "";
  const possibleDetail = toolDetailText(part);
  const detail = running || waiting || incomplete ? "" : possibleDetail;

  return {
    running,
    waiting,
    errored,
    denied,
    incomplete,
    progressText,
    detail,
    labelText: toolRowLabel(labels, {
      running,
      waiting,
      errored,
      denied,
      incomplete,
      progressText,
    }),
    attention: errored || denied || incomplete,
    title: errored && detail ? detail : undefined,
  };
}
