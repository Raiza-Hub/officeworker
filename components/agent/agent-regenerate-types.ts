import type { ChatAttachment } from "@/lib/attachments";

export type RegenerateTarget = {
  messageId: string;
  prompt: string;
  attachments: ChatAttachment[];
};
