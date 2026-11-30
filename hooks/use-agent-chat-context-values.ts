"use client";

import { useMemo, type Dispatch, type SetStateAction } from "react";
import {
  fileEditTargetForFile,
  type FileEditTarget,
} from "@/lib/chat-thread-files";
import type {
  ActiveTurn,
  EditableMessage,
  EditingMessage,
} from "@/store/edit-message";

type UseAgentChatContextValuesArgs = {
  preloadedTitle: string | null | undefined;
  messagesStatus: string;
  activeTurn: ActiveTurn | null;
  editing: EditingMessage | null;
  startEdit: (message: EditableMessage) => void;
  cancelEdit: () => void;
  setPrompt: Dispatch<SetStateAction<string>>;
  setFileEditTarget: Dispatch<SetStateAction<FileEditTarget | null>>;
  focusComposer: () => void;
};

export function useAgentChatContextValues({
  preloadedTitle,
  messagesStatus,
  activeTurn,
  editing,
  startEdit,
  cancelEdit,
  setPrompt,
  setFileEditTarget,
  focusComposer,
}: UseAgentChatContextValuesArgs) {
  const titleContextValue = useMemo(
    () => ({ title: preloadedTitle }),
    [preloadedTitle],
  );
  const messagesStatusContextValue = useMemo(
    () => ({ status: messagesStatus, activeTurn }),
    [messagesStatus, activeTurn],
  );
  const composerPrefillContextValue = useMemo(
    () => ({
      prefill: (text: string, options?: { focus?: boolean }) => {
        setPrompt(text);
        if (options?.focus) focusComposer();
      },
      startFileEdit: (fileName: string, storageKey?: string | null) => {
        setFileEditTarget(fileEditTargetForFile(fileName, storageKey));
        focusComposer();
      },
    }),
    [focusComposer, setFileEditTarget, setPrompt],
  );
  const editMessageContextValue = useMemo(
    () => ({ editing, startEdit, cancelEdit }),
    [editing, startEdit, cancelEdit],
  );

  return {
    titleContextValue,
    messagesStatusContextValue,
    composerPrefillContextValue,
    editMessageContextValue,
  };
}
