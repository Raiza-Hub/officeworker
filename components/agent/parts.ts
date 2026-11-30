export type UIMessagePartList = Array<{
  type: string;
  [key: string]: unknown;
}>;

export function partText(part: { type: string; [key: string]: unknown }): string {
  if (part.type !== "text") return "";
  if (typeof part.text === "string") return part.text;
  if (Array.isArray(part.text) && typeof part.text[0] === "string") {
    return part.text[0];
  }
  return "";
}

export function reasoningText(part: { type: string; [key: string]: unknown }): string {
  if (part.type !== "reasoning") return "";
  if (typeof part.text === "string") return part.text;
  if (Array.isArray(part.text) && typeof part.text[0] === "string") {
    return part.text[0];
  }
  return "";
}

export function reasoningPartsText(parts: UIMessagePartList): string {
  return parts
    .map((part) => reasoningText(part).trim())
    .filter(Boolean)
    .join("\n\n");
}

export function isToolPart(part: { type: string }): boolean {
  return part.type.startsWith("tool-");
}

export function partState(part: { [key: string]: unknown }): string {
  return typeof part.state === "string" ? part.state : "";
}

export function isRunningPart(
  part: { [key: string]: unknown },
  streaming = true,
): boolean {
  const state = partState(part);
  if (part.preliminary === true) return true;
  if (!streaming) return false;
  return (
    state === "input-streaming" ||
    state === "input-available" ||
    state === "approval-requested"
  );
}

export function isWaitingForApprovalPart(part: {
  [key: string]: unknown;
}): boolean {
  return partState(part) === "approval-requested";
}

export function isIncompletePart(
  part: { [key: string]: unknown },
  streaming: boolean,
): boolean {
  if (streaming || part.preliminary === true) return false;
  const state = partState(part);
  return state === "input-streaming" || state === "input-available";
}

export function isDeniedPart(part: { [key: string]: unknown }): boolean {
  const state = partState(part);
  if (state === "output-denied") return true;
  if (state !== "approval-responded") return false;

  const approval = part.approval;
  if (typeof approval === "object" && approval !== null) {
    const approved = (approval as Record<string, unknown>).approved;
    if (typeof approved === "boolean") return !approved;
  }
  return part.approved === false;
}

export function toolProgressText(output: unknown): string {
  if (typeof output !== "string") return "";
  const text = output.trim();
  if (!text) return "";
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      const record = parsed as Record<string, unknown>;
      for (const key of ["progress", "label", "resultSummary"]) {
        const value = record[key];
        if (typeof value === "string" && value.trim()) return value.trim();
      }
    }
  } catch {
    return text;
  }
  return text;
}

export function toolDetailText(part: { [key: string]: unknown }): string {
  if (typeof part.errorText === "string" && part.errorText.trim()) {
    return part.errorText.trim();
  }

  const output = part.output;
  if (typeof output === "string") {
    const text = output.trim();
    if (!text) return "";
    try {
      const parsed: unknown = JSON.parse(text);
      if (typeof parsed === "object" && parsed !== null) {
        return JSON.stringify(parsed, null, 2);
      }
    } catch {
      return text;
    }
    return text;
  }

  if (typeof output === "object" && output !== null) {
    return JSON.stringify(output, null, 2);
  }

  return "";
}
