import {
  isBlockedUploadCandidateStatus,
  isEditableFileName,
} from "@/lib/file-edit";

export type ChatThreadFileKind = "input" | "output" | "upload_candidate";

export type ChatThreadFileStatus =
  | "available"
  | "preparing"
  | "uploading"
  | "cancelled"
  | "completed";

export type ChatThreadFileRow = {
  id: string;
  name: string;
  kind: ChatThreadFileKind;
  status: ChatThreadFileStatus;
  storageKey: string | null;
  mediaType?: string | null;
  error?: string | null;
  size?: number | null;
  sessionId?: string;
};

export type BrowserUseThreadFile = {
  id: string;
  key: string;
  name: string;
  kind: ChatThreadFileKind;
  status: ChatThreadFileStatus;
  mediaType?: string | null;
  size?: number | null;
  sessionId?: string;
  runId?: string | null;
  sourcePath?: string | null;
  createdAt?: number;
};

export function browserFileToRow(file: BrowserUseThreadFile): ChatThreadFileRow {
  return {
    id: file.id,
    name: file.name,
    kind: file.kind,
    status: file.status,
    storageKey: file.key,
    mediaType: file.mediaType ?? null,
    error: null,
    size: file.size ?? null,
    sessionId: file.sessionId,
  };
}

export type FileEditTarget = {
  name: string;
  key: string;
};

export function fileEditPrefixForName(name: string) {
  return `@${name} `;
}

export function fileEditTargetForFile(
  name: string,
  key?: string | null,
): FileEditTarget | null {
  return key ? { name, key } : null;
}

export function fileCountLabel(count: number) {
  return `Files (${count})`;
}

export function fileAwaitingApprovalLabel(count: number) {
  return `${count} Awaiting approval`;
}

export function fileBelongsToTurn(
  createdAt: number | undefined | null,
  afterCreatedAt: number | null | undefined,
  beforeCreatedAt: number | null | undefined,
) {
  const at = typeof createdAt === "number" ? createdAt : 0;
  if (typeof afterCreatedAt === "number" && at < afterCreatedAt) return false;
  if (typeof beforeCreatedAt === "number" && at >= beforeCreatedAt) return false;
  return true;
}

export function canEditPreviewRow(row: ChatThreadFileRow | null) {
  if (row === null) return false;
  if (!row.storageKey) return false;
  if (!isEditableFileName(row.name, row.mediaType ?? "")) return false;
  if (
    row.kind === "upload_candidate" &&
    isBlockedUploadCandidateStatus(row.status)
  ) {
    return false;
  }
  return true;
}

function tagNameOf(target: unknown) {
  if (target === null || typeof target !== "object" || !("tagName" in target)) {
    return null;
  }
  return typeof target.tagName === "string" ? target.tagName : null;
}

export function shouldOpenPreviewOnKeyDown(event: {
  key: string;
  target: unknown;
  currentTarget: unknown;
}) {
  if (event.key !== "Enter" && event.key !== " ") return false;
  const targetTag = tagNameOf(event.target);
  return targetTag !== null && targetTag === tagNameOf(event.currentTarget);
}
