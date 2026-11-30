import { describe, expect, test } from "bun:test";
import {
  clearPreviewUrl,
  fetchPreviewUrl,
  peekCachedPreviewUrl,
  saveEditedFile,
} from "../components/agent/preview-url-cache";
import { getEditedFileBytes } from "../components/agent/preview-modal/save-handlers";
import { resolvePreviewAllowEdit } from "../lib/file-edit";
import type { CsvViewerSaveApi } from "../components/extend/csv-viewer/csv-constants";

type FetchCall = { url: string; init?: RequestInit };

function stubFetch(handler: (url: string, init?: RequestInit) => Response) {
  const originalFetch = globalThis.fetch;
  const calls: FetchCall[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    return handler(url, init);
  }) as typeof fetch;
  return {
    calls,
    restore: () => {
      globalThis.fetch = originalFetch;
    },
  };
}

describe("preview edit save", () => {
  const editableFixtures = [
    ["brief.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
    ["slides.pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation"],
    ["marks.csv", "text/csv"],
    ["result.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  ];

  for (const [filename, mediaType] of editableFixtures) {
    test(`defaults edit access for ${filename}`, () => {
      expect(resolvePreviewAllowEdit(undefined, filename, mediaType)).toBe(true);
    });
  }

  test("respects an explicit false edit permission", () => {
    expect(resolvePreviewAllowEdit(false, "brief.docx", "")).toBe(false);
  });

  test("does not enable editing for PDFs", () => {
    expect(resolvePreviewAllowEdit(undefined, "guide.pdf", "application/pdf")).toBe(false);
  });

  test("posts edited bytes to the save route", async () => {
    const stub = stubFetch((url) => {
      if (url === "/api/files/edit") return Response.json({ ok: true });
      throw new Error(`Unexpected URL: ${url}`);
    });
    try {
      await saveEditedFile({
        storageKey: "documents/edit-me.docx",
        bytes: new Uint8Array([65, 66, 67]),
      });
    } finally {
      stub.restore();
    }

    const call = stub.calls.find((entry) => entry.url === "/api/files/edit");
    expect(call?.init?.method).toBe("POST");
    const body = JSON.parse(String(call?.init?.body));
    expect(body.storageKey).toBe("documents/edit-me.docx");
    expect(body.size).toBe(3);
    expect(atob(body.data)).toBe("ABC");
  });

  test("throws when the save route fails", async () => {
    const stub = stubFetch(() => Response.json({ error: "File not ready" }, { status: 409 }));
    try {
      let message = "";
      try {
        await saveEditedFile({
          storageKey: "browser/edit-me.xlsx",
          bytes: new Uint8Array([1]),
        });
      } catch (error) {
        message = error instanceof Error ? error.message : "";
      }
      expect(message).toBe("File not ready");
    } finally {
      stub.restore();
    }
  });

  test("clears cached preview URLs after a save", async () => {
    const stub = stubFetch((url) => {
      if (url === "/api/files/preview-url") {
        return Response.json({
          url: "https://example.test/preview.docx",
          filename: "preview.docx",
          expiresAt: Date.now() + 60 * 60 * 1000,
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    try {
      const key = "documents/clear-preview.docx";
      await fetchPreviewUrl(key);
      expect(peekCachedPreviewUrl(key) === null).toBe(false);
      clearPreviewUrl(key);
      expect(peekCachedPreviewUrl(key)).toBe(null);
    } finally {
      stub.restore();
    }
  });

  test("extracts edited CSV bytes", async () => {
    const csvSaveApi: CsvViewerSaveApi = { getText: () => "name,score\nAda,10" };
    const payload = await getEditedFileBytes({
      kind: "csv",
      docxEditor: null,
      pptxEditor: null,
      csvSaveApi,
      xlsxSaveApi: null,
    });
    expect(payload?.mediaType).toBe("text/csv;charset=utf-8");
    expect(new TextDecoder().decode(payload?.bytes)).toBe("name,score\nAda,10");
  });
});
