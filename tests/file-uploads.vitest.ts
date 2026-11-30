import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api } from "../convex/_generated/api";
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

test("registers composer upload ownership for the uploading user", async () => {
  const t = convexTest(schema, modules);
  const ownerId = await createUser(t, "owner@example.com");
  const otherId = await createUser(t, "other@example.com");
  const key = "documents/123e4567-e89b-12d3-a456-426614174000-resume.pdf";

  const uploadId = await t
    .withIdentity({ subject: ownerId })
    .mutation(api.fileUploads.registerUpload, {
      storageKey: key,
      name: "resume.pdf",
      mediaType: "application/pdf",
      size: 1024,
    });

  const repeatedId = await t
    .withIdentity({ subject: ownerId })
    .mutation(api.fileUploads.registerUpload, {
      storageKey: key,
      name: "resume.pdf",
      mediaType: "application/pdf",
      size: 1024,
    });

  expect(repeatedId).toBe(uploadId);
  expect(
    await t
      .withIdentity({ subject: ownerId })
      .query(api.fileUploads.getOwnedByKey, { storageKey: key }),
  ).toBe(uploadId);
  expect(
    await t
      .withIdentity({ subject: otherId })
      .query(api.fileUploads.getOwnedByKey, { storageKey: key }),
  ).toBeNull();
});

test("document storage keys map only to their owner and cannot be duplicated", async () => {
  const t = convexTest(schema, modules);
  const ownerId = await createUser(t, "document-owner@example.com");
  const otherId = await createUser(t, "document-other@example.com");
  const storageKey = "documents/123e4567-e89b-12d3-a456-426614174001-report.docx";
  const owner = t.withIdentity({ subject: ownerId });

  const documentId = await owner.mutation(api.documents.createDocument, {
    name: "report.docx",
    type:
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    size: 1024,
    storageKey,
  });
  await owner.mutation(api.documents.setDocumentSuccess, { id: documentId });

  expect(
    await owner.query(api.documents.getOwnedIdByStorageKey, { storageKey }),
  ).toBe(documentId);
  expect(
    await t
      .withIdentity({ subject: otherId })
      .query(api.documents.getOwnedIdByStorageKey, { storageKey }),
  ).toBeNull();

  await expect(
    owner.mutation(api.documents.createDocument, {
      name: "duplicate.docx",
      type:
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      size: 1024,
      storageKey,
    }),
  ).rejects.toThrow("Storage key already in use");
});
