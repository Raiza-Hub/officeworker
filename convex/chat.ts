import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { components } from "./_generated/api";
import {
  abortStream,
  createThread,
  getThreadMetadata,
  listUIMessages,
  saveMessage,
  syncStreams,
  updateThreadMetadata,
  vStreamArgs,
} from "@convex-dev/agent";
import { agent } from "./agent";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import { internal } from "./_generated/api";
import {
  releaseReservationCore,
  releaseReservationsCore,
  reserveCreditsCore,
  reserveCustomToolHoldsCore,
} from "./credits";
import { isSpreadsheetAttachment } from "../lib/attachments";
import { BILLING_CONFIG } from "../lib/billing";
import { touchUsageSession } from "./usage";

const MAX_TITLE_PROMPT_CHARS = 2000;

type ChatAttachment = {
  key: string;
  name: string;
  mediaType: string;
  size: number;
};

type FileEditTarget = {
  name: string;
  key: string;
};

const fileEditTargetValidator = v.object({
  name: v.string(),
  key: v.string(),
});

async function insertHiddenFileEditTarget(
  ctx: MutationCtx,
  messageId: string,
  threadId: string,
  target: FileEditTarget,
) {
  await ctx.db.insert("messageAttachments", {
    messageId,
    threadId,
    key: target.key,
    name: target.name,
    mediaType: "application/x-officeworker-file-ref",
    size: 0,
    hidden: true,
  });
}

type AgentMessageRow = {
  _id?: string;
  id?: string;
  order?: number;
  stepOrder?: number;
  role?: string;
  text?: string;
  message?: { role?: string; content?: unknown };
  status?: string;
};

function agentMessageRole(message: AgentMessageRow) {
  return message.role ?? message.message?.role;
}

function agentMessageMatchesId(message: AgentMessageRow, id: string) {
  return message._id === id || message.id === id;
}

function agentMessageIds(message: AgentMessageRow): string[] {
  return [message._id, message.id].filter(
    (id): id is string => typeof id === "string",
  );
}

function agentMessageText(message: AgentMessageRow) {
  if (typeof message.text === "string") return message.text;
  const content = message.message?.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => {
      if (typeof part !== "object" || part === null || !("text" in part)) {
        return "";
      }
      return typeof part.text === "string" ? part.text : "";
    })
    .join("");
}

async function listThreadAgentMessages(
  ctx: MutationCtx,
  threadId: string,
): Promise<AgentMessageRow[]> {
  const messages: AgentMessageRow[] = [];
  let cursor: string | null = null;
  while (true) {
    const page: {
      page: AgentMessageRow[];
      isDone: boolean;
      continueCursor: string;
    } = await ctx.runQuery(components.agent.messages.listMessagesByThreadId, {
      threadId,
      order: "asc",
      paginationOpts: { cursor, numItems: 1000 },
    });
    messages.push(...page.page);
    if (page.isDone) break;
    cursor = page.continueCursor;
  }
  return messages;
}

async function ensureChatTurnReserved(
  ctx: MutationCtx,
  args: {
    userId: Id<"users">;
    threadId: string;
    prompt: string;
    attachments: ChatAttachment[];
    reservationKey: string;
  },
) {
  const chatHoldKobo =
    BILLING_CONFIG.chatTurnCapKobo +
    (hasPdfAttachment(args.attachments) ? BILLING_CONFIG.pdfCapKobo : 0);
  const chatReservationId = await reserveCreditsCore(ctx, {
    userId: args.userId,
    key: args.reservationKey,
    operation: "chat",
    amountKobo: chatHoldKobo,
    scopeKey: `thread:${args.threadId}`,
    threadId: args.threadId,
    metadata: { threadId: args.threadId, prompt: args.prompt.slice(0, 200) },
  });

  return { chatReservationId, chatHoldKobo };
}

async function reserveSpreadsheetHoldsCore(
  ctx: MutationCtx,
  args: {
    userId: Id<"users">;
    threadId: string;
    promptMessageId: string;
    attachments: ChatAttachment[];
    keyPrefix: string;
  },
) {
  const seenAttachmentKeys = new Set<string>();
  const spreadsheetHolds: Array<{
    attachmentKey: string;
    hold: {
      key: string;
      scopeKey: string;
      threadId: string;
      metadata: {
        threadId: string;
        promptMessageId: string;
        toolName: string;
        attachmentKey: string;
      };
      providerRef: string;
    };
  }> = [];
  for (const attachment of args.attachments) {
    if (
      !isSpreadsheetAttachment(attachment) ||
      seenAttachmentKeys.has(attachment.key)
    ) {
      continue;
    }
    seenAttachmentKeys.add(attachment.key);
    spreadsheetHolds.push({
      attachmentKey: attachment.key,
      hold: {
        key: `custom_tool:spreadsheet:${args.keyPrefix}:${attachment.key}`,
        scopeKey: `thread:${args.threadId}`,
        threadId: args.threadId,
        metadata: {
          threadId: args.threadId,
          promptMessageId: args.promptMessageId,
          toolName: "spreadsheet_parse",
          attachmentKey: attachment.key,
        },
        providerRef: args.promptMessageId,
      },
    });
  }
  if (spreadsheetHolds.length === 0) return [];
  const reservationIds = await reserveCustomToolHoldsCore(
    ctx,
    args.userId,
    spreadsheetHolds.map((entry) => entry.hold),
  );
  return spreadsheetHolds.map((entry, index) => ({
    reservationId: reservationIds[index]!,
    attachmentKey: entry.attachmentKey,
  }));
}

async function clearThreadTitle(ctx: MutationCtx, threadId: string) {
  const metadata = await getThreadMetadata(ctx, components.agent, { threadId });
  if (metadata.title) {
    await updateThreadMetadata(ctx, components.agent, {
      threadId,
      patch: { title: "" },
    });
  }
  const rows = await ctx.db
    .query("threadActivity")
    .withIndex("by_thread", (q) => q.eq("threadId", threadId))
    .collect();
  await Promise.all(rows.map((row) => ctx.db.patch(row._id, { title: "" })));
}

