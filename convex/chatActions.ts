"use node";

import { generateText, type ModelMessage } from "ai";
import type { ActionCtx } from "./_generated/server";
import { internalAction } from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { components } from "./_generated/api";
import ExcelJS from "exceljs";
import Papa from "papaparse";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { abortStream, getThreadMetadata, saveMessage } from "@convex-dev/agent";
import { createBillingAgent, TITLE_INSTRUCTIONS, cleanTitle } from "./agent";
import { createR2Client, getR2Config } from "./r2";
import {
  MAX_IMAGE_ATTACHMENT_BYTES,
  isImageAttachment,
  isPdfAttachment,
  isSpreadsheetAttachment,
} from "../lib/attachments";
import { zaiChargeUsd } from "../lib/billing";
import { pdfFilePart, zaiModel } from "./zai";

type Attachment = {
  key: string;
  name: string;
  mediaType: string;
  size: number;
};

const MODEL_FILE_URL_TTL_SECONDS = 15 * 60;

function columnLabel(index: number): string {
  let label = "";
  let remaining = index;
  while (remaining > 0) {
    const remainder = (remaining - 1) % 26;
    label = String.fromCharCode(65 + remainder) + label;
    remaining = Math.floor((remaining - 1) / 26);
  }
  return label;
}

async function signObjectReadUrl(attachment: Attachment): Promise<string> {
  const config = getR2Config();
  if (!config) throw new Error("R2 is not configured");
  const filename = attachment.name.replace(/[^a-zA-Z0-9._-]/g, "_") || "file";
  return getSignedUrl(
    createR2Client(config),
    new GetObjectCommand({
      Bucket: config.bucket,
      Key: attachment.key,
      ResponseContentDisposition: `inline; filename="${filename}"`,
    }),
    { expiresIn: MODEL_FILE_URL_TTL_SECONDS },
  );
}

export async function fetchObjectBytes(key: string): Promise<Uint8Array> {
  const config = getR2Config();
  if (!config) throw new Error("R2 is not configured");
  const response = await createR2Client(config).send(
    new GetObjectCommand({ Bucket: config.bucket, Key: key }),
  );
  const body = response.Body;
  if (!body) throw new Error(`Empty object for ${key}`);
  return new Uint8Array(await body.transformToByteArray());
}

export async function spreadsheetToText(
  buffer: Buffer,
  name: string,
): Promise<string> {
  if (/\.(csv|tsv)$/i.test(name)) {
    const lines: string[] = [`# File: ${name}`];
    const parsed = Papa.parse<string[]>(buffer.toString("utf8"), {
      skipEmptyLines: "greedy",
    });
    for (const [rowIndex, row] of parsed.data.entries()) {
      const rowNumber = rowIndex + 1;
      const cells = (row ?? []).map(
        (cell, columnIndex) =>
          `${columnLabel(columnIndex + 1)}${rowNumber}=${String(cell ?? "")}`,
      );
      if (cells.length > 0) lines.push(`R${rowNumber}: ${cells.join(" | ")}`);
    }
    return lines.join("\n");
  }
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(
    buffer as unknown as Parameters<typeof workbook.xlsx.load>[0],
  );
  const lines: string[] = [`# File: ${name}`];
  workbook.eachSheet((sheet) => {
    lines.push(`\n## Sheet: ${sheet.name}`);
    sheet.eachRow({ includeEmpty: false }, (row) => {
      const cells: string[] = [];
      row.eachCell({ includeEmpty: false }, (cell) => {
        const value = cell.value;
        if (value === null || value === undefined) return;
        let text: string | null = null;
        if (typeof value === "object" && value !== null) {
          if ("text" in value && value.text !== null) {
            text = String(value.text);
          } else if ("richText" in value && Array.isArray(value.richText)) {
            text = value.richText.map((part) => String(part.text ?? "")).join("");
          } else if ("result" in value) {
            text = String(value.result);
          } else if (value instanceof Date) {
            text = value.toISOString().slice(0, 10);
          } else if ("hyperlink" in value && "text" in value) {
            text = String(value.text);
          }
        } else {
          text = String(value);
        }
        if (text !== null) cells.push(`${cell.address}=${text}`);
      });
      if (cells.length > 0) lines.push(`R${row.number}: ${cells.join(" | ")}`);
    });
  });
  return lines.join("\n");
}

type UserContent = Extract<ModelMessage, { role: "user" }>["content"];

type AttachmentGroups = {
  pdfMessages: ModelMessage[];
  imageMessages: ModelMessage[];
  textMessages: ModelMessage[];
};

