import { describe, expect, test } from "bun:test";
import * as bunTest from "bun:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const { afterAll, mock } = bunTest as unknown as {
  afterAll: (fn: () => void) => void;
  mock: {
    module: (path: string, factory: () => Record<string, unknown>) => void;
    restore: () => void;
  };
};

const controlState = {
  docxEditable: true,
  pptxEditable: true,
  xlsxEditable: true,
  csvEditable: true,
  csvZoom: 1,
  imageZoom: 1,
  setCsvZoom: () => {},
  setImageZoom: () => {},
  toggleCsv: () => {},
  toggleXlsx: () => {},
  toggleDocx: () => {},
  togglePptx: () => {},
  reset: () => {},
};

let currentUrl = {
  kind: "docx",
  activeFilename: "brief.docx",
  activeMediaType:
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};
const capturedActions: Array<Record<string, unknown>> = [];

mock.module("motion/react", () => ({
  m: {
    div: (props: Record<string, unknown>) =>
      React.createElement("div", null, props.children as React.ReactNode),
  },
  useReducedMotion: () => false,
}));

mock.module("@/hooks/use-preview-modal-state", () => ({
  usePreviewEditorState: () => ({
    pdfZoomApi: null,
    pptxZoomApi: null,
    pptxEditor: null,
    pptxView: "normal",
    docxZoomApi: null,
    docxEditor: null,
    xlsxSaveApi: null,
    csvSaveApi: null,
    setPdfZoomApi: () => {},
    setPptxZoomApi: () => {},
    setPptxEditor: () => {},
    setDocxZoomApi: () => {},
    setDocxEditor: () => {},
    setXlsxSaveApi: () => {},
    setCsvSaveApi: () => {},
  }),
  usePreviewControlState: () => controlState,
  usePreviewDismiss: () => () => {},
  usePreviewUrlState: () => ({
    ...currentUrl,
    previewUrl: "https://example.test/file",
    isContentLoading: false,
    markLoaded: () => {},
    markPreviewError: () => {},
    refresh: () => {},
  }),
  usePreviewActions: (input: Record<string, unknown>) => {
    capturedActions.push(input);
    return {
      isDownloading: false,
      isSaving: false,
      editToggle: null,
      canDownload: true,
      canSave: false,
      handleDownload: () => {},
      handleSave: () => {},
      handleCopyLink: () => {},
    };
  },
}));

mock.module("@/components/agent/preview-modal/preview-toolbar", () => ({
  PreviewToolbar: () => null,
}));

mock.module("@/components/agent/preview-modal/preview-content", () => ({
  PreviewContent: (props: Record<string, unknown>) =>
    React.createElement("div", {
      "data-docx-editable": String(props.docxEditable),
      "data-pptx-editable": String(props.pptxEditable),
      "data-xlsx-editable": String(props.xlsxEditable),
      "data-csv-editable": String(props.csvEditable),
    }),
}));

const { PreviewModal } = await import("../components/agent/preview-modal/index");

afterAll(() => {
  mock.restore();
});

function renderModal(allowEdit?: boolean) {
  return renderToStaticMarkup(
    React.createElement(PreviewModal, {
      storageKey: "documents/file",
      filename: currentUrl.activeFilename,
      mediaType: currentUrl.activeMediaType,
      allowEdit,
      onClose: () => {},
    }),
  );
}

describe("preview modal edit permission", () => {
  const cases = [
    {
      kind: "docx",
      filename: "brief.docx",
      mediaType:
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      attribute: "data-docx-editable",
    },
    {
      kind: "pptx",
      filename: "slides.pptx",
      mediaType:
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      attribute: "data-pptx-editable",
    },
    {
      kind: "sheet",
      filename: "result.xlsx",
      mediaType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      attribute: "data-xlsx-editable",
    },
    {
      kind: "csv",
      filename: "marks.csv",
      mediaType: "text/csv",
      attribute: "data-csv-editable",
    },
  ];

  for (const testCase of cases) {
    test(`passes default edit access to the ${testCase.kind} editor`, () => {
      currentUrl = {
        kind: testCase.kind,
        activeFilename: testCase.filename,
        activeMediaType: testCase.mediaType,
      };
      capturedActions.length = 0;

      const html = renderModal();

      expect(html.includes(`${testCase.attribute}="true"`)).toBe(true);
      expect(capturedActions[0]?.allowEdit).toBe(true);
    });
  }

  test("keeps editors read-only when edit access is explicitly false", () => {
    currentUrl = {
      kind: "docx",
      activeFilename: "brief.docx",
      activeMediaType:
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    };
    capturedActions.length = 0;

    const html = renderModal(false);

    expect(html.includes('data-docx-editable="false"')).toBe(true);
    expect(capturedActions[0]?.allowEdit).toBe(false);
  });
});
