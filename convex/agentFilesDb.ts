import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, mutation, query, type MutationCtx } from "./_generated/server";
import { deriveKind, deriveSizeBucket } from "./fileKinds";

export type FileOwner =
  | { kind: "document"; fileId: Id<"documents"> }
  | {
      kind: "browserFile";
      fileId: Id<"browserUseFiles">;
      sessionId?: Id<"browserUseSessions">;
    }
  | { kind: "fileUpload"; fileId: Id<"fileUploads"> }
  | null;

export type AgentFileSource =
  | { kind: "document"; documentId?: Id<"documents"> }
  | {
      kind: "browserFile";
      browserFileId?: Id<"browserUseFiles">;
      sessionId?: Id<"browserUseSessions">;
    }
  | { kind: "fileUpload" };

type MutationLike = MutationCtx;

async function findAgentFileByKey(
  ctx: MutationLike,
  userId: Id<"users">,
  key: string,
): Promise<Doc<"agentFiles"> | null> {
  const existing = await ctx.db
    .query("agentFiles")
    .withIndex("by_user_key", (q) => q.eq("userId", userId).eq("key", key))
    .unique();
  return existing ?? null;
}

/**
 * Upserts one agentFiles row keyed by (userId, key). Shared by:
 *  - appendFiles (browserUseRuns.ts) for browser run output artifacts
 *  - registerAgentEditedCopy for agent-created edited copies
 * Callers must invoke it inside their own transaction so the agentFiles row
 * commits atomically with the source row.
 */
export async function upsertAgentFile(
  ctx: MutationLike,
  args: {
    userId: Id<"users">;
    activity: "agent_edit" | "browser_output";
    sourceKind: "document" | "browserFile" | "fileUpload";
    key: string;
    name: string;
    mediaType?: string;
    size?: number;
    documentId?: Id<"documents">;
    browserFileId?: Id<"browserUseFiles">;
    originKey?: string;
    threadId?: string;
    sessionId?: Id<"browserUseSessions">;
    lastActivityAt?: number;
  },
): Promise<void> {
  const kind = deriveKind(args.mediaType ?? "", args.name);
  const sizeBucket = args.size === undefined ? undefined : deriveSizeBucket(args.size);
  const row = {
    activity: args.activity,
    sourceKind: args.sourceKind,
    name: args.name,
    mediaType: args.mediaType,
    size: args.size,
    kind,
    sizeBucket,
    documentId: args.documentId,
    browserFileId: args.browserFileId,
    originKey: args.originKey,
    threadId: args.threadId,
    sessionId: args.sessionId,
    lastActivityAt: args.lastActivityAt ?? Date.now(),
  };
  const existing = await findAgentFileByKey(ctx, args.userId, args.key);
  if (existing) {
    await ctx.db.patch(existing._id, row);
    return;
  }
  await ctx.db.insert("agentFiles", {
    userId: args.userId,
    key: args.key,
    ...row,
  });
}

export async function removeAgentFileByKey(
  ctx: MutationLike,
  userId: Id<"users">,
  key: string,
): Promise<void> {
  const existing = await findAgentFileByKey(ctx, userId, key);
  if (existing) await ctx.db.delete(existing._id);
}

export const resolveFileOwnership = internalQuery({
  args: { key: v.string(), userId: v.id("users") },
  handler: async (ctx, args): Promise<FileOwner> => {
    if (args.key.includes("..")) return null;
    if (args.key.startsWith("documents/")) {
      const document = await ctx.db
        .query("documents")
        .withIndex("by_storage_key", (q) => q.eq("storageKey", args.key))
        .unique();
      return document?.ownerId === args.userId
        ? { kind: "document", fileId: document._id }
        : null;
    }
    if (args.key.startsWith("browser/")) {
      const file = await ctx.db
        .query("browserUseFiles")
        .withIndex("by_key", (q) => q.eq("key", args.key))
        .unique();
      if (!file || file.userId !== args.userId) return null;
      return {
        kind: "browserFile",
        fileId: file._id,
        sessionId: file.sessionId,
      };
    }
    const upload = await ctx.db
      .query("fileUploads")
      .withIndex("by_owner_key", (q) =>
        q.eq("ownerId", args.userId).eq("storageKey", args.key),
      )
      .unique();
    return upload ? { kind: "fileUpload", fileId: upload._id } : null;
  },
});

