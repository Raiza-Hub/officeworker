process.env.ZAI_API_KEY = "test-key";
process.env.AI_MODEL = "glm-5.3-flash";

vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ai")>();
  return { ...actual, generateText: vi.fn() };
});

import { createThread, saveMessage } from "@convex-dev/agent";
import componentTest from "@convex-dev/agent/test";
import { generateText } from "ai";
import { convexTest } from "convex-test";
import { afterEach, expect, test, vi } from "vitest";
import { components, internal } from "../convex/_generated/api";
import schema from "../convex/schema";

const modules = import.meta.glob("../convex/**/*.ts");

afterEach(() => {
  vi.clearAllMocks();
});

test("generates and applies a title for the first real message", async () => {
  vi.mocked(generateText).mockResolvedValueOnce({
    text: "Upload term scores",
  } as never);

  const t = convexTest(schema, modules);
  componentTest.register(t, "agent");

  const userId = await t.run(async (ctx) =>
    await ctx.db.insert("users", {
      name: "Teacher",
      email: "teacher@example.com",
      emailVerificationTime: Date.now(),
    }),
  );

  const threadId = await t.mutation(async (ctx) =>
    await createThread(ctx, components.agent, { userId }),
  );

  await t.run(async (ctx) => {
    await ctx.db.insert("threadActivity", {
      userId,
      threadId,
      status: "active",
      title: "",
      lastActivityAt: Date.now(),
    });
  });

  const { messageId } = await t.mutation(async (ctx) =>
    await saveMessage(ctx, components.agent, {
      threadId,
      userId,
      prompt: "Please upload term scores for my class",
    }),
  );

  await t.action(internal.chatActions.generateThreadTitle, {
    threadId,
    promptText: "Please upload term scores for my class",
    promptMessageId: messageId,
    expectedPrompt: "Please upload term scores for my class",
  });

  expect(vi.mocked(generateText)).toHaveBeenCalledTimes(1);
  expect((await t.query(components.agent.threads.getThread, { threadId }))?.title).toBe(
    "Upload term scores",
  );
  const activity = await t.run(async (ctx) =>
    await ctx.db
      .query("threadActivity")
      .withIndex("by_thread", (q) => q.eq("threadId", threadId))
      .first(),
  );
  expect(activity?.title).toBe("Upload term scores");
});
