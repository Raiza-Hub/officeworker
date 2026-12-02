import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import {
  isBlockedUploadCandidateStatus,
  isEditableFileName,
} from "../lib/file-edit";
import { upsertAgentFile } from "./agentFilesDb";
import { deriveKind, deriveSizeBucket } from "./fileKinds";

const runPatchValidator = v.object({
  providerSessionId: v.optional(v.string()),
  workspaceId: v.optional(v.string()),
  profileId: v.optional(v.string()),
  phase: v.optional(v.string()),
  status: v.optional(v.string()),
  eventCursor: v.optional(v.number()),
  lastSyncedAt: v.optional(v.number()),
  keepAliveUntil: v.optional(v.number()),
  resultSummary: v.optional(v.string()),
  error: v.optional(v.string()),
  syncDisabled: v.optional(v.boolean()),
  reservationId: v.optional(v.id("usageReservations")),
  providerCostUsd: v.optional(v.number()),
  billingSettled: v.optional(v.boolean()),
  outputIngestAttemptedAt: v.optional(v.number()),
  finishedAt: v.optional(v.number()),
});

async function isOwnedFileKey(
  ctx: MutationCtx,
  key: string,
  userId: Id<"users">,
): Promise<boolean> {
  if (key.includes("..")) return false;

  if (key.startsWith("documents/")) {
    const rows = await ctx.db
      .query("documents")
      .withIndex("by_owner", (q) => q.eq("ownerId", userId))
      .filter((q) => q.eq(q.field("storageKey"), key))
      .take(1);
    return rows.length > 0;
  }

  if (key.startsWith("browser/")) {
    const file = await ctx.db
      .query("browserUseFiles")
      .withIndex("by_key", (q) => q.eq("key", key))
      .unique();
    return file?.userId === userId;
  }

  const upload = await ctx.db
    .query("fileUploads")
    .withIndex("by_owner_key", (q) =>
      q.eq("ownerId", userId).eq("storageKey", key),
    )
    .unique();
  return upload !== null;
}

async function resolvePromptMessageId(
  ctx: MutationCtx,
  args: {
    userId: Id<"users">;
    threadId?: string;
    runId?: Id<"browserUseRuns">;
  },
): Promise<string | undefined> {
  if (args.runId) {
    const run = await ctx.db.get(args.runId);
    if (run?.promptMessageId) return run.promptMessageId;
  }

  const threadId = args.threadId;
  if (!threadId) return undefined;
  const timing = await ctx.db
    .query("assistantTurnTimings")
    .withIndex("by_user_thread", (q) =>
      q.eq("userId", args.userId).eq("threadId", threadId),
    )
    .filter((q) => q.eq(q.field("status"), "running"))
    .order("desc")
    .first();
  return timing?.promptMessageId;
}

export const createSession = internalMutation({
  args: {
    userId: v.id("users"),
    threadId: v.optional(v.string()),
    adapterId: v.optional(v.string()),
    portalUrl: v.optional(v.string()),
    goal: v.string(),
    providerSessionId: v.optional(v.string()),
    workspaceId: v.optional(v.string()),
    profileId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const at = Date.now();
    return await ctx.db.insert("browserUseSessions", {
      userId: args.userId,
      threadId: args.threadId,
      adapterId: args.adapterId,
      portalUrl: args.portalUrl,
      goal: args.goal,
      status: "running",
      providerSessionId: args.providerSessionId,
      workspaceId: args.workspaceId,
      profileId: args.profileId,
      createdAt: at,
      updatedAt: at,
    });
  },
});

export const getSessionInternal = internalQuery({
  args: { sessionId: v.id("browserUseSessions") },
  handler: async (ctx, args) => await ctx.db.get(args.sessionId),
});

export const getSessionForUser = internalQuery({
  args: { sessionId: v.id("browserUseSessions"), userId: v.id("users") },
  handler: async (ctx, args) => {
    const session = await ctx.db.get(args.sessionId);
    return session && session.userId === args.userId ? session : null;
  },
});

export const getLatestSessionForThread = internalQuery({
  args: { userId: v.id("users"), threadId: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("browserUseSessions")
      .withIndex("by_user_thread", (q) =>
        q.eq("userId", args.userId).eq("threadId", args.threadId),
      )
      .order("desc")
      .first();
  },
});