async function deleteMessageRangeInBatches(
  ctx: MutationCtx,
  args: {
    threadId: string;
    startOrder: number;
    startStepOrder: number;
    endOrder: number;
  },
) {
  let startOrder = args.startOrder;
  let startStepOrder = args.startStepOrder;
  while (true) {
    const result = await agent.deleteMessageRange(ctx, {
      threadId: args.threadId,
      startOrder,
      startStepOrder,
      endOrder: args.endOrder,
    });
    if (result.isDone || result.lastOrder === undefined) return;
    startOrder = result.lastOrder;
    startStepOrder = result.lastStepOrder ?? 0;
  }
}

async function deleteMessagesAfterOrder(
  ctx: MutationCtx,
  threadId: string,
  order: number,
) {
  await deleteMessageRangeInBatches(ctx, {
    threadId,
    startOrder: order,
    startStepOrder: 1,
    endOrder: order + 1,
  });
  await deleteMessageRangeInBatches(ctx, {
    threadId,
    startOrder: order + 1,
    startStepOrder: 0,
    endOrder: Number.MAX_SAFE_INTEGER,
  });
}

function hasPdfAttachment(attachments: ChatAttachment[]): boolean {
  return attachments.some(
    (attachment) =>
      attachment.mediaType === "application/pdf" ||
      /\.pdf$/i.test(attachment.name),
  );
}

async function authorizeThreadAccess(
  ctx: MutationCtx | QueryCtx,
  threadId: string,
  cacheScope?: string,
): Promise<Id<"users">> {
  const userId = await getAuthUserId(ctx);
  if (userId === null) throw new Error("Not authenticated");
  if (cacheScope !== undefined && cacheScope !== userId) {
    throw new Error("Thread not found");
  }
  const activity = await ctx.db
    .query("threadActivity")
    .withIndex("by_thread", (q) => q.eq("threadId", threadId))
    .first();
  if (activity === null || activity.userId !== userId) {
    throw new Error("Thread not found");
  }
  return userId;
}

// Hidden draft created as soon as the user starts a new chat. The first real
// send promotes it to an active thread and schedules title + reply generation.
export const createDraftThread = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new Error("Not authenticated");

    const existing = await ctx.db
      .query("threadActivity")
      .withIndex("by_user_status_activity", (q) =>
        q.eq("userId", userId).eq("status", "draft"),
      )
      .order("desc")
      .first();
    if (existing) {
      await ctx.db.patch(existing._id, { lastActivityAt: Date.now() });
      return { threadId: existing.threadId };
    }

    const threadId = await createThread(ctx, components.agent, { userId });
    await ctx.db.insert("threadActivity", {
      userId,
      threadId,
      status: "draft",
      title: "",
      lastActivityAt: Date.now(),
    });
    return { threadId };
  },
});

// Existing chat: append a user message and schedule generation.
export const sendMessage = mutation({
  args: {
    threadId: v.string(),
    prompt: v.string(),
    attachments: v.optional(
      v.array(
        v.object({
          key: v.string(),
          name: v.string(),
          mediaType: v.string(),
          size: v.number(),
        }),
      ),
    ),
    fileEditTarget: v.optional(fileEditTargetValidator),
  },
  handler: async (ctx, args) => {
    const userId = await authorizeThreadAccess(ctx, args.threadId);
    const activity = await ctx.db
      .query("threadActivity")
      .withIndex("by_thread", (q) => q.eq("threadId", args.threadId))
      .first();
    const isFirstMessage = activity?.status === "draft";
    const prompt = args.prompt.trim();
    if (!prompt && (!args.attachments || args.attachments.length === 0)) {
      throw new Error("Message is empty");
    }

    const chatReservationKey = `chat:${crypto.randomUUID()}`;
    const { chatReservationId, chatHoldKobo } = await ensureChatTurnReserved(ctx, {
      userId,
      threadId: args.threadId,
      prompt,
      attachments: args.attachments ?? [],
      reservationKey: chatReservationKey,
    });

    const { messageId } = await saveMessage(ctx, components.agent, {
      threadId: args.threadId,
      prompt,
    });
    await ctx.db.patch(chatReservationId, { providerRef: messageId });

    let customToolHolds: Array<{
      reservationId: Id<"usageReservations">;
      attachmentKey: string;
    }> = [];
    try {
      customToolHolds = await reserveSpreadsheetHoldsCore(ctx, {
        userId,
        threadId: args.threadId,
        promptMessageId: messageId,
        attachments: args.attachments ?? [],
        keyPrefix: messageId,
      });
    } catch (error) {
      await releaseReservationsCore(
        ctx,
        [
          chatReservationId,
          ...customToolHolds.map((hold) => hold.reservationId),
        ],
        "spreadsheet_reservation_failed",
      );
      throw error;
    }

    await Promise.all(
      (args.attachments ?? []).map((attachment) =>
        ctx.db.insert("messageAttachments", {
          messageId,
          threadId: args.threadId,
          key: attachment.key,
          name: attachment.name,
          mediaType: attachment.mediaType,
          size: attachment.size,
        }),
      ),
    );
    if (args.fileEditTarget) {
      await insertHiddenFileEditTarget(
        ctx,
        messageId,
        args.threadId,
        args.fileEditTarget,
      );
    }
    if (activity !== null) {
      const activityAt = Date.now();
      await ctx.db.patch(activity._id, {
        status: "active",
        lastActivityAt: activityAt,
      });
      await touchUsageSession(ctx, userId, args.threadId, activityAt);
    }
    await ctx.scheduler.runAfter(0, internal.chat.reindexThreadSearch, {
      threadId: args.threadId,
    });
    if (isFirstMessage) {
      await ctx.scheduler.runAfter(
        0,
        internal.chatActions.generateThreadTitle,
        {
          threadId: args.threadId,
          promptText: prompt.slice(0, MAX_TITLE_PROMPT_CHARS),
          promptMessageId: messageId,
          expectedPrompt: prompt,
        },
      );
    }

    await ctx.scheduler.runAfter(0, internal.chatActions.generateReply, {
      userId,
      threadId: args.threadId,
      promptMessageId: messageId,
      attachments: args.attachments ?? [],
      reservationId: chatReservationId,
      reservationKey: chatReservationKey,
      holdKobo: chatHoldKobo,
      customToolHolds,
      ...(args.fileEditTarget
        ? { fileEditTarget: args.fileEditTarget }
        : {}),
    });
    return { messageId };
  },
});

