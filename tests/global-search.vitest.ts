import { createThread, saveMessage } from "@convex-dev/agent";
import componentTest from "@convex-dev/agent/test";
import { convexTest, type TestConvex } from "convex-test";
import { describe, expect, test } from "vitest";
import { api, components, internal } from "../convex/_generated/api";
import { agent } from "../convex/agent";
import type { Id } from "../convex/_generated/dataModel";
import schema from "../convex/schema";

const modules = import.meta.glob("../convex/**/*.ts");
type Test = TestConvex<typeof schema>;

async function seedUser(t: Test, email: string): Promise<Id<"users">> {
  return await t.run(async (ctx) =>
    await ctx.db.insert("users", {
      name: email.split("@")[0],
      email,
      emailVerificationTime: Date.now(),
    }),
  );
}

async function seedThread(
  t: Test,
  userId: Id<"users">,
  title: string,
  lastActivityAt: number = Date.now(),
) {
  const threadId = await t.mutation(async (ctx) =>
    await createThread(ctx, components.agent, { userId }),
  );
  await t.run(async (ctx) => {
    await ctx.db.insert("threadActivity", {
      userId,
      threadId,
      title,
      status: "active",
      lastActivityAt,
    });
  });
  return threadId;
}

describe("workspace chat search", () => {
  test("returns matching message excerpts only for the signed-in owner", async () => {
    const t = convexTest(schema, modules);
    componentTest.register(t, "agent");
    const ownerId = await seedUser(t, "owner@example.com");
    const otherId = await seedUser(t, "other@example.com");
    const ownerThread = await seedThread(t, ownerId, "Upload term scores");
    const otherThread = await seedThread(t, otherId, "Private scores");

    for (const [threadId, userId] of [
      [ownerThread, ownerId],
      [otherThread, otherId],
    ] as const) {
      await t.mutation(async (ctx) =>
        await saveMessage(ctx, components.agent, {
          threadId,
          userId,
          prompt: "Please review the mathematics scores for term two.",
        }),
      );
      await t.mutation(internal.chat.reindexThreadSearch, { threadId });
    }

    const results = await t
      .withIdentity({ subject: ownerId })
      .query(api.chat.searchThreads, { searchTerm: "mathematics scores" });

    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      threadId: ownerThread,
      title: "Upload term scores",
      snippet: "Please review the mathematics scores for term two.",
    });
  });

  test("reindex replaces edited text and removes regenerated or deleted messages", async () => {
    const t = convexTest(schema, modules);
    componentTest.register(t, "agent");
    const ownerId = await seedUser(t, "search-owner@example.com");
    const threadId = await seedThread(t, ownerId, "Search lifecycle");
    const prompt = await t.mutation(async (ctx) =>
      await saveMessage(ctx, components.agent, {
        threadId,
        userId: ownerId,
        prompt: "The obsolete draft mentions blueprints.",
      }),
    );
    await t.mutation(internal.chat.reindexThreadSearch, { threadId });

    await t.mutation(async (ctx) =>
      await agent.updateMessage(ctx, {
        messageId: prompt.messageId,
        patch: {
          message: { role: "user", content: "The revised draft mentions floorplans." },
          status: "success",
        },
      }),
    );
    await t.mutation(internal.chat.reindexThreadSearch, { threadId });
    const owner = t.withIdentity({ subject: ownerId });
    expect(await owner.query(api.chat.searchThreads, { searchTerm: "blueprints" })).toHaveLength(0);
    expect(await owner.query(api.chat.searchThreads, { searchTerm: "floorplans" })).toHaveLength(1);

    const assistant = await t.mutation(async (ctx) =>
      await saveMessage(ctx, components.agent, {
        threadId,
        agentName: "Officeworker Assistant",
        message: { role: "assistant", content: "The generated reply says calibration." },
      }),
    );
    await t.mutation(internal.chat.reindexThreadSearch, { threadId });
    expect(await owner.query(api.chat.searchThreads, { searchTerm: "calibration" })).toHaveLength(1);

    await t.mutation(async (ctx) => agent.deleteMessage(ctx, { messageId: assistant.messageId }));
    await t.mutation(internal.chat.reindexThreadSearch, { threadId });
    expect(await owner.query(api.chat.searchThreads, { searchTerm: "calibration" })).toHaveLength(0);
  });

  test("paginated search uses a stable cursor across activity changes", async () => {
    const t = convexTest(schema, modules);
    componentTest.register(t, "agent");
    const ownerId = await seedUser(t, "pager@example.com");
    const ids = [
      await seedThread(t, ownerId, "blueprint audit alpha", 5000),
      await seedThread(t, ownerId, "blueprint audit bravo", 4000),
      await seedThread(t, ownerId, "blueprint audit charlie", 3000),
      await seedThread(t, ownerId, "blueprint audit delta", 3000),
      await seedThread(t, ownerId, "blueprint audit echo", 2000),
      await seedThread(t, ownerId, "blueprint audit foxtrot", 1000),
    ];
    const owner = t.withIdentity({ subject: ownerId });
    const searchArgs = { searchTerm: "blueprint audit" } as const;

    const page1 = await owner.query(api.chat.searchThreadsPaginated, {
      ...searchArgs,
      paginationOpts: { numItems: 2, cursor: null },
    });
    expect(page1.page.map((row) => row.title)).toEqual([
      "blueprint audit alpha",
      "blueprint audit bravo",
    ]);
    expect(page1.isDone).toBe(false);

    // An already-returned thread becomes more active mid-pagination; its
    // position changes but unchanged threads must not be skipped or repeated.
    await t.run(async (ctx) => {
      const activity = await ctx.db
        .query("threadActivity")
        .withIndex("by_user_thread", (q) =>
          q.eq("userId", ownerId).eq("threadId", ids[0]!),
        )
        .first();
      await ctx.db.patch(activity!._id, { lastActivityAt: 6000 });
    });

    const page2 = await owner.query(api.chat.searchThreadsPaginated, {
      ...searchArgs,
      paginationOpts: { numItems: 2, cursor: page1.continueCursor },
    });
    expect(page2.page.map((row) => row.title).sort()).toEqual([
      "blueprint audit charlie",
      "blueprint audit delta",
    ]);
    expect(page2.isDone).toBe(false);

    const page3 = await owner.query(api.chat.searchThreadsPaginated, {
      ...searchArgs,
      paginationOpts: { numItems: 2, cursor: page2.continueCursor },
    });
    expect(page3.page.map((row) => row.title)).toEqual([
      "blueprint audit echo",
      "blueprint audit foxtrot",
    ]);
    expect(page3.isDone).toBe(true);
  });
});