export const updateSession = internalMutation({
  args: {
    sessionId: v.id("browserUseSessions"),
    status: v.optional(
      v.union(
        v.literal("running"),
        v.literal("completed"),
        v.literal("failed"),
        v.literal("cancelled"),
      ),
    ),
    providerSessionId: v.optional(v.string()),
    workspaceId: v.optional(v.string()),
    profileId: v.optional(v.string()),
    lastRunId: v.optional(v.id("browserUseRuns")),
    error: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { sessionId, ...patch } = args;
    await ctx.db.patch(sessionId, { ...patch, updatedAt: Date.now() });
  },
});

export const createRun = internalMutation({
  args: {
    userId: v.id("users"),
    threadId: v.optional(v.string()),
    sessionId: v.id("browserUseSessions"),
    providerRunId: v.string(),
    providerSessionId: v.optional(v.string()),
    workspaceId: v.optional(v.string()),
    profileId: v.optional(v.string()),
    intent: v.string(),
    phase: v.string(),
    status: v.string(),
    keepAliveUntil: v.optional(v.number()),
    reservationId: v.optional(v.id("usageReservations")),
    uploadFileId: v.optional(v.id("browserUseFiles")),
    promptMessageId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const at = Date.now();
    const promptMessageId =
      args.promptMessageId ??
      (await resolvePromptMessageId(ctx, {
        userId: args.userId,
        threadId: args.threadId,
      }));
    const runId = await ctx.db.insert("browserUseRuns", {
      userId: args.userId,
      threadId: args.threadId,
      sessionId: args.sessionId,
      providerRunId: args.providerRunId,
      providerSessionId: args.providerSessionId,
      workspaceId: args.workspaceId,
      profileId: args.profileId,
      intent: args.intent,
      phase: args.phase,
      status: args.status,
      keepAliveUntil: args.keepAliveUntil,
      reservationId: args.reservationId,
      uploadFileId: args.uploadFileId,
      ...(promptMessageId ? { promptMessageId } : {}),
      startedAt: at,
      createdAt: at,
      updatedAt: at,
    });
    await ctx.db.patch(args.sessionId, {
      status: "running",
      providerSessionId: args.providerSessionId,
      workspaceId: args.workspaceId,
      profileId: args.profileId,
      lastRunId: runId,
      error: undefined,
      updatedAt: at,
    });
    return runId;
  },
});

export const getRunInternal = internalQuery({
  args: { runId: v.id("browserUseRuns") },
  handler: async (ctx, args) => await ctx.db.get(args.runId),
});

export const getRunByProviderId = internalQuery({
  args: { providerRunId: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("browserUseRuns")
      .withIndex("by_provider_run", (q) =>
        q.eq("providerRunId", args.providerRunId),
      )
      .unique();
  },
});

export const getActiveRunForThread = internalQuery({
  args: { userId: v.id("users"), threadId: v.string() },
  handler: async (ctx, args) => {
    const runs = await ctx.db
      .query("browserUseRuns")
      .withIndex("by_user_thread", (q) =>
        q.eq("userId", args.userId).eq("threadId", args.threadId),
      )
      .order("desc")
      .take(20);
    return (
      runs.find(
        (run) =>
          !run.syncDisabled &&
          !["completed", "failed", "cancelled", "canceled", "stopped"].includes(
            run.status.toLowerCase(),
          ),
      ) ?? null
    );
  },
});

const TERMINAL_RUN_STATUSES = new Set([
  "completed",
  "failed",
  "cancelled",
  "canceled",
  "stopped",
]);

const RUN_START_CLAIM_TTL_MS = 15 * 60 * 1000;

async function findActiveRunForSession(
  ctx: QueryCtx | MutationCtx,
  sessionId: Id<"browserUseSessions">,
) {
  const runs = await ctx.db
    .query("browserUseRuns")
    .withIndex("by_session", (q) => q.eq("sessionId", sessionId))
    .order("desc")
    .take(20);
  return (
    runs.find(
      (run) =>
        !run.syncDisabled && !TERMINAL_RUN_STATUSES.has(run.status.toLowerCase()),
    ) ?? null
  );
}

export const getActiveRunForSession = internalQuery({
  args: { sessionId: v.id("browserUseSessions") },
  handler: async (ctx, args) => await findActiveRunForSession(ctx, args.sessionId),
});

