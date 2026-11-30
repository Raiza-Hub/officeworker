import { internalMutation } from "./_generated/server";
import { v } from "convex/values";

export const resetBrowserUseData = internalMutation({
  args: {
    confirm: v.literal("RESET_BROWSER_USE_DATA"),
  },
  handler: async (ctx) => {
    let files = 0;
    for await (const row of ctx.db.query("browserUseFiles")) {
      await ctx.db.delete(row._id);
      files += 1;
    }
    let events = 0;
    for await (const row of ctx.db.query("browserUseEvents")) {
      await ctx.db.delete(row._id);
      events += 1;
    }
    let runs = 0;
    for await (const row of ctx.db.query("browserUseRuns")) {
      await ctx.db.delete(row._id);
      runs += 1;
    }
    let sessions = 0;
    for await (const row of ctx.db.query("browserUseSessions")) {
      await ctx.db.delete(row._id);
      sessions += 1;
    }
    return { files, events, runs, sessions };
  },
});
