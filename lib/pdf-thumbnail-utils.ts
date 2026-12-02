import type { PdfEngine } from "@embedpdf/models";

const PDFIUM_VERSION = "2.15.0";
const PDFIUM_WASM_URL = `https://cdn.jsdelivr.net/npm/@embedpdf/pdfium@${PDFIUM_VERSION}/dist/pdfium.wasm`;

let sharedEnginePromise: Promise<PdfEngine> | null = null;

export function getPdfSourceUrl(src: string) {
  if (/^\s*JVBERi0/.test(src) && !/[^A-Za-z0-9+/=\s]/.test(src)) {
    return `data:application/pdf;base64,${src.replace(/\s/g, "")}`;
  }

  return src;
}

export function loadSharedPdfEngine() {
  sharedEnginePromise ??= import("@embedpdf/engines/pdfium-worker-engine").then(
    ({ createPdfiumEngine }) => createPdfiumEngine(PDFIUM_WASM_URL, {}),
  );

  return sharedEnginePromise;
}