export async function buildAttachmentMessages(
  attachments: Attachment[],
  readBytes: (key: string) => Promise<Uint8Array> = fetchObjectBytes,
): Promise<AttachmentGroups> {
  const pdfParts: UserContent = [];
  const imageParts: UserContent = [];
  const textChunks: string[] = [];

  const results = await Promise.all(
    attachments.map(async (attachment) => {
      if (isSpreadsheetAttachment(attachment)) {
        const bytes = await readBytes(attachment.key);
        const text = await spreadsheetToText(Buffer.from(bytes), attachment.name);
        return { kind: "text" as const, text };
      }

      if (isPdfAttachment(attachment)) {
        const bytes = await readBytes(attachment.key);
        return {
          kind: "pdf" as const,
          part: pdfFilePart(bytes, attachment.name),
        };
      } else if (isImageAttachment(attachment)) {
        if (attachment.size <= MAX_IMAGE_ATTACHMENT_BYTES) {
          const bytes = await readBytes(attachment.key);
          return {
            kind: "image" as const,
            part: {
              type: "file" as const,
              data: new Uint8Array(bytes),
              mediaType: attachment.mediaType,
              filename: attachment.name,
            },
          };
        }
        try {
          const url = await signObjectReadUrl(attachment);
          return {
            kind: "image" as const,
            part: {
              type: "file" as const,
              data: { type: "url" as const, url: new URL(url) },
              mediaType: attachment.mediaType,
              filename: attachment.name,
            },
          };
        } catch (error) {
          console.error("attachment url signing failed", {
            key: attachment.key,
            error,
          });
        }
      }

      return {
        kind: "note" as const,
        note: `[Attached file: ${attachment.name} (${attachment.mediaType}, ${attachment.size} bytes) - not readable inline]`,
      };
    }),
  );

  for (const result of results) {
    if (result.kind === "text") {
      textChunks.push(result.text);
    } else if (result.kind === "pdf") {
      pdfParts.push(result.part);
    } else if (result.kind === "image") {
      imageParts.push(result.part);
    } else {
      textChunks.push(result.note);
    }
  }

  const pdfMessages: ModelMessage[] = [];
  const imageMessages: ModelMessage[] = [];
  const textMessages: ModelMessage[] = [];
  if (pdfParts.length > 0) {
    pdfMessages.push({ role: "user", content: pdfParts });
  }
  if (imageParts.length > 0) {
    imageMessages.push({ role: "user", content: imageParts });
  }
  if (textChunks.length > 0) {
    textMessages.push({
      role: "user",
      content: `Attached file contents:\n\n${textChunks.join("\n\n")}`,
    });
  }
  return { pdfMessages, imageMessages, textMessages };
}

async function readPromptText(
  ctx: ActionCtx,
  messageId: string,
): Promise<string> {
  const messages = await ctx.runQuery(components.agent.messages.getMessagesByIds, {
    messageIds: [messageId],
  });
  const content = messages[0]?.message?.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => ("text" in part && typeof part.text === "string" ? part.text : ""))
    .join("");
}

