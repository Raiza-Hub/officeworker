import type { Editor as DocxEditorInstance } from "@docx-editor.dev/react";
import type { PptxEditorInstance } from "@pptx-editor.dev/react";
import type { XlsxViewerSaveApi } from "@/lib/file-preview-types";
import type { CsvViewerSaveApi } from "@/components/extend/csv-viewer";
import { fetchDownloadUrl } from "@/components/agent/preview-url-cache";
import { downloadBlob, downloadFileUrl } from "@/lib/download";
import type { PreviewKind } from "@/lib/file-types";

const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const PPTX_MIME =
  "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const XLSX_MIME =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export async function saveDocx(
  editor: DocxEditorInstance,
  filename: string,
) {
  const bytes = await editor.save();
  if (!bytes) throw new Error("Nothing to download");
  downloadBlob(bytes, filename, DOCX_MIME);
}

export async function savePptx(
  editor: PptxEditorInstance,
  filename: string,
) {
  const bytes = editor.save();
  if (!bytes) throw new Error("The presentation cannot be saved.");
  downloadBlob(bytes, filename, PPTX_MIME);
}

export function saveCsv(api: CsvViewerSaveApi, filename: string) {
  const name = /\.(csv|tsv)$/i.test(filename)
    ? filename
    : `${filename}.csv`;
  downloadBlob(api.getText(), name, "text/csv;charset=utf-8");
}

export function saveXlsx(api: XlsxViewerSaveApi, filename: string) {
  const bytes = api.getBytes();
  if (!bytes) throw new Error("The spreadsheet cannot be saved.");
  downloadBlob(bytes as BlobPart, filename, XLSX_MIME);
}

export async function saveRemote(storageKey: string, filename: string) {
  const data = await fetchDownloadUrl(storageKey);
  downloadFileUrl(data.url, data.filename ?? filename);
}

export async function getEditedFileBytes(input: {
  kind: PreviewKind;
  docxEditor: DocxEditorInstance | null;
  pptxEditor: PptxEditorInstance | null;
  csvSaveApi: CsvViewerSaveApi | null;
  xlsxSaveApi: XlsxViewerSaveApi | null;
}): Promise<{ bytes: Uint8Array; mediaType: string } | null> {
  if (input.kind === "docx" && input.docxEditor) {
    const bytes = await input.docxEditor.save();
    return bytes ? { bytes: new Uint8Array(bytes), mediaType: DOCX_MIME } : null;
  }
  if (input.kind === "pptx" && input.pptxEditor) {
    const bytes = input.pptxEditor.save();
    return bytes ? { bytes: new Uint8Array(bytes), mediaType: PPTX_MIME } : null;
  }
  if (input.kind === "csv" && input.csvSaveApi) {
    return {
      bytes: new TextEncoder().encode(input.csvSaveApi.getText()),
      mediaType: "text/csv;charset=utf-8",
    };
  }
  if (input.kind === "sheet" && input.xlsxSaveApi) {
    const bytes = input.xlsxSaveApi.getBytes();
    if (!bytes) return null;
    if (bytes instanceof Uint8Array) return { bytes, mediaType: XLSX_MIME };
    return { bytes: new Uint8Array(bytes as ArrayBuffer), mediaType: XLSX_MIME };
  }
  return null;
}
