import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { mutation, query } from "./_generated/server";

const uploadArgs = {
  storageKey: v.string(),
  name: v.string(),
  mediaType: v.optional(v.string()),
  size: v.optional(v.number()),
};

export const registerUpload = mutation({
  args: uploadArgs,
  handler: async (ctx, args) => {
    const ownerId = await getAuthUserId(ctx);
    if (!ownerId) throw new Error("Not authenticated");
    const existing = await ctx.db
      .query("fileUploads")
      .withIndex("by_key", (q) => q.eq("storageKey", args.storageKey))
      .unique();
    if (existing) {
      if (existing.ownerId !== ownerId) throw new Error("Not authorized");
      return existing._id;
    }
    return await ctx.db.insert("fileUploads", {
      ...args,
      ownerId,
      createdAt: Date.now(),
    });
  },
});

export const getOwnedByKey = query({
  args: { storageKey: v.string() },
  handler: async (ctx, args) => {
    const ownerId = await getAuthUserId(ctx);
    if (!ownerId) return null;
    const upload = await ctx.db
      .query("fileUploads")
      .withIndex("by_owner_key", (q) =>
        q.eq("ownerId", ownerId).eq("storageKey", args.storageKey),
      )
      .unique();
    return upload?._id ?? null;
  },
});
