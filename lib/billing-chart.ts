export type BillingRange = "3 months" | "30 days" | "14 days";

export const BILLING_DAY_MS = 86_400_000;

export const RANGE_DAYS: Record<BillingRange, number> = {
  "3 months": 90,
  "30 days": 30,
  "14 days": 14,
};

export function utcDay(timestamp: number): string {
  return new Date(timestamp).toISOString().slice(0, 10);
}

export function usageHistoryCutoffDay(
  range: BillingRange,
  now: number = Date.now(),
): string {
  return utcDay(now - (RANGE_DAYS[range] - 1) * BILLING_DAY_MS);
}

export type UsageHistoryDay = {
  readonly date: string;
  readonly session: number;
  readonly spendKobo: number;
};