export const editMessage = mutation({
  args: {
    threadId: v.string(),
    messageId: v.string(),
    prompt: v.string(),
    attachments: v.optional(
      v.array(
        v.object({
          key: v.string(),
          name: v.string(),
          mediaType: v.string(),
          size: v.number(),
        }),
      ),
    ),
    fileEditTarget: v.optional(fileEditTargetValidator),
  },
  handler: async (ctx, args) => {
    const userId = await authorizeThreadAccess(ctx, args.threadId);
    const prompt = args.prompt.trim();
    const attachments = args.attachments ?? [];
    if (!prompt && attachments.length === 0) {
      throw new Error("Message is empty");
    }

    const messages = await listThreadAgentMessages(ctx, args.threadId);
    const target = messages.find((message) =>
      agentMessageMatchesId(message, args.messageId),
    );
    const targetOrder = target?.order;
    if (!target || agentMessageRole(target) !== "user" || targetOrder === undefined) {
      throw new Error("Message not found");
    }

    const deletedMessages = messages.filter((message) => {
      if (typeof message.order !== "number") return false;
      return (
        message.order > targetOrder ||
        (message.order === targetOrder && (message.stepOrder ?? 0) > 0)
      );
    });
    const deletedIds = new Set(deletedMessages.flatMap(agentMessageIds));
    const deletedPromptIds = new Set(
      deletedMessages
        .filter((message) => agentMessageRole(message) === "user")
        .flatMap(agentMessageIds),
    );

    const timings = await ctx.db
      .query("assistantTurnTimings")
      .withIndex("by_thread", (q) => q.eq("threadId", args.threadId))
      .collect();
    const runningPromptIds = new Set(
      timings
        .filter((timing) => timing.status === "running")
        .map((timing) => timing.promptMessageId),
    );
    const shouldCancelBrowserRun = [args.messageId, ...deletedPromptIds].some(
      (id) => runningPromptIds.has(id),
    );
    const messageOrderById = new Map<string, number>();
    for (const message of messages) {
      if (typeof message.order !== "number") continue;
      for (const id of agentMessageIds(message)) {
        messageOrderById.set(id, message.order);
      }
    }
    for (const promptMessageId of [args.messageId, ...deletedPromptIds]) {
      if (!runningPromptIds.has(promptMessageId)) continue;
      const order = messageOrderById.get(promptMessageId);
      if (order === undefined) continue;
      await Promise.all([
        abortStream(ctx, components.agent, {
          threadId: args.threadId,
          order,
          reason: "Message edited",
        }),
      ]);
    }

    const firstPromptOrder = Math.min(
      ...messages
        .filter((message) => agentMessageRole(message) === "user")
        .map((message) => message.order ?? Number.MAX_SAFE_INTEGER),
    );
    const isFirstPrompt = targetOrder === firstPromptOrder;
    const editedPromptIds = new Set([args.messageId, ...deletedPromptIds]);
    if (shouldCancelBrowserRun) {
      await ctx.scheduler.runAfter(
        0,
        internal.browserUseJobs.cancelActiveRunForThread,
        { userId, threadId: args.threadId },
      );
    }
    const finishedAt = Date.now();
    await Promise.all(
      timings
        .filter((timing) => editedPromptIds.has(timing.promptMessageId))
        .map((timing) =>
          ctx.db.patch(timing._id, {
            finishedAt,
            durationMs: Math.max(0, finishedAt - timing.startedAt),
            status: "cancelled",
          }),
        ),
    );

    const activeReservations = await ctx.db
      .query("usageReservations")
      .withIndex("by_scope_status", (q) =>
        q.eq("scopeKey", `thread:${args.threadId}`).eq("status", "active"),
      )
      .collect();
    const staleReservations = activeReservations.filter(
      (reservation) =>
        reservation.providerRef !== undefined &&
        editedPromptIds.has(reservation.providerRef) &&
          ["chat", "custom_tool"].includes(reservation.operation),
    );
    if (staleReservations.length > 0) {
      await releaseReservationsCore(
        ctx,
        staleReservations.map((reservation) => reservation._id),
        "message_edited",
      );
    }
    await agent.updateMessage(ctx, {
      messageId: args.messageId,
      patch: {
        message: { role: "user", content: prompt },
        status: "success",
      },
    });

    await deleteMessagesAfterOrder(ctx, args.threadId, targetOrder);
    await ctx.scheduler.runAfter(0, internal.chat.reindexThreadSearch, {
      threadId: args.threadId,
    });

    if (deletedIds.size > 0) {
      const attachmentRows = await ctx.db
        .query("messageAttachments")
        .withIndex("by_thread", (q) => q.eq("threadId", args.threadId))
        .collect();
      await Promise.all(
        attachmentRows
          .filter((row) => deletedIds.has(row.messageId))
          .map((row) => ctx.db.delete(row._id)),
      );
    }
    await ctx.runMutation(internal.browserUseRuns.deleteFilesForPromptIds, {
      userId,
      threadId: args.threadId,
      promptMessageIds: [...editedPromptIds],
    });

    const attachmentRows = await ctx.db
      .query("messageAttachments")
      .withIndex("by_message", (q) => q.eq("messageId", args.messageId))
      .collect();
    await Promise.all(
      attachmentRows
        .filter((row) => row.hidden)
        .map((row) => ctx.db.delete(row._id)),
    );
    const existingAttachmentRows = attachmentRows.filter((row) => !row.hidden);
    if (args.fileEditTarget) {
      await insertHiddenFileEditTarget(
        ctx,
        args.messageId,
        args.threadId,
        args.fileEditTarget,
      );
    }
    const existingAttachmentKeys = new Set(
      existingAttachmentRows.map((row) => row.key),
    );
    const submittedAttachmentsByKey = new Map(
      attachments.map((attachment) => [attachment.key, attachment]),
    );
    const attachmentWrites: Promise<unknown>[] = [];
    for (const row of existingAttachmentRows) {
      const submitted = submittedAttachmentsByKey.get(row.key);
      if (!submitted) {
        attachmentWrites.push(ctx.db.delete(row._id));
        continue;
      }
      if (
        row.name !== submitted.name ||
        row.mediaType !== submitted.mediaType ||
        row.size !== submitted.size
      ) {
        attachmentWrites.push(
          ctx.db.patch(row._id, {
            name: submitted.name,
            mediaType: submitted.mediaType,
            size: submitted.size,
          }),
        );
      }
    }
    await Promise.all(attachmentWrites);
    await Promise.all(
      attachments
        .filter((attachment) => !existingAttachmentKeys.has(attachment.key))
        .map((attachment) =>
          ctx.db.insert("messageAttachments", {
            messageId: args.messageId,
            threadId: args.threadId,
            key: attachment.key,
            name: attachment.name,
            mediaType: attachment.mediaType,
            size: attachment.size,
          }),
        ),
    );

    const chatReservationKey = `chat:${crypto.randomUUID()}`;
    const { chatReservationId, chatHoldKobo } = await ensureChatTurnReserved(ctx, {
      userId,
      threadId: args.threadId,
      prompt,
      attachments,
      reservationKey: chatReservationKey,
    });
    await ctx.db.patch(chatReservationId, { providerRef: args.messageId });
    if (isFirstPrompt) {
      await clearThreadTitle(ctx, args.threadId);
    }

    let customToolHolds: Array<{
      reservationId: Id<"usageReservations">;
      attachmentKey: string;
    }> = [];
    try {
      customToolHolds = await reserveSpreadsheetHoldsCore(ctx, {
        userId,
        threadId: args.threadId,
        promptMessageId: args.messageId,
        attachments,
        keyPrefix: chatReservationKey,
      });
    } catch (error) {
      await releaseReservationCore(ctx, chatReservationId, "spreadsheet_reservation_failed");
      throw error;
    }

    const activity = await ctx.db
      .query("threadActivity")
      .withIndex("by_thread", (q) => q.eq("threadId", args.threadId))
      .first();
    if (activity) {
      const activityAt = Date.now();
      await ctx.db.patch(activity._id, {
        status: "active",
        lastActivityAt: activityAt,
      });
      await touchUsageSession(ctx, userId, args.threadId, activityAt);
    }

    await ctx.scheduler.runAfter(0, internal.chat.reindexThreadSearch, {
      threadId: args.threadId,
    });

    if (isFirstPrompt) {
      await ctx.scheduler.runAfter(
        0,
        internal.chatActions.generateThreadTitle,
        {
          threadId: args.threadId,
          promptText: prompt.slice(0, MAX_TITLE_PROMPT_CHARS),
          promptMessageId: args.messageId,
          expectedPrompt: prompt,
        },
      );
    }

    await ctx.scheduler.runAfter(0, internal.chatActions.generateReply, {
      userId,
      threadId: args.threadId,
      promptMessageId: args.messageId,
      attachments,
      reservationId: chatReservationId,
      reservationKey: chatReservationKey,
      holdKobo: chatHoldKobo,
      customToolHolds,
      ...(args.fileEditTarget
        ? { fileEditTarget: args.fileEditTarget }
        : {}),
    });
    return { messageId: args.messageId };
  },
});

