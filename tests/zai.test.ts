import { describe, expect, test } from "bun:test";
import { buildAttachmentMessages } from "../convex/chatActions";
import { pdfFilePart, resolveZaiModelName } from "../convex/zai";

describe("Z.ai attachments", () => {
  test("builds PDF attachment as inline file data", async () => {
    const bytes = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 55]);
    const groups = await buildAttachmentMessages(
      [
        {
          key: "documents/report.pdf",
          name: "report.pdf",
          mediaType: "application/pdf",
          size: bytes.length,
        },
      ],
      async () => bytes,
    );

    expect(groups.pdfMessages).toEqual([
      {
        role: "user",
        content: [pdfFilePart(bytes, "report.pdf")],
      },
    ]);
    expect(groups.imageMessages).toEqual([]);
    expect(groups.textMessages).toEqual([]);
  });

  test("defaults to glm-5.3-flash and allows an AI_MODEL override", () => {
    const original = process.env.AI_MODEL;
    try {
      delete process.env.AI_MODEL;
      expect(resolveZaiModelName()).toBe("glm-5.3-flash");
      process.env.AI_MODEL = "glm-5.3-flash";
      expect(resolveZaiModelName()).toBe("glm-5.3-flash");
      process.env.AI_MODEL = "openrouter/free";
      expect(resolveZaiModelName()).toBe("openrouter/free");
    } finally {
      if (original === undefined) delete process.env.AI_MODEL;
      else process.env.AI_MODEL = original;
    }
  });
});
