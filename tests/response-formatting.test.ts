import { describe, expect, test } from "bun:test";
import { getChatAnnouncement } from "../components/agent/chat-status-announcer";
import {
  makeIncompleteBlockSafe,
  parseMarkdownIntoBlocks,
} from "../components/agent/memoized-markdown";
import {
  applyRenderKeys,
  getChatAnnouncementText,
  optimisticRenderKey,
  recordRenderKey,
  resolveChatAnnouncementStatus,
  shouldResolveOptimistic,
  shouldShowThreadLoading,
  type ThreadMessageView,
} from "../hooks/use-agent-thread-state";

function message(partial: Partial<ThreadMessageView>): ThreadMessageView {
  return { id: "id", role: "user", ...partial } as ThreadMessageView;
}

describe("memoized Markdown", () => {
  test("splits completed blocks", () => {
    const blocks = parseMarkdownIntoBlocks("First paragraph\n\nSecond paragraph");
    expect(blocks.length).toBe(2);
  });

  test("keeps a list in one block", () => {
    const blocks = parseMarkdownIntoBlocks("- one\n- two");
    expect(blocks.length).toBe(1);
  });

  test("keeps an open code fence as code", () => {
    expect(makeIncompleteBlockSafe("```js\nconst x =")).toBe("```js\nconst x =");
  });

  test("removes markers from incomplete bold text", () => {
    expect(makeIncompleteBlockSafe("Key **point")).toBe("Key point");
  });
});

describe("chat announcements", () => {
  test("announces generation", () => {
    expect(getChatAnnouncement("generating", "")).toBe("Generating answer.");
  });

  test("announces stop", () => {
    expect(getChatAnnouncement("stopped", "")).toBe("Generation stopped.");
  });

  test("announces failure", () => {
    expect(getChatAnnouncement("failed", "")).toBe("Generation failed.");
  });

  test("summarizes code answers", () => {
    expect(getChatAnnouncement("ready", "Use this:\n\n```js\nfoo()\n```")).toBe(
      "Answer ready. It includes code.",
    );
  });

  test("reads short answers", () => {
    expect(getChatAnnouncement("ready", "The title is Attention Is All You Need.")).toBe(
      "Answer ready. The title is Attention Is All You Need.",
    );
  });

  test("removes formatting markers from announcements", () => {
    expect(getChatAnnouncement("ready", "The title is **Attention Is All You Need**.")).toBe(
      "Answer ready. The title is Attention Is All You Need.",
    );
  });
});

describe("thread announcement state", () => {
  test("reports generating while an assistant streams", () => {
    const user = message({ id: "user-1", status: "success" });
    const assistant = message({
      id: "assistant-1",
      role: "assistant",
      status: "streaming",
    });
    expect(resolveChatAnnouncementStatus(user, assistant, undefined)).toBe("generating");
  });

  test("reports stopped for cancelled timing", () => {
    const user = message({ id: "user-1", status: "success" });
    expect(
      resolveChatAnnouncementStatus(user, undefined, {
        promptMessageId: user.id,
        status: "cancelled",
      }),
    ).toBe("stopped");
  });

  test("reports failed for failed assistant", () => {
    const user = message({ id: "user-1", status: "success" });
    const assistant = message({
      id: "assistant-1",
      role: "assistant",
      status: "failed",
    });
    expect(resolveChatAnnouncementStatus(user, assistant, undefined)).toBe("failed");
  });

  test("builds announcement text from assistant parts", () => {
    const assistant = message({
      role: "assistant",
      status: "success",
      parts: [{ type: "text", text: "**Bold** answer" }],
    });
    expect(getChatAnnouncementText("ready", assistant)).toBe("Answer ready. Bold answer");
  });
});

describe("thread loading state", () => {
  test("shows loading only for an empty loading thread", () => {
    expect(
      shouldShowThreadLoading({ status: "LoadingFirstPage" }, { isLoading: true }, []),
    ).toBe(true);
    expect(
      shouldShowThreadLoading(
        { status: "LoadingFirstPage" },
        { isLoading: true },
        [message({ id: "user-1" })],
      ),
    ).toBe(false);
  });
});

describe("optimistic thread identity", () => {
  test("keeps one render key across the optimistic handoff", () => {
    const keys = new Map([["user-1", optimisticRenderKey("temp-1")]]);
    const realResults = [message({ id: "user-1" })];
    expect(applyRenderKeys(realResults, keys)[0]?.renderKey).toBe(
      "optimistic:temp-1",
    );
  });

  test("records the server id before the optimistic view is replaced", () => {
    const keys = new Map<string, string>();
    recordRenderKey(keys, {
      tempId: "temp-1",
      messageId: "user-1",
      prompt: "Hello",
      attachments: [],
      createdAt: 1,
    });
    expect(applyRenderKeys([message({ id: "user-1" })], keys)[0]?.renderKey).toBe(
      "optimistic:temp-1",
    );
  });

  test("uses the temp id before the server assigns an id", () => {
    expect(optimisticRenderKey("temp-1")).toBe("optimistic:temp-1");
  });

  test("waits for terminal timing before resolving", () => {
    const optimistic = {
      tempId: "temp-1",
      messageId: "user-1",
      prompt: "Hello",
      attachments: [],
      createdAt: 1,
    } as NonNullable<Parameters<typeof shouldResolveOptimistic>[0]>;
    const realResults = [message({ id: "user-1" })];
    expect(shouldResolveOptimistic(optimistic, realResults, false)).toBe(false);
    expect(shouldResolveOptimistic(optimistic, realResults, true)).toBe(true);
    expect(shouldResolveOptimistic({ ...optimistic, messageId: undefined }, realResults, true)).toBe(false);
  });
});
