import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, internalQuery } from "./_generated/server";

export type FileOwner =
  | { kind: "document"; fileId: Id<"documents"> }
  | {
      kind: "browserFile";
      fileId: Id<"browserUseFiles">;
      sessionId: Id<"browserUseSessions">;
    }
  | { kind: "fileUpload"; fileId: Id<"fileUploads"> }
  | null;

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

export const patchFileAfterEdit = internalMutation({
  args: {
    owner: v.union(
      v.object({
        kind: v.literal("browserFile"),
        fileId: v.id("browserUseFiles"),
      }),
      v.object({ kind: v.literal("document"), fileId: v.id("documents") }),
      v.object({ kind: v.literal("fileUpload"), fileId: v.id("fileUploads") }),
    ),
    size: v.number(),
    mediaType: v.string(),
  },
  handler: async (ctx, args) => {
    if (args.owner.kind === "browserFile") {
      await ctx.db.patch(args.owner.fileId, {
        size: args.size,
        mediaType: args.mediaType,
        updatedAt: Date.now(),
      });
      return;
    }
    if (args.owner.kind === "document") {
      await ctx.db.patch(args.owner.fileId, { size: args.size });
      return;
    }
    await ctx.db.patch(args.owner.fileId, {
      size: args.size,
      mediaType: args.mediaType,
    });
  },
});
