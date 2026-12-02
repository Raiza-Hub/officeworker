"use node";
/* eslint-disable @typescript-eslint/no-explicit-any */

import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { action, internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { BILLING_CONFIG, holdForUsdCost } from "../lib/billing";
import { createR2Client, getR2Config } from "./r2";
import {
  cancelRun,
  createProfile,
  createRun as createBrowserUseRun,
  createWorkspace,
  createWorkspaceUploadUrls,
  downloadWorkspaceFilesTolerant,
  drainRunEvents,
  getBrowserUseConfiguredModel,
  getRun,
  getRunStatus,
  isSuccessRunStatus,
  isTerminalRunStatus,
  listAllWorkspaceFiles,
  sleep,
  DOWNLOAD_URL_TOLERANCE_MS,
  RUN_KEEP_ALIVE_SECONDS,
  type SecretBinding,
} from "./browserUse";

const URL_TOLERANCE_MS = DOWNLOAD_URL_TOLERANCE_MS;
const UPLOAD_PUT_TIMEOUT_MS = 120_000;
const MAX_INGEST_FILES = 8;

type BrowserSession = Doc<"browserUseSessions">;
type BrowserRun = Doc<"browserUseRuns">;
type BrowserFile = Doc<"browserUseFiles">;

type StartRunResult = {
  sessionId: Id<"browserUseSessions">;
  runId: Id<"browserUseRuns">;
  providerRunId: string;
  providerSessionId?: string;
  workspaceId: string;
  profileId: string;
};

type SyncEvent = { type: string; label: string; cursor?: number };
type SyncOutput = { key: string; name: string };
type SyncResult =
  | { ok: false; reason: "not_found" | "session_not_found" | "sync_disabled"; runId?: Id<"browserUseRuns"> }
  | {
      ok: true;
      runId: Id<"browserUseRuns">;
      status: string;
      terminal: false;
      events: SyncEvent[];
    }
  | {
      ok: true;
      runId: Id<"browserUseRuns">;
      status: string;
      terminal: true;
      events: SyncEvent[];
      outputs?: SyncOutput[];
      resultSummary?: string;
      error?: string;
    };

type CancelResult = { ok: boolean };

function now() {
  return Date.now();
}

function sanitizeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "file";
  return base.replace(/[^a-zA-Z0-9._-]+/g, "_") || "file";
}

function sanitizePath(path: string): string {
  return path.replace(/[^a-zA-Z0-9._/-]+/g, "_").replace(/^\/+/, "") || "output.bin";
}

function isLikelyRelevantPath(path: string): boolean {
  return /\.(xlsx|xls|csv|pdf|txt|md|json|log|png|jpe?g|webp)$/i.test(path);
}

function guessContentType(path: string): string {
  if (/\.xlsx$/i.test(path)) return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  if (/\.xls$/i.test(path)) return "application/vnd.ms-excel";
  if (/\.csv$/i.test(path)) return "text/csv";
  if (/\.pdf$/i.test(path)) return "application/pdf";
  if (/\.txt$/i.test(path)) return "text/plain";
  if (/\.md$/i.test(path)) return "text/markdown";
  if (/\.json$/i.test(path)) return "application/json";
  if (/\.log$/i.test(path)) return "text/plain";
  if (/\.png$/i.test(path)) return "image/png";
  if (/\.jpe?g$/i.test(path)) return "image/jpeg";
  if (/\.webp$/i.test(path)) return "image/webp";
  return "application/octet-stream";
}

function truncateError(text: unknown, fallback: string): string {
  const raw = typeof text === "string" ? text.trim() : "";
  if (!raw) return fallback;
  return raw.length > 500 ? `${raw.slice(0, 497)}...` : raw;
}