export const generateReply = internalAction({
  args: {
    threadId: v.string(),
    promptMessageId: v.string(),
    attachments: v.array(
      v.object({
        key: v.string(),
        name: v.string(),
        mediaType: v.string(),
        size: v.number(),
      }),
    ),
    userId: v.id("users"),
    reservationId: v.id("usageReservations"),
    reservationKey: v.string(),
    holdKobo: v.number(),
    customToolHolds: v.optional(
      v.array(
        v.object({
          reservationId: v.id("usageReservations"),
          attachmentKey: v.string(),
        }),
      ),
    ),
    fileEditTarget: v.optional(
      v.object({ name: v.string(), key: v.string() }),
    ),
  },
  handler: async (ctx, args) => {
    let turnStatus: "completed" | "failed" | "cancelled" = "completed";
    let startedAt: number | null = null;
    const streamState = { finalizedByAgent: false };
    let providerCostUsd = 0;
    const customToolHolds = args.customToolHolds ?? [];
    const releaseCustomToolHolds = async (reason: string) => {
      if (customToolHolds.length === 0) return;
      await ctx.runMutation(internal.credits.releaseReservations, {
        reservationIds: customToolHolds.map((hold) => hold.reservationId),
        reason,
      });
    };
    const settleCustomToolHolds = async () => {
      if (customToolHolds.length === 0) return;
      await ctx.runMutation(internal.credits.settleCustomToolHolds, {
        holds: customToolHolds.map((hold) => ({
          reservationId: hold.reservationId,
          providerRef: args.promptMessageId,
          usage: {
            promptMessageId: args.promptMessageId,
            toolName: "spreadsheet_parse",
            attachmentKey: hold.attachmentKey,
          },
          idempotencyKey: `custom_tool:${hold.reservationId}`,
        })),
      });
    };
    try {
      if (
        await ctx.runQuery(internal.chat.isTurnCancelled, {
          promptMessageId: args.promptMessageId,
        })
      ) {
        turnStatus = "cancelled";
        await ctx.runMutation(internal.credits.releaseReservation, {
          reservationId: args.reservationId,
          reason: "cancelled_before_start",
        });
        await releaseCustomToolHolds("cancelled_before_start");
        return;
      }
      const attachmentMessages =
        args.attachments.length > 0
          ? await buildAttachmentMessages(args.attachments)
          : { pdfMessages: [], imageMessages: [], textMessages: [] };
      await settleCustomToolHolds();

      startedAt = await ctx.runMutation(internal.chat.recordTurnStarted, {
        threadId: args.threadId,
        promptMessageId: args.promptMessageId,
      });

      const recordUsage = async (usage: unknown) => {
        providerCostUsd += zaiChargeUsd(usage);
        await ctx.runMutation(internal.credits.enqueueSettlement, {
          reservationId: args.reservationId,
          userId: args.userId,
          providerCostUsd,
          providerRef: args.promptMessageId,
          usage,
          idempotencyKey: `chat:${args.reservationKey}`,
        });
      };
      const billingAgent = createBillingAgent(
        async (_ctx, { usage }) => recordUsage(usage),
      );

      const pdfAnalysisMessages: ModelMessage[] = [];
      if (attachmentMessages.pdfMessages.length > 0) {
        const promptText = await readPromptText(ctx, args.promptMessageId);
        const pdfResult = await generateText({
          model: zaiModel(),
          instructions:
            "Read the attached PDFs and extract all information needed to answer the user's request. Preserve exact names, numbers, dates, and relationships. Never invent missing information. If the PDFs are unreadable, say so plainly.",
          messages: [
            ...attachmentMessages.pdfMessages,
            { role: "user", content: `User request: ${promptText}` },
          ],
          temperature: 0,
          maxOutputTokens: 8192,
          providerOptions: { zai: { reasoningEffort: "low" } },
        });
        await recordUsage(pdfResult.usage);
        const analysis = pdfResult.text.trim();
        if (!analysis) throw new Error("PDF analysis returned no text");
        pdfAnalysisMessages.push({
          role: "user",
          content: `PDF contents for this request:\n\n${analysis}`,
        });
      }

      const fileEditMessages: ModelMessage[] = args.fileEditTarget
        ? [
            {
              role: "user",
              content: `Workspace file selected for editing: ${args.fileEditTarget.name} [key:${args.fileEditTarget.key}]`,
            },
          ]
        : [];
      const streamMessages = [
        ...fileEditMessages,
        ...attachmentMessages.textMessages,
        ...pdfAnalysisMessages,
        ...attachmentMessages.imageMessages,
      ];

      // Stream-phase errors are handled by the Agent itself: its internal
      // onError finalizes the pending assistant message as "failed" (or
      // materializes partial output) and marks the stream "aborted". Our
      // onError callback runs after that cleanup, so it tells us whether
      // the failure belongs to the stream phase.
      const result = await billingAgent.streamText(
        ctx,
        { threadId: args.threadId },
        {
          promptMessageId: args.promptMessageId,
          messages: streamMessages,
          onError: () => {
            streamState.finalizedByAgent = true;
          },
        },
        { saveStreamDeltas: true },
      );
      if (result.order !== undefined) {
        await ctx.runMutation(internal.credits.recordReservationProviderRef, {
          reservationId: args.reservationId,
          providerRef: args.promptMessageId,
          order: result.order,
        });
      }
      if (
        await ctx.runQuery(internal.chat.isTurnCancelled, {
          promptMessageId: args.promptMessageId,
        })
      ) {
        if (result.order !== undefined) {
          await abortStream(ctx, components.agent, {
            threadId: args.threadId,
            order: result.order,
            reason: "User cancelled",
          });
        }
        turnStatus = "cancelled";
      } else {
        await result.consumeStream();
      }
    } catch (error) {
      const wasCancelled = await ctx.runQuery(
        internal.chat.isTurnCancelled,
        { promptMessageId: args.promptMessageId },
      );
      if (wasCancelled) {
        turnStatus = "cancelled";
      } else {
        turnStatus = "failed";
        const reason =
          error instanceof Error ? error.message : "Unknown error";
        console.error("generateReply failed", {
          threadId: args.threadId,
          error,
        });
        // Failures the Agent has already finalized need nothing more done.
        // Only pre-stream failures (attachment prep, generation setup) leave
        // the thread without any assistant message — surface those ourselves.
        if (!streamState.finalizedByAgent) {
          try {
            await saveMessage(ctx, components.agent, {
              threadId: args.threadId,
              agentName: "Officeworker Assistant",
              message: {
                role: "assistant",
                content:
                  `Something went wrong while preparing your message ` +
                  `(${reason}). Your message is saved exactly as you sent it — ` +
                  "just resend it to try again.",
              },
            });
          } catch (saveError) {
            console.error("failed to save error message", saveError);
          }
        }
      }
    } finally {
      try {
        await ctx.runMutation(internal.chat.reindexThreadSearch, {
          threadId: args.threadId,
        });
      } catch (reindexError) {
        console.error("failed to reindex thread search", reindexError);
      }
      if (startedAt !== null) {
        await ctx.runMutation(internal.chat.recordTurnFinished, {
          promptMessageId: args.promptMessageId,
          finishedAt: Date.now(),
          status: turnStatus,
        });
      }
      await releaseCustomToolHolds("generate_reply_finished");
      await ctx.runMutation(internal.credits.enqueueSettlement, {
        reservationId: args.reservationId,
        userId: args.userId,
        providerCostUsd,
        providerRef: args.promptMessageId,
        usage: { promptMessageId: args.promptMessageId, status: turnStatus },
        idempotencyKey: `chat:${args.reservationKey}`,
      });
      await ctx.runMutation(internal.credits.settleReservation, {
        reservationId: args.reservationId,
        providerCostUsd,
        providerRef: args.promptMessageId,
        usage: { promptMessageId: args.promptMessageId, status: turnStatus },
        idempotencyKey: `chat:${args.reservationKey}`,
      });
    }
  },
});

