"use client";

import { useEffect, useState } from "react";

export type ChatAnnouncementStatus =
  | "generating"
  | "ready"
  | "stopped"
  | "failed"
  | null;

function toSpokenAnswer(answerText: string) {
  return answerText
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(?:[-*+]|\d+\.)\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function getChatAnnouncement(
  status: ChatAnnouncementStatus,
  answerText: string,
) {
  if (status === "generating") return "Generating answer.";
  if (status === "stopped") return "Generation stopped.";
  if (status === "failed") return "Generation failed.";
  if (status !== "ready") return "";

  if (answerText.includes("```")) return "Answer ready. It includes code.";
  if (/^\s*\|/m.test(answerText)) return "Answer ready. It includes a table.";
  const spokenAnswer = toSpokenAnswer(answerText);
  if (spokenAnswer.length > 0 && spokenAnswer.length <= 600) {
    return `Answer ready. ${spokenAnswer}`;
  }
  return "Answer ready.";
}

export function ChatStatusAnnouncer({ message }: { message: string }) {
  const [announcedMessage, setAnnouncedMessage] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => setAnnouncedMessage(message), 120);
    return () => clearTimeout(timer);
  }, [message]);

  return (
    <div
      aria-atomic="true"
      aria-live="polite"
      className="sr-only"
      role="status"
    >
      {announcedMessage}
    </div>
  );
}