function toEventCursor(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

async function putToR2(key: string, bytes: Uint8Array, contentType?: string) {
  const config = getR2Config();
  if (!config) throw new Error("R2 is not configured");
  await createR2Client(config).send(
    new PutObjectCommand({
      Bucket: config.bucket,
      Key: key,
      Body: bytes,
      ...(contentType ? { ContentType: contentType } : {}),
    }),
  );
}

async function getFromR2(key: string): Promise<Uint8Array> {
  const config = getR2Config();
  if (!config) throw new Error("R2 is not configured");
  const object = await createR2Client(config).send(
    new GetObjectCommand({ Bucket: config.bucket, Key: key }),
  );
  if (!object.Body) throw new Error(`Missing R2 object: ${key}`);
  return new Uint8Array(await object.Body.transformToByteArray());
}

function portalHostname(portalUrl: string): string {
  try {
    return new URL(portalUrl).hostname;
  } catch {
    throw new Error("Invalid portal URL");
  }
}

async function getPortalSecretBindings(
  ctx: any,
  userId: Id<"users">,
  portalUrl: string,
): Promise<SecretBinding[]> {
  const credentials = await ctx.runAction(internal.workspaceActions.getDecryptedCredentials, {
    userId,
  });
  const host = portalHostname(portalUrl);
  return [
    {
      alias: "portal_email",
      source: { type: "inline", value: String(credentials.portalEmail ?? "") },
      allowedDomains: [host],
    },
    {
      alias: "portal_password",
      source: { type: "inline", value: String(credentials.password ?? "") },
      allowedDomains: [host],
    },
  ];
}

function artifactKey(userId: Id<"users">, sessionId: Id<"browserUseSessions">, kind: string, name: string) {
  return `browser/${userId}/${sessionId}/${kind}/${sanitizePath(name)}`;
}

function formatArtifactList(files: BrowserFile[]): string {
  const inputs = files.filter((file) => file.kind === "input");
  const outputs = files.filter((file) => file.kind === "output");
  const candidates = files.filter((file) => file.kind === "upload_candidate");
  const lines: string[] = [];
  if (inputs.length > 0) {
    lines.push(`Known input files (R2): ${inputs.map((file) => `${file.name} [key:${file.key}]`).join(", ")}`);
  }
  if (outputs.length > 0) {
    lines.push(`Known Browser Use outputs (R2): ${outputs.map((file) => `${file.name} [key:${file.key}]`).join(", ")}`);
  }
  if (candidates.length > 0) {
    lines.push(`Prepared upload files: ${candidates.map((file) => `${file.name} [key:${file.key}]`).join(", ")}`);
  }
  return lines.length > 0 ? lines.join("\n") : "No known Browser Use artifacts yet.";
}

function buildPortalTask(
  session: BrowserSession,
  files: BrowserFile[],
  intent: string,
  portalUrl: string,
  extraInstruction?: string,
): string {
  const host = portalHostname(portalUrl);
  const lines = [
    "You are automating a teacher portal workflow using Browser Use Cloud.",
    `Portal URL: ${portalUrl}`,
    `Teacher goal: ${session.goal}`,
    formatArtifactList(files),
    `Authentication: if sign-in is required, use the provided secret bindings on ${host}. Type the secret alias "portal_email" into the email or username field and "portal_password" into the password field. Do not expose secret values.`,
    intent === "upload"
      ? "Upload intent: use the prepared file from the workspace. Submit or confirm the upload when the portal requires it."
      : "Task intent: complete the teacher goal. Save relevant produced or downloaded files in the workspace with clear filenames.",
    "Workspace files persist for this workspace. Files uploaded to this workspace are restored under uploads/.",
    "If you cannot complete the task, stop and report the exact blocking reason and the page or step you reached.",
    "When finished, report what you did, which files were downloaded, produced, or uploaded, and any ambiguity that needs teacher confirmation.",
  ];
  if (extraInstruction?.trim()) lines.push(`Additional instruction: ${extraInstruction.trim()}`);
  return lines.join("\n");
}

function eventLabel(type: string, data: unknown): string {
  const raw = `${type} ${typeof data === "string" ? data : JSON.stringify(data ?? {})}`.toLowerCase();
  if (type === "browser.ready" || type === "browser.reattached") return "Browser is ready.";
  if (type === "browser.released") return "Browser stopped.";
  if (raw.includes("artifact") || raw.includes("file")) return "Browser saved a file.";
  if (raw.includes("tool")) return "Browser is working.";
  if (raw.includes("model")) return "Browser Use is planning.";
  if (raw.includes("complete") || raw.includes("finish")) return "Browser finished the task.";
  if (raw.includes("fail") || raw.includes("error")) return "Browser Use reported an error.";
  if (raw.includes("cancel")) return "Browser Use was cancelled.";
  return "Browser Use is working.";
}

async function tolerantUploadToWorkspace(args: {
  workspaceId: string;
  filename: string;
  bytes: Uint8Array;
  contentType: string;
}) {
  const deadline = Date.now() + URL_TOLERANCE_MS;
  let lastError: unknown = null;
  const encodedName = sanitizeFileName(args.filename);
  while (Date.now() < deadline) {
    try {
      const upload: any = await createWorkspaceUploadUrls({
        workspaceId: args.workspaceId,
        files: [{ name: encodedName, contentType: args.contentType, size: args.bytes.byteLength }],
        allowOverrides: true,
      });
      const uploads = Array.isArray(upload?.files)
        ? upload.files
        : Array.isArray(upload?.uploads)
          ? upload.uploads
          : Array.isArray(upload)
            ? upload
            : [];
      const item = uploads[0] ?? upload;
      const putUrl = item?.uploadUrl ?? item?.upload_url ?? item?.url ?? item?.putUrl;
      if (!putUrl) throw new Error("Workspace upload URL missing from Browser Use response");
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), UPLOAD_PUT_TIMEOUT_MS);
      try {
        const response = await fetch(String(putUrl), {
          method: "PUT",
          headers: { "Content-Type": args.contentType },
          body: Buffer.from(args.bytes),
          signal: controller.signal,
        });
        if (!response.ok) throw new Error(`Workspace upload failed (${response.status})`);
      } finally {
        clearTimeout(timeout);
      }
      return encodedName;
    } catch (error) {
      lastError = error;
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      await sleep(Math.min(5000, Math.max(1500, remaining > 30000 ? 4000 : 2000)));
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error("Workspace upload failed within tolerance window");
}

async function ensureConnectionProfile(ctx: any, userId: Id<"users">): Promise<string> {
  const connection = await ctx.runQuery(internal.workspace.getConnectionInternal, { userId });
  if (!connection) throw new Error("No workspace connection found");
  if (connection.browserUseProfileId) return connection.browserUseProfileId;
  const profile: any = await createProfile(`officeworker-${String(userId)}`);
  const profileId = String(profile?.id ?? profile?.profileId ?? profile?.profile_id ?? "");
  if (!profileId) throw new Error("Failed to create Browser Use profile");
  await ctx.runMutation(internal.workspace.setBrowserUseProfile, {
    userId,
    browserUseProfileId: profileId,
    browserUseProfileStatus: "unknown",
  });
  return profileId;
}

async function startRunForSession(args: {
  ctx: any;
  session: BrowserSession;
  intent: string;
  extraInstruction?: string;
  stageInputKeys?: string[];
  uploadFileId?: Id<"browserUseFiles">;
  promptMessageId?: string;
}): Promise<StartRunResult> {
  const { ctx, session, intent } = args;
  if (!session.portalUrl) throw new Error("Browser session has no portal URL");

  const claimToken = crypto.randomUUID();
  const claim = await ctx.runMutation(internal.browserUseRuns.claimRunStart, {
    sessionId: session._id,
    token: claimToken,
  });
  if (!claim.ok) {
    throw new Error("A Browser Use run is already active for this session. Wait for it to finish or stop it first.");
  }

  try {
  const connection = await ctx.runQuery(internal.workspace.getConnectionInternal, {
    userId: session.userId,
  });
  if (!connection) throw new Error("No workspace connection found");

  const profileId = await ensureConnectionProfile(ctx, session.userId);
  let workspaceId = session.workspaceId;
  if (!workspaceId) {
    const workspace: any = await createWorkspace(`session-${String(session._id)}`);
    workspaceId = String(workspace?.id ?? workspace?.workspaceId ?? workspace?.workspace_id ?? "");
  }
  if (!workspaceId) throw new Error("Failed to create Browser Use workspace");

  const files: BrowserFile[] = await ctx.runQuery(internal.browserUseRuns.listSessionFiles, {
    sessionId: session._id,
  });
  const wanted = new Set((args.stageInputKeys ?? []).filter(Boolean));
  const inputs = files.filter(
    (file) => file.kind === "input" && (wanted.size === 0 || wanted.has(file.key)),
  );
  for (const file of inputs) {
    const bytes = await getFromR2(file.key);
    await tolerantUploadToWorkspace({
      workspaceId,
      filename: file.name,
      bytes,
      contentType: file.mediaType ?? guessContentType(file.name),
    });
  }

  if (args.uploadFileId) {
    const uploadFile = await ctx.runQuery(internal.browserUseRuns.getFileInternal, {
      fileId: args.uploadFileId,
    });
    if (!uploadFile || uploadFile.kind !== "upload_candidate") {
      throw new Error("Upload candidate not found");
    }
    const bytes = await getFromR2(uploadFile.key);
    await tolerantUploadToWorkspace({
      workspaceId,
      filename: uploadFile.name,
      bytes,
      contentType: uploadFile.mediaType ?? guessContentType(uploadFile.name),
    });
  }

  const task = buildPortalTask(session, files, intent, session.portalUrl, args.extraInstruction);
  const secretBindings = await getPortalSecretBindings(ctx, session.userId, session.portalUrl);
  const configuredModel = getBrowserUseConfiguredModel();
  const fx = await ctx.runQuery(internal.credits.getActiveFx);
  if (!fx) throw new Error("Billing FX rate is unavailable");
  const holdKobo = holdForUsdCost(BILLING_CONFIG.browserUseMaxCostUsd, {
    usdToNgn: fx.usdToNgn,
    markupPct: fx.markupPct,
  });
  const reservationId: Id<"usageReservations"> = await ctx.runMutation(internal.credits.reserveCredits, {
    userId: session.userId,
    key: `browser:${String(session._id)}:${intent}:${now()}`,
    operation: "browser_use",
    amountKobo: holdKobo,
    scopeKey: `session:${String(session._id)}`,
    threadId: session.threadId ?? undefined,
    metadata: {
      sessionId: session._id,
      threadId: session.threadId ?? undefined,
      intent,
      maxCostUsd: BILLING_CONFIG.browserUseMaxCostUsd,
    },
  });

  let providerRunId: string;
  let providerSessionId: string | undefined;
  let resolvedWorkspaceId: string | undefined;
  try {
    const providerRun = await createBrowserUseRun({
      task,
      ...(session.providerSessionId ? { sessionId: session.providerSessionId } : {}),
      workspaceId,
      profileId,
      keepAlive: RUN_KEEP_ALIVE_SECONDS,
      secretBindings,
      maxCostUsd: BILLING_CONFIG.browserUseMaxCostUsd,
      ...(configuredModel ? { model: configuredModel } : {}),
    });
    providerRunId = providerRun.id;
    providerSessionId = providerRun.sessionId;
    resolvedWorkspaceId = providerRun.workspaceId;
    await ctx.runMutation(internal.credits.recordReservationProviderRef, {
      reservationId,
      providerRef: providerRunId,
    });
  } catch (error) {
    await ctx.runMutation(internal.credits.releaseReservation, {
      reservationId,
      reason: "browser_run_start_failed",
    });
    throw error;
  }

  const runId: Id<"browserUseRuns"> = await ctx.runMutation(internal.browserUseRuns.createRun, {
    userId: session.userId,
    threadId: session.threadId,
    sessionId: session._id,
    providerRunId,
    providerSessionId,
    workspaceId: resolvedWorkspaceId ?? workspaceId,
    profileId,
    intent,
    phase: intent === "upload" ? "upload" : "portal_task",
    status: "queued",
    keepAliveUntil: now() + RUN_KEEP_ALIVE_SECONDS * 1000,
    reservationId,
    uploadFileId: args.uploadFileId,
    promptMessageId: args.promptMessageId,
  });
  await ctx.runMutation(internal.browserUseRuns.appendEvent, {
    userId: session.userId,
    threadId: session.threadId,
    sessionId: session._id,
    runId,
    type: "browser_use_run_started",
    label: "Browser Use started.",
    detail: {
      runId: providerRunId,
      sessionId: providerSessionId,
      model: configuredModel ?? "bu_default",
    },
  });
  return {
    sessionId: session._id,
    runId,
    providerRunId,
    providerSessionId,
    workspaceId: resolvedWorkspaceId ?? workspaceId,
    profileId,
  };
  } finally {
    try {
      await ctx.runMutation(internal.browserUseRuns.releaseRunStartClaim, {
        sessionId: session._id,
        token: claimToken,
      });
    } catch (error) {
      console.error("failed to release browser run start claim", error);
    }
  }
}

export const startPortalJob = internalAction({
  args: {
    sessionId: v.id("browserUseSessions"),
    intent: v.optional(v.string()),
    extraInstruction: v.optional(v.string()),
    stageInputKeys: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args): Promise<StartRunResult> => {
    const session = await ctx.runQuery(internal.browserUseRuns.getSessionInternal, {
      sessionId: args.sessionId,
    });
    if (!session) throw new Error("Browser session not found");
    return await startRunForSession({
      ctx,
      session,
      intent: args.intent ?? "portal_task",
      extraInstruction: args.extraInstruction,
      stageInputKeys: args.stageInputKeys,
    });
  },
});

export const startUploadJob = action({
  args: { fileId: v.id("browserUseFiles") },
  handler: async (ctx, args): Promise<StartRunResult> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");
    const file = await ctx.runQuery(internal.browserUseRuns.getFileInternal, {
      fileId: args.fileId,
    });
    if (!file || file.userId !== userId) throw new Error("Upload file not found");
    if (file.kind !== "upload_candidate" || file.status !== "available") {
      throw new Error("Upload file is not available");
    }
    if (!file.sessionId) throw new Error("Browser session not found");
    const session = await ctx.runQuery(internal.browserUseRuns.getSessionInternal, {
      sessionId: file.sessionId,
    });
    if (!session) throw new Error("Browser session not found");
    await ctx.runMutation(internal.browserUseRuns.updateRunFilesStatus, {
      fileId: args.fileId,
      status: "uploading",
    });
    try {
      return await startRunForSession({
        ctx,
        session,
        intent: "upload",
        extraInstruction: `Upload the prepared file named "${file.name}" from the workspace, then submit or confirm when required.`,
        uploadFileId: args.fileId,
        promptMessageId: file.promptMessageId,
      });
    } catch (error) {
      await ctx.runMutation(internal.browserUseRuns.updateRunFilesStatus, {
        fileId: args.fileId,
        status: "available",
      });
      throw error;
    }
  },
});

