import { createTool } from "@convex-dev/agent";
import { z } from "zod/v3";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

const inputFileSchema = z.object({
  key: z.string(),
  name: z.string(),
  size: z.number().optional(),
});

const POLL_INTERVAL_MS = 4000;
const MAX_RUN_WAIT_MS = 10 * 60 * 1000;

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const done = () => {
      if (signal) signal.removeEventListener("abort", onAbort);
      resolve();
    };
    const onAbort = () => {
      clearTimeout(timer);
      done();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function toErrorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export const browserUseTool = createTool({
  description:
    "Run Browser Use automation on the teacher's linked portal. " +
    "Use this for every browser task, portal check, download, upload preparation, or chained browser step. " +
    "Use goal for a new browser task and sessionId to continue an existing session. " +
    "The tool starts the run, shows short progress updates while it runs, and stops the run if the teacher cancels or the wait expires. " +
    "Return the tool result before giving a final answer about portal work.",
  inputSchema: z.object({
    goal: z.string().optional().describe("Natural-language goal for a new browser task"),
    sessionId: z.string().optional().describe("Existing Browser Use session id for a continuation"),
    attachments: z
      .array(inputFileSchema)
      .optional()
      .describe("Relevant workspace files or chat attachments for this task"),
    stageInputKeys: z
      .array(z.string())
      .optional()
      .describe("R2 keys to stage into the Browser Use workspace before the run"),
    extraInstruction: z
      .string()
      .optional()
      .describe("Additional instruction for this run or continuation"),
  }),
  execute: async function* (ctx, input, options): AsyncGenerator<string> {
    if (!ctx.userId) {
      yield JSON.stringify({ error: "Not authenticated. Ask the teacher to sign in." });
      return;
    }
    if (!input.goal?.trim() && !input.sessionId) {
      yield JSON.stringify({ error: "Browser work needs a goal or an existing sessionId." });
      return;
    }

    const userId = ctx.userId as Id<"users">;
    const workspace = await ctx.runQuery(internal.workspace.getStatusByUserId, { userId });
    if (!workspace || workspace.status !== "connected") {
      yield JSON.stringify({
        error:
          "Cannot start browser work: no connected portal account is linked. Ask the teacher to open the workspace form and link the portal account.",
      });
      return;
    }

    if (input.attachments && input.attachments.length > 0) {
      for (const file of input.attachments) {
        const owner = await ctx.runQuery(
          internal.agentFilesDb.resolveFileOwnership,
          { key: file.key, userId },
        );
        if (owner === null) {
          yield JSON.stringify({
            error: "Access denied: that file is not in your workspace.",
          });
          return;
        }
      }
    }

    let sessionId: Id<"browserUseSessions">;
    if (input.sessionId) {
      const session = await ctx.runQuery(internal.browserUseRuns.getSessionForUser, {
        sessionId: input.sessionId as Id<"browserUseSessions">,
        userId,
      });
      if (!session) {
        yield JSON.stringify({ error: "Browser session not found in your workspace." });
        return;
      }
      sessionId = session._id;
    } else {
      sessionId = await ctx.runMutation(internal.browserUseRuns.createSession, {
        userId,
        threadId: ctx.threadId,
        adapterId: workspace.adapterId,
        portalUrl: workspace.portalUrl,
        goal: input.goal as string,
      });
    }

    if (input.attachments && input.attachments.length > 0) {
      await ctx.runMutation(internal.browserUseRuns.appendFiles, {
        userId,
        threadId: ctx.threadId,
        sessionId,
        kind: "input",
        status: "available",
        files: input.attachments.map((file) => ({
          key: file.key,
          name: file.name,
          size: file.size,
        })),
      });
    }

    let started: {
      runId: Id<"browserUseRuns">;
      sessionId: Id<"browserUseSessions">;
      providerRunId: string;
    };
    try {
      started = await ctx.runAction(internal.browserUseJobs.startPortalJob, {
        sessionId,
        intent: "portal_task",
        extraInstruction: input.extraInstruction,
        stageInputKeys: input.stageInputKeys,
      });
    } catch (error) {
      yield JSON.stringify({ error: `Browser Use could not start: ${toErrorText(error)}` });
      return;
    }

    const stopRun = async () => {
      try {
        if (ctx.threadId) {
          await ctx.runAction(internal.browserUseJobs.cancelActiveRunForThread, {
            userId,
            threadId: ctx.threadId,
          });
        } else {
          await ctx.runAction(internal.browserUseJobs.cancelBrowserRun, {
            runId: started.runId,
          });
        }
      } catch {
        return;
      }
    };

    yield JSON.stringify({
      progress: "Browser Use started.",
      sessionId,
      runId: started.runId,
      providerRunId: started.providerRunId,
    });

    let lastProgress = "Browser Use started.";
    const deadline = Date.now() + MAX_RUN_WAIT_MS;

    while (true) {
      if (options.abortSignal?.aborted) {
        await stopRun();
        yield JSON.stringify({
          sessionId,
          runId: started.runId,
          status: "cancelled",
          error: "Browser work was stopped.",
        });
        return;
      }

      let sync:
        | { ok: false; reason: string }
        | {
            ok: true;
            status: string;
            terminal: boolean;
            events?: Array<{ label?: string }>;
            outputs?: Array<{ key: string; name: string }>;
            resultSummary?: string;
            error?: string;
          };
      try {
        sync = await ctx.runAction(internal.browserUseJobs.syncRunOnce, {
          runId: started.runId,
        });
      } catch {
        yield JSON.stringify({
          progress: "Browser Use status check failed. Retrying.",
          sessionId,
          runId: started.runId,
        });
        await sleep(POLL_INTERVAL_MS, options.abortSignal);
        continue;
      }

      if (!sync.ok) {
        yield JSON.stringify({
          sessionId,
          runId: started.runId,
          status: "sync_failed",
          error: `Browser Use status sync failed: ${sync.reason}`,
        });
        return;
      }

      const latestLabel = sync.events
        ?.map((event) => event.label)
        .filter((label): label is string => typeof label === "string")
        .pop();
      if (latestLabel && latestLabel !== lastProgress) {
        lastProgress = latestLabel;
        yield JSON.stringify({
          progress: latestLabel,
          sessionId,
          runId: started.runId,
          status: sync.status,
        });
      }

      if (sync.terminal) {
        yield JSON.stringify({
          sessionId,
          runId: started.runId,
          status: sync.status,
          outputs: sync.outputs ?? [],
          resultSummary: sync.resultSummary,
          ...(sync.error ? { error: sync.error } : {}),
        });
        return;
      }

      if (Date.now() >= deadline) {
        await stopRun();
        yield JSON.stringify({
          sessionId,
          runId: started.runId,
          status: "cancelled",
          error: "Browser Use took too long and was stopped.",
        });
        return;
      }

      await sleep(POLL_INTERVAL_MS, options.abortSignal);
    }
  },
});

export const readFileTool = createTool({
  description:
    "Read a parseable file from the teacher's workspace and return its content as text " +
    "(spreadsheets/CSV/txt/md/json/log). Spreadsheet rows include A1 cell addresses. Pass a storage key. " +
    "PDFs/images attached in chat are understood directly by the assistant (no read_file needed). " +
    "Unsupported/unreadable binaries: ask the teacher for a readable export; never guess.",
  inputSchema: z.object({
    key: z.string().describe("R2 storage key of the file to read"),
    name: z.string().optional().describe("Filename hint (improves type detection)"),
  }),
  execute: async (ctx, input): Promise<string> => {
    if (!ctx.userId) return "Not authenticated.";
    return await ctx.runAction(internal.agentFiles.readFileAction, {
      key: input.key,
      name: input.name,
      userId: ctx.userId as Id<"users">,
    });
  },
});

export const editFileTool = createTool({
  description:
    "Apply cell edits to a spreadsheet (.xlsx/.csv) by A1 notation " +
    '(e.g. {"cell":"C7","value":32}). The result is saved as a NEW file — ' +
    "supply a clear, descriptive outputName (keep the original extension); the original file is never modified. " +
    "Use prepare_upload_candidate separately when an upload is intended. Never invent values.",
  inputSchema: z.object({
    key: z.string().describe("R2 storage key of the file to edit"),
    edits: z.array(
      z.object({
        cell: z.string().describe("A1 notation, e.g. C7"),
        value: z.union([z.string(), z.number(), z.null()]),
      }),
    ),
    sessionId: z
      .string()
      .optional()
      .describe("Browser Use session id when saving an upload candidate"),
    name: z.string().optional().describe("Filename hint"),
    outputName: z
      .string()
      .optional()
      .describe(
        "Descriptive filename for the NEW edited file, keeping the original extension (e.g. budget_final.xlsx). Do not reuse the original name.",
      ),
  }),
  execute: async (ctx, input): Promise<string> => {
    if (!ctx.userId) return "Not authenticated.";
    return await ctx.runAction(internal.agentFiles.editFileAction, {
      key: input.key,
      edits: input.edits,
      sessionId: input.sessionId,
      threadId: ctx.threadId,
      name: input.name,
      outputName: input.outputName,
      userId: ctx.userId as Id<"users">,
    });
  },
});

export const prepareUploadCandidateTool = createTool({
  description:
    "Mark an existing workspace file as the upload candidate for teacher approval. " +
    "Use this only when the correct file and upload target are clear. " +
    "The teacher approves with Proceed in the Files card; the assistant never uploads.",
  inputSchema: z.object({
    key: z.string().describe("R2 storage key of the file to upload"),
    sessionId: z.string().optional().describe("Browser Use session id"),
    name: z.string().optional(),
  }),
  execute: async (ctx, input): Promise<string> => {
    if (!ctx.userId) return "Not authenticated.";
    return await ctx.runAction(internal.agentFiles.setUploadCandidateAction, {
      key: input.key,
      sessionId: input.sessionId,
      threadId: ctx.threadId,
      name: input.name,
      userId: ctx.userId as Id<"users">,
    });
  },
});

export const agentTools = {
  browser_use: browserUseTool,
  read_file: readFileTool,
  edit_file: editFileTool,
  prepare_upload_candidate: prepareUploadCandidateTool,
};
