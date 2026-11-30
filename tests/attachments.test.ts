import { describe, expect, test } from "bun:test";
import {
  attachmentBytesLimit,
  isImageAttachment,
  isPdfAttachment,
  isSpreadsheetAttachment,
  MAX_ATTACHMENT_BYTES,
  MAX_IMAGE_ATTACHMENT_BYTES,
  MAX_PDF_ATTACHMENT_BYTES,
} from "../lib/attachments";

describe("isSpreadsheetAttachment", () => {
  test("detects spreadsheet file extensions", () => {
    expect(
      isSpreadsheetAttachment({
        name: "budget.xlsx",
        mediaType: "application/octet-stream",
      }),
    ).toBe(true);
    expect(
      isSpreadsheetAttachment({
        name: "budget.xls",
        mediaType: "application/octet-stream",
      }),
    ).toBe(true);
    expect(
      isSpreadsheetAttachment({
        name: "budget.csv",
        mediaType: "application/octet-stream",
      }),
    ).toBe(true);
    expect(
      isSpreadsheetAttachment({
        name: "budget.tsv",
        mediaType: "application/octet-stream",
      }),
    ).toBe(true);
  });

  test("detects spreadsheet media types", () => {
    expect(
      isSpreadsheetAttachment({
        name: "download",
        mediaType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      }),
    ).toBe(true);
    expect(
      isSpreadsheetAttachment({ name: "download", mediaType: "text/csv" }),
    ).toBe(true);
    expect(
      isSpreadsheetAttachment({
        name: "download",
        mediaType: "text/tab-separated-values",
      }),
    ).toBe(true);
  });

  test("rejects non-spreadsheet attachments", () => {
    expect(
      isSpreadsheetAttachment({
        name: "report.pdf",
        mediaType: "application/pdf",
      }),
    ).toBe(false);
    expect(
      isSpreadsheetAttachment({
        name: "notes.txt",
        mediaType: "text/plain",
      }),
    ).toBe(false);
    expect(
      isSpreadsheetAttachment({
        name: "photo.png",
        mediaType: "image/png",
      }),
    ).toBe(false);
  });
});

describe("attachment size limits", () => {
  test("uses Z.ai limits for PDFs and images", () => {
    expect(
      attachmentBytesLimit({ name: "report.pdf", mediaType: "application/pdf" }),
    ).toBe(MAX_PDF_ATTACHMENT_BYTES);
    expect(
      attachmentBytesLimit({ name: "photo.png", mediaType: "image/png" }),
    ).toBe(MAX_IMAGE_ATTACHMENT_BYTES);
    expect(
      attachmentBytesLimit({ name: "notes.txt", mediaType: "text/plain" }),
    ).toBe(MAX_ATTACHMENT_BYTES);
  });

  test("detects PDFs and images from names and media types", () => {
    expect(isPdfAttachment({ name: "report", mediaType: "application/pdf" })).toBe(true);
    expect(isPdfAttachment({ name: "REPORT.PDF", mediaType: "" })).toBe(true);
    expect(isImageAttachment({ name: "photo", mediaType: "image/jpeg" })).toBe(true);
    expect(isImageAttachment({ name: "photo.JPG", mediaType: "" })).toBe(true);
  });
});