async function settleRun(ctx: any, run: BrowserRun, providerRun: any) {
  if (run.billingSettled || !run.reservationId) return;
  const providerCostUsd = Number(providerRun?.totalCostUsd ?? 0);
  const cost = Number.isFinite(providerCostUsd) && providerCostUsd >= 0 ? providerCostUsd : 0;
  const idempotencyKey = `browser:${String(run.reservationId)}`;
  await ctx.runMutation(internal.credits.enqueueSettlement, {
    reservationId: run.reservationId,
    userId: run.userId,
    providerCostUsd: cost,
    providerRef: run.providerRunId,
    usage: {
      totalInputTokens: providerRun?.totalInputTokens ?? null,
      totalOutputTokens: providerRun?.totalOutputTokens ?? null,
    },
    idempotencyKey,
  });
  await ctx.runMutation(internal.credits.settleReservation, {
    reservationId: run.reservationId,
    providerCostUsd: cost,
    providerRef: run.providerRunId,
    usage: { totalCostUsd: cost },
    idempotencyKey,
  });
  await ctx.runMutation(internal.browserUseRuns.updateRun, {
    runId: run._id,
    patch: { providerCostUsd: cost, billingSettled: true },
  });
}

async function markOutputIngestAttempted(ctx: any, run: BrowserRun) {
  await ctx.runMutation(internal.browserUseRuns.updateRun, {
    runId: run._id,
    patch: { outputIngestAttemptedAt: now() },
  });
}