export const regenerateReply = mutation({
  args: {
    threadId: v.string(),
    messageId: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await authorizeThreadAccess(ctx, args.threadId);
    const messages = await listThreadAgentMessages(ctx, args.threadId);
    const target = messages.find((message) =>
      agentMessageMatchesId(message, args.messageId),
    );
    const targetOrder = target?.order;
    if (
      !target ||
      agentMessageRole(target) !== "user" ||
      targetOrder === undefined
    ) {
      throw new Error("Message not found");
    }

    const deletedMessages = messages.filter((message) => {
      if (typeof message.order !== "number") return false;
      return (
        message.order > targetOrder ||
        (message.order === targetOrder && (message.stepOrder ?? 0) > 0)
      );
    });
    const deletedIds = new Set(deletedMessages.flatMap(agentMessageIds));
    const deletedPromptIds = new Set(
      deletedMessages
        .filter((message) => agentMessageRole(message) === "user")
        .flatMap(agentMessageIds),
    );
    const affectedPromptIds = new Set([args.messageId, ...deletedPromptIds]);

    const prompt = agentMessageText(target).trim();
    const attachmentRows = await ctx.db
      .query("messageAttachments")
      .withIndex("by_message", (q) => q.eq("messageId", args.messageId))
      .collect();
    const fileEditTargetRow = attachmentRows.find((row) => row.hidden);
    const fileEditTarget = fileEditTargetRow
      ? { name: fileEditTargetRow.name, key: fileEditTargetRow.key }
      : undefined;
    const attachments = attachmentRows
      .filter((row) => !row.hidden)
      .map((row) => ({
        key: row.key,
        name: row.name,
        mediaType: row.mediaType,
        size: row.size,
      }));
    if (!prompt && attachments.length === 0) {
      throw new Error("Message is empty");
    }

    const timingRows = await ctx.db
      .query("assistantTurnTimings")
      .withIndex("by_thread", (q) => q.eq("threadId", args.threadId))
      .collect();
    const affectedTimings = timingRows.filter((row) =>
      affectedPromptIds.has(row.promptMessageId),
    );
    if (affectedTimings.some((row) => row.status === "running")) {
      throw new Error("Generation is still running");
    }
    await Promise.all(affectedTimings.map((row) => ctx.db.delete(row._id)));

    const activeReservations = await ctx.db
      .query("usageReservations")
      .withIndex("by_scope_status", (q) =>
        q.eq("scopeKey", `thread:${args.threadId}`).eq("status", "active"),
      )
      .collect();
    const staleReservations = activeReservations.filter(
      (reservation) =>
        reservation.providerRef !== undefined &&
        affectedPromptIds.has(reservation.providerRef) &&
        ["chat", "custom_tool"].includes(reservation.operation),
    );
    if (staleReservations.length > 0) {
      await releaseReservationsCore(
        ctx,
        staleReservations.map((reservation) => reservation._id),
        "message_regenerated",
      );
    }

    await deleteMessagesAfterOrder(ctx, args.threadId, targetOrder);
    await ctx.scheduler.runAfter(0, internal.chat.reindexThreadSearch, {
      threadId: args.threadId,
    });

    const threadAttachmentRows = await ctx.db
      .query("messageAttachments")
      .withIndex("by_thread", (q) => q.eq("threadId", args.threadId))
      .collect();
    await Promise.all(
      threadAttachmentRows
        .filter((row) => deletedIds.has(row.messageId))
        .map((row) => ctx.db.delete(row._id)),
    );
    await ctx.runMutation(internal.browserUseRuns.deleteFilesForPromptIds, {
      userId,
      threadId: args.threadId,
      promptMessageIds: [...affectedPromptIds],
    });

    const chatReservationKey = `chat:${crypto.randomUUID()}`;
    const { chatReservationId, chatHoldKobo } = await ensureChatTurnReserved(ctx, {
      userId,
      threadId: args.threadId,
      prompt,
      attachments,
      reservationKey: chatReservationKey,
    });
    await ctx.db.patch(chatReservationId, { providerRef: args.messageId });

    let customToolHolds: Array<{
      reservationId: Id<"usageReservations">;
      attachmentKey: string;
    }> = [];
    try {
      customToolHolds = await reserveSpreadsheetHoldsCore(ctx, {
        userId,
        threadId: args.threadId,
        promptMessageId: args.messageId,
        attachments,
        keyPrefix: chatReservationKey,
      });
    } catch (error) {
      await releaseReservationsCore(
        ctx,
        [chatReservationId, ...customToolHolds.map((hold) => hold.reservationId)],
        "spreadsheet_reservation_failed",
      );
      throw error;
    }

    const activity = await ctx.db
      .query("threadActivity")
      .withIndex("by_thread", (q) => q.eq("threadId", args.threadId))
      .first();
    if (activity) {
      const activityAt = Date.now();
      await ctx.db.patch(activity._id, {
        status: "active",
        lastActivityAt: activityAt,
      });
      await touchUsageSession(ctx, userId, args.threadId, activityAt);
    }

    await ctx.scheduler.runAfter(0, internal.chatActions.generateReply, {
      userId,
      threadId: args.threadId,
      promptMessageId: args.messageId,
      attachments,
      reservationId: chatReservationId,
      reservationKey: chatReservationKey,
      holdKobo: chatHoldKobo,
      customToolHolds,
      ...(fileEditTarget ? { fileEditTarget } : {}),
    });
    return { messageId: args.messageId };
  },
});

