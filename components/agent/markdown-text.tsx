import { MemoizedMarkdown } from "@/components/agent/memoized-markdown";

export function MarkdownText({
  text,
  isStreaming = false,
}: {
  text: string;
  isStreaming?: boolean;
}) {
  const cleanText = text.trim();
  if (!cleanText) return null;

  return (
    <div className="max-w-none min-w-0 w-full text-sm leading-5.5 text-ink [&_li_p]:mb-0 [&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
      <MemoizedMarkdown content={cleanText} isStreaming={isStreaming} />
    </div>
  );
}
