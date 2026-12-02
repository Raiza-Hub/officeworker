const MAX_KEY_NAME_LENGTH = 200;

export function deriveKind(type: string, name: string) {
  const t = type.toLowerCase();
  if (t.includes("pdf")) return "pdf";
  if (t.includes("wordprocessingml") || t.includes("msword")) return "word";
  if (t.includes("spreadsheetml") || t.includes("ms-excel") || t.includes("csv")) return "spreadsheet";
  if (t.includes("presentationml") || t.includes("ms-powerpoint")) return "slide";
  if (t.startsWith("image/")) return "image";
  const ext = name.toLowerCase().split(".").pop() ?? "";
  if (ext === "pdf") return "pdf";
  if (ext === "doc" || ext === "docx") return "word";
  if (ext === "xls" || ext === "xlsx" || ext === "csv") return "spreadsheet";
  if (ext === "ppt" || ext === "pptx") return "slide";
  if (["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "heic"].includes(ext)) return "image";
  return "other";
}

export function deriveSizeBucket(size: number) {
  if (size < 1 * 1024 * 1024) return "small";
  if (size < 10 * 1024 * 1024) return "medium";
  return "large";
}

export function presignKey(fileName: string): string {
  const sanitized = fileName
    .normalize("NFKD")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "");
  const base = sanitized.length > 0 ? sanitized : "file";
  return base.slice(-MAX_KEY_NAME_LENGTH);
}

export function documentsKey(fileName: string): string {
  return `documents/${crypto.randomUUID()}-${presignKey(fileName)}`;
}
