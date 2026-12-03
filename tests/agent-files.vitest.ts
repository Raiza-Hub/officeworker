import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api, internal } from "../convex/_generated/api";
import schema from "../convex/schema";

const modules = import.meta.glob("../convex/**/*.ts");

const XLSX_MIME =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

async function createUser(t: ReturnType<typeof convexTest>, email: string) {
  return await t.run(async (ctx) =>
    await ctx.db.insert("users", {
      name: email.split("@")[0],
      email,
      emailVerificationTime: Date.now(),
    }),
  );
}

async function createSession(
  t: ReturnType<typeof convexTest>,
  userId: string,
) {
  return await t.run(async (ctx) =>
    await ctx.db.insert("browserUseSessions", {
      userId,
      goal: "test goal",
      status: "completed",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }),
  );
}

async function listAgentFiles(t: ReturnType<typeof convexTest>) {
  return await t.run(async (ctx) => await ctx.db.query("agentFiles").collect());
}

test("registerAgentEditedCopy creates a Success document plus an agentFiles row", async () => {
  const t = convexTest(schema, modules);
  const userId = await createUser(t, "agent@example.com");
  const key = "documents/11111111-1111-1111-1111-111111111111-budget_final.xlsx";

  await t.mutation(internal.agentFilesDb.registerAgentEditedCopy, {
    userId,
    key,
    name: "budget_final.xlsx",
    mediaType: XLSX_MIME,
    size: 2048,
    sourceKind: "document",
    originKey: "documents/22222222-2222-2222-2222-222222222222-budget.xlsx",
  });

  const docId = await t
    .withIdentity({ subject: userId })
    .query(api.documents.getOwnedIdByStorageKey, { storageKey: key });
  expect(docId).not.toBeNull();

  const document = await t.run(async (ctx) => await ctx.db.get(docId!));
  expect(document?.status).toBe("Success");
  expect(document?.kind).toBe("spreadsheet");
  expect(document?.sizeBucket).toBe("small");

  const rows = await listAgentFiles(t);
  expect(rows).toHaveLength(1);
  expect(rows[0]!.activity).toBe("agent_edit");
  expect(rows[0]!.sourceKind).toBe("document");
  expect(rows[0]!.documentId).toBe(docId);
  expect(rows[0]!.kind).toBe("spreadsheet");
});

test("repeated agent edits produce one agentFiles row per new copy", async () => {
  const t = convexTest(schema, modules);
  const userId = await createUser(t, "versions@example.com");
  const owner = t.withIdentity({ subject: userId });

  await owner.mutation(api.documents.createDocument, {
    name: "budget.xlsx",
    type: XLSX_MIME,
    size: 1024,
    storageKey: "documents/33333333-3333-3333-3333-333333333333-budget.xlsx",
  });

  await t.mutation(internal.agentFilesDb.registerAgentEditedCopy, {
    userId,
    key: "documents/44444444-4444-4444-4444-444444444444-budget-v2.xlsx",
    name: "budget_v2.xlsx",
    mediaType: XLSX_MIME,
    size: 2048,
    sourceKind: "document",
    originKey: "documents/33333333-3333-3333-3333-333333333333-budget.xlsx",
  });
  await t.mutation(internal.agentFilesDb.registerAgentEditedCopy, {
    userId,
    key: "documents/55555555-5555-5555-5555-555555555555-budget-v3.xlsx",
    name: "budget_v3.xlsx",
    mediaType: XLSX_MIME,
    size: 4096,
    sourceKind: "document",
    originKey: "documents/33333333-3333-3333-3333-333333333333-budget.xlsx",
  });

  const rows = await listAgentFiles(t);
  expect(rows).toHaveLength(2);
  expect(new Set(rows.map((row) => row.key)).size).toBe(2);
});

test("appendFiles records output artifacts in agentFiles but not inputs", async () => {
  const t = convexTest(schema, modules);
  const userId = await createUser(t, "browser@example.com");
  const sessionId = await createSession(t, userId);

  const owner = t.withIdentity({ subject: userId });
  const inputKey = "documents/66666666-6666-6666-6666-666666666666-source.csv";
  await owner.mutation(api.documents.createDocument, {
    name: "source.csv",
    type: "text/csv",
    size: 512,
    storageKey: inputKey,
  });

  await t.mutation(internal.browserUseRuns.appendFiles, {
    userId,
    sessionId,
    kind: "input",
    status: "available",
    files: [
      {
        key: inputKey,
        name: "source.csv",
        mediaType: "text/csv",
        size: 512,
      },
    ],
  });
  await t.mutation(internal.browserUseRuns.appendFiles, {
    userId,
    sessionId,
    kind: "output",
    status: "available",
    files: [
      {
        key: `browser/${userId}/${sessionId}/outputs/report.csv`,
        name: "report.csv",
        mediaType: "text/csv",
        size: 256,
      },
    ],
  });

  const rows = await listAgentFiles(t);
  expect(rows).toHaveLength(1);
  expect(rows[0]!.activity).toBe("browser_output");
  expect(rows[0]!.sourceKind).toBe("browserFile");
  expect(rows[0]!.name).toBe("report.csv");
});

