import { createOpenAICompatible } from "@ai-sdk/openai-compatible";

export const ZAI_MODEL = "glm-5.3-flash";

const ZAI_BASE_URL = "https://api.z.ai/api/paas/v4";

export function pdfFilePart(data: Uint8Array, filename: string) {
  return {
    type: "file" as const,
    mediaType: "application/pdf",
    filename,
    data,
  };
}

export function resolveZaiModelName(): string {
  return process.env.AI_MODEL?.trim() || ZAI_MODEL;
}

export const zai = createOpenAICompatible({
  name: "zai",
  baseURL: process.env.ZAI_BASE_URL?.trim() || ZAI_BASE_URL,
  apiKey: process.env.ZAI_API_KEY ?? "",
  includeUsage: true,
});

export function zaiModel() {
  return zai.chatModel(resolveZaiModelName());
}