export const generateThreadTitle = internalAction({
  args: {
    threadId: v.string(),
    promptText: v.string(),
    promptMessageId: v.optional(v.string()),
    expectedPrompt: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await maybeGenerateTitle(ctx, {
      threadId: args.threadId,
      promptText: args.promptText,
      promptMessageId: args.promptMessageId,
      expectedPrompt: args.expectedPrompt,
    });
  },
});

const GREETING_ONLY =
  /^(hi|hello|hey|hey there|hi there|good morning|good afternoon|good evening|yo|hola|thanks|thank you|ok|okay|yes|hmm|dear sir|dear ma|how far)[!.]*$/i;

type MaybeGenerateTitleArgs = {
  threadId: string;
  promptText: string;
  promptMessageId?: string;
  expectedPrompt?: string;
};

async function maybeGenerateTitle(
  ctx: ActionCtx,
  args: MaybeGenerateTitleArgs,
): Promise<void> {
  const { threadId, promptText } = args;
  try {
    const metadata = await getThreadMetadata(ctx, components.agent, {
      threadId,
    });
    if (metadata.title) return;

    const fallback = promptText.slice(0, 50).trim() || "New chat";

    const wordCount = promptText.trim().split(/\s+/).filter(Boolean).length;
    if (wordCount < 3 || GREETING_ONLY.test(promptText.trim())) {
      await applyTitle(ctx, args, fallback);
      return;
    }

    const contextText = `User: ${promptText.slice(0, 1000)}`;

    const title = await generateTitleText(contextText)
      .then((generated) => cleanTitle(generated, fallback))
      .catch(() => fallback);

    await applyTitle(ctx, args, title);
  } catch (error) {
    console.error("title generation failed", error);
  }
}

async function generateTitleText(contextText: string): Promise<string> {
  const result = await generateText({
    model: zaiModel(),
    instructions: TITLE_INSTRUCTIONS,
    prompt: contextText.slice(0, 2000),
    temperature: 0.2,
    providerOptions: {
      zai: { reasoningEffort: "low" },
    },
  });
  if (!result.text) throw new Error("empty title output");
  return result.text;
}

// Non-destructive write: re-check the title right before applying so a
// concurrently generated/manual title always wins (industry setTitleIfNull).
async function applyTitle(
  ctx: ActionCtx,
  args: MaybeGenerateTitleArgs,
  title: string,
): Promise<boolean> {
  const applied = await ctx.runMutation(internal.chat.applyThreadTitle, {
    threadId: args.threadId,
    title,
    promptMessageId: args.promptMessageId,
    expectedPrompt: args.expectedPrompt,
  });
  return applied;
}
