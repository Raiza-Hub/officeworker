"use client";

import { DocumentFileIcon } from "@/components/documents/document-file-icon";
import { FileThumbnail } from "@/components/extend/file-thumbnail";
import type { AttachmentThumbnailPreviewProps } from "./types";

export function IconFileThumbnail({
  attachment,
  isUploading,
  sourceError,
}: AttachmentThumbnailPreviewProps) {
  return (
    <FileThumbnail
      file={{ name: attachment.name, type: attachment.mediaType }}
      previewAspectRatio={1}
      previewContent={
        <div className="flex size-full items-center justify-center bg-surface-hover-soft p-3">
          <DocumentFileIcon filename={attachment.name} className="size-12" />
        </div>
      }
      isLoading={isUploading}
      hasError={sourceError}
      className="w-full rounded-md border-0 bg-transparent shadow-none"
      previewClassName="rounded-md bg-surface-hover-soft"
    />
  );
}
