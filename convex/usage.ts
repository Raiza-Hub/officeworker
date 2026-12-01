import type { MutationCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { utcDay } from "../lib/billing-chart";

type ThreadAttribution = {
  threadId?: string;
  scopeKey?: string;
  metadata?: unknown;
};

type UsageDailyDelta = {
  sessionCount?: number;
  chargedKobo?: number;
  providerCostKobo?: number;
  underRecoveryKobo?: number;
  actionCount?: number;
  turnCount?: number;
  browserUseCount?: number;
  spreadsheetCount?: number;
  lastEventAt?: number;
};

function cleanNumber(value: number | undefined): number {
  return Number.isFinite(value) ? (value ?? 0) : 0;
}

export function reservationThreadId(
  reservation: ThreadAttribution,
): string | undefined {
  if (reservation.threadId) return reservation.threadId;
  if (reservation.scopeKey?.startsWith("thread:")) {
    return reservation.scopeKey.slice("thread:".length);
  }
  if (
    reservation.metadata &&
    typeof reservation.metadata === "object" &&
    !Array.isArray(reservation.metadata)
  ) {
    const threadId = (reservation.metadata as Record<string, unknown>).threadId;
    if (typeof threadId === "string" && threadId.length > 0) return threadId;
  }
  return undefined;
}

export async function applyUsageDailyDelta(
  ctx: MutationCtx,
  userId: Id<"users">,
  day: string,
  delta: UsageDailyDelta,
) {
  const existing = await ctx.db
    .query("usageDaily")
    .withIndex("by_user_day", (q) => q.eq("userId", userId).eq("day", day))
    .first();
  const positiveDelta =
    cleanNumber(delta.sessionCount) +
    cleanNumber(delta.chargedKobo) +
    cleanNumber(delta.providerCostKobo) +
    cleanNumber(delta.underRecoveryKobo) +
    cleanNumber(delta.actionCount) +
    cleanNumber(delta.turnCount) +
    cleanNumber(delta.browserUseCount) +
    cleanNumber(delta.spreadsheetCount);

  if (!existing) {
    if (positiveDelta <= 0) return;
    await ctx.db.insert("usageDaily", {
      userId,
      day,
      sessionCount: Math.max(0, cleanNumber(delta.sessionCount)),
      chargedKobo: Math.max(0, cleanNumber(delta.chargedKobo)),
      providerCostKobo: Math.max(0, cleanNumber(delta.providerCostKobo)),
      underRecoveryKobo: Math.max(0, cleanNumber(delta.underRecoveryKobo)),
      actionCount: Math.max(0, cleanNumber(delta.actionCount)),
      turnCount: Math.max(0, cleanNumber(delta.turnCount)),
      browserUseCount: Math.max(0, cleanNumber(delta.browserUseCount)),
      spreadsheetCount: Math.max(0, cleanNumber(delta.spreadsheetCount)),
      lastEventAt: Math.max(0, cleanNumber(delta.lastEventAt)),
    });
    return;
  }

  await ctx.db.patch(existing._id, {
    sessionCount: Math.max(
      0,
      existing.sessionCount + cleanNumber(delta.sessionCount),
    ),
    chargedKobo: Math.max(
      0,
      existing.chargedKobo + cleanNumber(delta.chargedKobo),
    ),
    providerCostKobo: Math.max(
      0,
      existing.providerCostKobo + cleanNumber(delta.providerCostKobo),
    ),
    underRecoveryKobo: Math.max(
      0,
      existing.underRecoveryKobo + cleanNumber(delta.underRecoveryKobo),
    ),
    actionCount: Math.max(
      0,
      existing.actionCount + cleanNumber(delta.actionCount),
    ),
    turnCount: Math.max(0, existing.turnCount + cleanNumber(delta.turnCount)),
    browserUseCount: Math.max(
      0,
      existing.browserUseCount + cleanNumber(delta.browserUseCount),
    ),
    spreadsheetCount: Math.max(
      0,
      existing.spreadsheetCount + cleanNumber(delta.spreadsheetCount),
    ),
    lastEventAt: Math.max(existing.lastEventAt, cleanNumber(delta.lastEventAt)),
  });
}

export async function touchUsageSession(
  ctx: MutationCtx,
  userId: Id<"users">,
  threadId: string,
  timestamp: number = Date.now(),
) {
  const day = utcDay(timestamp);
  const existing = await ctx.db
    .query("usageSessions")
    .withIndex("by_thread", (q) => q.eq("threadId", threadId))
    .first();

  if (!existing) {
    await ctx.db.insert("usageSessions", {
      userId,
      threadId,
      createdAt: timestamp,
      lastActivityAt: timestamp,
      lastActivityDay: day,
    });
    await applyUsageDailyDelta(ctx, userId, day, { sessionCount: 1 });
    return;
  }

  if (existing.userId !== userId) {
    throw new Error("Usage session belongs to a different user");
  }
  if (timestamp < existing.lastActivityAt) return;

  const lastActivityAt = Math.max(existing.lastActivityAt, timestamp);
  if (existing.lastActivityDay !== day) {
    await applyUsageDailyDelta(ctx, userId, day, { sessionCount: 1 });
  }
  await ctx.db.patch(existing._id, {
    lastActivityAt,
    lastActivityDay: day,
  });
}

export async function recordUsageEvent(
  ctx: MutationCtx,
  event: Omit<Doc<"usageEvents">, "_id" | "_creationTime">,
): Promise<Id<"usageEvents">> {
  const usageEventId = await ctx.db.insert("usageEvents", event);
  await applyUsageEventToDaily(ctx, event);
  return usageEventId;
}

export async function applyUsageEventToDaily(
  ctx: MutationCtx,
  event: Pick<
    Doc<"usageEvents">,
    | "userId"
    | "createdAt"
    | "chargeKobo"
    | "actualKobo"
    | "underRecoveryKobo"
    | "operation"
  >,
) {
  await applyUsageDailyDelta(ctx, event.userId, utcDay(event.createdAt), {
    chargedKobo: event.chargeKobo,
    providerCostKobo: event.actualKobo,
    underRecoveryKobo: event.underRecoveryKobo,
    actionCount: 1,
    turnCount: event.operation === "chat" ? 1 : 0,
    browserUseCount: event.operation === "browser_use" ? 1 : 0,
    spreadsheetCount: event.operation === "custom_tool" ? 1 : 0,
    lastEventAt: event.createdAt,
  });
}
