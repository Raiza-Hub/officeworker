import { convexTest, type TestConvex } from "convex-test";
import { afterAll, beforeEach, describe, expect, test, vi } from "vitest";
import {
  cancelRun,
  createRun,
  downloadWorkspaceFilesTolerant,
  drainRunEvents,
  getRun,
  getRunStatus,
} from "../convex/browserUse";
import { internal } from "../convex/_generated/api";
import { encryptSecret } from "../convex/encryption";
import schema from "../convex/schema";

vi.mock("../convex/browserUse", () => ({
  cancelRun: vi.fn(async () => ({})),
  createProfile: vi.fn(async () => ({ id: "profile-1" })),
  createRun: vi.fn(async () => ({
    id: "provider-run-1",
    raw: { status: "queued" },
    sessionId: "provider-session-1",
    workspaceId: "workspace-1",
  })),
  createWorkspace: vi.fn(async () => ({ id: "workspace-1" })),
  createWorkspaceUploadUrls: vi.fn(async () => ({ files: [] })),
  downloadWorkspaceFilesTolerant: vi.fn(async () => []),
  drainRunEvents: vi.fn(async () => ({ events: [], nextAfter: null })),
  getBrowserUseConfiguredModel: vi.fn(() => undefined),
  getRun: vi.fn(async () => ({ status: "completed", result: "done", totalCostUsd: 0 })),
  getRunStatus: vi.fn(async () => ({ status: "queued" })),
  isSuccessRunStatus: vi.fn((status: string | undefined | null) => status === "completed"),
  isTerminalRunStatus: vi.fn((status: string | undefined | null) =>
    ["completed", "failed", "cancelled", "canceled", "stopped"].includes(String(status ?? "").toLowerCase()),
  ),
  sleep: vi.fn(async () => undefined),
  DOWNLOAD_URL_TOLERANCE_MS: 300_000,
  RUN_KEEP_ALIVE_SECONDS: 120,
}));

const modules = import.meta.glob("../convex/**/*.ts");
const originalEncryptionKey = process.env.ENCRYPTION_KEY;
const testEncryptionKey = Buffer.from("01234567890123456789012345678901").toString("base64");
type Test = TestConvex<typeof schema>;

async function createUser(t: Test, email: string) {
  return await t.run(async (ctx) =>
    await ctx.db.insert("users", {
      name: email.split("@")[0],
      email,
      emailVerificationTime: Date.now(),
    }),
  );
}

async function seedBilling(t: Test, userId: Awaited<ReturnType<typeof createUser>>) {
  await t.run(async (ctx) => {
    await ctx.db.insert("wallets", {
      userId,
      plan: "basic",
      balance: 10_000,
      reserved: 0,
      balanceKobo: 1_000_000,
      reservedKobo: 0,
      updatedAt: Date.now(),
    });
  });
  return await t.mutation(internal.credits.reserveCredits, {
    userId,
    key: `seed:${userId}:${Date.now()}`,
    operation: "chat",
    amountKobo: 1,
  });
}

async function seedConnection(t: Test, userId: Awaited<ReturnType<typeof createUser>>) {
  await t.run(async (ctx) => {
    await ctx.db.insert("workspaceConnections", {
      userId,
      adapterId: "generic",
      portalUrl: "https://portal.example.com",
      portalEmail: "teacher@example.com",
      ciphertext: encryptSecret("portal-password"),
      status: "connected",
      browserUseProfileId: "profile-1",
    });
  });
}

async function createSession(t: Test, userId: Awaited<ReturnType<typeof createUser>>, threadId: string) {
  return await t.mutation(internal.browserUseRuns.createSession, {
    userId,
    threadId,
    portalUrl: "https://portal.example.com",
    goal: "Check portal",
    providerSessionId: "provider-session-existing",
    workspaceId: "workspace-existing",
  });
}

