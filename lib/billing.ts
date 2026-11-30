import { v } from "convex/values";

export const BILLING_CONFIG = {
  markupPct: 80,
  holdSafetyFactor: 1.25,
  browserUseMaxCostUsd: 0.1,
  chatTurnCapKobo: 2_000,
  customToolCapKobo: 2_000,
  pdfCapKobo: 2_000,
  staleHoldMs: 10 * 60 * 1000,
  seedFx: {
    usdToNgn: 1380.94,
    sourceDate: "2026-11-22",
  },
} as const;

export const billingOperationValidator = v.union(
  v.literal("chat"),
  v.literal("pdf"),
  v.literal("browser_use"),
  v.literal("custom_tool"),
);

export type BillingOperation =
  | "chat"
  | "pdf"
  | "browser_use"
  | "custom_tool";

export type FxSnapshot = {
  usdToNgn: number;
  markupPct: number;
};

export type ParsedFxRate = {
  usdToNgn: number;
  sourceDate?: string;
  sourceUpdatedAt?: number;
};

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function positiveNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : null;
}

export function nairaToKobo(naira: number): number {
  return Math.round(naira * 100);
}

export function koboToNaira(kobo: number): number {
  return kobo / 100;
}

export function usdToKobo(costUsd: number, fx: FxSnapshot): number {
  if (!Number.isFinite(costUsd) || costUsd < 0) return 0;
  if (!Number.isFinite(fx.usdToNgn) || fx.usdToNgn <= 0) return 0;
  return Math.ceil(
    costUsd * fx.usdToNgn * (1 + fx.markupPct / 100) * 100,
  );
}

export function usdForKobo(kobo: number, fx: FxSnapshot): number {
  if (!Number.isFinite(kobo) || kobo < 0) return 0;
  if (!Number.isFinite(fx.usdToNgn) || fx.usdToNgn <= 0) return 0;
  return kobo / (fx.usdToNgn * (1 + fx.markupPct / 100) * 100);
}

export function holdForUsdCost(
  costUsd: number,
  fx: FxSnapshot,
  safetyFactor = BILLING_CONFIG.holdSafetyFactor,
): number {
  return Math.ceil(usdToKobo(costUsd, fx) * safetyFactor);
}

export type SettlementInput = {
  holdKobo: number;
  capKobo: number;
  providerCostUsd: number;
  fx: FxSnapshot;
  balanceKobo: number;
  reservedKobo: number;
  flatChargeKobo?: number;
};

export type SettlementResult = {
  actualKobo: number;
  cappedKobo: number;
  chargeKobo: number;
  underRecoveryKobo: number;
  newBalanceKobo: number;
  newReservedKobo: number;
};

export function computeSettlement(input: SettlementInput): SettlementResult {
  const flatKobo = input.flatChargeKobo;
  const actualKobo =
    flatKobo !== undefined && Number.isFinite(flatKobo) && flatKobo >= 0
      ? Math.ceil(flatKobo)
      : usdToKobo(input.providerCostUsd, input.fx);
  const cappedKobo = Math.min(actualKobo, Math.max(0, input.capKobo));
  const availableKobo = Math.max(0, input.balanceKobo - input.reservedKobo);
  const chargeKobo = Math.min(cappedKobo, availableKobo);
  return {
    actualKobo,
    cappedKobo,
    chargeKobo,
    underRecoveryKobo: Math.max(0, actualKobo - chargeKobo),
    newBalanceKobo: Math.max(0, input.balanceKobo - chargeKobo),
    newReservedKobo: Math.max(0, input.reservedKobo - Math.max(0, input.holdKobo)),
  };
}

export function parseFrankfurterRate(payload: unknown): ParsedFxRate | null {
  if (!isRecord(payload)) return null;
  if (String(payload.base ?? "").toUpperCase() !== "USD") return null;
  if (String(payload.quote ?? "").toUpperCase() !== "NGN") return null;
  const rate = positiveNumber(payload.rate);
  if (rate === null) return null;
  return {
    usdToNgn: rate,
    sourceDate: typeof payload.date === "string" ? payload.date : undefined,
  };
}

export function parseExchangeRateApiRate(payload: unknown): ParsedFxRate | null {
  if (!isRecord(payload) || payload.result !== "success") return null;
  if (String(payload.base_code ?? "").toUpperCase() !== "USD") return null;
  const rates = isRecord(payload.rates) ? payload.rates : null;
  if (!rates) return null;
  const rate = positiveNumber(rates.NGN);
  if (rate === null) return null;
  const updatedAt = positiveNumber(payload.time_last_update_unix);
  return {
    usdToNgn: rate,
    sourceDate:
      typeof payload.time_last_update_utc === "string"
        ? payload.time_last_update_utc
        : undefined,
    sourceUpdatedAt: updatedAt === null ? undefined : Math.round(updatedAt * 1000),
  };
}

function nonNegativeNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : 0;
}

function nestedNumber(value: unknown, key: string): number {
  return isRecord(value) ? nonNegativeNumber(value[key]) : 0;
}

export function zaiChargeUsd(usage: unknown): number {
  if (!isRecord(usage)) return 0;
  const rawUsage = isRecord(usage.raw) ? usage.raw : {};
  const rawCacheDetails = isRecord(rawUsage.prompt_tokens_details)
    ? rawUsage.prompt_tokens_details
    : {};
  const inputTokens =
    nonNegativeNumber(usage.inputTokens) || nonNegativeNumber(rawUsage.prompt_tokens);
  const outputTokens =
    nonNegativeNumber(usage.outputTokens) ||
    nonNegativeNumber(rawUsage.completion_tokens);
  const cachedTokens = Math.min(
    inputTokens,
    nonNegativeNumber(nestedNumber(usage.inputTokenDetails, "cacheReadTokens")) ||
      nonNegativeNumber(rawCacheDetails.cached_tokens),
  );
  const uncachedTokens = Math.max(0, inputTokens - cachedTokens);
  return (
    uncachedTokens * 0.00000015 +
    cachedTokens * 0.00000003 +
    outputTokens * 0.0000005
  );
}
