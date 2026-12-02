"use node";

import ExcelJS from "exceljs";
import Papa from "papaparse";
import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction, type ActionCtx } from "./_generated/server";
import type { FileOwner } from "./agentFilesDb";
import { createR2Client, getR2Config } from "./r2";
import { documentsKey } from "./fileKinds";
import { spreadsheetToText } from "./chatActions";

const MAX_READ_CHARS = 100_000;

async function r2Get(key: string): Promise<Uint8Array> {
  const config = getR2Config();
  if (!config) throw new Error("R2 is not configured");
  const response = await createR2Client(config).send(
    new GetObjectCommand({ Bucket: config.bucket, Key: key }),
  );
  const body = response.Body;
  if (!body) throw new Error(`Empty R2 object: ${key}`);
  return new Uint8Array(await body.transformToByteArray());
}

async function r2Put(key: string, bytes: Uint8Array, contentType: string): Promise<void> {
  const config = getR2Config();
  if (!config) throw new Error("R2 is not configured");
  await createR2Client(config).send(
    new PutObjectCommand({
      Bucket: config.bucket,
      Key: key,
      Body: bytes,
      ContentType: contentType,
    }),
  );
}

function baseName(key: string, name?: string): string {
  if (name && name.trim()) return name.trim();
  return key.split("/").pop() ?? key;
}

function truncate(text: string, label: string): string {
  if (text.length <= MAX_READ_CHARS) return text;
  return (
    text.slice(0, MAX_READ_CHARS) +
    `\n\n[Truncated: showing the first ${MAX_READ_CHARS} characters of ${text.length.toLocaleString()} in ${label}. Ask about specific rows, columns, or sections instead of the whole file.]`
  );
}

function readErrorMessage(name: string): string {
  if (/\.pdf$/i.test(name)) {
    return `${name} is a PDF — PDFs/images attached in chat are understood directly by the assistant. If this file is not in the chat, ask the teacher to attach it or export a readable form.`;
  }
  if (/\.(png|jpe?g|webp|heic|gif)$/i.test(name)) {
    return `${name} is an image — images attached in chat are understood directly by the assistant. If this file is not in the chat, ask the teacher to attach it or export a readable form.`;
  }
  if (/\.(docx?|pptx?|odt|rtf)$/i.test(name)) {
    return `${name} is a document format that cannot be parsed as text here. Ask the teacher to attach it to chat if viewable, or export it to a readable form (CSV/XLSX/TXT).`;
  }
  return `${name} is not a parseable/readable text or spreadsheet file. Ask the teacher to provide a readable export if needed; do not guess.`;
}

function guessContentType(name: string): string {
  if (/\.xlsx$/i.test(name)) return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  if (/\.xls$/i.test(name)) return "application/vnd.ms-excel";
  if (/\.(csv|tsv)$/i.test(name)) return "text/csv";
  return "application/octet-stream";
}

type TargetSessionResult =
  | { ok: true; sessionId: Id<"browserUseSessions"> | null }
  | { ok: false; error: string };

async function resolveTargetSession(
  ctx: Pick<ActionCtx, "runQuery">,
  args: { sessionId?: string; threadId?: string; userId: Id<"users"> },
  owner: FileOwner,
): Promise<TargetSessionResult> {
  if (!args.sessionId) return { ok: true, sessionId: null };
  const session = (await ctx.runQuery(internal.agentFilesDb.getBrowserSessionForUser, {
    sessionId: args.sessionId,
    userId: args.userId,
  })) as { _id: Id<"browserUseSessions"> } | null;
  if (!session) return { ok: false, error: "Browser session not found in your workspace." };
  if (owner?.kind === "browserFile" && owner.sessionId !== session._id) {
    return { ok: false, error: "That file belongs to a different Browser Use session." };
  }
  return { ok: true, sessionId: session._id };
}

export const readFileAction = internalAction({
  args: { key: v.string(), name: v.optional(v.string()), userId: v.id("users") },
  handler: async (ctx, args): Promise<string> => {
    const owner = (await ctx.runQuery(internal.agentFilesDb.resolveFileOwnership, {
      key: args.key,
      userId: args.userId,
    })) as FileOwner;
    if (owner === null) {
      return "Access denied: that file is not in your workspace.";
    }

    const name = baseName(args.key, args.name);
    if (/\.(xlsx|xls|csv|tsv)$/i.test(name)) {
      const bytes = await r2Get(args.key);
      const text = await spreadsheetToText(Buffer.from(bytes), name);
      return truncate(text, name);
    }
    if (/\.(txt|md|json|log)$/i.test(name)) {
      const bytes = await r2Get(args.key);
      return truncate(Buffer.from(bytes).toString("utf8"), name);
    }
    return readErrorMessage(name);
  },
});

/**
 * Builds the name for the agent-created edited copy. The agent supplies the
 * name via outputName; when missing, fall back to "{base} (edited){ext}".
 * The output always keeps the original file's extension.
 */
function buildEditedFileName(originalName: string, outputName?: string): string {
  const dotIndex = originalName.lastIndexOf(".");
  const ext = dotIndex > 0 ? originalName.slice(dotIndex) : "";
  const baseName = dotIndex > 0 ? originalName.slice(0, dotIndex) : originalName;
  const fallback = `${baseName || originalName} (edited)${ext}`;
  const candidate = outputName?.trim().split(/[\\/]/).pop()?.trim();
  if (!candidate) return fallback;
  if (ext && !candidate.toLowerCase().endsWith(ext.toLowerCase())) {
    return `${candidate}${ext}`;
  }
  return candidate;
}