test("appendFiles upserts the agentFiles row when the same output is re-ingested", async () => {
  const t = convexTest(schema, modules);
  const userId = await createUser(t, "reingest@example.com");
  const sessionId = await createSession(t, userId);
  const key = `browser/${userId}/${sessionId}/outputs/report.csv`;

  const args = {
    userId,
    sessionId,
    kind: "output" as const,
    status: "available" as const,
    files: [
      { key, name: "report.csv", mediaType: "text/csv", size: 256 },
    ],
  };
  await t.mutation(internal.browserUseRuns.appendFiles, args);
  await t.mutation(internal.browserUseRuns.appendFiles, {
    ...args,
    files: [{ key, name: "report.csv", mediaType: "text/csv", size: 512 }],
  });

  const rows = await listAgentFiles(t);
  expect(rows).toHaveLength(1);
  expect(rows[0]!.size).toBe(512);
});

test("searchList paginates agent files for the requesting user only", async () => {
  const t = convexTest(schema, modules);
  const userId = await createUser(t, "list@example.com");
  const otherId = await createUser(t, "other@example.com");

  await t.mutation(internal.agentFilesDb.registerAgentEditedCopy, {
    userId,
    key: "documents/77777777-7777-7777-7777-777777777777-grades.xlsx",
    name: "grades.xlsx",
    mediaType: XLSX_MIME,
    size: 1024,
    sourceKind: "document",
    originKey: "documents/88888888-8888-8888-8888-888888888888-grades.xlsx",
  });
  await t.mutation(internal.agentFilesDb.registerAgentEditedCopy, {
    userId: otherId,
    key: "documents/99999999-9999-9999-9999-999999999999-secret.xlsx",
    name: "secret.xlsx",
    mediaType: XLSX_MIME,
    size: 1024,
    sourceKind: "document",
    originKey: "documents/aaaaaaa9-aaaa-aaaa-aaaa-aaaaaaaaaaaaa-secret.xlsx",
  });

  const owner = t.withIdentity({ subject: userId });
  const page = await owner.query(api.agentFilesDb.searchList, {
    searchTerm: "",
    paginationOpts: { numItems: 10, cursor: null },
  });
  expect(page.page).toHaveLength(1);
  expect(page.page[0]!.name).toBe("grades.xlsx");

  const filtered = await owner.query(api.agentFilesDb.searchList, {
    searchTerm: "",
    paginationOpts: { numItems: 10, cursor: null },
    kind: "spreadsheet",
  });
  expect(filtered.page).toHaveLength(1);

  const emptyKind = await owner.query(api.agentFilesDb.searchList, {
    searchTerm: "",
    paginationOpts: { numItems: 10, cursor: null },
    kind: "pdf",
  });
  expect(emptyKind.page).toHaveLength(0);
});

test("deleteDocument removes the tracked agentFiles row", async () => {
  const t = convexTest(schema, modules);
  const userId = await createUser(t, "cascade@example.com");
  const owner = t.withIdentity({ subject: userId });

  const docId = await t.mutation(internal.agentFilesDb.registerAgentEditedCopy, {
    userId,
    key: "documents/bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb-tmp.xlsx",
    name: "tmp.xlsx",
    mediaType: XLSX_MIME,
    size: 1024,
    sourceKind: "fileUpload",
    originKey: "documents/cccccccc-cccc-cccc-cccc-cccccccccccc-orig.xlsx",
  });

  expect((await listAgentFiles(t)).length).toBe(1);
  await owner.mutation(api.documents.deleteDocument, { id: docId });
  expect(await listAgentFiles(t)).toHaveLength(0);
});

test("deleteByKey cascades documents, browserUseFiles, and fileUploads rows", async () => {
  const t = convexTest(schema, modules);
  const userId = await createUser(t, "cascade-all@example.com");
  const key = "documents/dddddddd-dddd-dddd-dddd-dddddddddddd-report.xlsx";

  await t.mutation(internal.agentFilesDb.registerAgentEditedCopy, {
    userId,
    key,
    name: "report.xlsx",
    mediaType: XLSX_MIME,
    size: 1024,
    sourceKind: "document",
    originKey: "documents/eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee-orig.xlsx",
    threadId: "thread-cascade-1",
  });
  await t.run(async (ctx) =>
    await ctx.db.insert("fileUploads", {
      ownerId: userId,
      storageKey: key,
      name: "report.xlsx",
      createdAt: Date.now(),
    }),
  );

  const owner = t.withIdentity({ subject: userId });
  await owner.mutation(api.agentFilesDb.deleteByKey, { key });

  expect(await listAgentFiles(t)).toHaveLength(0);
  expect(
    await owner.query(api.documents.getOwnedIdByStorageKey, { storageKey: key }),
  ).toBeNull();
  const remaining = await t.run(async (ctx) => ({
    uploads: await ctx.db.query("fileUploads").collect(),
    browserFiles: await ctx.db.query("browserUseFiles").collect(),
  }));
  expect(remaining.uploads).toHaveLength(0);
  expect(remaining.browserFiles).toHaveLength(0);
});
