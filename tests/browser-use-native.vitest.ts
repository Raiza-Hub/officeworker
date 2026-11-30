import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api, internal } from "../convex/_generated/api";
import schema from "../convex/schema";

const modules = import.meta.glob("../convex/**/*.ts");

async function createUser(t: ReturnType<typeof convexTest>, email: string) {
  return await t.run(async (ctx) =>
    await ctx.db.insert("users", {
      name: email.split("@")[0],
      email,
      emailVerificationTime: Date.now(),
    }),
  );
}

test("prepareUploadCandidate cancels the previous candidate and reuses the session", async () => {
  const t = convexTest(schema, modules);
  const userId = await createUser(t, "teacher@example.com");
  const sessionId = await t.mutation(internal.browserUseRuns.createSession, {
    userId,
    threadId: "thread-1",
    goal: "Upload marks",
  });

  const first = await t.mutation(internal.browserUseRuns.prepareUploadCandidate, {
    userId,
    threadId: "thread-1",
    sessionId,
    key: "browser/user/marks/first.xlsx",
    name: "first.xlsx",
  });
  const second = await t.mutation(internal.browserUseRuns.prepareUploadCandidate, {
    userId,
    threadId: "thread-1",
    sessionId,
    key: "browser/user/marks/second.xlsx",
    name: "second.xlsx",
  });

  expect(second.sessionId).toBe(sessionId);
  expect(
    await t.run(async (ctx) => (await ctx.db.get(first.fileId))?.status),
  ).toBe("cancelled");
  expect(
    await t.run(async (ctx) => (await ctx.db.get(second.fileId))?.status),
  ).toBe("available");
  expect(
    await t.run(async (ctx) => (await ctx.db.get(second.fileId))?.sessionId),
  ).toBe(sessionId);
});

test("cancelUploadCandidate only cancels the caller's candidate", async () => {
  const t = convexTest(schema, modules);
  const ownerId = await createUser(t, "owner@example.com");
  const otherId = await createUser(t, "other@example.com");
  const candidate = await t.mutation(internal.browserUseRuns.prepareUploadCandidate, {
    userId: ownerId,
    key: "browser/owner/marks.xlsx",
    name: "marks.xlsx",
  });

  const otherResult = await t
    .withIdentity({ subject: otherId })
    .mutation(api.browserUseRuns.cancelUploadCandidate, { fileId: candidate.fileId });
  expect(otherResult).toBe(false);

  const ownerResult = await t
    .withIdentity({ subject: ownerId })
    .mutation(api.browserUseRuns.cancelUploadCandidate, { fileId: candidate.fileId });
  expect(ownerResult).toBe(true);
  expect(
    await t.run(async (ctx) => (await ctx.db.get(candidate.fileId))?.status),
  ).toBe("cancelled");
});

test("listThreadFiles returns only the caller's files for the thread", async () => {
  const t = convexTest(schema, modules);
  const userId = await createUser(t, "teacher@example.com");
  const sessionId = await t.mutation(internal.browserUseRuns.createSession, {
    userId,
    threadId: "thread-1",
    goal: "Collect work",
  });
  await t.mutation(internal.browserUseRuns.appendFiles, {
    userId,
    threadId: "thread-1",
    sessionId,
    kind: "output",
    status: "available",
    files: [{ key: "browser/teacher/work/result.txt", name: "result.txt" }],
  });
  await t.run(async (ctx) => {
    await ctx.db.insert("browserUseFiles", {
      userId,
      threadId: "thread-2",
      sessionId,
      key: "browser/teacher/work/other.txt",
      name: "other.txt",
      kind: "output",
      status: "available",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  });

  const files = await t
    .withIdentity({ subject: userId })
    .query(api.browserUseRuns.listThreadFiles, { threadId: "thread-1" });
  expect(files).toHaveLength(1);
  expect(files[0].name).toBe("result.txt");
});

test("resolveFileOwnership accepts only owned browser keys", async () => {
  const t = convexTest(schema, modules);
  const userId = await createUser(t, "teacher@example.com");
  const sessionId = await t.mutation(internal.browserUseRuns.createSession, {
    userId,
    goal: "Collect work",
  });
  await t.run(async (ctx) => {
    await ctx.db.insert("browserUseFiles", {
      userId,
      sessionId,
      key: "browser/teacher/input.csv",
      name: "input.csv",
      kind: "input",
      status: "available",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  });

  expect(
    await t.query(internal.agentFilesDb.resolveFileOwnership, {
      userId,
      key: "browser/teacher/input.csv",
    }),
  ).toMatchObject({ kind: "browserFile", sessionId });
  expect(
    await t.query(internal.agentFilesDb.resolveFileOwnership, {
      userId,
      key: "browser/other/input.csv",
    }),
  ).toBeNull();
  expect(
    await t.query(internal.agentFilesDb.resolveFileOwnership, {
      userId,
      key: "submissions/input.csv",
    }),
  ).toBeNull();
});

test("appendFiles rejects input keys that are not owned by the caller", async () => {
  const t = convexTest(schema, modules);
  const userId = await createUser(t, "owner@example.com");
  const otherId = await createUser(t, "other@example.com");
  const sessionId = await t.mutation(internal.browserUseRuns.createSession, {
    userId,
    goal: "Collect work",
  });

  await t.run(async (ctx) => {
    await ctx.db.insert("browserUseFiles", {
      userId: otherId,
      sessionId,
      key: "browser/other/shared.csv",
      name: "shared.csv",
      kind: "input",
      status: "available",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  });

  await expect(
    t.mutation(internal.browserUseRuns.appendFiles, {
      userId,
      sessionId,
      kind: "input",
      status: "available",
      files: [{ key: "browser/attacker/input.csv", name: "input.csv" }],
    }),
  ).rejects.toThrow("Access denied");

  await expect(
    t.mutation(internal.browserUseRuns.appendFiles, {
      userId,
      sessionId,
      kind: "input",
      status: "available",
      files: [{ key: "browser/other/shared.csv", name: "shared.csv" }],
    }),
  ).rejects.toThrow("Access denied");

  expect(
    await t.run(async (ctx) =>
      await ctx.db
        .query("browserUseFiles")
        .withIndex("by_key", (q) => q.eq("key", "browser/attacker/input.csv"))
        .unique(),
    ),
  ).toBeNull();
});