export const claimRunStart = internalMutation({
  args: {
    sessionId: v.id("browserUseSessions"),
    token: v.string(),
    ttlMs: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const session = await ctx.db.get(args.sessionId);
    if (!session) return { ok: false as const, reason: "session_not_found" as const };
    if (await findActiveRunForSession(ctx, args.sessionId)) {
      return { ok: false as const, reason: "active_run" as const };
    }

    const at = Date.now();
    const existing = session.runStartClaim;
    if (existing && existing.expiresAt > at) {
      return { ok: false as const, reason: "starting" as const };
    }

    const ttlMs = args.ttlMs ?? RUN_START_CLAIM_TTL_MS;
    await ctx.db.patch(args.sessionId, {
      runStartClaim: {
        token: args.token,
        claimedAt: at,
        expiresAt: at + (ttlMs > 0 ? ttlMs : RUN_START_CLAIM_TTL_MS),
      },
      updatedAt: at,
    });
    return { ok: true as const, token: args.token };
  },
});

export const releaseRunStartClaim = internalMutation({
  args: { sessionId: v.id("browserUseSessions"), token: v.string() },
  handler: async (ctx, args) => {
    const session = await ctx.db.get(args.sessionId);
    const claim = session?.runStartClaim;
    if (!claim || claim.token !== args.token) return;
    await ctx.db.patch(args.sessionId, {
      runStartClaim: undefined,
      updatedAt: Date.now(),
    });
  },
});

export const updateRun = internalMutation({
  args: { runId: v.id("browserUseRuns"), patch: runPatchValidator },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.runId, { ...args.patch, updatedAt: Date.now() });
  },
});

export const finishRun = internalMutation({
  args: {
    runId: v.id("browserUseRuns"),
    status: v.string(),
    phase: v.string(),
    sessionStatus: v.optional(
      v.union(
        v.literal("running"),
        v.literal("completed"),
        v.literal("failed"),
        v.literal("cancelled"),
      ),
    ),
    resultSummary: v.optional(v.string()),
    error: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run) return;
    const at = Date.now();
    await ctx.db.patch(args.runId, {
      status: args.status,
      phase: args.phase,
      resultSummary: args.resultSummary,
      error: args.error,
      finishedAt: at,
      updatedAt: at,
    });
    await ctx.db.patch(run.sessionId, {
      status: args.sessionStatus ?? "completed",
      error: args.error,
      updatedAt: at,
    });
  },
});

export const appendEvent = internalMutation({
  args: {
    userId: v.id("users"),
    threadId: v.optional(v.string()),
    sessionId: v.id("browserUseSessions"),
    runId: v.optional(v.id("browserUseRuns")),
    cursor: v.optional(v.number()),
    type: v.string(),
    label: v.string(),
    detail: v.optional(v.any()),
  },
  handler: async (ctx, args) => {
    await ctx.db.insert("browserUseEvents", {
      ...args,
      createdAt: Date.now(),
    });
  },
});

