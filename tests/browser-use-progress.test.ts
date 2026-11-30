import { describe, expect, test } from "bun:test";
import {
  isDeniedPart,
  isIncompletePart,
  isRunningPart,
  toolDetailText,
  toolProgressText,
} from "../components/agent/parts";
import { toolLabel } from "../components/agent/activity-row-utils";
import {
  browserFileToRow,
  canEditPreviewRow,
  fileCountLabel,
  fileEditPrefixForName,
} from "../lib/chat-thread-files";

describe("isRunningPart", () => {
  test("keeps preliminary output running", () => {
    expect(
      isRunningPart({ state: "output-available", preliminary: true }),
    ).toBe(true);
  });

  test("treats completed output as done", () => {
    expect(
      isRunningPart({ state: "output-available", preliminary: false }),
    ).toBe(false);
  });
});

describe("tool state helpers", () => {
  test("stops running input parts when the stream stops", () => {
    expect(isRunningPart({ state: "input-available" }, false)).toBe(false);
    expect(isIncompletePart({ state: "input-available" }, false)).toBe(true);
    expect(isIncompletePart({ state: "input-available" }, true)).toBe(false);
  });

  test("detects denied output and rejected approvals", () => {
    expect(isDeniedPart({ state: "output-denied" })).toBe(true);
    expect(
      isDeniedPart({ state: "approval-responded", approval: { approved: false } }),
    ).toBe(true);
    expect(
      isDeniedPart({ state: "approval-responded", approval: { approved: true } }),
    ).toBe(false);
  });

  test("formats tool detail", () => {
    expect(toolDetailText({ errorText: "File not found." })).toBe(
      "File not found.",
    );
    expect(toolDetailText({ output: '{"ok":true}' })).toBe(
      '{\n  "ok": true\n}',
    );
  });

  test("uses failed labels for failed tools", () => {
    expect(toolLabel("read_file", { name: "report.csv" }).failed).toBe(
      "Failed to read report.csv",
    );
    expect(toolLabel("browser_use", {}).denied).toBe("Denied Browser Use");
  });
});

describe("toolProgressText", () => {
  test("reads the progress label from JSON output", () => {
    expect(
      toolProgressText(JSON.stringify({ progress: "Opening portal", label: "Browser Use" })),
    ).toBe("Opening portal");
  });

  test("reads plain text output", () => {
    expect(toolProgressText("  Filled the form  ")).toBe("Filled the form");
  });
});

describe("chat thread file helpers", () => {
  test("maps a native browser file to a row", () => {
    const row = browserFileToRow({
      id: "file-1",
      key: "browser/teacher/marks/result.xlsx",
      name: "result.xlsx",
      kind: "output",
      status: "available",
      mediaType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      size: 100,
      sessionId: "session-1",
    });
    expect(row.id).toBe("file-1");
    expect(row.name).toBe("result.xlsx");
    expect(row.kind).toBe("output");
    expect(row.status).toBe("available");
    expect(row.storageKey).toBe("browser/teacher/marks/result.xlsx");
  });

  test("keeps composer and label text", () => {
    expect(fileEditPrefixForName("marks.xlsx")).toBe("@marks.xlsx ");
    expect(fileCountLabel(2)).toBe("Files (2)");
  });

  test("allows preview edit for editable file kinds", () => {
    expect(
      canEditPreviewRow({
        id: "input-1",
        name: "brief.docx",
        kind: "input",
        status: "available",
        storageKey: "documents/brief.docx",
      }),
    ).toBe(true);
    expect(
      canEditPreviewRow({
        id: "output-1",
        name: "result.xlsx",
        kind: "output",
        status: "available",
        storageKey: "browser/teacher/result.xlsx",
      }),
    ).toBe(true);
    expect(
      canEditPreviewRow({
        id: "candidate-1",
        name: "marks.xlsx",
        kind: "upload_candidate",
        status: "cancelled",
        storageKey: "browser/teacher/marks.xlsx",
      }),
    ).toBe(true);
  });

  test("hides preview edit for blocked states and file types", () => {
    expect(
      canEditPreviewRow({
        id: "candidate-2",
        name: "marks.xlsx",
        kind: "upload_candidate",
        status: "preparing",
        storageKey: "browser/teacher/marks-1.xlsx",
      }),
    ).toBe(false);
    expect(
      canEditPreviewRow({
        id: "candidate-3",
        name: "marks.xlsx",
        kind: "upload_candidate",
        status: "uploading",
        storageKey: "browser/teacher/marks-2.xlsx",
      }),
    ).toBe(false);
    expect(
      canEditPreviewRow({
        id: "output-2",
        name: "scan.pdf",
        kind: "output",
        status: "available",
        storageKey: "browser/teacher/scan.pdf",
      }),
    ).toBe(false);
    expect(
      canEditPreviewRow({
        id: "output-3",
        name: "photo.png",
        kind: "output",
        status: "available",
        storageKey: "browser/teacher/photo.png",
      }),
    ).toBe(false);
    expect(
      canEditPreviewRow({
        id: "output-4",
        name: "result.xlsx",
        kind: "output",
        status: "available",
        storageKey: null,
      }),
    ).toBe(false);
  });
});
