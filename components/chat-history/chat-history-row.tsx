"use client";

import { useRef } from "react";
import { ChatHistoryActionsPopover } from "@/components/chat-history/chat-history-actions-popover";
import { ChatHistoryRenameForm } from "@/components/chat-history/chat-history-rename-form";
import { useChatHistoryRowActions } from "@/components/chat-history/use-chat-history-row-actions";
import { SidebarLink } from "@/components/sidebar/sidebar-link";

type ChatHistoryRowProps = {
  threadId: string;
  name: string;
};

export function ChatHistoryRow({
  threadId,
  name,
}: ChatHistoryRowProps) {
  const rowRef = useRef<HTMLLIElement>(null);
  const {
    isActive,
    isRenaming,
    draftName,
    setDraftName,
    prefetchThread,
    handleDelete,
    startRenaming,
    cancelRenaming,
    saveRenaming,
  } = useChatHistoryRowActions(threadId, name, rowRef);

  return (
    <li
      ref={rowRef}
      className="group relative list-none"
      onMouseEnter={prefetchThread}
    >
      {isRenaming ? (
        <div className="flex h-7 w-full items-center rounded-lg px-2">
          <ChatHistoryRenameForm
            value={draftName}
            onChange={setDraftName}
            onSave={saveRenaming}
            onCancel={cancelRenaming}
          />
        </div>
      ) : (
        <>
          <SidebarLink
            href={`/agent/${threadId}`}
            active={isActive}
            onMouseEnter={prefetchThread}
            onFocus={prefetchThread}
            className="pr-9"
          >
            <span className="min-w-0 flex-1 overflow-hidden whitespace-nowrap md:text-ellipsis max-md:[mask-image:linear-gradient(to_right,black_calc(100%_-_24px),transparent_100%)] max-md:[-webkit-mask-image:linear-gradient(to_right,black_calc(100%_-_24px),transparent_100%)]">
              {name}
            </span>
          </SidebarLink>
          <div className="absolute top-1/2 right-1 -translate-y-1/2">
            <ChatHistoryActionsPopover
              title={name}
              onRename={startRenaming}
              onDelete={handleDelete}
            />
          </div>
        </>
      )}
    </li>
  );
}