async function appendNoOutputs(
  ctx: any,
  session: BrowserSession,
  run: BrowserRun,
  type: string,
  label: string,
  detail?: unknown,
) {
  await ctx.runMutation(internal.browserUseRuns.appendEvent, {
    userId: run.userId,
    threadId: run.threadId,
    sessionId: session._id,
    runId: run._id,
    type,
    label,
    detail,
  });
}

async function ingestRunOutputs(ctx: any, session: BrowserSession, run: BrowserRun) {
  if (!run.workspaceId) {
    await appendNoOutputs(
      ctx,
      session,
      run,
      "browser_use_no_workspace",
      "No Browser Use workspace to read.",
    );
    await markOutputIngestAttempted(ctx, run);
    return [];
  }
  let files: Array<{ path: string; bytes: Uint8Array; size: number }> = [];
  try {
    files = await downloadWorkspaceFilesTolerant({
      workspaceId: run.workspaceId,
      deadlineMs: URL_TOLERANCE_MS,
      pathHints: [".xlsx", ".xls", ".csv", ".pdf", ".txt", ".md", ".json", "output", "uploads", "sheet", "result"],
    });
  } catch (error) {
    await appendNoOutputs(
      ctx,
      session,
      run,
      "browser_use_no_outputs",
      "No output files found.",
      { error: error instanceof Error ? error.message : String(error) },
    );
    await markOutputIngestAttempted(ctx, run);
    return [];
  }

  if (files.length === 0) {
    await appendNoOutputs(ctx, session, run, "browser_use_no_outputs", "No output files found.");
    await markOutputIngestAttempted(ctx, run);
    return [];
  }

  let candidates = files.filter((file) => file.path);
  const relevant = candidates.filter((file) => isLikelyRelevantPath(file.path));
  if (relevant.length > 0) candidates = relevant;
  candidates = candidates.slice(0, MAX_INGEST_FILES);

  const outputs = await Promise.all(
    candidates.map(async (file) => {
      const name = sanitizeFileName(file.path.split(/[\\/]/).pop() || "output.bin");
      const key = artifactKey(run.userId, session._id, "outputs", file.path);
      await putToR2(key, file.bytes, guessContentType(name));
      return {
        key,
        name,
        size: file.size,
        sourcePath: file.path,
        mediaType: guessContentType(name),
      };
    }),
  );
  if (outputs.length > 0) {
    await ctx.runMutation(internal.browserUseRuns.appendFiles, {
      userId: run.userId,
      threadId: run.threadId,
      sessionId: session._id,
      runId: run._id,
      kind: "output",
      status: "available",
      files: outputs.map((output) => ({
        key: output.key,
        name: output.name,
        size: output.size,
        sourcePath: output.sourcePath,
        mediaType: output.mediaType,
      })),
    });
    await ctx.runMutation(internal.browserUseRuns.appendEvent, {
      userId: run.userId,
      threadId: run.threadId,
      sessionId: session._id,
      runId: run._id,
      type: "browser_use_outputs_ingested",
      label: `Browser saved ${outputs.length} output file${outputs.length === 1 ? "" : "s"}.`,
      detail: { outputs: outputs.map((output) => output.name) },
    });
  }
  await markOutputIngestAttempted(ctx, run);
  return outputs;
}