describe("Browser Use native jobs", () => {
  beforeEach(() => {
    process.env.ENCRYPTION_KEY = testEncryptionKey;
    vi.clearAllMocks();
  });

  afterAll(() => {
    if (originalEncryptionKey === undefined) delete process.env.ENCRYPTION_KEY;
    else process.env.ENCRYPTION_KEY = originalEncryptionKey;
  });

  test("starts a run with the stored provider session and serializes active runs", async () => {
    const t = convexTest(schema, modules);
    const userId = await createUser(t, "start@example.com");
    await seedBilling(t, userId);
    await seedConnection(t, userId);
    const sessionId = await createSession(t, userId, "thread-start");

    await t.action(internal.browserUseJobs.startPortalJob, {
      sessionId,
      intent: "portal_task",
    });

    expect(createRun).toHaveBeenCalledTimes(1);
    expect(createRun).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: "provider-session-existing" }),
    );

    await expect(
      t.action(internal.browserUseJobs.startPortalJob, {
        sessionId,
        intent: "portal_task",
      }),
    ).rejects.toThrow("already active");
    expect(createRun).toHaveBeenCalledTimes(1);
  });

  test("claimRunStart allows only one claim for a session", async () => {
    const t = convexTest(schema, modules);
    const userId = await createUser(t, "claim@example.com");
    await seedBilling(t, userId);
    await seedConnection(t, userId);
    const sessionId = await createSession(t, userId, "thread-claim");

    const first = await t.mutation(internal.browserUseRuns.claimRunStart, {
      sessionId,
      token: "token-1",
    });
    const second = await t.mutation(internal.browserUseRuns.claimRunStart, {
      sessionId,
      token: "token-2",
    });

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(false);
    expect(second.reason).toBe("starting");

    await t.mutation(internal.browserUseRuns.releaseRunStartClaim, {
      sessionId,
      token: "token-1",
    });
    expect(
      await t.run(async (ctx) => (await ctx.db.get(sessionId))?.runStartClaim),
    ).toBeNull();
  });

  test("startPortalJob releases the claim when provider start fails", async () => {
    const t = convexTest(schema, modules);
    const userId = await createUser(t, "claim-failure@example.com");
    await seedBilling(t, userId);
    await seedConnection(t, userId);
    const sessionId = await createSession(t, userId, "thread-claim-failure");

    vi.mocked(createRun).mockRejectedValueOnce(new Error("provider down"));
    await expect(
      t.action(internal.browserUseJobs.startPortalJob, {
        sessionId,
        intent: "portal_task",
      }),
    ).rejects.toThrow("provider down");

    expect(
      await t.run(async (ctx) => (await ctx.db.get(sessionId))?.runStartClaim),
    ).toBeNull();

    vi.mocked(createRun).mockResolvedValueOnce({
      id: "provider-run-2",
      raw: { status: "queued" },
      sessionId: "provider-session-2",
      workspaceId: "workspace-2",
    });
    await expect(
      t.action(internal.browserUseJobs.startPortalJob, {
        sessionId,
        intent: "portal_task",
      }),
    ).resolves.toMatchObject({ sessionId });
  });

  test("cancels the active run and releases its reservation", async () => {
    const t = convexTest(schema, modules);
    const userId = await createUser(t, "cancel@example.com");
    const reservationId = await seedBilling(t, userId);
    await seedConnection(t, userId);
    const sessionId = await createSession(t, userId, "thread-cancel");
    const runId = await t.mutation(internal.browserUseRuns.createRun, {
      userId,
      threadId: "thread-cancel",
      sessionId,
      providerRunId: "provider-run-cancel",
      intent: "portal_task",
      phase: "portal_task",
      status: "running",
      reservationId,
    });

    const result = await t.action(internal.browserUseJobs.cancelActiveRunForThread, {
      userId,
      threadId: "thread-cancel",
    });

    expect(result).toEqual({ ok: true });
    expect(cancelRun).toHaveBeenCalledWith("provider-run-cancel");
    expect((await t.run(async (ctx) => await ctx.db.get(runId)))?.status).toBe("cancelled");
    expect(
      (await t.run(async (ctx) => await ctx.db.get(reservationId)))?.status,
    ).toBe("released");
  });

  test("settles Browser Use billing when the run reaches a terminal state", async () => {
    const t = convexTest(schema, modules);
    const userId = await createUser(t, "billing@example.com");
    const reservationId = await seedBilling(t, userId);
    await seedConnection(t, userId);
    const sessionId = await createSession(t, userId, "thread-billing");
    const runId = await t.mutation(internal.browserUseRuns.createRun, {
      userId,
      threadId: "thread-billing",
      sessionId,
      providerRunId: "provider-run-billing",
      intent: "portal_task",
      phase: "portal_task",
      status: "running",
      reservationId,
    });

    vi.mocked(getRunStatus).mockResolvedValue({ status: "completed" });
    vi.mocked(drainRunEvents).mockResolvedValue({ events: [], nextAfter: null });
    vi.mocked(getRun).mockResolvedValue({
      status: "completed",
      result: "done",
      totalCostUsd: 0.01,
      totalInputTokens: 10,
      totalOutputTokens: 5,
    });
    vi.mocked(downloadWorkspaceFilesTolerant).mockResolvedValue([]);

    const result = await t.action(internal.browserUseJobs.syncRunOnce, { runId });
    const run = await t.run(async (ctx) => await ctx.db.get(runId));

    expect(result).toMatchObject({ ok: true, terminal: true, status: "completed" });
    expect(run?.billingSettled).toBe(true);
    expect(run?.providerCostUsd).toBe(0.01);
  });

  test("appends drained events in one ordered batch", async () => {
    const t = convexTest(schema, modules);
    const userId = await createUser(t, "events@example.com");
    await seedConnection(t, userId);
    const sessionId = await createSession(t, userId, "thread-events");
    const runId = await t.mutation(internal.browserUseRuns.createRun, {
      userId,
      threadId: "thread-events",
      sessionId,
      providerRunId: "provider-run-events",
      intent: "portal_task",
      phase: "portal_task",
      status: "running",
    });

    vi.mocked(getRunStatus).mockResolvedValue({ status: "running" });
    vi.mocked(drainRunEvents).mockResolvedValue({
      events: [
        { id: "11", type: "step", data: { text: "one" } },
        { id: "22", type: "step", data: { text: "two" } },
      ],
      nextAfter: 22,
    });

    const result = await t.action(internal.browserUseJobs.syncRunOnce, { runId });
    const events = await t.run(async (ctx) =>
      await ctx.db
        .query("browserUseEvents")
        .withIndex("by_run", (q) => q.eq("runId", runId))
        .collect(),
    );
    const run = await t.run(async (ctx) => await ctx.db.get(runId));

    expect(result).toMatchObject({ ok: true, terminal: false });
    if (!result.ok) throw new Error("syncRunOnce failed");
    expect(result.events).toHaveLength(2);
    expect(events.map((event) => event.cursor)).toEqual([11, 22]);
    expect(events.map((event) => event.label)).toEqual(
      result.events.map((event) => event.label),
    );
    expect(run?.eventCursor).toBe(22);
  });

  test("returns a cached terminal result without repeating provider work", async () => {
    const t = convexTest(schema, modules);
    const userId = await createUser(t, "cached@example.com");
    await seedConnection(t, userId);
    const sessionId = await createSession(t, userId, "thread-cached");
    const runId = await t.mutation(internal.browserUseRuns.createRun, {
      userId,
      threadId: "thread-cached",
      sessionId,
      providerRunId: "provider-run-cached",
      intent: "portal_task",
      phase: "portal_task",
      status: "completed",
    });
    await t.mutation(internal.browserUseRuns.updateRun, {
      runId,
      patch: {
        resultSummary: "Login verified.",
        finishedAt: Date.now(),
        outputIngestAttemptedAt: Date.now(),
      },
    });
    await t.run(async (ctx) => {
      await ctx.db.insert("browserUseFiles", {
        userId,
        threadId: "thread-cached",
        sessionId,
        runId,
        key: "browser/output/report.txt",
        name: "report.txt",
        kind: "output",
        status: "available",
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    });

    const result = await t.action(internal.browserUseJobs.syncRunOnce, { runId });

    expect(result).toMatchObject({
      ok: true,
      terminal: true,
      status: "completed",
      resultSummary: "Login verified.",
      outputs: [{ key: "browser/output/report.txt", name: "report.txt" }],
    });
    expect(getRunStatus).not.toHaveBeenCalled();
    expect(downloadWorkspaceFilesTolerant).not.toHaveBeenCalled();
  });

  test("ingests outputs once when a completed run was interrupted before ingestion", async () => {
    const t = convexTest(schema, modules);
    const userId = await createUser(t, "interrupted@example.com");
    await seedConnection(t, userId);
    const sessionId = await createSession(t, userId, "thread-interrupted");
    const runId = await t.mutation(internal.browserUseRuns.createRun, {
      userId,
      threadId: "thread-interrupted",
      sessionId,
      providerRunId: "provider-run-interrupted",
      workspaceId: "workspace-existing",
      intent: "portal_task",
      phase: "portal_task",
      status: "completed",
    });
    await t.mutation(internal.browserUseRuns.updateRun, {
      runId,
      patch: { resultSummary: "Login verified.", finishedAt: Date.now() },
    });
    vi.mocked(downloadWorkspaceFilesTolerant).mockResolvedValue([]);

    const first = await t.action(internal.browserUseJobs.syncRunOnce, { runId });
    const second = await t.action(internal.browserUseJobs.syncRunOnce, { runId });
    const run = await t.run(async (ctx) => await ctx.db.get(runId));

    expect(first).toMatchObject({ ok: true, terminal: true, resultSummary: "Login verified." });
    expect(second).toMatchObject({ ok: true, terminal: true, resultSummary: "Login verified." });
    expect(run?.outputIngestAttemptedAt).toBeTypeOf("number");
    expect(downloadWorkspaceFilesTolerant).toHaveBeenCalledTimes(1);
    expect(getRunStatus).not.toHaveBeenCalled();
    expect(getRun).not.toHaveBeenCalled();
  });
});
