import * as bunTest from "bun:test";
import * as actualS3 from "@aws-sdk/client-s3";

const { afterAll, beforeEach, expect, mock, test } = bunTest as unknown as {
  afterAll: (fn: () => void) => void;
  beforeEach: (fn: () => void) => void;
  expect: (actual: unknown) => {
    toBe: (expected: unknown) => void;
  };
  mock: {
    module: (path: string, factory: () => Record<string, unknown>) => void;
    restore: () => void;
  };
  test: (name: string, fn: () => Promise<void> | void) => void;
};

let failR2 = false;
let failMetadata = false;
let r2Calls = 0;
let metadataCalls = 0;

class FakeCommand {
  constructor(public readonly input: Record<string, unknown>) {}
}

mock.module("@convex-dev/auth/nextjs/server", () => ({
  isAuthenticatedNextjs: async () => true,
  convexAuthNextjsToken: async () => "token",
}));

mock.module("@aws-sdk/client-s3", () => ({
  ...actualS3,
  PutObjectCommand: FakeCommand,
  S3Client: class {},
}));

mock.module("../app/api/documents/r2", () => ({
  getR2Config: () => ({
    accountId: "account",
    bucket: "bucket",
    accessKeyId: "key",
    secretAccessKey: "secret",
  }),
  createR2Client: () => ({
    send: async () => {
      r2Calls += 1;
      if (failR2) throw new Error("r2 failed");
      return {};
    },
  }),
}));

mock.module("../convex/_generated/api", () => ({
  api: {
    browserUseRuns: {
      resolveEditableFileByKey: "resolveEditableFileByKey",
      markEditableFileEditedByKey: "markEditableFileEditedByKey",
    },
  },
}));

mock.module("convex/browser", () => ({
  ConvexHttpClient: class {
    setAuth() {}

    async query() {
      return {
        fileId: "file-id",
        key: "documents/report.xlsx",
        name: "report.xlsx",
        mediaType:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        size: 5,
        kind: "input",
        status: "Success",
      };
    }

    async mutation() {
      metadataCalls += 1;
      return !failMetadata;
    }
  },
}));

const { POST } = await import("../app/api/files/edit/route");

afterAll(() => {
  mock.restore();
});

beforeEach(() => {
  failR2 = false;
  failMetadata = false;
  r2Calls = 0;
  metadataCalls = 0;
  process.env.NEXT_PUBLIC_CONVEX_URL = "https://example.convex.cloud";
});

function editRequest() {
  return new Request("http://localhost/api/files/edit", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      storageKey: "documents/report.xlsx",
      size: 5,
      data: "aGVsbG8=",
    }),
  });
}

test("does not patch file metadata when the R2 write fails", async () => {
  failR2 = true;

  const response = await POST(editRequest());

  expect(response.status).toBe(502);
  const body = await response.json();
  expect(body.r2Updated).toBe(false);
  expect(metadataCalls).toBe(0);
});

test("reports a retryable metadata failure after the R2 write succeeds", async () => {
  failMetadata = true;

  const response = await POST(editRequest());

  expect(response.status).toBe(502);
  const body = await response.json();
  expect(body.r2Updated).toBe(true);
  expect(body.retryable).toBe(true);
  expect(r2Calls).toBe(1);
  expect(metadataCalls).toBe(3);
});

test("returns success when R2 and metadata both succeed", async () => {
  const response = await POST(editRequest());

  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.ok).toBe(true);
  expect(r2Calls).toBe(1);
  expect(metadataCalls).toBe(1);
});