function classifyTerminal(providerRun: any) {
  const status = String(providerRun?.status ?? "").toLowerCase();
  const detail = `${providerRun?.error ?? ""} ${providerRun?.result ?? ""} ${JSON.stringify(providerRun?.output ?? "")}`.toLowerCase();
  const loginFail =
    detail.includes("invalid password") ||
    detail.includes("incorrect password") ||
    detail.includes("invalid credential") ||
    detail.includes("invalid login") ||
    detail.includes("wrong password") ||
    detail.includes("wrong email") ||
    detail.includes("authentication failed") ||
    detail.includes("login failed") ||
    detail.includes("could not log in") ||
    detail.includes("unable to log in") ||
    detail.includes("sign in failed");
  if (status === "cancelled" || status === "canceled") {
    return { status: "cancelled", phase: "cancelled", sessionStatus: "cancelled" as const, error: "Browser automation was cancelled." };
  }
  if (loginFail) {
    return { status: "failed", phase: "login_failed", sessionStatus: "failed" as const, error: truncateError(providerRun?.error || providerRun?.result, "Portal login failed") };
  }
  return {
    status: "failed",
    phase: "failed",
    sessionStatus: "failed" as const,
    error: truncateError(providerRun?.error || providerRun?.result, "Browser automation failed"),
  };
}

