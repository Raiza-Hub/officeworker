import { describe, expect, test } from "bun:test";
import { BrowserUseError } from "browser-use-sdk/v4";
import {
  downloadWorkspaceFilesTolerant,
  drainRunEvents,
  rateLimitWaitMs,
  retryAfterHeaderMs,
} from "../convex/browserUse";

describe("Browser Use rate limits", () => {
  test("honors Retry-After on SDK 429 errors", () => {
    const error = new BrowserUseError(429, "rate limited", undefined, 2);
    expect(rateLimitWaitMs(error)).toBe(2000);
  });

  test("ignores non-rate-limit errors", () => {
    expect(rateLimitWaitMs(new BrowserUseError(500, "server error"))).toBeNull();
    expect(rateLimitWaitMs(new Error("other error"))).toBeNull();
  });

  test("reads numeric Retry-After headers", () => {
    expect(retryAfterHeaderMs("3")).toBe(3000);
    expect(retryAfterHeaderMs(null)).toBe(1000);
  });
});

describe("drainRunEvents", () => {
  test("drains every page before the terminal page", async () => {
    const pageCount = 25;
    const pages = Array.from({ length: pageCount }, (_, index) => ({
      events: [{ id: index + 1 }],
      nextAfter: (index + 1) * 10,
      hasMore: index < pageCount - 1,
    }));
    const seen: Array<number | null | undefined> = [];

    const result = await drainRunEvents("run-1", null, async (_runId, cursor) => {
      seen.push(cursor);
      return pages[seen.length - 1];
    });

    expect(seen).toHaveLength(pageCount);
    expect(seen[1]).toBe(10);
    expect(result.events).toHaveLength(pageCount);
    expect(result.nextAfter).toBe(pageCount * 10);
  });

  test("stops when a non-terminal page does not advance the cursor", async () => {
    const seen: Array<number | null | undefined> = [];
    const result = await drainRunEvents("run-1", 10, async (_runId, cursor) => {
      seen.push(cursor);
      return { events: [{ id: 1 }], nextAfter: 10, hasMore: true };
    });

    expect(seen).toEqual([10]);
    expect(result.events).toHaveLength(1);
    expect(result.nextAfter).toBe(10);
  });
});

describe("downloadWorkspaceFilesTolerant", () => {
  test("returns immediately for an empty workspace", async () => {
    let listCalls = 0;
    const result = await downloadWorkspaceFilesTolerant({
      workspaceId: "workspace-empty",
      deadlineMs: 300_000,
      listFiles: (async () => {
        listCalls += 1;
        return [];
      }) as never,
    });

    expect(result).toEqual([]);
    expect(listCalls).toBe(1);
  });
});
