import { describe, expect, test } from "bun:test";
import { usageHistoryCutoffDay, utcDay } from "../lib/billing-chart";

describe("utcDay", () => {
  test("formats a timestamp as a UTC calendar day", () => {
    expect(utcDay(Date.UTC(2026, 10, 20, 23, 30))).toBe("2026-11-20");
    expect(utcDay(Date.UTC(2026, 10, 21, 0, 30))).toBe("2026-11-21");
  });
});

describe("usageHistoryCutoffDay", () => {
  const now = Date.UTC(2026, 10, 20, 23, 59, 59);

  test("includes today and the preceding full days", () => {
    expect(usageHistoryCutoffDay("14 days", now)).toBe("2026-11-07");
    expect(usageHistoryCutoffDay("30 days", now)).toBe("2026-10-22");
    expect(usageHistoryCutoffDay("3 months", now)).toBe("2026-08-23");
  });
});