export const syncRunOnce = internalAction({
  args: { runId: v.id("browserUseRuns") },
  handler: async (ctx, args): Promise<SyncResult> => {
    let run = await ctx.runQuery(internal.browserUseRuns.getRunInternal, { runId: args.runId });
    if (!run) return { ok: false as const, reason: "not_found" };
    const currentRun = run;
    if (run.syncDisabled) return { ok: false as const, reason: "sync_disabled", runId: run._id };
    const session = await ctx.runQuery(internal.browserUseRuns.getSessionInternal, {
      sessionId: run.sessionId,
    });
    if (!session) return { ok: false as const, reason: "session_not_found", runId: run._id };

    if (isTerminalRunStatus(run.status)) {
      if (isSuccessRunStatus(currentRun.status) && !currentRun.outputIngestAttemptedAt) {
        await ingestRunOutputs(ctx, session, currentRun);
      }
      const files: BrowserFile[] = await ctx.runQuery(
        internal.browserUseRuns.listSessionFiles,
        { sessionId: session._id },
      );
      const outputs = files
        .filter(
          (file) =>
            file.runId === currentRun._id &&
            file.kind === "output" &&
            file.status === "available",
        )
        .map((file) => ({ key: file.key, name: file.name }));
      return {
        ok: true as const,
        runId: currentRun._id,
        status: currentRun.status,
        terminal: true,
        events: [],
        outputs,
        resultSummary: currentRun.resultSummary,
        error: currentRun.error,
      };
    }

    if (run.reservationId && !run.billingSettled) {
      await ctx.runMutation(internal.credits.heartbeatReservation, {
        reservationId: run.reservationId,
      });
    }

    const statusResponse = await getRunStatus(run.providerRunId);
    const status = String((statusResponse as any)?.status ?? (statusResponse as any)?.state ?? "").toLowerCase();
    let cursor = toEventCursor(run.eventCursor);
    const newEvents: Array<{ type: string; label: string; cursor?: number }> = [];
    const eventRows: Array<{
      cursor?: number;
      type: string;
      label: string;
      detail?: unknown;
    }> = [];
    try {
      const page = await drainRunEvents(run.providerRunId, cursor ?? null);
      cursor = typeof page.nextAfter === "number" ? page.nextAfter : cursor;
      for (const rawEvent of page.events) {
        const event = rawEvent as any;
        const type = String(event?.type ?? "browser_use_event");
        const label = eventLabel(type, event?.data);
        const eventCursor = toEventCursor(event?.cursor ?? event?.id);
        newEvents.push({ type, label, cursor: eventCursor });
        eventRows.push({
          cursor: eventCursor,
          type,
          label,
          detail: event?.data ?? null,
        });
      }
      if (eventRows.length > 0) {
        // Convex queues these writes and commits them in one transaction. Insert order preserves event order and cursor progress.
        await ctx.runMutation(internal.browserUseRuns.appendEvents, {
          userId: run.userId,
          threadId: run.threadId,
          sessionId: run.sessionId,
          runId: run._id,
          events: eventRows,
        });
      }
    } catch (error) {
      await ctx.runMutation(internal.browserUseRuns.appendEvent, {
        userId: run.userId,
        threadId: run.threadId,
        sessionId: run.sessionId,
        runId: run._id,
        type: "browser_use_event_sync_error",
        label: "Browser Use event sync failed.",
        detail: { error: error instanceof Error ? error.message : String(error) },
      });
    }

    await ctx.runMutation(internal.browserUseRuns.updateRun, {
      runId: run._id,
      patch: { status, eventCursor: cursor, lastSyncedAt: now() },
    });
    run = await ctx.runQuery(internal.browserUseRuns.getRunInternal, { runId: args.runId });
    if (!run) return { ok: false as const, reason: "not_found" };

    if (!isTerminalRunStatus(status)) {
      return { ok: true as const, runId: run._id, status, terminal: false, events: newEvents };
    }

    const providerRun = await getRun(run.providerRunId);
    const providerStatus = String((providerRun as any)?.status ?? status).toLowerCase();
    await settleRun(ctx, run, providerRun);

    if (isSuccessRunStatus(providerStatus)) {
      const resultSummary = truncateError(
        (providerRun as any)?.result ??
          (run.intent === "upload" ? "Upload completed." : "Completed"),
        "Completed",
      );
      await ctx.runMutation(internal.browserUseRuns.finishRun, {
        runId: run._id,
        status: providerStatus,
        phase: "completed",
        sessionStatus: "completed",
        resultSummary,
      });
      if (run.uploadFileId) {
        await ctx.runMutation(internal.browserUseRuns.updateRunFilesStatus, {
          fileId: run.uploadFileId,
          status: "completed",
        });
      }
      const outputs = await ingestRunOutputs(ctx, session, run);
      const label = outputs.length > 0
        ? `Browser finished with ${outputs.length} output file${outputs.length === 1 ? "" : "s"}.`
        : "Browser finished the task.";
      await ctx.runMutation(internal.browserUseRuns.appendEvent, {
        userId: run.userId,
        threadId: run.threadId,
        sessionId: run.sessionId,
        runId: run._id,
        type: "browser_use_completed",
        label,
        detail: { result: (providerRun as any)?.result ?? null },
      });
      return {
        ok: true as const,
        runId: run._id,
        status: providerStatus,
        terminal: true,
        events: newEvents,
        outputs: outputs.map((output) => ({ key: output.key, name: output.name })),
        resultSummary,
      };
    }

    const mapped = classifyTerminal(providerRun);
    await ctx.runMutation(internal.browserUseRuns.appendEvent, {
      userId: run.userId,
      threadId: run.threadId,
      sessionId: run.sessionId,
      runId: run._id,
      type: "browser_use_failed",
      label: mapped.status === "cancelled" ? "Browser Use was cancelled." : "Browser Use failed.",
      detail: { error: mapped.error },
    });
    await ctx.runMutation(internal.browserUseRuns.finishRun, {
      runId: run._id,
      status: mapped.status,
      phase: mapped.phase,
      sessionStatus: mapped.sessionStatus,
      error: mapped.error,
    });
    if (run.uploadFileId) {
      await ctx.runMutation(internal.browserUseRuns.updateRunFilesStatus, {
        fileId: run.uploadFileId,
        status: "available",
      });
    }
    return {
      ok: true as const,
      runId: run._id,
      status: mapped.status,
      terminal: true,
      events: newEvents,
      outputs: [],
      error: mapped.error,
    };
  },
});

