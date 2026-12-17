"use client";

import { Fragment, type ReactNode } from "react";

// Small, safe markdown renderer for assistant replies.
// No dangerouslySetInnerHTML, no external markdown dependency. Supports
// fenced code blocks, headings, lists, blockquotes, inline code, bold and
// http(s) links — enough for dense engineering answers.

type Block =
  | { kind: "code"; lang: string; text: string }
  | { kind: "heading"; level: number; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "list"; ordered: boolean; items: string[] }
  | { kind: "quote"; text: string }
  | { kind: "hr" };

function parseBlocks(markdown: string): Block[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];

    if (line.trim().startsWith("```")) {
      const lang = line.trim().slice(3).trim();
      const body: string[] = [];
      index += 1;
      while (index < lines.length && !lines[index].trim().startsWith("```")) {
        body.push(lines[index]);
        index += 1;
      }
      index += 1; // closing fence (or EOF)
      blocks.push({ kind: "code", lang, text: body.join("\n") });
      continue;
    }

    if (!line.trim()) {
      index += 1;
      continue;
    }

    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      blocks.push({ kind: "heading", level: heading[1].length, text: heading[2] });
      index += 1;
      continue;
    }

    if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
      blocks.push({ kind: "hr" });
      index += 1;
      continue;
    }

    const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
    if (bullet) {
      const items: string[] = [];
      while (index < lines.length) {
        const match = /^\s*[-*]\s+(.*)$/.exec(lines[index]);
        if (!match) break;
        items.push(match[1]);
        index += 1;
      }
      blocks.push({ kind: "list", ordered: false, items });
      continue;
    }

    const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (numbered) {
      const items: string[] = [];
      while (index < lines.length) {
        const match = /^\s*\d+[.)]\s+(.*)$/.exec(lines[index]);
        if (!match) break;
        items.push(match[1]);
        index += 1;
      }
      blocks.push({ kind: "list", ordered: true, items });
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      const body: string[] = [];
      while (index < lines.length && /^\s*>\s?/.test(lines[index])) {
        body.push(lines[index].replace(/^\s*>\s?/, ""));
        index += 1;
      }
      blocks.push({ kind: "quote", text: body.join("\n") });
      continue;
    }

    const paragraph: string[] = [line];
    index += 1;
    while (
      index < lines.length &&
      lines[index].trim() &&
      !/^(#{1,4})\s+/.test(lines[index]) &&
      !/^\s*[-*]\s+/.test(lines[index]) &&
      !/^\s*\d+[.)]\s+/.test(lines[index]) &&
      !/^\s*>\s?/.test(lines[index]) &&
      !lines[index].trim().startsWith("```")
    ) {
      paragraph.push(lines[index]);
      index += 1;
    }
    blocks.push({ kind: "paragraph", text: paragraph.join("\n") });
  }

  return blocks;
}

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = /`([^`]+)`|\*\*([^*]+)\*\*|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let counter = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    const key = `${keyPrefix}-i${counter}`;
    if (match[1] !== undefined) {
      nodes.push(
        <code
          key={key}
          className="rounded border border-white/10 bg-white/[0.06] px-1 py-0.5 font-mono text-[0.85em] text-zinc-200"
        >
          {match[1]}
        </code>,
      );
    } else if (match[2] !== undefined) {
      nodes.push(
        <strong key={key} className="font-semibold text-zinc-100">
          {match[2]}
        </strong>,
      );
    } else {
      nodes.push(
        <a
          key={key}
          href={match[4]}
          target="_blank"
          rel="noopener noreferrer nofollow"
          className="text-[#ff9800] underline decoration-[#ff9800]/40 underline-offset-2 hover:decoration-[#ff9800]"
        >
          {match[3]}
        </a>,
      );
    }
    last = pattern.lastIndex;
    counter += 1;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

function CodeBlock({ lang, text }: { lang: string; text: string }) {
  return (
    <div className="my-3 overflow-hidden rounded-lg border border-white/10 bg-[#050506]">
      <div className="flex items-center justify-between border-b border-white/[0.06] px-3 py-1.5">
        <span className="font-mono text-[10px] uppercase tracking-widest text-zinc-500">
          {lang || "code"}
        </span>
      </div>
      <pre className="overflow-x-auto p-3 text-xs leading-relaxed text-zinc-200">
        <code className="font-mono">{text}</code>
      </pre>
    </div>
  );
}

export default function AssistantMarkdown({ text }: { text: string }) {
  const blocks = parseBlocks(text);
  return (
    <div className="text-[14px] leading-relaxed text-zinc-200">
      {blocks.map((block, index) => {
        const key = `b${index}`;
        if (block.kind === "code") return <CodeBlock key={key} lang={block.lang} text={block.text} />;
        if (block.kind === "hr") return <hr key={key} className="my-4 border-white/10" />;
        if (block.kind === "heading") {
          const size =
            block.level <= 1
              ? "text-base"
              : block.level === 2
                ? "text-[15px]"
                : "text-sm";
          return (
            <p key={key} className={`mt-4 mb-1.5 font-semibold text-zinc-100 ${size}`}>
              {renderInline(block.text, key)}
            </p>
          );
        }
        if (block.kind === "quote") {
          return (
            <blockquote
              key={key}
              className="my-2 border-l-2 border-[#ff9800]/50 pl-3 text-zinc-400"
            >
              {block.text.split("\n").map((line, lineIndex) => (
                <Fragment key={`${key}-l${lineIndex}`}>
                  {lineIndex > 0 ? <br /> : null}
                  {renderInline(line, `${key}-l${lineIndex}`)}
                </Fragment>
              ))}
            </blockquote>
          );
        }
        if (block.kind === "list") {
          const Tag = block.ordered ? "ol" : "ul";
          return (
            <Tag
              key={key}
              className={`my-2 space-y-1 pl-5 ${block.ordered ? "list-decimal" : "list-disc"} marker:text-zinc-500`}
            >
              {block.items.map((item, itemIndex) => (
                <li key={`${key}-${itemIndex}`}>{renderInline(item, `${key}-${itemIndex}`)}</li>
              ))}
            </Tag>
          );
        }
        return (
          <p key={key} className="my-2 whitespace-pre-wrap">
            {renderInline(block.text, key)}
          </p>
        );
      })}
    </div>
  );
}
