import * as bunTest from "bun:test";
import * as actualS3 from "@aws-sdk/client-s3";

const { afterAll, beforeEach, expect, mock, test } = bunTest as unknown as {
  afterAll: (fn: () => void) => void;
  beforeEach: (fn: () => void) => void;
  expect: (actual: unknown) => {
    toBe: (expected: unknown) => void;
    toHaveLength: (expected: number) => void;
  };
  mock: {
    module: (path: string, factory: () => Record<string, unknown>) => void;
    restore: () => void;
  };
  test: (name: string, fn: () => Promise<void> | void) => void;
};

const registrations: Array<{
  storageKey: string;
  name: string;
  mediaType?: string;
  size?: number;
}> = [];
let failPresign = false;

class FakeCommand {
  constructor(public readonly input: Record<string, unknown>) {}
}

mock.module("@convex-dev/auth/nextjs/server", () => ({
  isAuthenticatedNextjs: async () => true,
  convexAuthNextjsToken: async () => "token",
}));

mock.module("@aws-sdk/client-s3", () => ({
  ...actualS3,
  CreateMultipartUploadCommand: FakeCommand,
  PutObjectCommand: FakeCommand,
  UploadPartCommand: FakeCommand,
  S3Client: class {},
}));

mock.module("@aws-sdk/s3-request-presigner", () => ({
  getSignedUrl: async () => {
    if (failPresign) throw new Error("presign failed");
    return "https://example.com/upload";
  },
}));

mock.module("../app/api/documents/r2", () => ({
  getR2Config: () => ({
    accountId: "account",
    bucket: "bucket",
    accessKeyId: "key",
    secretAccessKey: "secret",
  }),
  createR2Client: () => ({ send: async () => ({ UploadId: "upload-id" }) }),
  registerUploadedStorageKey: async (
    input: (typeof registrations)[number],
  ) => {
    registrations.push(input);
  },
}));

const { POST } = await import("../app/api/documents/upload-url/route");

afterAll(() => {
  mock.restore();
});

beforeEach(() => {
  registrations.length = 0;
  failPresign = false;
});

function uploadRequest() {
  return new Request("http://localhost/api/documents/upload-url", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      fileName: "report.xlsx",
      fileType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      fileSize: 1024,
    }),
  });
}

test("registers composer upload ownership only after a successful presign", async () => {
  const response = await POST(uploadRequest());

  expect(response.status).toBe(200);
  expect(registrations).toHaveLength(1);
  expect(registrations[0]?.name).toBe("report.xlsx");
  const body = await response.json();
  expect(body.key).toBe(registrations[0]?.storageKey);
});

test("does not register composer upload ownership when presigning fails", async () => {
  failPresign = true;

  const response = await POST(uploadRequest());

  expect(response.status).toBe(502);
  expect(registrations).toHaveLength(0);
});
