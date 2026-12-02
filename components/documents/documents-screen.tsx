"use client";

import { AgentChatHeader } from "@/components/agent/agent-chat-header";
import { DocumentView } from "@/components/documents/document-view";

export function DocumentsScreen() {
  return (
    <div className="flex h-full min-h-0 flex-col bg-agent-page-bg text-ink">
      <AgentChatHeader title="Documents" showDropdown={false} />
      <DocumentView />
    </div>
  );
}
