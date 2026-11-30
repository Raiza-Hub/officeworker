import { describe, expect, test } from "bun:test";
import {
  browserFileToRow,
  fileAwaitingApprovalLabel,
  fileBelongsToTurn,
  fileEditTargetForFile,
} from "../lib/chat-thread-files";

describe("fileEditTargetForFile", () => {
  test("keeps the storage key out of the visible prompt", () => {
    expect(
      fileEditTargetForFile(
        "marks.xlsx",
        "browser/user/session/outputs/marks.xlsx",
      ),
    ).toEqual({
      name: "marks.xlsx",
      key: "browser/user/session/outputs/marks.xlsx",
    });
    expect(fileEditTargetForFile("marks.xlsx")).toBeNull();
  });
});

describe("browserFileToRow", () => {
  test("keeps the R2 key for AI edit and preview", () => {
    expect(
      browserFileToRow({
        id: "file1",
        key: "browser/user/session/outputs/marks.xlsx",
        name: "marks.xlsx",
        kind: "output",
        status: "available",
        sessionId: "session1",
        sourcePath: "outputs/marks.xlsx",
      }),
    ).toEqual({
      id: "file1",
      name: "marks.xlsx",
      kind: "output",
      status: "available",
      storageKey: "browser/user/session/outputs/marks.xlsx",
      mediaType: null,
      error: null,
      size: null,
      sessionId: "session1",
    });
  });
});

describe("fileAwaitingApprovalLabel", () => {
  test("shows the awaiting approval count", () => {
    expect(fileAwaitingApprovalLabel(1)).toBe("1 Awaiting approval");
    expect(fileAwaitingApprovalLabel(2)).toBe("2 Awaiting approval");
  });
});

describe("fileBelongsToTurn", () => {
  test("keeps files created between the user prompt and the next prompt", () => {
    expect(fileBelongsToTurn(200, 100, 300)).toBe(true);
    expect(fileBelongsToTurn(100, 100, 300)).toBe(true);
    expect(fileBelongsToTurn(300, 100, 300)).toBe(false);
  });

  test("keeps later files when there is no next prompt", () => {
    expect(fileBelongsToTurn(500, 400, null)).toBe(true);
  });
});
