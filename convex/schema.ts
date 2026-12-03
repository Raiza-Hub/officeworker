import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { authTables } from "@convex-dev/auth/server";
import { billingOperationValidator } from "../lib/billing";

const browserSessionStatus = v.union(
  v.literal("running"),
  v.literal("completed"),
  v.literal("failed"),
  v.literal("cancelled"),
);

const browserFileKind = v.union(
  v.literal("input"),
  v.literal("output"),
  v.literal("upload_candidate"),
);

const browserFileStatus = v.union(
  v.literal("available"),
  v.literal("preparing"),
  v.literal("uploading"),
  v.literal("cancelled"),
  v.literal("completed"),
);

const reservationStatus = v.union(
  v.literal("active"),
  v.literal("settled"),
  v.literal("released"),
  v.literal("expired"),
  v.literal("cancelled"),
);

export default defineSchema({
  ...authTables,
  wallets: defineTable({
    userId: v.id("users"),
    plan: v.union(v.literal("basic"), v.literal("pro")),
    balance: v.number(),
    reserved: v.number(),
    balanceKobo: v.optional(v.number()),
    reservedKobo: v.optional(v.number()),
    updatedAt: v.number(),
  }).index("by_user", ["userId"]),

  walletTransactions: defineTable({
    userId: v.id("users"),
    kind: v.union(
      v.literal("topup"),
      v.literal("upload"),
      v.literal("usage"),
      v.literal("adjustment"),
    ),
    amount: v.number(),
    reference: v.string(),
    description: v.string(),
    createdAt: v.number(),
  })
    .index("by_user_created", ["userId", "createdAt"])
    .index("by_reference", ["reference"]),

  topupIntents: defineTable({
    userId: v.id("users"),
    reference: v.string(),
    amount: v.number(),
    plan: v.optional(v.union(v.literal("basic"), v.literal("pro"))),
    status: v.union(v.literal("pending"), v.literal("paid"), v.literal("failed")),
    createdAt: v.number(),
    paymentMethod: v.optional(v.string()),
    gatewayStatus: v.optional(v.string()),
    gatewayReference: v.optional(v.string()),
    currency: v.optional(v.string()),
    paidAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_reference", ["reference"])
    .index("by_user_created", ["userId", "createdAt"]),

  paymentReports: defineTable({
    userId: v.id("users"),
    intentId: v.id("topupIntents"),
    reference: v.string(),
    amount: v.number(),
    plan: v.union(v.literal("basic"), v.literal("pro")),
    paymentStatus: v.union(v.literal("paid"), v.literal("failed")),
    status: v.union(v.literal("open"), v.literal("resolved")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_intent", ["intentId"])
    .index("by_user_created", ["userId", "createdAt"])
    .index("by_status_created", ["status", "createdAt"]),

  fxRates: defineTable({
    source: v.union(
      v.literal("seed"),
      v.literal("frankfurter"),
      v.literal("exchangerate_api"),
    ),
    usdToNgn: v.number(),
    sourceDate: v.optional(v.string()),
    sourceUpdatedAt: v.optional(v.number()),
    fetchedAt: v.number(),
    active: v.boolean(),
    rawPayload: v.optional(v.any()),
  })
    .index("by_active", ["active"])
    .index("by_fetched", ["fetchedAt"]),

  billingConfigVersions: defineTable({
    key: v.literal("default"),
    version: v.number(),
    active: v.boolean(),
    markupPct: v.number(),
    holdSafetyFactor: v.number(),
    browserUseMaxCostUsd: v.number(),
    chatTurnCapKobo: v.number(),
    customToolCapKobo: v.number(),
    pdfCapKobo: v.number(),
    activeFxRateId: v.optional(v.id("fxRates")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_key_active", ["key", "active"])
    .index("by_version", ["version"]),

  creditLedger: defineTable({
    userId: v.id("users"),
    kind: v.union(
      v.literal("topup"),
      v.literal("reservation"),
      v.literal("release"),
      v.literal("charge"),
      v.literal("adjustment"),
    ),
    amountKobo: v.number(),
    balanceAfterKobo: v.number(),
    reservedAfterKobo: v.number(),
    reference: v.string(),
    description: v.string(),
    reservationId: v.optional(v.id("usageReservations")),
    usageEventId: v.optional(v.id("usageEvents")),
    metadata: v.optional(v.any()),
    createdAt: v.number(),
  })
    .index("by_user_created", ["userId", "createdAt"])
    .index("by_reference", ["reference"])
    .index("by_reservation", ["reservationId"])
    .index("by_usage_event", ["usageEventId"]),

  usageReservations: defineTable({
    userId: v.id("users"),
    key: v.string(),
    operation: billingOperationValidator,
    scopeKey: v.optional(v.string()),
    threadId: v.optional(v.string()),
    amountKobo: v.number(),
    usdToNgn: v.number(),
    markupPct: v.number(),
    fxRateId: v.id("fxRates"),
    status: reservationStatus,
    metadata: v.optional(v.any()),
    providerRef: v.optional(v.string()),
    usageEventId: v.optional(v.id("usageEvents")),
    expiresAt: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_key", ["key"])
    .index("by_user_status", ["userId", "status"])
    .index("by_scope_status", ["scopeKey", "status"])
    .index("by_expires", ["status", "expiresAt"]),

  usageEvents: defineTable({
    userId: v.id("users"),
    reservationId: v.id("usageReservations"),
    threadId: v.optional(v.string()),
    operation: billingOperationValidator,
    providerCostUsd: v.number(),
    usdToNgn: v.number(),
    markupPct: v.number(),
    actualKobo: v.number(),
    chargeKobo: v.number(),
    underRecoveryKobo: v.number(),
    providerRef: v.optional(v.string()),
    usage: v.optional(v.any()),
    idempotencyKey: v.string(),
    fxRateId: v.id("fxRates"),
    createdAt: v.number(),
  })
    .index("by_user_created", ["userId", "createdAt"])
    .index("by_reservation", ["reservationId"])
    .index("by_idempotency", ["idempotencyKey"]),

  usageSessions: defineTable({
    userId: v.id("users"),
    threadId: v.string(),
    createdAt: v.number(),
    lastActivityAt: v.number(),
    lastActivityDay: v.string(),
  })
    .index("by_thread", ["threadId"])
    .index("by_user_activity", ["userId", "lastActivityAt"])
    .index("by_user_day", ["userId", "lastActivityDay"]),

  usageDaily: defineTable({
    userId: v.id("users"),
    day: v.string(),
    sessionCount: v.number(),
    chargedKobo: v.number(),
    providerCostKobo: v.number(),
    underRecoveryKobo: v.number(),
    actionCount: v.number(),
    turnCount: v.number(),
    browserUseCount: v.number(),
    spreadsheetCount: v.number(),
    lastEventAt: v.number(),
  }).index("by_user_day", ["userId", "day"]),

  settlementOutbox: defineTable({
    reservationId: v.id("usageReservations"),
    userId: v.id("users"),
    providerCostUsd: v.number(),
    providerRef: v.optional(v.string()),
    usage: v.optional(v.any()),
    idempotencyKey: v.string(),
    status: v.union(v.literal("pending"), v.literal("done"), v.literal("failed")),
    attempts: v.number(),
    nextAttemptAt: v.number(),
    lastError: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_status_next", ["status", "nextAttemptAt"])
    .index("by_reservation", ["reservationId"])
    .index("by_idempotency", ["idempotencyKey"]),

  workCancellationRequests: defineTable({
    userId: v.id("users"),
    scopeKey: v.optional(v.string()),
    provider: v.optional(v.string()),
    providerRef: v.optional(v.string()),
    reason: v.string(),
    status: v.union(v.literal("pending"), v.literal("done"), v.literal("failed")),
    lastError: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_user_status", ["userId", "status"])
    .index("by_scope", ["scopeKey", "status"]),

  documents: defineTable({
    name: v.string(),
    type: v.string(),
    size: v.number(),
    storageKey: v.string(),
    status: v.union(v.literal("Uploading"), v.literal("Success")),
    ownerId: v.id("users"),
    kind: v.optional(v.string()),
    sizeBucket: v.optional(v.string()),
  })
    .index("by_owner", ["ownerId"])
    .index("by_storage_key", ["storageKey"])
    .searchIndex("search_name", {
      searchField: "name",
      filterFields: ["ownerId", "kind", "sizeBucket", "status"],
    }),

  fileUploads: defineTable({
    ownerId: v.id("users"),
    storageKey: v.string(),
    name: v.string(),
    mediaType: v.optional(v.string()),
    size: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_owner_key", ["ownerId", "storageKey"])
    .index("by_key", ["storageKey"]),

  // Materialized list of files the agent worked on, rendered on the
  // Documents page. One row per listed file (latest state only):
  //  - activity "agent_edit": a new file created by the agent's edit_file
  //    tool (the original is never modified). sourceKind records the origin
  //    of the edit: "document", "browserFile", or "fileUpload" (chat upload).
  //  - activity "browser_output": a Browser Use run output artifact.
  agentFiles: defineTable({
    userId: v.id("users"),
    activity: v.union(v.literal("agent_edit"), v.literal("browser_output")),
    sourceKind: v.union(
      v.literal("document"),
      v.literal("browserFile"),
      v.literal("fileUpload"),
    ),
    key: v.string(),
    name: v.string(),
    mediaType: v.optional(v.string()),
    size: v.optional(v.number()),
    kind: v.optional(v.string()),
    sizeBucket: v.optional(v.string()),
    documentId: v.optional(v.id("documents")),
    browserFileId: v.optional(v.id("browserUseFiles")),
    originKey: v.optional(v.string()),
    threadId: v.optional(v.string()),
    sessionId: v.optional(v.id("browserUseSessions")),
    lastActivityAt: v.number(),
  })
    .index("by_user_activity", ["userId", "lastActivityAt"])
    .index("by_user_key", ["userId", "key"])
    .searchIndex("search_name", {
      searchField: "name",
      filterFields: ["userId", "sourceKind", "kind", "sizeBucket"],
    }),

  // Teacher portal connection (generic, any portal URL/account).
  // `ciphertext` = encrypted portal password (AES-256-GCM), key in ENCRYPTION_KEY.
  // Browser automation login reuse is handled via Browser Use Cloud Profile
  // (`browserUseProfileId`) and per-run secret bindings (best-effort login, no live HITL);
  // portal password is not transmitted to the agent.
  workspaceConnections: defineTable({
    userId: v.id("users"),
    adapterId: v.string(),
    portalUrl: v.string(),
    portalEmail: v.string(),
    ciphertext: v.string(),
    status: v.union(v.literal("connected"), v.literal("error")),
    browserUseProfileId: v.optional(v.string()),
    browserUseProfileStatus: v.optional(
      v.union(v.literal("unknown"), v.literal("ready"), v.literal("needs_login")),
    ),
    lastErrorAt: v.optional(v.number()),
    lastError: v.optional(v.string()),
  }).index("by_user", ["userId"]),

  browserUseSessions: defineTable({
    userId: v.id("users"),
    threadId: v.optional(v.string()),
    adapterId: v.optional(v.string()),
    portalUrl: v.optional(v.string()),
    goal: v.string(),
    status: browserSessionStatus,
    providerSessionId: v.optional(v.string()),
    workspaceId: v.optional(v.string()),
    profileId: v.optional(v.string()),
    lastRunId: v.optional(v.id("browserUseRuns")),
    runStartClaim: v.optional(
      v.object({
        token: v.string(),
        claimedAt: v.number(),
        expiresAt: v.number(),
      }),
    ),
    error: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_user_thread", ["userId", "threadId"])
    .index("by_provider_session", ["providerSessionId"]),

  browserUseRuns: defineTable({
    userId: v.id("users"),
    threadId: v.optional(v.string()),
    sessionId: v.id("browserUseSessions"),
    providerRunId: v.string(),
    providerSessionId: v.optional(v.string()),
    workspaceId: v.optional(v.string()),
    profileId: v.optional(v.string()),
    intent: v.string(),
    phase: v.string(),
    status: v.string(),
    eventCursor: v.optional(v.number()),
    lastSyncedAt: v.optional(v.number()),
    keepAliveUntil: v.optional(v.number()),
    resultSummary: v.optional(v.string()),
    error: v.optional(v.string()),
    syncDisabled: v.optional(v.boolean()),
    reservationId: v.optional(v.id("usageReservations")),
    providerCostUsd: v.optional(v.number()),
    billingSettled: v.optional(v.boolean()),
    outputIngestAttemptedAt: v.optional(v.number()),
    uploadFileId: v.optional(v.id("browserUseFiles")),
    promptMessageId: v.optional(v.string()),
    startedAt: v.number(),
    finishedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_session", ["sessionId"])
    .index("by_provider_run", ["providerRunId"])
    .index("by_user_thread", ["userId", "threadId"])
    .index("by_status", ["status"])
    .index("by_prompt", ["promptMessageId"]),

  browserUseFiles: defineTable({
    userId: v.id("users"),
    threadId: v.optional(v.string()),
    // Optional: agent-edited copies (edit_file) can be created outside any
    // Browser Use session.
    sessionId: v.optional(v.id("browserUseSessions")),
    runId: v.optional(v.id("browserUseRuns")),
    promptMessageId: v.optional(v.string()),
    key: v.string(),
    name: v.string(),
    size: v.optional(v.number()),
    sourcePath: v.optional(v.string()),
    kind: browserFileKind,
    status: browserFileStatus,
    mediaType: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_session", ["sessionId"])
    .index("by_run", ["runId"])
    .index("by_user_thread", ["userId", "threadId"])
    .index("by_key", ["key"])
    .index("by_prompt", ["promptMessageId"]),

  browserUseEvents: defineTable({
    userId: v.id("users"),
    threadId: v.optional(v.string()),
    sessionId: v.id("browserUseSessions"),
    runId: v.optional(v.id("browserUseRuns")),
    cursor: v.optional(v.number()),
    type: v.string(),
    label: v.string(),
    detail: v.optional(v.any()),
    createdAt: v.number(),
  })
    .index("by_session", ["sessionId"])
    .index("by_run", ["runId"]),

  threadActivity: defineTable({
    userId: v.id("users"),
    threadId: v.string(),
    title: v.optional(v.string()),
    status: v.optional(v.union(v.literal("draft"), v.literal("active"))),
    lastActivityAt: v.number(),
  })
    .index("by_thread", ["threadId"])
    .index("by_user_thread", ["userId", "threadId"])
    .index("by_user_activity", ["userId", "lastActivityAt"])
    .index("by_user_status_activity", ["userId", "status", "lastActivityAt"])
    .index("by_status_activity", ["status", "lastActivityAt"])
    .searchIndex("search_title", {
      searchField: "title",
      filterFields: ["userId"],
    }),

  chatSearchMessages: defineTable({
    userId: v.id("users"),
    threadId: v.string(),
    messageId: v.string(),
    role: v.union(v.literal("user"), v.literal("assistant")),
    text: v.string(),
    messageOrder: v.number(),
  })
    .index("by_thread", ["threadId"])
    .index("by_message", ["messageId"])
    .searchIndex("search_text", {
      searchField: "text",
      filterFields: ["userId"],
    }),

  messageAttachments: defineTable({
    messageId: v.string(),
    threadId: v.string(),
    key: v.string(),
    name: v.string(),
    mediaType: v.string(),
    size: v.number(),
    hidden: v.optional(v.boolean()),
  })
    .index("by_message", ["messageId"])
    .index("by_thread", ["threadId"]),

  assistantTurnTimings: defineTable({
    userId: v.id("users"),
    threadId: v.string(),
    promptMessageId: v.string(),
    startedAt: v.number(),
    finishedAt: v.optional(v.number()),
    durationMs: v.optional(v.number()),
    status: v.union(
      v.literal("running"),
      v.literal("completed"),
      v.literal("failed"),
      v.literal("cancelled"),
    ),
  })
    .index("by_thread", ["threadId"])
    .index("by_prompt", ["promptMessageId"])
    .index("by_user_thread", ["userId", "threadId"]),
});
