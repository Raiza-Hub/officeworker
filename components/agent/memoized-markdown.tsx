"use client";

import { Lexer } from "marked";
import { memo, useMemo } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";

const remarkPlugins = [remarkGfm, remarkBreaks];

const markdownComponents: Components = {
  p: ({ children }) => (
    <p className="m-0 mb-2 whitespace-pre-wrap break-words">{children}</p>
  ),
  h1: ({ children }) => (
    <h1 className="mt-3 mb-1 text-[15px] leading-5 font-semibold text-ink">
      {children}
    </h1>
  ),
  h2: ({ children }) => (
    <h2 className="mt-3 mb-1 text-[15px] leading-5 font-semibold text-ink">
      {children}
    </h2>
  ),
  h3: ({ children }) => (
    <h3 className="mt-2 mb-1 text-[14px] leading-5 font-semibold text-ink">
      {children}
    </h3>
  ),
  h4: ({ children }) => (
    <h4 className="mt-2 mb-1 text-[13px] leading-5 font-semibold text-ink">
      {children}
    </h4>
  ),
  h5: ({ children }) => (
    <h5 className="mt-2 mb-1 text-[13px] leading-5 font-semibold text-ink">
      {children}
    </h5>
  ),
  h6: ({ children }) => (
    <h6 className="mt-2 mb-1 text-[13px] leading-5 font-semibold text-ink">
      {children}
    </h6>
  ),
  strong: ({ children }) => (
    <strong className="font-semibold text-ink">{children}</strong>
  ),
  em: ({ children }) => <em className="italic">{children}</em>,
  ul: ({ children }) => (
    <ul className="mb-2 list-disc space-y-0.5 pl-5 marker:text-text-tertiary">
      {children}
    </ul>
  ),
  ol: ({ children }) => (
    <ol className="mb-2 list-decimal space-y-0.5 pl-5 marker:text-text-tertiary">
      {children}
    </ol>
  ),
  li: ({ children }) => <li className="leading-5.5">{children}</li>,
  a: ({ children, href }) => (
    <a
      className="text-primary underline decoration-primary/35 underline-offset-2"
      href={href ?? "#"}
      rel="noopener noreferrer nofollow ugc"
      target="_blank"
    >
      {children}
    </a>
  ),
  blockquote: ({ children }) => (
    <blockquote className="mb-2 border-l-2 border-border pl-3 text-text-dim">
      {children}
    </blockquote>
  ),
  code: ({ children }) => (
    <code className="rounded bg-secondary px-1 py-0.5 font-mono text-[12px] text-ink">
      {children}
    </code>
  ),
  pre: ({ children }) => (
    <pre className="mb-2 max-w-full overflow-x-auto overscroll-x-contain rounded-lg bg-secondary p-3 text-[12px] leading-5 text-ink [&_code]:bg-transparent [&_code]:p-0">
      {children}
    </pre>
  ),
  table: ({ children }) => (
    <div className="mb-2 block w-full min-w-0 max-w-full overflow-x-auto overscroll-x-contain">
      <table className="w-max min-w-full border-collapse text-[13px]">
        {children}
      </table>
    </div>
  ),
  th: ({ children }) => (
    <th className="border-b border-border px-2 py-1 text-left font-semibold text-ink">
      {children}
    </th>
  ),
  td: ({ children }) => (
    <td className="border-b border-border/60 px-2 py-1 align-top text-text-dim">
      {children}
    </td>
  ),
  hr: () => <hr className="my-3 border-border" />,
  img: ({ alt }) => <span className="text-text-dim">{alt || "Image"}</span>,
};

export function parseMarkdownIntoBlocks(markdown: string): string[] {
  try {
    return Lexer.lex(markdown, { gfm: true })
      .map((token) => token.raw)
      .filter((block) => block.trim().length > 0);
  } catch {
    return markdown ? [markdown] : [];
  }
}

export function makeIncompleteBlockSafe(block: string): string {
  if (block.trimStart().startsWith("```")) return block;
  if ((block.match(/```/g)?.length ?? 0) % 2 === 1) return block;

  let safe = block;
  if ((safe.match(/\*\*/g)?.length ?? 0) % 2 === 1) {
    safe = safe.replace(/\*\*/g, "");
  }
  if ((safe.match(/`/g)?.length ?? 0) % 2 === 1) {
    safe = safe.replace(/`/g, "");
  }
  safe = safe.replace(/\[([^\]]+)\]\([^)]*$/, "$1");
  return safe;
}

const MemoizedMarkdownBlock = memo(function MemoizedMarkdownBlock({
  content,
}: {
  content: string;
}) {
  return (
    <ReactMarkdown remarkPlugins={remarkPlugins} components={markdownComponents}>
      {content}
    </ReactMarkdown>
  );
});

export function MemoizedMarkdown({
  content,
  isStreaming = false,
}: {
  content: string;
  isStreaming?: boolean;
}) {
  const blocks = useMemo(() => parseMarkdownIntoBlocks(content), [content]);

  return (
    <>
      {blocks.map((block, index) => {
        const blockContent =
          isStreaming && index === blocks.length - 1
            ? makeIncompleteBlockSafe(block)
            : block;
        return <MemoizedMarkdownBlock key={index} content={blockContent} />;
      })}
    </>
  );
}