async function cancelRunById(ctx: any, runId: Id<"browserUseRuns">): Promise<CancelResult> {
  const run = await ctx.runQuery(internal.browserUseRuns.getRunInternal, { runId });
  if (!run || run.billingSettled) return { ok: false as const };
  try {
    await cancelRun(run.providerRunId);
  } catch (error) {
    console.error("browser run cancel failed", error);
  }
  if (run.reservationId) {
    await ctx.runMutation(internal.credits.releaseReservation, {
      reservationId: run.reservationId,
      reason: "browser_cancelled",
    });
  }
  await ctx.runMutation(internal.browserUseRuns.finishRun, {
    runId,
    status: "cancelled",
    phase: "cancelled",
    sessionStatus: "cancelled",
    error: "Browser automation was cancelled.",
  });
  await ctx.runMutation(internal.browserUseRuns.appendEvent, {
    userId: run.userId,
    threadId: run.threadId,
    sessionId: run.sessionId,
    runId,
    type: "browser_use_cancelled",
    label: "Browser Use was cancelled.",
  });
  await ctx.runMutation(internal.browserUseRuns.updateRun, {
    runId,
    patch: { syncDisabled: true, billingSettled: Boolean(run.reservationId) },
  });
  return { ok: true as const };
}

export const cancelActiveRunForThread = internalAction({
  args: { userId: v.id("users"), threadId: v.string() },
  handler: async (ctx, args): Promise<CancelResult> => {
    const run = await ctx.runQuery(internal.browserUseRuns.getActiveRunForThread, {
      userId: args.userId,
      threadId: args.threadId,
    });
    if (!run) return { ok: false as const };
    return await cancelRunById(ctx, run._id);
  },
});