export const appendEvents = internalMutation({
  args: {
    userId: v.id("users"),
    threadId: v.optional(v.string()),
    sessionId: v.id("browserUseSessions"),
    runId: v.optional(v.id("browserUseRuns")),
    events: v.array(
      v.object({
        cursor: v.optional(v.number()),
        type: v.string(),
        label: v.string(),
        detail: v.optional(v.any()),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const { events, ...common } = args;
    const createdAt = Date.now();
    for (const event of events) {
      await ctx.db.insert("browserUseEvents", {
        ...common,
        ...event,
        createdAt,
      });
    }
  },
});

export const appendFiles = internalMutation({
  args: {
    userId: v.id("users"),
    threadId: v.optional(v.string()),
    sessionId: v.id("browserUseSessions"),
    runId: v.optional(v.id("browserUseRuns")),
    promptMessageId: v.optional(v.string()),
    kind: v.union(
      v.literal("input"),
      v.literal("output"),
      v.literal("upload_candidate"),
    ),
    status: v.union(
      v.literal("available"),
      v.literal("preparing"),
      v.literal("uploading"),
      v.literal("cancelled"),
      v.literal("completed"),
    ),
    files: v.array(
      v.object({
        key: v.string(),
        name: v.string(),
        size: v.optional(v.number()),
        sourcePath: v.optional(v.string()),
        mediaType: v.optional(v.string()),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const at = Date.now();
    const promptMessageId =
      args.promptMessageId ??
      (await resolvePromptMessageId(ctx, {
        userId: args.userId,
        threadId: args.threadId,
        runId: args.runId,
      }));
    if (args.kind === "input") {
      for (const file of args.files) {
        if (!(await isOwnedFileKey(ctx, file.key, args.userId))) {
          throw new Error("Access denied: attachment key is not in your workspace.");
        }
      }
    }

    for (const file of args.files) {
      const existing = await ctx.db
        .query("browserUseFiles")
        .withIndex("by_key", (q) => q.eq("key", file.key))
        .unique();
      let fileId: Id<"browserUseFiles">;
      if (existing) {
        if (existing.userId !== args.userId) {
          throw new Error("Access denied: file key belongs to another user.");
        }
        await ctx.db.patch(existing._id, {
          name: file.name,
          size: file.size,
          sourcePath: file.sourcePath,
          mediaType: file.mediaType,
          kind: args.kind,
          status: args.status,
          ...(promptMessageId ? { promptMessageId } : {}),
          updatedAt: at,
        });
        fileId = existing._id;
      } else {
        fileId = await ctx.db.insert("browserUseFiles", {
          userId: args.userId,
          threadId: args.threadId,
          sessionId: args.sessionId,
          runId: args.runId,
          key: file.key,
          name: file.name,
          size: file.size,
          sourcePath: file.sourcePath,
          mediaType: file.mediaType,
          kind: args.kind,
          status: args.status,
          ...(promptMessageId ? { promptMessageId } : {}),
          createdAt: at,
          updatedAt: at,
        });
      }
      // Output artifacts appear on the Documents page via the agentFiles
      // materialized list. Same transaction as the browserUseFiles row.
      if (args.kind === "output") {
        await upsertAgentFile(ctx, {
          userId: args.userId,
          activity: "browser_output",
          sourceKind: "browserFile",
          key: file.key,
          name: file.name,
          mediaType: file.mediaType,
          size: file.size,
          browserFileId: fileId,
          sessionId: args.sessionId,
          threadId: args.threadId,
          lastActivityAt: at,
        });
      }
    }
  },
});

export const updateRunFilesStatus = internalMutation({
  args: {
    fileId: v.id("browserUseFiles"),
    status: v.union(
      v.literal("available"),
      v.literal("preparing"),
      v.literal("uploading"),
      v.literal("cancelled"),
      v.literal("completed"),
    ),
  },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.fileId, { status: args.status, updatedAt: Date.now() });
  },
});

export const prepareUploadCandidate = internalMutation({
  args: {
    userId: v.id("users"),
    threadId: v.optional(v.string()),
    sessionId: v.optional(v.id("browserUseSessions")),
    key: v.string(),
    name: v.string(),
    size: v.optional(v.number()),
    mediaType: v.optional(v.string()),
    promptMessageId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const at = Date.now();
    let session: Doc<"browserUseSessions"> | null = null;
    if (args.sessionId) {
      const requested = await ctx.db.get(args.sessionId);
      if (requested && requested.userId === args.userId) session = requested;
    }
    if (!session && args.threadId) {
      session = await ctx.db
        .query("browserUseSessions")
        .withIndex("by_user_thread", (q) =>
          q.eq("userId", args.userId).eq("threadId", args.threadId),
        )
        .order("desc")
        .first();
    }
    if (!session) {
      const sessionId = await ctx.db.insert("browserUseSessions", {
        userId: args.userId,
        threadId: args.threadId,
        goal: `Upload ${args.name}`,
        status: "running",
        createdAt: at,
        updatedAt: at,
      });
      session = await ctx.db.get(sessionId);
    }
    if (!session) throw new Error("Failed to create browser session");
    const promptMessageId =
      args.promptMessageId ??
      (await resolvePromptMessageId(ctx, {
        userId: args.userId,
        threadId: args.threadId ?? session.threadId,
      }));

    const existingCandidates = await ctx.db
      .query("browserUseFiles")
      .withIndex("by_session", (q) => q.eq("sessionId", session!._id))
      .collect();
    for (const candidate of existingCandidates) {
      if (candidate.kind === "upload_candidate" && candidate.status !== "cancelled") {
        await ctx.db.patch(candidate._id, { status: "cancelled", updatedAt: at });
      }
    }

    const existing = await ctx.db
      .query("browserUseFiles")
      .withIndex("by_key", (q) => q.eq("key", args.key))
      .unique();
    if (existing) {
      await ctx.db.patch(existing._id, {
        sessionId: session._id,
        threadId: args.threadId,
        kind: "upload_candidate",
        status: "available",
        name: args.name,
        size: args.size,
        mediaType: args.mediaType,
        ...(promptMessageId ? { promptMessageId } : {}),
        updatedAt: at,
      });
      return { sessionId: session._id, fileId: existing._id };
    }

    const fileId = await ctx.db.insert("browserUseFiles", {
      userId: args.userId,
      threadId: args.threadId,
      sessionId: session._id,
      key: args.key,
      name: args.name,
      size: args.size,
      mediaType: args.mediaType,
      kind: "upload_candidate",
      status: "available",
      ...(promptMessageId ? { promptMessageId } : {}),
      createdAt: at,
      updatedAt: at,
    });
    return { sessionId: session._id, fileId };
  },
});

export const deleteFilesForPromptIds = internalMutation({
  args: {
    userId: v.id("users"),
    threadId: v.string(),
    promptMessageIds: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    const ids = new Set(args.promptMessageIds);
    if (ids.size === 0) return;

    const rows = await ctx.db
      .query("browserUseFiles")
      .withIndex("by_user_thread", (q) =>
        q.eq("userId", args.userId).eq("threadId", args.threadId),
      )
      .collect();
    await Promise.all(
      rows
        .filter(
          (row) =>
            row.promptMessageId !== undefined && ids.has(row.promptMessageId),
        )
        .map((row) => ctx.db.delete(row._id)),
    );
  },
});

export const getFileInternal = internalQuery({
  args: { fileId: v.id("browserUseFiles") },
  handler: async (ctx, args) => await ctx.db.get(args.fileId),
});

export const listSessionFiles = internalQuery({
  args: { sessionId: v.id("browserUseSessions") },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("browserUseFiles")
      .withIndex("by_session", (q) => q.eq("sessionId", args.sessionId))
      .order("asc")
      .collect();
  },
});

export const cancelUploadCandidate = mutation({
  args: { fileId: v.id("browserUseFiles") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return false;
    const file = await ctx.db.get(args.fileId);
    if (!file || file.userId !== userId) return false;
    if (file.kind !== "upload_candidate") return false;
    await ctx.db.patch(args.fileId, { status: "cancelled", updatedAt: Date.now() });
    return true;
  },
});

export const getFileForEdit = query({
  args: { fileId: v.id("browserUseFiles") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const file = await ctx.db.get(args.fileId);
    if (!file || file.userId !== userId) return null;
    return {
      fileId: file._id,
      key: file.key,
      name: file.name,
      mediaType: file.mediaType ?? null,
      size: file.size ?? null,
      kind: file.kind,
      status: file.status,
    };
  },
});

export const resolveEditableFileByKey = query({
  args: { key: v.string() },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const browserFile = await ctx.db
      .query("browserUseFiles")
      .withIndex("by_key", (q) => q.eq("key", args.key))
      .unique();
    if (browserFile && browserFile.userId === userId) {
      if (
        browserFile.kind === "upload_candidate" &&
        isBlockedUploadCandidateStatus(browserFile.status)
      ) {
        return null;
      }
      if (!isEditableFileName(browserFile.name, browserFile.mediaType ?? "")) {
        return null;
      }
      return {
        fileId: browserFile._id,
        key: browserFile.key,
        name: browserFile.name,
        mediaType: browserFile.mediaType ?? null,
        size: browserFile.size ?? null,
        kind: browserFile.kind,
        status: browserFile.status,
      };
    }

    const document = await ctx.db
      .query("documents")
      .withIndex("by_storage_key", (q) => q.eq("storageKey", args.key))
      .unique();
    if (
      document &&
      document.ownerId === userId &&
      document.status === "Success" &&
      isEditableFileName(document.name, document.type)
    ) {
      return {
        fileId: document._id,
        key: document.storageKey,
        name: document.name,
        mediaType: document.type,
        size: document.size,
        kind: "input",
        status: document.status,
      };
    }

    const upload = await ctx.db
      .query("fileUploads")
      .withIndex("by_key", (q) => q.eq("storageKey", args.key))
      .unique();
    if (
      upload &&
      upload.ownerId === userId &&
      isEditableFileName(upload.name, upload.mediaType ?? "")
    ) {
      return {
        fileId: upload._id,
        key: upload.storageKey,
        name: upload.name,
        mediaType: upload.mediaType ?? null,
        size: upload.size ?? null,
        kind: "input",
        status: "available",
      };
    }

    return null;
  },
});

export const markEditableFileEditedByKey = mutation({
  args: {
    storageKey: v.string(),
    size: v.number(),
    mediaType: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return false;
    let patched = false;

    const browserFile = await ctx.db
      .query("browserUseFiles")
      .withIndex("by_key", (q) => q.eq("key", args.storageKey))
      .unique();
    if (
      browserFile &&
      browserFile.userId === userId &&
      !(
        browserFile.kind === "upload_candidate" &&
        isBlockedUploadCandidateStatus(browserFile.status)
      ) &&
      isEditableFileName(browserFile.name, browserFile.mediaType ?? "")
    ) {
      await ctx.db.patch(browserFile._id, {
        size: args.size,
        mediaType: args.mediaType,
        updatedAt: Date.now(),
      });
      patched = true;
    }

    const document = await ctx.db
      .query("documents")
      .withIndex("by_storage_key", (q) => q.eq("storageKey", args.storageKey))
      .unique();
    if (
      document &&
      document.ownerId === userId &&
      document.status === "Success" &&
      isEditableFileName(document.name, document.type)
    ) {
      await ctx.db.patch(document._id, {
        size: args.size,
        type: args.mediaType,
      });
      patched = true;
    }

    const upload = await ctx.db
      .query("fileUploads")
      .withIndex("by_key", (q) => q.eq("storageKey", args.storageKey))
      .unique();
    if (
      upload &&
      upload.ownerId === userId &&
      isEditableFileName(upload.name, upload.mediaType ?? "")
    ) {
      await ctx.db.patch(upload._id, {
        size: args.size,
        mediaType: args.mediaType,
      });
      patched = true;
    }

    // Keep the agentFiles listing row (if any) accurate for manual in-place
    // edits, since it stores a size/mediaType snapshot.
    const agentFile = await ctx.db
      .query("agentFiles")
      .withIndex("by_user_key", (q) =>
        q.eq("userId", userId).eq("key", args.storageKey),
      )
      .unique();
    if (agentFile) {
      await ctx.db.patch(agentFile._id, {
        size: args.size,
        mediaType: args.mediaType,
        kind: deriveKind(args.mediaType, agentFile.name),
        sizeBucket: deriveSizeBucket(args.size),
      });
    }

    return patched;
  },
});

export const markFileEdited = mutation({
  args: {
    fileId: v.id("browserUseFiles"),
    name: v.string(),
    size: v.number(),
    mediaType: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return false;
    const file = await ctx.db.get(args.fileId);
    if (!file || file.userId !== userId) return false;
    if (
      file.kind === "upload_candidate" &&
      isBlockedUploadCandidateStatus(file.status)
    ) {
      return false;
    }
    if (!isEditableFileName(file.name, file.mediaType ?? "")) return false;
    await ctx.db.patch(args.fileId, {
      name: args.name,
      size: args.size,
      mediaType: args.mediaType,
      updatedAt: Date.now(),
    });
    return true;
  },
});

export const listThreadFiles = query({
  args: { threadId: v.string() },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    const files = await ctx.db
      .query("browserUseFiles")
      .withIndex("by_user_thread", (q) =>
        q.eq("userId", userId).eq("threadId", args.threadId),
      )
      .order("desc")
      .collect();
    return files.map((file) => ({
      id: file._id,
      sessionId: file.sessionId,
      runId: file.runId ?? null,
      key: file.key,
      name: file.name,
      size: file.size ?? null,
      sourcePath: file.sourcePath ?? null,
      kind: file.kind,
      status: file.status,
      mediaType: file.mediaType ?? null,
      createdAt: file.createdAt,
    }));
  },
});

export const getOwnedFileByKey = query({
  args: { key: v.string() },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const file = await ctx.db
      .query("browserUseFiles")
      .withIndex("by_key", (q) => q.eq("key", args.key))
      .unique();
    if (!file || file.userId !== userId) return null;
    return { key: file.key, name: file.name };
  },
});
