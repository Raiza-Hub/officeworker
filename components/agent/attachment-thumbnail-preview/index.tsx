"use client";

import { getPreviewKind } from "@/lib/file-types";
import { IconFileThumbnail } from "./icon-thumbnail";
import { ImageAttachmentThumbnail } from "./image-thumbnail";
import type { AttachmentThumbnailPreviewProps } from "./types";

export function AttachmentThumbnailPreview(
  props: AttachmentThumbnailPreviewProps,
) {
  if (
    getPreviewKind(props.attachment.name, props.attachment.mediaType) ===
    "image"
  ) {
    return <ImageAttachmentThumbnail {...props} />;
  }
  return <IconFileThumbnail {...props} />;
}