export const cancelGeneration = mutation({
  args: {
    threadId: v.string(),
    promptMessageId: v.string(),
    order: v.number(),
  },
  handler: async (ctx, args) => {
    const userId = await authorizeThreadAccess(ctx, args.threadId);
    const timing = await ctx.db
      .query("assistantTurnTimings")
      .withIndex("by_prompt", (q) =>
        q.eq("promptMessageId", args.promptMessageId),
      )
      .first();
    if (
      !timing ||
      timing.threadId !== args.threadId ||
      timing.status !== "running"
    ) {
      return false;
    }

    const finishedAt = Date.now();
    await ctx.db.patch(timing._id, {
      finishedAt,
      durationMs: Math.max(0, finishedAt - timing.startedAt),
      status: "cancelled",
    });
    await abortStream(ctx, components.agent, {
      threadId: args.threadId,
      order: args.order,
      reason: "User cancelled",
    });
    await ctx.scheduler.runAfter(
      0,
      internal.browserUseJobs.cancelActiveRunForThread,
      { userId, threadId: args.threadId },
    );
    const activeReservations = await ctx.db
      .query("usageReservations")
      .withIndex("by_scope_status", (q) =>
        q.eq("scopeKey", `thread:${args.threadId}`).eq("status", "active"),
      )
      .collect();
    const reservationIds = activeReservations
      .filter(
        (reservation) =>
          reservation.providerRef === args.promptMessageId &&
        ["chat", "custom_tool"].includes(reservation.operation),
      )
      .map((reservation) => reservation._id);
    if (reservationIds.length > 0) {
      await releaseReservationsCore(ctx, reservationIds, "user_cancelled");
    }
    return true;
  },
});

export const isTurnCancelled = internalQuery({
  args: { promptMessageId: v.string() },
  handler: async (ctx, { promptMessageId }) => {
    const timing = await ctx.db
      .query("assistantTurnTimings")
      .withIndex("by_prompt", (q) => q.eq("promptMessageId", promptMessageId))
      .first();
    return timing?.status === "cancelled";
  },
});

