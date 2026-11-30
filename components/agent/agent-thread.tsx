"use client";

import { Fragment } from "react";
import { StickToBottom } from "use-stick-to-bottom";
import type { EditableMessage, EditingMessage } from "@/store/edit-message";
import { useEditMessage } from "@/store/edit-message";
import { chatThreadFiles as ChatThreadFiles } from "@/components/agent/chat-thread-files";
import type { RegenerateTarget } from "@/components/agent/agent-regenerate-types";
import type { OptimisticFirstMessage } from "@/components/agent/optimistic-first-message-types";
import type { PreviewAttachment } from "@/lib/file-preview-types";
import type {
  CachedThreadResult,
  ThreadMessageView,
  ThreadMessages,
  TurnTimingMap,
} from "@/hooks/use-agent-thread-state";
import { ChatStatusAnnouncer } from "./chat-status-announcer";
import { ThreadMessageRow } from "./agent-thread-rows";
import {
  shouldShowThreadLoading,
  useChatAnnouncement,
  useOptimisticResolution,
  useThreadConnection,
  useThreadLoadMore,
} from "@/hooks/use-agent-thread-state";
import { ThreadLoading } from "./thread-loading";

function threadMessageCreatedAt(message: ThreadMessageView) {
  const createdAt = (message as { _creationTime?: number; createdAt?: number })
    ._creationTime;
  if (typeof createdAt === "number") return createdAt;
  const fallback = (message as { createdAt?: number }).createdAt;
  return typeof fallback === "number" ? fallback : null;
}

function ThreadContent({
  threadId,
  visibleResults,
  isLoadingConversation,
  userOrders,
  resultsByOrder,
  timingByPromptId,
  editing,
  startEdit,
  onPreview,
  onRegenerate,
  regeneratingPromptId,
  isChatBusy,
  lastMessageId,
  isReconnecting,
  connectionRetries,
}: {
  threadId: string | null;
  visibleResults: ThreadMessageView[];
  isLoadingConversation: boolean;
  userOrders: Set<number>;
  resultsByOrder: Map<number, ThreadMessageView>;
  timingByPromptId: TurnTimingMap;
  editing: EditingMessage | null;
  startEdit: (message: EditableMessage) => void;
  onPreview: (attachment: PreviewAttachment) => void;
  onRegenerate?: (target: RegenerateTarget) => void;
  regeneratingPromptId: string | null;
  isChatBusy: boolean;
  lastMessageId: string | undefined;
  isReconnecting: boolean;
  connectionRetries: number;
}) {
  return (
    <StickToBottom.Content
      scrollClassName="overflow-y-auto px-6 pt-6 pb-14"
      className="mx-auto flex min-h-full w-full max-w-178 flex-col gap-6"
    >
      {visibleResults.map((message, index) => {
        const nextUserCreatedAt =
          message.role === "user"
            ? (() => {
                for (let nextIndex = index + 1; nextIndex < visibleResults.length; nextIndex += 1) {
                  const candidate = visibleResults[nextIndex];
                  if (candidate.role !== "user") continue;
                  return threadMessageCreatedAt(candidate);
                }
                return null;
              })()
            : null;
        return (
          <Fragment key={message.renderKey ?? message.id}>
            <ThreadMessageRow
              message={message}
              userOrders={userOrders}
              resultsByOrder={resultsByOrder}
              timingByPromptId={timingByPromptId}
              editing={editing}
              startEdit={startEdit}
              onPreview={onPreview}
              lastMessageId={lastMessageId}
              onRegenerate={onRegenerate}
              regeneratingPromptId={regeneratingPromptId}
              isChatBusy={isChatBusy}
              isReconnecting={isReconnecting}
              connectionRetries={connectionRetries}
            />
            {message.role === "user" && threadId ? (
              <ChatThreadFiles
                threadId={threadId}
                afterCreatedAt={threadMessageCreatedAt(message)}
                beforeCreatedAt={nextUserCreatedAt}
              />
            ) : null}
          </Fragment>
        );
      })}
      {isLoadingConversation ? (
        <ThreadLoading />
      ) : threadId && !visibleResults.some((message) => message.role === "user") ? (
        <ChatThreadFiles threadId={threadId} />
      ) : null}
    </StickToBottom.Content>
  );
}

export function AgentThread({
  threadId,
  optimisticFirstMessage,
  cachedThread,
  messages,
  realResults,
  visibleResults,
  timingByPromptId,
  resultsByOrder,
  userOrders,
  onOptimisticResolved,
  canResolveOptimistic = false,
  onPreview,
  onRegenerate,
  regeneratingPromptId = null,
}: {
  threadId: string | null;
  optimisticFirstMessage?: OptimisticFirstMessage | null;
  cachedThread: CachedThreadResult;
  messages: ThreadMessages;
  realResults: ThreadMessageView[];
  visibleResults: ThreadMessageView[];
  timingByPromptId: TurnTimingMap;
  resultsByOrder: Map<number, ThreadMessageView>;
  userOrders: Set<number>;
  onOptimisticResolved?: () => void;
  canResolveOptimistic?: boolean;
  onPreview: (attachment: PreviewAttachment) => void;
  onRegenerate?: (target: RegenerateTarget) => void;
  regeneratingPromptId?: string | null;
}) {
  const { isReconnecting, connectionRetries } = useThreadConnection();
  const { editing, startEdit } = useEditMessage();

  useOptimisticResolution(
    optimisticFirstMessage,
    realResults,
    onOptimisticResolved,
    canResolveOptimistic,
  );
  useThreadLoadMore(messages);

  const isLoadingConversation = shouldShowThreadLoading(
    messages,
    cachedThread,
    visibleResults,
    optimisticFirstMessage,
  );
  const { isChatBusy, announcementText } = useChatAnnouncement({
    visibleResults,
    resultsByOrder,
    timingByPromptId,
    regeneratingPromptId,
  });
  const lastMessageId = visibleResults[visibleResults.length - 1]?.id;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <StickToBottom className="min-h-0 flex-1" resize="smooth" initial="instant">
        <ThreadContent
          threadId={threadId}
          visibleResults={visibleResults}
          isLoadingConversation={isLoadingConversation}
          userOrders={userOrders}
          resultsByOrder={resultsByOrder}
          timingByPromptId={timingByPromptId}
          editing={editing}
          startEdit={startEdit}
          onPreview={onPreview}
          onRegenerate={onRegenerate}
          regeneratingPromptId={regeneratingPromptId}
          isChatBusy={isChatBusy}
          lastMessageId={lastMessageId}
          isReconnecting={isReconnecting}
          connectionRetries={connectionRetries}
        />
      </StickToBottom>
      <ChatStatusAnnouncer message={announcementText} />
    </div>
  );
}
