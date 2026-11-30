import { PutObjectCommand } from "@aws-sdk/client-s3";
import {
  convexAuthNextjsToken,
  isAuthenticatedNextjs,
} from "@convex-dev/auth/nextjs/server";
import { ConvexHttpClient } from "convex/browser";
import { z } from "zod";
import { api } from "@/convex/_generated/api";
import {
  isBlockedUploadCandidateStatus,
  isEditableFileName,
} from "@/lib/file-edit";
import { redisPreviewCacheKeys } from "@/lib/preview-cache";
import { getRedis } from "@/lib/redis";
import { createR2Client, getR2Config } from "../../documents/r2";

const MAX_FILE_SIZE_BYTES = 100 * 1024 * 1024;
const MAX_BASE64_LENGTH = Math.ceil((MAX_FILE_SIZE_BYTES * 4) / 3) + 8;

const editFileSchema = z.object({
  storageKey: z.string().trim().min(1).max(1000),
  size: z.number().int().positive().max(MAX_FILE_SIZE_BYTES),
  data: z.string().min(1),
});

function decodeBytes(data: string): Uint8Array | null {
  if (data.length > MAX_BASE64_LENGTH) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return null;
  const bytes = Buffer.from(data, "base64");
  return bytes.length > 0 && bytes.length <= MAX_FILE_SIZE_BYTES ? bytes : null;
}

async function clearPreviewCache(storageKey: string) {
  const redis = getRedis();
  if (!redis) return;
  await Promise.allSettled(
    redisPreviewCacheKeys(storageKey).map((key) => redis.del(key)),
  );
}

export async function POST(request: Request) {
  if (!(await isAuthenticatedNextjs())) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  let parsed: z.infer<typeof editFileSchema>;
  try {
    parsed = editFileSchema.parse(await request.json());
  } catch (error) {
    if (error instanceof z.ZodError) {
      return Response.json(
        { error: error.issues[0]?.message ?? "Invalid request" },
        { status: 400 },
      );
    }
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const bytes = decodeBytes(parsed.data);
  if (!bytes || bytes.length !== parsed.size) {
    return Response.json({ error: "Invalid file bytes" }, { status: 400 });
  }

  const config = getR2Config();
  if (!config) {
    return Response.json({ error: "R2 is not configured" }, { status: 500 });
  }

  const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;
  const token = await convexAuthNextjsToken();
  if (!convexUrl || !token) {
    return Response.json({ error: "Not authenticated" }, { status: 401 });
  }

  const client = new ConvexHttpClient(convexUrl);
  client.setAuth(token);
  const file = await client.query(api.browserUseRuns.resolveEditableFileByKey, {
    key: parsed.storageKey,
  });
  if (!file) {
    return Response.json({ error: "File not found" }, { status: 404 });
  }
  if (!isEditableFileName(file.name, file.mediaType ?? "")) {
    return Response.json({ error: "File type cannot be edited" }, { status: 400 });
  }
  if (
    file.kind === "upload_candidate" &&
    isBlockedUploadCandidateStatus(file.status)
  ) {
    return Response.json({ error: "File is not ready" }, { status: 409 });
  }

  const mediaType =
    file.mediaType && file.mediaType.length > 0
      ? file.mediaType
      : "application/octet-stream";
  try {
    await createR2Client(config).send(
      new PutObjectCommand({
        Bucket: config.bucket,
        Key: file.key,
        Body: bytes,
        ContentType: mediaType,
      }),
    );
  } catch (error) {
    return Response.json(
      {
        error: error instanceof Error ? error.message : "Could not save file",
        r2Updated: false,
      },
      { status: 502 },
    );
  }

  let marked = false;
  for (let attempt = 0; attempt < 3 && !marked; attempt += 1) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 200 * attempt));
    marked = await client.mutation(
      api.browserUseRuns.markEditableFileEditedByKey,
      {
        storageKey: parsed.storageKey,
        size: parsed.size,
        mediaType,
      },
    );
  }
  if (!marked) {
    return Response.json(
      {
        error: "File was saved but its metadata could not be updated. Retry the save.",
        r2Updated: true,
        retryable: true,
      },
      { status: 502 },
    );
  }
  await clearPreviewCache(file.key);
  return Response.json({
    ok: true,
    fileId: file.fileId,
    name: file.name,
    mediaType,
    size: parsed.size,
  });
}