async function joinAttachments<T extends { id: string }>(
  ctx: QueryCtx,
  page: T[],
): Promise<Array<T & { attachments: ChatAttachment[] }>> {
  const attachmentsById = await Promise.all(
    page.map((item) =>
      ctx.db
        .query("messageAttachments")
        .withIndex("by_message", (q) => q.eq("messageId", item.id))
        .collect(),
    ),
  );
  const attachmentsByMessageId = new Map<string, ChatAttachment[]>();
  for (const rows of attachmentsById) {
    for (const row of rows) {
      if (row.hidden) continue;
      const list = attachmentsByMessageId.get(row.messageId) ?? [];
      list.push({
        key: row.key,
        name: row.name,
        mediaType: row.mediaType,
        size: row.size,
      });
      attachmentsByMessageId.set(row.messageId, list);
    }
  }
  return page.map((item) => ({
    ...item,
    attachments: attachmentsByMessageId.get(item.id) ?? [],
  }));
}

// UI messages for the chat page, with live stream deltas merged in and
// message attachments joined from the messageAttachments table.
export const listThreadMessages = query({
  args: {
    threadId: v.string(),
    cacheScope: v.id("users"),
    paginationOpts: paginationOptsValidator,
    streamArgs: vStreamArgs,
  },
  handler: async (ctx, args) => {
    await authorizeThreadAccess(ctx, args.threadId, args.cacheScope);
    const [paginated, streams] = await Promise.all([
      listUIMessages(ctx, components.agent, args),
      syncStreams(ctx, components.agent, args),
    ]);

    const page = await joinAttachments(ctx, paginated.page);

    return { ...paginated, page, streams };
  },
});

export const listThreadMessagesPage = query({
  args: {
    threadId: v.string(),
    cacheScope: v.id("users"),
    cursor: v.union(v.string(), v.null()),
  },
  handler: async (ctx, args) => {
    await authorizeThreadAccess(ctx, args.threadId, args.cacheScope);
    const paginated = await listUIMessages(ctx, components.agent, {
      threadId: args.threadId,
      paginationOpts: { cursor: args.cursor, numItems: 30 },
    });
    return {
      ...paginated,
      page: await joinAttachments(ctx, paginated.page),
    };
  },
});

// Chat history — threads by recent activity.
export const listThreads = query({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new Error("Not authenticated");
    return await ctx.db
      .query("threadActivity")
      .withIndex("by_user_activity", (q) => q.eq("userId", userId))
      .filter((q) => q.neq(q.field("status"), "draft"))
      .order("desc")
      .paginate(args.paginationOpts);
  },
});

function makeSearchSnippet(text: string, term: string): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length <= 180) return normalized;
  const matchAt = normalized.toLocaleLowerCase().indexOf(term.toLocaleLowerCase());
  const start = Math.max(0, (matchAt < 0 ? 0 : matchAt) - 55);
  const end = Math.min(normalized.length, start + 170);
  return `${start > 0 ? "…" : ""}${normalized.slice(start, end)}${end < normalized.length ? "…" : ""}`;
}

export const reindexThreadSearch = internalMutation({
  args: { threadId: v.string() },
  handler: async (ctx, { threadId }) => {
    const [activity, existingRows] = await Promise.all([
      ctx.db.query("threadActivity")
        .withIndex("by_thread", (q) => q.eq("threadId", threadId))
        .first(),
      ctx.db.query("chatSearchMessages")
        .withIndex("by_thread", (q) => q.eq("threadId", threadId))
        .collect(),
    ]);
    if (!activity || activity.status === "draft") {
      await Promise.all(existingRows.map((row) => ctx.db.delete(row._id)));
      return;
    }
    const messages = await listThreadAgentMessages(ctx, threadId);
    const rows = messages.flatMap((message) => {
      const role = agentMessageRole(message);
      const text = agentMessageText(message).trim();
      const messageId = message._id ?? message.id;
      if (
        (role !== "user" && role !== "assistant") ||
        !text ||
        !messageId ||
        typeof message.order !== "number"
      ) return [];
      return [{ messageId, role: role as "user" | "assistant", text, messageOrder: message.order }];
    });
    const currentIds = new Set(rows.map((row) => row.messageId));
    await Promise.all(
      existingRows
        .filter((row) => !currentIds.has(row.messageId))
        .map((row) => ctx.db.delete(row._id)),
    );
    const existingByMessageId = new Map(existingRows.map((row) => [row.messageId, row]));
    await Promise.all(rows.map((row) => {
      const existing = existingByMessageId.get(row.messageId);
      return existing
        ? ctx.db.patch(existing._id, { userId: activity.userId, ...row })
        : ctx.db.insert("chatSearchMessages", { userId: activity.userId, threadId, ...row });
    }));
  },
});