export const editFileAction = internalAction({
  args: {
    key: v.string(),
    edits: v.array(
      v.object({
        cell: v.string(),
        value: v.union(v.string(), v.number(), v.null()),
      }),
    ),
    name: v.optional(v.string()),
    outputName: v.optional(v.string()),
    userId: v.id("users"),
    sessionId: v.optional(v.string()),
    threadId: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<string> => {
    if (args.edits.length === 0) return "No edits provided.";
    const cellPattern = /^[A-Za-z]{1,3}[1-9][0-9]{0,6}$/;
    for (const edit of args.edits) {
      if (!cellPattern.test(edit.cell)) {
        return `Invalid cell reference "${edit.cell}" — use A1 notation like C7.`;
      }
    }

    const owner = (await ctx.runQuery(internal.agentFilesDb.resolveFileOwnership, {
      key: args.key,
      userId: args.userId,
    })) as FileOwner;
    if (owner === null) {
      return "Access denied: that file is not in your workspace.";
    }

    const target = await resolveTargetSession(ctx, args, owner);
    if (!target.ok) return target.error;

    const name = baseName(args.key, args.name);
    const isCsv = /\.(csv|tsv)$/i.test(name);
    const isXlsx = /\.(xlsx|xls)$/i.test(name);
    if (!isCsv && !isXlsx) {
      return `Only .xlsx, .xls and .csv files can be edited — ${name} is not editable.`;
    }

    const bytes = await r2Get(args.key);
    let written: Uint8Array;
    let contentType: string;

    if (isXlsx) {
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(
        Buffer.from(bytes) as unknown as Parameters<typeof workbook.xlsx.load>[0],
      );
      const sheet = workbook.worksheets[0];
      if (!sheet) return `${name} has no worksheets.`;
      for (const edit of args.edits) {
        const letters = edit.cell.replace(/[0-9]/g, "").toUpperCase();
        const rowNumber = Number(edit.cell.replace(/[^0-9]/g, ""));
        let column = 0;
        for (const char of letters) column = column * 26 + (char.charCodeAt(0) - 64);
        sheet.getRow(rowNumber).getCell(column).value = edit.value;
        sheet.getRow(rowNumber).commit();
      }
      written = new Uint8Array(await workbook.xlsx.writeBuffer());
      contentType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    } else {
      const parsed = Papa.parse<string[]>(Buffer.from(bytes).toString("utf8"), {
        skipEmptyLines: false,
      });
      const rows = parsed.data.map((row) => (row ?? []).map((cell) => String(cell ?? "")));
      for (const edit of args.edits) {
        const letters = edit.cell.replace(/[0-9]/g, "").toUpperCase();
        const rowNumber = Number(edit.cell.replace(/[^0-9]/g, ""));
        let column = 0;
        for (const char of letters) column = column * 26 + (char.charCodeAt(0) - 64);
        const rowIndex = rowNumber - 1;
        const colIndex = column - 1;
        while (rows.length <= rowIndex) rows.push([]);
        const row = rows[rowIndex];
        while (row.length <= colIndex) row.push("");
        row[colIndex] = edit.value === null ? "" : String(edit.value);
      }
      written = new TextEncoder().encode(Papa.unparse(rows));
      contentType = "text/csv";
    }

    // Copy-on-edit: the original file is never modified. Write the edited
    // bytes to a new documents/ key and register it as a user-owned document.
    const editedName = buildEditedFileName(name, args.outputName);
    const newKey = documentsKey(editedName);
    await r2Put(newKey, written, contentType);
    await ctx.runMutation(internal.agentFilesDb.registerAgentEditedCopy, {
      userId: args.userId,
      key: newKey,
      name: editedName,
      mediaType: contentType,
      size: written.length,
      sourceKind:
        owner.kind === "browserFile"
          ? "browserFile"
          : owner.kind === "document"
            ? "document"
            : "fileUpload",
      originKey: args.key,
      threadId: args.threadId,
      sessionId: target.sessionId ?? undefined,
    });
    return `Applied ${args.edits.length} cell edit(s) from ${name}; saved as a new file ${editedName}. The original file was not modified.`;
  },
});

export const setUploadCandidateAction = internalAction({
  args: {
    key: v.string(),
    userId: v.id("users"),
    sessionId: v.optional(v.string()),
    threadId: v.optional(v.string()),
    name: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<string> => {
    const owner = (await ctx.runQuery(internal.agentFilesDb.resolveFileOwnership, {
      key: args.key,
      userId: args.userId,
    })) as FileOwner;
    if (owner === null) {
      return "Access denied: that file is not in your workspace.";
    }

    const target = await resolveTargetSession(ctx, args, owner);
    if (!target.ok) return target.error;

    const name = baseName(args.key, args.name);
    const file =
      owner.kind === "browserFile"
        ? ((await ctx.runQuery(internal.browserUseRuns.getFileInternal, {
            fileId: owner.fileId,
          })) as { size?: number; mediaType?: string } | null)
        : null;
    await ctx.runMutation(internal.browserUseRuns.prepareUploadCandidate, {
      userId: args.userId,
      threadId: args.threadId,
      sessionId:
        target.sessionId ??
        (owner !== null && owner.kind === "browserFile" ? owner.sessionId : undefined),
      key: args.key,
      name,
      size: file?.size,
      mediaType: file?.mediaType ?? (guessContentType(name) === "application/octet-stream" ? undefined : guessContentType(name)),
    });
    return `Upload candidate set to ${name}. The teacher can approve it with Proceed in Files.`;
  },
});