export const cancelBrowserRun = internalAction({
  args: { runId: v.id("browserUseRuns") },
  handler: async (ctx, args): Promise<CancelResult> => await cancelRunById(ctx, args.runId),
});

export const cancelRunForBilling = internalAction({
  args: { runId: v.string() },
  handler: async (_ctx, args): Promise<CancelResult> => {
    try {
      await cancelRun(args.runId);
      return { ok: true as const };
    } catch (error) {
      console.error("browser run billing cancel failed", error);
      return { ok: false as const };
    }
  },
});

export const getWorkspaceDownloadUrl = action({
  args: { fileId: v.id("browserUseFiles") },
  handler: async (ctx, args): Promise<{ url: string; name: string }> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    const file = (await ctx.runQuery(
      internal.browserUseRuns.getFileInternal,
      { fileId: args.fileId },
    )) as BrowserFile | null;
    if (!file || file.userId !== userId) throw new Error("File not found");
    if (file.kind !== "output" || file.status !== "available") {
      throw new Error("File is not available");
    }
    // Agent-edited copies (edit_file without a Browser Use session) have no
    // workspace; the client falls back to downloading from storage.
    if (!file.sessionId) throw new Error("Workspace not found");

    const session = (await ctx.runQuery(
      internal.browserUseRuns.getSessionInternal,
      { sessionId: file.sessionId },
    )) as BrowserSession | null;
    if (!session || session.userId !== userId || !session.workspaceId) {
      throw new Error("Workspace not found");
    }

    const desiredPath = file.sourcePath ?? file.name;
    const desiredName = desiredPath.split("/").pop() ?? desiredPath;
    const entries = await listAllWorkspaceFiles(session.workspaceId, true);

    for (const entry of entries) {
      const entryPath = String(
        (entry as any).path ??
          (entry as any).name ??
          (entry as any).filename ??
          "",
      );
      const entryName = entryPath.split("/").pop() ?? entryPath;
      if (
        entryPath !== desiredPath &&
        entryName !== desiredName &&
        entryName !== file.name
      ) {
        continue;
      }

      const rawUrl = (entry as any).url ?? (entry as any).downloadUrl;
      if (typeof rawUrl !== "string" || rawUrl.length === 0) continue;

      let parsed: URL;
      try {
        parsed = new URL(rawUrl);
      } catch {
        continue;
      }
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") continue;
      return { url: parsed.toString(), name: file.name };
    }

    throw new Error("Workspace file not found");
  },
});