export const getBrowserSessionForUser = internalQuery({
  args: { sessionId: v.string(), userId: v.id("users") },
  handler: async (ctx, args): Promise<Doc<"browserUseSessions"> | null> =>
    await ctx.runQuery(internal.browserUseRuns.getSessionForUser, {
      sessionId: args.sessionId as Id<"browserUseSessions">,
      userId: args.userId,
    }),
});

/**
 * Registers an agent-created edited copy as a first-class user document and
 * records it in agentFiles. One transaction keeps both rows consistent.
 */
export const registerAgentEditedCopy = internalMutation({
  args: {
    userId: v.id("users"),
    key: v.string(),
    name: v.string(),
    mediaType: v.string(),
    size: v.number(),
    sourceKind: v.union(
      v.literal("document"),
      v.literal("browserFile"),
      v.literal("fileUpload"),
    ),
    originKey: v.string(),
    threadId: v.optional(v.string()),
    sessionId: v.optional(v.id("browserUseSessions")),
  },
  handler: async (ctx, args) => {
    const at = Date.now();
    const documentId: Id<"documents"> = await ctx.db.insert("documents", {
      name: args.name,
      type: args.mediaType,
      size: args.size,
      storageKey: args.key,
      status: "Success",
      ownerId: args.userId,
      kind: deriveKind(args.mediaType, args.name),
      sizeBucket: deriveSizeBucket(args.size),
    });
    await upsertAgentFile(ctx, {
      userId: args.userId,
      activity: "agent_edit",
      sourceKind: args.sourceKind,
      key: args.key,
      name: args.name,
      mediaType: args.mediaType,
      size: args.size,
      documentId,
      originKey: args.originKey,
      threadId: args.threadId,
      sessionId: args.sessionId,
      lastActivityAt: at,
    });
    // Register the edited copy as a thread file so it shows up in the thread
    // Files card (ChatThreadFiles reads exclusively from browserUseFiles).
    if (args.threadId) {
      const existingFile = await ctx.db
        .query("browserUseFiles")
        .withIndex("by_key", (q) => q.eq("key", args.key))
        .unique();
      if (existingFile && existingFile.userId === args.userId) {
        await ctx.db.patch(existingFile._id, {
          threadId: args.threadId,
          ...(args.sessionId ? { sessionId: args.sessionId } : {}),
          name: args.name,
          size: args.size,
          mediaType: args.mediaType,
          kind: "output",
          status: "available",
          updatedAt: at,
        });
      } else if (!existingFile) {
        await ctx.db.insert("browserUseFiles", {
          userId: args.userId,
          threadId: args.threadId,
          ...(args.sessionId ? { sessionId: args.sessionId } : {}),
          key: args.key,
          name: args.name,
          size: args.size,
          mediaType: args.mediaType,
          kind: "output",
          status: "available",
          createdAt: at,
          updatedAt: at,
        });
      }
      // If the key belongs to another user, skip: never overwrite or
      // duplicate another user's file row.
    }
    return documentId;
  },
});

export const removeByKey = internalMutation({
  args: { userId: v.id("users"), key: v.string() },
  handler: async (ctx, args) => {
    await removeAgentFileByKey(ctx, args.userId, args.key);
  },
});