export const searchThreads = query({
  args: { searchTerm: v.string() },
  handler: async (ctx, { searchTerm }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new Error("Not authenticated");
    const term = searchTerm.trim();
    const byThread = new Map<string, { threadId: string; title: string; snippet: string; lastActivityAt: number }>();
    const add = (activity: { threadId: string; title?: string; status?: "draft" | "active"; lastActivityAt: number }, snippet: string) => {
      if (activity.status === "draft") return;
      const previous = byThread.get(activity.threadId);
      byThread.set(activity.threadId, {
        threadId: activity.threadId,
        title: activity.title?.trim() || "New chat",
        snippet: previous?.snippet || snippet,
        lastActivityAt: Math.max(previous?.lastActivityAt ?? 0, activity.lastActivityAt),
      });
    };

    if (!term) {
      const recent = await ctx.db
        .query("threadActivity")
        .withIndex("by_user_activity", (q) => q.eq("userId", userId))
        .order("desc")
        .take(12);
      recent.forEach((activity) => add(activity, ""));
    } else {
      const [titles, messageRows] = await Promise.all([
        ctx.db.query("threadActivity").withSearchIndex("search_title", (q) =>
          q.search("title", term).eq("userId", userId),
        ).take(30),
        ctx.db.query("chatSearchMessages").withSearchIndex("search_text", (q) =>
          q.search("text", term).eq("userId", userId),
        ).take(50),
      ]);
      const matchingByThread = new Map<string, (typeof messageRows)[number]>();
      for (const row of messageRows) {
        const matching = matchingByThread.get(row.threadId);
        if (!matching || row.messageOrder > matching.messageOrder) matchingByThread.set(row.threadId, row);
      }
      const threadIds = new Set([...titles, ...messageRows].map((row) => row.threadId));
      const activities = await Promise.all([...threadIds].map((threadId) =>
        ctx.db.query("threadActivity")
          .withIndex("by_user_thread", (q) => q.eq("userId", userId).eq("threadId", threadId))
          .first(),
      ));
      activities.forEach((activity) => {
        if (!activity) return;
        const matching = matchingByThread.get(activity.threadId);
        add(activity, matching ? makeSearchSnippet(matching.text, term) : "Chat title match");
      });
    }
    return [...byThread.values()]
      .sort((a, b) => b.lastActivityAt - a.lastActivityAt)
      .slice(0, 12);
  },
});

type ThreadSearchRow = { threadId: string; lastActivityAt: number };

function threadSearchCursorKey(row: ThreadSearchRow): string {
  return JSON.stringify([row.lastActivityAt, row.threadId]);
}

/**
 * Returns the index of the first row strictly after the cursor in the sort
 * order (lastActivityAt desc, threadId asc). Ties stay stable across
 * requests even when rows shift, so paging never duplicates or skips
 * unchanged threads.
 */
function threadSearchCursorStart(
  sorted: ThreadSearchRow[],
  cursor: string | null | undefined,
): number {
  if (!cursor) return 0;
  let parsed: unknown;
  try {
    parsed = JSON.parse(cursor);
  } catch {
    return 0;
  }
  if (
    !Array.isArray(parsed) ||
    parsed.length !== 2 ||
    typeof parsed[0] !== "number" ||
    typeof parsed[1] !== "string"
  ) {
    return 0;
  }
  const [lastActivityAt, threadId] = parsed as [number, string];
  const index = sorted.findIndex(
    (row) =>
      row.lastActivityAt < lastActivityAt ||
      (row.lastActivityAt === lastActivityAt && row.threadId > threadId),
  );
  return index === -1 ? sorted.length : index;
}

export const searchThreadsPaginated = query({
  args: {
    searchTerm: v.string(),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, { searchTerm, paginationOpts }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new Error("Not authenticated");
    const term = searchTerm.trim();

    if (!term) {
      const page = await ctx.db
        .query("threadActivity")
        .withIndex("by_user_activity", (q) => q.eq("userId", userId))
        .filter((q) => q.neq(q.field("status"), "draft"))
        .order("desc")
        .paginate(paginationOpts);
      return {
        ...page,
        page: page.page.map((activity) => ({
          threadId: activity.threadId,
          title: activity.title?.trim() || "New chat",
          snippet: "",
          lastActivityAt: activity.lastActivityAt,
        })),
      };
    }

    const byThread = new Map<string, { threadId: string; title: string; snippet: string; lastActivityAt: number }>();
    const add = (activity: { threadId: string; title?: string; status?: "draft" | "active"; lastActivityAt: number }, snippet: string) => {
      if (activity.status === "draft") return;
      const previous = byThread.get(activity.threadId);
      byThread.set(activity.threadId, {
        threadId: activity.threadId,
        title: activity.title?.trim() || "New chat",
        snippet: previous?.snippet || snippet,
        lastActivityAt: Math.max(previous?.lastActivityAt ?? 0, activity.lastActivityAt),
      });
    };

    const [titles, messageRows] = await Promise.all([
      ctx.db.query("threadActivity").withSearchIndex("search_title", (q) =>
        q.search("title", term).eq("userId", userId),
      ).take(200),
      ctx.db.query("chatSearchMessages").withSearchIndex("search_text", (q) =>
        q.search("text", term).eq("userId", userId),
      ).take(200),
    ]);
    const matchingByThread = new Map<string, (typeof messageRows)[number]>();
    for (const row of messageRows) {
      const matching = matchingByThread.get(row.threadId);
      if (!matching || row.messageOrder > matching.messageOrder) matchingByThread.set(row.threadId, row);
    }
    const threadIds = new Set([...titles, ...messageRows].map((row) => row.threadId));
    const activities = await Promise.all([...threadIds].map((threadId) =>
      ctx.db.query("threadActivity")
        .withIndex("by_user_thread", (q) => q.eq("userId", userId).eq("threadId", threadId))
        .first(),
    ));
    activities.forEach((activity) => {
      if (!activity) return;
      const matching = matchingByThread.get(activity.threadId);
      add(activity, matching ? makeSearchSnippet(matching.text, term) : "Chat title match");
    });

    const sorted = [...byThread.values()].sort(
      (a, b) =>
        b.lastActivityAt - a.lastActivityAt ||
        (a.threadId < b.threadId ? -1 : a.threadId > b.threadId ? 1 : 0),
    );
    const start = threadSearchCursorStart(sorted, paginationOpts.cursor);
    const page = sorted.slice(start, start + paginationOpts.numItems);
    const last = page.length > 0 ? page[page.length - 1]! : undefined;
    const isDone = start + page.length >= sorted.length;
    return {
      page,
      isDone,
      continueCursor: isDone || !last ? "" : threadSearchCursorKey(last),
    };
  },
});

export const getThreadSummary = query({
  args: { threadId: v.string(), cacheScope: v.id("users") },
  handler: async (ctx, args) => {
    await authorizeThreadAccess(ctx, args.threadId, args.cacheScope);
    const metadata = await getThreadMetadata(ctx, components.agent, {
      threadId: args.threadId,
    });
    return { title: metadata.title ?? null, createdAt: metadata._creationTime };
  },
});

