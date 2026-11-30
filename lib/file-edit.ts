import { getPreviewKind, type PreviewKind } from "./file-types";

export const EDITABLE_PREVIEW_KINDS = new Set<PreviewKind>([
  "docx",
  "pptx",
  "csv",
  "sheet",
]);

export const BLOCKED_UPLOAD_CANDIDATE_STATUSES = new Set([
  "preparing",
  "uploading",
]);

export function isEditablePreviewKind(kind: PreviewKind) {
  return EDITABLE_PREVIEW_KINDS.has(kind);
}

export function isEditableFileName(filename: string, mediaType = "") {
  return isEditablePreviewKind(getPreviewKind(filename, mediaType));
}

export function resolvePreviewAllowEdit(
  allowEdit: boolean | undefined,
  filename: string,
  mediaType = "",
) {
  return allowEdit ?? isEditableFileName(filename, mediaType);
}

export function isBlockedUploadCandidateStatus(status: string) {
  return BLOCKED_UPLOAD_CANDIDATE_STATUSES.has(status);
}
