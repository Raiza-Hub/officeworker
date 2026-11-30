"use client";

import {
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import { useAction, useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache";
import { toast } from "sonner";

import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useComposerPrefill } from "@/components/agent/composer-context";
import { ChatThreadFilesView } from "@/components/agent/chat-thread-files-view";
import { downloadFileUrl } from "@/lib/download";
import { fetchDownloadUrl } from "@/components/agent/preview-url-cache";
import {
  browserFileToRow,
  fileBelongsToTurn,
  type ChatThreadFileRow,
} from "@/lib/chat-thread-files";

function addId(current: Set<string>, id: string) {
  const next = new Set(current);
  next.add(id);
  return next;
}

function removeId(current: Set<string>, id: string) {
  const next = new Set(current);
  next.delete(id);
  return next;
}

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

function addPending(
  ref: RefObject<Set<string>>,
  setPendingIds: Dispatch<SetStateAction<Set<string>>>,
  id: string,
) {
  ref.current.add(id);
  setPendingIds((current) => addId(current, id));
}

function removePending(
  ref: RefObject<Set<string>>,
  setPendingIds: Dispatch<SetStateAction<Set<string>>>,
  id: string,
) {
  ref.current.delete(id);
  setPendingIds((current) => removeId(current, id));
}

export function ChatThreadFiles({
  threadId,
  afterCreatedAt,
  beforeCreatedAt,
}: {
  threadId: string;
  afterCreatedAt?: number | null;
  beforeCreatedAt?: number | null;
}) {
  const files = useQuery(api.browserUseRuns.listThreadFiles, { threadId });
  const startUploadJob = useAction(api.browserUseJobs.startUploadJob);
  const getWorkspaceDownloadUrl = useAction(
    api.browserUseJobs.getWorkspaceDownloadUrl,
  );
  const cancelUploadCandidate = useMutation(
    api.browserUseRuns.cancelUploadCandidate,
  );
  const { startFileEdit } = useComposerPrefill();
  const [cancelledIds, setCancelledIds] = useState<Set<string>>(new Set());
  const [pendingIds, setPendingIds] = useState<Set<string>>(new Set());
  const pendingIdsRef = useRef<Set<string>>(new Set());

  const rows: ChatThreadFileRow[] = (files ?? [])
    .filter((file) =>
      fileBelongsToTurn(file.createdAt, afterCreatedAt, beforeCreatedAt),
    )
    .map((file) => {
      const row = browserFileToRow(file);
      return cancelledIds.has(file.id)
        ? { ...row, status: "cancelled" as const }
        : row;
    });

  if (rows.length === 0) return null;

  async function handleProceed(row: ChatThreadFileRow) {
    const fileId = row.id as Id<"browserUseFiles">;
    if (pendingIdsRef.current.has(fileId)) return;
    addPending(pendingIdsRef, setPendingIds, fileId);
    try {
      await startUploadJob({ fileId });
      toast.success(`Started upload of ${row.name}`);
    } catch (error) {
      toast.error("Upload failed", {
        description: errorMessage(error, "Please try again."),
      });
    } finally {
      removePending(pendingIdsRef, setPendingIds, fileId);
    }
  }

  async function handleDownload(row: ChatThreadFileRow) {
    if (
      row.kind === "output" &&
      row.status === "available" &&
      row.sessionId
    ) {
      try {
        const data = await getWorkspaceDownloadUrl({
          fileId: row.id as Id<"browserUseFiles">,
        });
        downloadFileUrl(data.url, row.name);
        return;
      } catch {}
    }
    if (!row.storageKey) {
      toast.error("Download failed", {
        description: "This file has no download source.",
      });
      return;
    }
    try {
      const data = await fetchDownloadUrl(row.storageKey);
      downloadFileUrl(data.url, row.name);
    } catch (error) {
      toast.error("Download failed", {
        description: errorMessage(error, "Please try again."),
      });
    }
  }

  async function handleCancel(row: ChatThreadFileRow) {
    const fileId = row.id as Id<"browserUseFiles">;
    if (pendingIdsRef.current.has(fileId)) return;
    setCancelledIds((current) => addId(current, fileId));
    addPending(pendingIdsRef, setPendingIds, fileId);
    try {
      await cancelUploadCandidate({ fileId });
      toast.info(`Cancelled ${row.name}`);
    } catch (error) {
      setCancelledIds((current) => removeId(current, fileId));
      toast.error("Cancel failed", {
        description: errorMessage(error, "Please try again."),
      });
    } finally {
      removePending(pendingIdsRef, setPendingIds, fileId);
    }
  }

  return (
    <ChatThreadFilesView
      rows={rows}
      fileCount={rows.length}
      pendingRowIds={pendingIds}
      onProceed={(row) => void handleProceed(row)}
      onDownload={(row) => void handleDownload(row)}
      onEdit={(row) => startFileEdit(row.name, row.storageKey)}
      onCancel={(row) => void handleCancel(row)}
    />
  );
}

export const chatThreadFiles = ChatThreadFiles;