export const deleteByKey = mutation({
  args: { key: v.string() },
  handler: async (ctx, { key }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new Error("Not authenticated");
    const existing = await findAgentFileByKey(ctx, userId, key);
    if (!existing) return;
    await ctx.db.delete(existing._id);
    // Cascade the tracked source rows for this key. The storage object is
    // deleted by the API route before this mutation runs.
    const document = await ctx.db
      .query("documents")
      .withIndex("by_storage_key", (q) => q.eq("storageKey", key))
      .unique();
    if (document && document.ownerId === userId) {
      await ctx.db.delete(document._id);
    }
    const browserFile = await ctx.db
      .query("browserUseFiles")
      .withIndex("by_key", (q) => q.eq("key", key))
      .unique();
    if (browserFile && browserFile.userId === userId) {
      await ctx.db.delete(browserFile._id);
    }
    const upload = await ctx.db
      .query("fileUploads")
      .withIndex("by_owner_key", (q) =>
        q.eq("ownerId", userId).eq("storageKey", key),
      )
      .unique();
    if (upload) {
      await ctx.db.delete(upload._id);
    }
  },
});

type IndexRangeBuilder = {
  eq: (field: "userId", value: string) => IndexRangeBuilder;
  gte: (field: "lastActivityAt", value: number) => IndexRangeBuilder;
};

type SearchFilterBuilder = {
  search: (field: "name", term: string) => SearchFilterBuilder;
  eq: (
    field: "userId" | "sourceKind" | "kind" | "sizeBucket",
    value: string,
  ) => SearchFilterBuilder;
};

export const searchList = query({
  args: {
    searchTerm: v.string(),
    paginationOpts: paginationOptsValidator,
    kind: v.optional(v.string()),
    excludeKind: v.optional(v.string()),
    sizeBucket: v.optional(v.string()),
    sourceKind: v.optional(v.string()),
    activityAfter: v.optional(v.number()),
  },
  handler: async (ctx, { searchTerm, paginationOpts, kind, excludeKind, sizeBucket, sourceKind, activityAfter }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new Error("Not authenticated");
    const term = searchTerm.trim();

    if (term.length === 0) {
      const base = ctx.db.query("agentFiles").withIndex("by_user_activity", (q) => {
        let r = (q as unknown as IndexRangeBuilder).eq("userId", userId);
        if (activityAfter !== undefined) r = r.gte("lastActivityAt", activityAfter);
        return r as unknown as ReturnType<typeof q.eq>;
      });
      const filtered = base.filter((q) => {
        const conds = [] as ReturnType<typeof q.eq>[];
        if (kind !== undefined) conds.push(q.eq(q.field("kind"), kind));
        if (excludeKind !== undefined) conds.push(q.neq(q.field("kind"), excludeKind));
        if (sizeBucket !== undefined) conds.push(q.eq(q.field("sizeBucket"), sizeBucket));
        if (sourceKind !== undefined) conds.push(q.eq(q.field("sourceKind"), sourceKind));
        if (conds.length === 0) return true;
        if (conds.length === 1) return conds[0]!;
        return q.and(...conds);
      });
      return await filtered.order("desc").paginate(paginationOpts);
    }

    let q = ctx.db
      .query("agentFiles")
      .withSearchIndex("search_name", (s) => {
        let b = (s as unknown as SearchFilterBuilder).search("name", term).eq("userId", userId);
        if (kind !== undefined) b = b.eq("kind", kind);
        if (sizeBucket !== undefined) b = b.eq("sizeBucket", sizeBucket);
        if (sourceKind !== undefined) b = b.eq("sourceKind", sourceKind);
        return b as unknown as ReturnType<typeof s.search>;
      });
    if (excludeKind !== undefined) {
      q = q.filter((f) => f.neq(f.field("kind"), excludeKind));
    }
    if (activityAfter !== undefined) {
      q = q.filter((f) => f.gte(f.field("lastActivityAt"), activityAfter));
    }
    return await q.paginate(paginationOpts);
  },
});

export const getForCurrentUser = query({
  args: { key: v.string() },
  handler: async (ctx, { key }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new Error("Not authenticated");
    return await ctx.db
      .query("agentFiles")
      .withIndex("by_user_key", (q) => q.eq("userId", userId).eq("key", key))
      .unique();
  },
});
