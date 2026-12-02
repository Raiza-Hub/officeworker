"use client";

import { useSmoothText } from "@convex-dev/agent/react";
import { AlertTriangle, ChevronDown } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { AttachmentThumbnail } from "@/components/agent/attachment-thumbnail";
import { MarkdownText } from "@/components/agent/markdown-text";
import { type UIMessagePartList } from "@/components/agent/parts";
import { buildEntries } from "./thread-helpers";
import type { PreviewAttachment } from "@/lib/file-preview-types";

type Attachment = PreviewAttachment;

function useThrottledText(text: string, delayMs: number) {
  const [visibleText, setVisibleText] = useState(text);
  const latestTextRef = useRef(text);

  useEffect(() => {
    latestTextRef.current = text;
    const timer = setTimeout(() => setVisibleText(latestTextRef.current), delayMs);
    return () => clearTimeout(timer);
  }, [delayMs, text]);

  return visibleText;
}

export function TextPart({
  text,
  isStreaming = false,
}: {
  text: string;
  isStreaming?: boolean;
}) {
  const [smoothText] = useSmoothText(text);
  const visibleText = useThrottledText(smoothText, 50);
  return <MarkdownText text={visibleText} isStreaming={isStreaming} />;
}

export function AssistantMessage({
  parts,
  status,
  isStreaming,
  cancelled = false,
}: {
  parts: UIMessagePartList;
  status: string;
  isStreaming: boolean;
  cancelled?: boolean;
}) {
  const entries = buildEntries(parts);
  if (status === "failed" && !cancelled) {
    return (
      <div className="flex items-center gap-1.5 text-xs leading-none text-muted-foreground">
        <AlertTriangle
          aria-hidden="true"
          className="size-3.5 shrink-0 text-[#d64545]"
          strokeWidth={2}
        />
        <span>Something went wrong generating a reply.</span>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {entries.map((entry) => (
        <TextPart key={entry.key} text={entry.text} isStreaming={isStreaming} />
      ))}
      {isStreaming && entries.length === 0 && (
        <span className="sr-only">Thinking</span>
      )}
    </div>
  );
}

export function UserAttachments({
  attachments,
  onPreview,
  className = "",
}: {
  attachments: Attachment[];
  onPreview: (attachment: Attachment) => void;
  className?: string;
}) {
  if (attachments.length === 0) return null;
  return (
    <div className={`flex flex-wrap justify-end gap-x-2 gap-y-2 ${className}`.trim()}>
      {attachments.map((attachment) => (
        <AttachmentThumbnail
          key={attachment.key}
          attachment={attachment}
          onPreview={() => onPreview(attachment)}
          showName={false}
        />
      ))}
    </div>
  );
}

function UserPromptText({ text }: { text: string }) {
  const [isExpanded, setIsExpanded] = useState(false);
  const [isOverflowing, setIsOverflowing] = useState(false);
  const measureRef = useRef<HTMLParagraphElement>(null);
  const textId = useId();

  const showToggle = isOverflowing || isExpanded;

  useEffect(() => {
    const element = measureRef.current;
    if (!element) return;
    const update = () =>
      setIsOverflowing(element.scrollHeight > element.clientHeight + 1);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [text, showToggle]);

  const content = (
    <div className="relative">
      <p
        ref={measureRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 m-0 line-clamp-3 max-h-[4.125rem] overflow-hidden whitespace-pre-wrap break-words opacity-0"
      >
        {text}
      </p>
      <p
        id={textId}
        className={`m-0 whitespace-pre-wrap break-words ${
          showToggle && !isExpanded ? "line-clamp-3 pr-6" : showToggle ? "pr-6" : ""
        }`}
      >
        {text}
      </p>
      {showToggle ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute right-0 bottom-0 inline-flex size-5 items-center justify-center rounded-md text-text-tertiary"
        >
          <ChevronDown
            className={`size-3.5 ${isExpanded ? "rotate-180" : ""}`}
            strokeWidth={2}
          />
        </span>
      ) : null}
    </div>
  );

  if (showToggle) {
    return (
      <button
        type="button"
        aria-expanded={isExpanded}
        aria-controls={textId}
        onClick={() => setIsExpanded((expanded) => !expanded)}
        className="w-fit max-w-full cursor-pointer select-text rounded-xl bg-user-prompt-bg px-3.5 py-2.5 text-left text-sm leading-5.5 text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
      >
        {content}
      </button>
    );
  }

  return (
    <div className="w-fit max-w-full rounded-xl bg-user-prompt-bg px-3.5 py-2.5 text-sm leading-5.5 text-ink">
      {content}
    </div>
  );
}

export function UserPromptBubble({
  text,
  attachments,
  onPreview,
}: {
  text: string;
  attachments: Attachment[];
  onPreview: (attachment: Attachment) => void;
}) {
  const hasText = text.trim().length > 0;
  if (!hasText && attachments.length === 0) return null;
  return (
    <div className="flex max-w-[min(78%,36rem)] flex-col items-end gap-2">
      <UserAttachments attachments={attachments} onPreview={onPreview} />
      {hasText ? <UserPromptText key={text} text={text} /> : null}
    </div>
  );
}