export const listThreadTurnTimings = query({
  args: { threadId: v.string(), cacheScope: v.id("users") },
  handler: async (ctx, args) => {
    await authorizeThreadAccess(ctx, args.threadId, args.cacheScope);
    return await ctx.db
      .query("assistantTurnTimings")
      .withIndex("by_user_thread", (q) =>
        q.eq("userId", args.cacheScope).eq("threadId", args.threadId),
      )
      .collect();
  },
});

export const recordTurnStarted = internalMutation({
  args: {
    threadId: v.string(),
    promptMessageId: v.string(),
  },
  handler: async (ctx, args) => {
    const activity = await ctx.db
      .query("threadActivity")
      .withIndex("by_thread", (q) => q.eq("threadId", args.threadId))
      .first();
    if (!activity) return null;
    const existing = await ctx.db
      .query("assistantTurnTimings")
      .withIndex("by_prompt", (q) => q.eq("promptMessageId", args.promptMessageId))
      .first();
    if (existing?.status === "cancelled") return null;
    const startedAt = Date.now();
    if (existing) {
      await ctx.db.patch(existing._id, {
        userId: activity.userId,
        threadId: args.threadId,
        startedAt,
        finishedAt: undefined,
        durationMs: undefined,
        status: "running",
      });
    } else {
      await ctx.db.insert("assistantTurnTimings", {
        userId: activity.userId,
        threadId: args.threadId,
        promptMessageId: args.promptMessageId,
        startedAt,
        status: "running",
      });
    }
    return startedAt;
  },
});

export const recordTurnFinished = internalMutation({
  args: {
    promptMessageId: v.string(),
    finishedAt: v.number(),
    status: v.union(
      v.literal("completed"),
      v.literal("failed"),
      v.literal("cancelled"),
    ),
  },
  handler: async (ctx, args) => {
    const timing = await ctx.db
      .query("assistantTurnTimings")
      .withIndex("by_prompt", (q) => q.eq("promptMessageId", args.promptMessageId))
      .first();
    if (!timing) return;
    if (timing.status === "cancelled") return;
    await ctx.db.patch(timing._id, {
      finishedAt: args.finishedAt,
      durationMs: Math.max(0, args.finishedAt - timing.startedAt),
      status: args.status,
    });
  },
});

export const deleteThread = mutation({
  args: { threadId: v.string() },
  handler: async (ctx, args) => {
    const userId = await authorizeThreadAccess(ctx, args.threadId);
    await agent.deleteThreadAsync(ctx, { threadId: args.threadId });
    const [rows, attachmentRows, timingRows, browserFiles, searchRows] = await Promise.all([
      ctx.db
        .query("threadActivity")
        .withIndex("by_thread", (q) => q.eq("threadId", args.threadId))
        .collect(),
      ctx.db
        .query("messageAttachments")
        .withIndex("by_thread", (q) => q.eq("threadId", args.threadId))
        .collect(),
      ctx.db
        .query("assistantTurnTimings")
        .withIndex("by_thread", (q) => q.eq("threadId", args.threadId))
        .collect(),
      ctx.db
        .query("browserUseFiles")
        .withIndex("by_user_thread", (q) =>
          q.eq("userId", userId).eq("threadId", args.threadId),
        )
        .collect(),
      ctx.db
        .query("chatSearchMessages")
        .withIndex("by_thread", (q) => q.eq("threadId", args.threadId))
        .collect(),
    ]);
    await Promise.all(
      [...rows, ...attachmentRows, ...timingRows, ...browserFiles, ...searchRows].map((row) =>
        ctx.db.delete(row._id),
      ),
    );
  },
});

export const renameThread = mutation({
  args: { threadId: v.string(), title: v.string() },
  handler: async (ctx, args) => {
    await authorizeThreadAccess(ctx, args.threadId);
    const title = args.title.trim().slice(0, 120);
    if (!title) throw new Error("Name cannot be empty");
    await updateThreadMetadata(ctx, components.agent, {
      threadId: args.threadId,
      patch: { title },
    });
    const rows = await ctx.db
      .query("threadActivity")
      .withIndex("by_thread", (q) => q.eq("threadId", args.threadId))
      .collect();
    await Promise.all(
      rows.map((row) => ctx.db.patch(row._id, { title })),
    );
  },
});

// Called by the title generator in chatActions.ts after the first reply.
export const setThreadTitle = internalMutation({
  args: { threadId: v.string(), title: v.string() },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("threadActivity")
      .withIndex("by_thread", (q) => q.eq("threadId", args.threadId))
      .collect();
    await Promise.all(
      rows.map((row) => ctx.db.patch(row._id, { title: args.title })),
    );
  },
});

export const applyThreadTitle = internalMutation({
  args: {
    threadId: v.string(),
    title: v.string(),
    promptMessageId: v.optional(v.string()),
    expectedPrompt: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    if (args.promptMessageId && args.expectedPrompt !== undefined) {
      const messages = await listThreadAgentMessages(ctx, args.threadId);
      const prompt = messages.find(
        (message) =>
          args.promptMessageId !== undefined &&
          agentMessageMatchesId(message, args.promptMessageId) &&
          agentMessageRole(message) === "user",
      );
      if (!prompt || agentMessageText(prompt) !== args.expectedPrompt) {
        return false;
      }
    }

    const metadata = await getThreadMetadata(ctx, components.agent, {
      threadId: args.threadId,
    });
    if (metadata.title) return false;
    await updateThreadMetadata(ctx, components.agent, {
      threadId: args.threadId,
      patch: { title: args.title },
    });
    await ctx.runMutation(internal.chat.setThreadTitle, {
      threadId: args.threadId,
      title: args.title,
    });
    return true;
  },
});
