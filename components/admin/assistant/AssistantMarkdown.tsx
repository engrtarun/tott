"use client";

import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";

// Chat-grade GFM renderer for assistant replies.
// No dangerouslySetInnerHTML, no external markdown dependency. Supports fenced
// code blocks (with copy), headings, GFM tables, nested / task lists,
// blockquotes, horizontal rules, inline + block math (lightweight LaTeX
// formatting), strikethrough, bold/italic, links, autolinks and numbered
// citation chips ([1], [2], …) wired to the sources panel.

type InlineContext = {
  citationCount: number;
  onCitationClick?: (index: number) => void;
};

type Align = "left" | "center" | "right";

type ListItem = {
  text: string;
  checked?: boolean;
  children: ListBlock[];
};

type ListBlock = {
  kind: "list";
  ordered: boolean;
  start: number;
  items: ListItem[];
};

type Block =
  | { kind: "code"; lang: string; text: string }
  | { kind: "math"; text: string }
  | { kind: "heading"; level: number; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "quote"; blocks: Block[] }
  | { kind: "table"; headers: string[]; align: Align[]; rows: string[][] }
  | { kind: "hr" }
  | ListBlock;

type ListLine = {
  indent: number;
  ordered: boolean;
  start: number;
  text: string;
};

const LIST_LINE_RE = /^([ \t]*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const FENCE_RE = /^\s*(`{3,}|~{3,})\s*([^\s`~]*)/;
const HEADING_RE = /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;
const HR_RE = /^\s*(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/;

function matchListLine(line: string): ListLine | null {
  const match = LIST_LINE_RE.exec(line);
  if (!match) return null;
  const indent = match[1].replace(/\t/g, "  ").length;
  const marker = match[2];
  const ordered = /\d/.test(marker);
  return {
    indent,
    ordered,
    start: ordered ? parseInt(marker, 10) : 1,
    text: match[3],
  };
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|") && !trimmed.endsWith("\\|")) trimmed = trimmed.slice(0, -1);
  const cells: string[] = [];
  let current = "";
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === "\\" && trimmed[i + 1] === "|") {
      current += "|";
      i += 1;
      continue;
    }
    if (ch === "|") {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

function isTableDelimiter(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("-")) return false;
  const cells = splitTableRow(trimmed);
  if (cells.length === 0) return false;
  return cells.every((cell) => /^:?-{1,}:?$/.test(cell));
}

function isTableStart(lines: string[], index: number): boolean {
  const line = lines[index];
  if (!line || !line.includes("|")) return false;
  const next = lines[index + 1];
  return Boolean(next && next.includes("-") && isTableDelimiter(next));
}

function isHr(line: string): boolean {
  return HR_RE.test(line);
}

function isListStart(line: string): boolean {
  return matchListLine(line) !== null;
}

function parseList(lines: string[], startIndex: number): { block: ListBlock; next: number } {
  const first = matchListLine(lines[startIndex])!;
  const root: ListBlock = { kind: "list", ordered: first.ordered, start: first.start, items: [] };
  const stack: Array<{ indent: number; node: ListBlock }> = [{ indent: first.indent, node: root }];
  let index = startIndex;

  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      let peek = index + 1;
      while (peek < lines.length && !lines[peek].trim()) peek += 1;
      const nextItem = peek < lines.length ? matchListLine(lines[peek]) : null;
      if (nextItem && nextItem.indent >= first.indent) {
        index = peek;
        continue;
      }
      break;
    }

    const matched = matchListLine(line);
    if (!matched) {
      const trimmed = line.trim();
      const top = stack[stack.length - 1];
      const current = top.node.items[top.node.items.length - 1];
      if (!current) break;
      const blockish =
        FENCE_RE.test(trimmed) ||
        /^(#{1,6}\s|>|\$\$)/.test(trimmed) ||
        isHr(line) ||
        isTableStart(lines, index);
      if (blockish) break;
      const leading = (line.match(/^[ \t]*/)?.[0] ?? "").replace(/\t/g, "  ").length;
      if (leading >= top.indent || /^\S/.test(line)) {
        current.text = `${current.text} ${trimmed}`;
        index += 1;
        continue;
      }
      break;
    }

    while (stack.length > 1 && matched.indent < stack[stack.length - 1].indent) {
      stack.pop();
    }
    let top = stack[stack.length - 1];

    if (matched.indent > top.indent) {
      const parent = top.node.items[top.node.items.length - 1];
      if (!parent) break;
      const child: ListBlock = {
        kind: "list",
        ordered: matched.ordered,
        start: matched.start,
        items: [],
      };
      parent.children.push(child);
      stack.push({ indent: matched.indent, node: child });
      top = stack[stack.length - 1];
    } else if (matched.indent === top.indent && matched.ordered !== top.node.ordered) {
      // Marker family changed at this depth: finish this list and let the
      // outer parser open a sibling list.
      break;
    }

    const task = /^\[([ xX])\]\s+(.*)$/.exec(matched.text);
    top.node.items.push({
      text: task ? task[2] : matched.text,
      ...(task ? { checked: task[1].toLowerCase() === "x" } : {}),
      children: [],
    });
    index += 1;
  }

  return { block: root, next: index };
}

function startsBlock(lines: string[], index: number): boolean {
  const line = lines[index];
  if (!line || !line.trim()) return true;
  if (FENCE_RE.test(line)) return true;
  if (/^\s*\$\$/.test(line)) return true;
  if (HEADING_RE.test(line)) return true;
  if (isHr(line)) return true;
  if (/^\s*>\s?/.test(line)) return true;
  if (isListStart(line)) return true;
  if (isTableStart(lines, index)) return true;
  return false;
}

function parseBlocks(markdown: string): Block[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];

    const fence = FENCE_RE.exec(line);
    if (fence) {
      const marker = fence[1][0];
      const minLen = fence[1].length;
      const lang = (fence[2] ?? "").trim();
      const body: string[] = [];
      index += 1;
      while (index < lines.length) {
        const closing = lines[index].trim();
        if (closing.length >= minLen && closing === marker.repeat(closing.length)) {
          index += 1;
          break;
        }
        body.push(lines[index]);
        index += 1;
      }
      blocks.push({ kind: "code", lang, text: body.join("\n") });
      continue;
    }

    if (!line.trim()) {
      index += 1;
      continue;
    }

    if (/^\s*\$\$/.test(line)) {
      const rest = line.replace(/^\s*\$\$/, "");
      const sameLineClose = rest.indexOf("$$");
      if (sameLineClose >= 0) {
        blocks.push({ kind: "math", text: rest.slice(0, sameLineClose).trim() });
        index += 1;
        continue;
      }
      const body: string[] = [rest];
      index += 1;
      while (index < lines.length) {
        const close = lines[index].indexOf("$$");
        if (close >= 0) {
          body.push(lines[index].slice(0, close));
          index += 1;
          break;
        }
        body.push(lines[index]);
        index += 1;
      }
      blocks.push({ kind: "math", text: body.join("\n").trim() });
      continue;
    }

    const heading = HEADING_RE.exec(line);
    if (heading) {
      blocks.push({ kind: "heading", level: heading[1].length, text: heading[2] });
      index += 1;
      continue;
    }

    if (isHr(line)) {
      blocks.push({ kind: "hr" });
      index += 1;
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      const body: string[] = [];
      while (index < lines.length && /^\s*>\s?/.test(lines[index])) {
        body.push(lines[index].replace(/^\s*>\s?/, ""));
        index += 1;
      }
      blocks.push({ kind: "quote", blocks: parseBlocks(body.join("\n")) });
      continue;
    }

    if (isTableStart(lines, index)) {
      const headers = splitTableRow(lines[index]);
      const delimiter = splitTableRow(lines[index + 1]);
      const align: Align[] = headers.map((_, cellIndex) => {
        const spec = delimiter[cellIndex] ?? "";
        const left = spec.startsWith(":");
        const right = spec.endsWith(":");
        if (left && right) return "center";
        if (right) return "right";
        return "left";
      });
      const rows: string[][] = [];
      index += 2;
      while (index < lines.length) {
        const rowLine = lines[index];
        if (!rowLine.trim() || !rowLine.includes("|")) break;
        if (FENCE_RE.test(rowLine)) break;
        const cells = splitTableRow(rowLine);
        rows.push(headers.map((_, cellIndex) => cells[cellIndex] ?? ""));
        index += 1;
      }
      blocks.push({ kind: "table", headers, align, rows });
      continue;
    }

    if (isListStart(line)) {
      const parsed = parseList(lines, index);
      blocks.push(parsed.block);
      index = parsed.next > index ? parsed.next : index + 1;
      continue;
    }

    const paragraph: string[] = [line];
    index += 1;
    while (index < lines.length && !startsBlock(lines, index)) {
      paragraph.push(lines[index]);
      index += 1;
    }
    blocks.push({ kind: "paragraph", text: paragraph.join("\n") });
  }

  return blocks;
}

const SUPERSCRIPT: Record<string, string> = {
  "0": "⁰",
  "1": "¹",
  "2": "²",
  "3": "³",
  "4": "⁴",
  "5": "⁵",
  "6": "⁶",
  "7": "⁷",
  "8": "⁸",
  "9": "⁹",
  "+": "⁺",
  "-": "⁻",
  "=": "⁼",
  "(": "⁽",
  ")": "⁾",
  n: "ⁿ",
  i: "ⁱ",
  x: "ˣ",
};

const SUBSCRIPT: Record<string, string> = {
  "0": "₀",
  "1": "₁",
  "2": "₂",
  "3": "₃",
  "4": "₄",
  "5": "₅",
  "6": "₆",
  "7": "₇",
  "8": "₈",
  "9": "₉",
  "+": "₊",
  "-": "₋",
  "=": "₌",
  "(": "₍",
  ")": "₎",
  a: "ₐ",
  e: "ₑ",
  i: "ᵢ",
  j: "ⱼ",
  n: "ₙ",
  o: "ₒ",
  x: "ₓ",
};

function toScript(value: string, table: Record<string, string>, marker: string): string {
  const chars = Array.from(value);
  if (chars.every((ch) => table[ch] !== undefined)) {
    return chars.map((ch) => table[ch]).join("");
  }
  return `${marker}(${value})`;
}

const LATEX_SYMBOLS: Array<[RegExp, string]> = [
  [/\\sqrt\{([^{}]*)\}/g, "√($1)"],
  [/\\times/g, "×"],
  [/\\cdot/g, "·"],
  [/\\div/g, "÷"],
  [/\\pm/g, "±"],
  [/\\mp/g, "∓"],
  [/\\leq?\b/g, "≤"],
  [/\\geq?\b/g, "≥"],
  [/\\neq?\b/g, "≠"],
  [/\\approx/g, "≈"],
  [/\\equiv/g, "≡"],
  [/\\infty/g, "∞"],
  [/\\sum/g, "∑"],
  [/\\prod/g, "∏"],
  [/\\int/g, "∫"],
  [/\\partial/g, "∂"],
  [/\\nabla/g, "∇"],
  [/\\rightarrow|\\to\b/g, "→"],
  [/\\leftarrow/g, "←"],
  [/\\Rightarrow/g, "⇒"],
  [/\\Leftarrow/g, "⇐"],
  [/\\in\b/g, "∈"],
  [/\\notin/g, "∉"],
  [/\\subset/g, "⊂"],
  [/\\cup/g, "∪"],
  [/\\cap/g, "∩"],
  [/\\alpha/g, "α"],
  [/\\beta/g, "β"],
  [/\\gamma/g, "γ"],
  [/\\delta/g, "δ"],
  [/\\epsilon/g, "ε"],
  [/\\theta/g, "θ"],
  [/\\lambda/g, "λ"],
  [/\\mu/g, "μ"],
  [/\\pi/g, "π"],
  [/\\rho/g, "ρ"],
  [/\\sigma/g, "σ"],
  [/\\tau/g, "τ"],
  [/\\phi/g, "φ"],
  [/\\omega/g, "ω"],
  [/\\Delta/g, "Δ"],
  [/\\Theta/g, "Θ"],
  [/\\Lambda/g, "Λ"],
  [/\\Sigma/g, "Σ"],
  [/\\Phi/g, "Φ"],
  [/\\Omega/g, "Ω"],
  [/\\left|\\right/g, ""],
  [/\\[,;:!]/g, " "],
  [/\\log/g, "log"],
  [/\\ln/g, "ln"],
  [/\\sin/g, "sin"],
  [/\\cos/g, "cos"],
  [/\\tan/g, "tan"],
  [/\\lim/g, "lim"],
];

/** Lightweight LaTeX → readable unicode math text (no dependency). */
export function formatMath(raw: string): string {
  let value = raw.trim();
  if (!value) return raw;
  for (const command of ["text", "mathrm", "mathbf", "mathit", "operatorname", "mathbb"]) {
    value = value.replace(new RegExp(`\\\\${command}\\{([^{}]*)\\}`, "g"), "$1");
  }
  for (let pass = 0; pass < 4; pass += 1) {
    const next = value.replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, "($1)/($2)");
    if (next === value) break;
    value = next;
  }
  for (const [pattern, replacement] of LATEX_SYMBOLS) {
    value = value.replace(pattern, replacement);
  }
  value = value.replace(
    /\^\{([^{}]+)\}|\^([A-Za-z0-9+-])/g,
    (_match, braced: string | undefined, single: string | undefined) =>
      toScript(braced ?? single ?? "", SUPERSCRIPT, "^"),
  );
  value = value.replace(
    /_\{([^{}]+)\}|_([A-Za-z0-9+-])/g,
    (_match, braced: string | undefined, single: string | undefined) =>
      toScript(braced ?? single ?? "", SUBSCRIPT, "_"),
  );
  value = value
    .replace(/[{}]/g, "")
    .replace(/\s+/g, " ")
    .replace(/\s+([,.;:)])/g, "$1")
    .trim();
  return value || raw;
}

function safeHref(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return trimmed;
  try {
    const url = new URL(trimmed);
    if (url.protocol === "http:" || url.protocol === "https:" || url.protocol === "mailto:") {
      return trimmed;
    }
  } catch {
    // fall through
  }
  return null;
}

function isExternalHref(href: string): boolean {
  return /^(https?:|mailto:)/i.test(href);
}

function splitTrailingUrl(raw: string): { href: string; trailing: string } {
  let href = raw;
  let trailing = "";
  while (/[.,;:!?]$/.test(href)) {
    trailing = href.slice(-1) + trailing;
    href = href.slice(0, -1);
  }
  while (href.endsWith(")")) {
    const open = (href.match(/\(/g) ?? []).length;
    const close = (href.match(/\)/g) ?? []).length;
    if (close <= open) break;
    trailing = ")" + trailing;
    href = href.slice(0, -1);
  }
  return { href, trailing };
}

const LINK_CLASS =
  "text-[#ff9800] underline decoration-[#ff9800]/40 underline-offset-2 transition-colors hover:decoration-[#ff9800] break-words";

const INLINE_RE =
  /(`+)([\s\S]*?)\1|!\[([^\]]*)\]\(([^)\s]+)\)|\[([^\]]+)\]\(([^)\s]+)\)|\*\*\*([\s\S]+?)\*\*\*|\*\*([\s\S]+?)\*\*|__([\s\S]+?)__|(?<![A-Za-z0-9_])_([^_\n]+)_(?![A-Za-z0-9_])|~~([\s\S]+?)~~|(?<!\*)\*([^*\n]+)\*(?!\*)|(?<![\w$])\$(?!\s)([^$\n]*?[^\s$])\$(?![\w$])|\[(\d{1,2})\](?!\()|<((?:https?:\/\/|mailto:)[^>\s]+)>|(https?:\/\/[^\s<>"'`]+)/g;

function renderInline(
  text: string,
  keyPrefix: string,
  ctx: InlineContext,
  depth = 0,
): ReactNode[] {
  const nodes: ReactNode[] = [];
  let last = 0;
  let counter = 0;
  // Each call gets its own RegExp instance: recursive calls for nested
  // formatting must not clobber the outer loop's lastIndex.
  const pattern = new RegExp(INLINE_RE.source, INLINE_RE.flags);
  let match: RegExpExecArray | null;

  const inner = (value: string, suffix: string): ReactNode => {
    const key = `${keyPrefix}-${counter}${suffix}`;
    if (depth >= 3) return <Fragment key={key}>{value}</Fragment>;
    return <Fragment key={key}>{renderInline(value, key, ctx, depth + 1)}</Fragment>;
  };

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    const key = `${keyPrefix}-i${counter}`;

    if (match[1] !== undefined) {
      let code = match[2];
      if (code.length > 2 && code.startsWith(" ") && code.endsWith(" ") && code.trim()) {
        code = code.slice(1, -1);
      }
      nodes.push(
        <code
          key={key}
          className="rounded-md border border-white/[0.08] bg-white/[0.06] px-1.5 py-0.5 font-mono text-[0.86em] text-zinc-100"
        >
          {code}
        </code>,
      );
    } else if (match[3] !== undefined || match[5] !== undefined) {
      const isImage = match[3] !== undefined;
      const label = isImage ? match[3] : match[5];
      const rawHref = isImage ? match[4] : match[6];
      const href = safeHref(rawHref);
      if (!href) {
        nodes.push(match[0]);
      } else {
        const external = isExternalHref(href);
        nodes.push(
          <a
            key={key}
            href={href}
            {...(external ? { target: "_blank", rel: "noopener noreferrer nofollow" } : {})}
            className={LINK_CLASS}
          >
            {label
              ? inner(label, "l")
              : isImage
                ? "image"
                : href.replace(/^https?:\/\//, "").slice(0, 60)}
          </a>,
        );
      }
    } else if (match[7] !== undefined) {
      nodes.push(
        <strong key={key} className="font-semibold italic text-zinc-100">
          {inner(match[7], "bi")}
        </strong>,
      );
    } else if (match[8] !== undefined || match[9] !== undefined) {
      nodes.push(
        <strong key={key} className="font-semibold text-zinc-100">
          {inner(match[8] ?? match[9], "b")}
        </strong>,
      );
    } else if (match[10] !== undefined || match[12] !== undefined) {
      nodes.push(
        <em key={key} className="italic text-zinc-200">
          {inner(match[10] ?? match[12], "i")}
        </em>,
      );
    } else if (match[11] !== undefined) {
      nodes.push(
        <del key={key} className="text-zinc-500 line-through">
          {inner(match[11], "s")}
        </del>,
      );
    } else if (match[13] !== undefined) {
      nodes.push(
        <span
          key={key}
          role="math"
          aria-label={match[13]}
          className="mx-0.5 rounded-md bg-white/[0.06] px-1.5 py-0.5 font-mono text-[0.9em] text-zinc-100"
        >
          {formatMath(match[13])}
        </span>,
      );
    } else if (match[14] !== undefined) {
      const num = Number(match[14]);
      if (ctx.citationCount > 0 && num >= 1 && num <= ctx.citationCount) {
        const chipClass =
          "mx-0.5 inline-flex h-[16px] min-w-[16px] -translate-y-[4px] items-center justify-center rounded-[5px] bg-[#ff9800]/15 px-1 align-baseline font-mono text-[9.5px] font-semibold leading-none text-[#ffb74d] ring-1 ring-[#ff9800]/25 transition-colors hover:bg-[#ff9800]/30 hover:text-[#ffd08a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60";
        if (ctx.onCitationClick) {
          nodes.push(
            <button
              key={key}
              type="button"
              onClick={() => ctx.onCitationClick?.(num - 1)}
              aria-label={`Open source ${num}`}
              title={`Source ${num}`}
              className={chipClass}
            >
              {num}
            </button>,
          );
        } else {
          nodes.push(
            <span key={key} className={chipClass} aria-label={`Source ${num}`}>
              {num}
            </span>,
          );
        }
      } else {
        nodes.push(match[0]);
      }
    } else if (match[15] !== undefined || match[16] !== undefined) {
      const raw = match[15] ?? match[16];
      const { href, trailing } = match[15] !== undefined ? { href: raw, trailing: "" } : splitTrailingUrl(raw);
      const safe = safeHref(href);
      if (!safe) {
        nodes.push(match[0]);
      } else {
        nodes.push(
          <a
            key={key}
            href={safe}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className={`${LINK_CLASS} break-all`}
          >
            {safe.replace(/^mailto:/i, "")}
          </a>,
        );
        if (trailing) nodes.push(trailing);
      }
    } else {
      nodes.push(match[0]);
    }

    last = pattern.lastIndex;
    counter += 1;
  }

  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

function CodeBlock({ lang, text }: { lang: string; text: string }) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    },
    [],
  );

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="my-3 overflow-hidden rounded-xl border border-white/[0.08] bg-[#050506]">
      <div className="flex items-center justify-between gap-2 border-b border-white/[0.06] bg-white/[0.02] px-3 py-1.5">
        <span className="truncate font-mono text-[10px] uppercase tracking-[0.16em] text-zinc-500">
          {lang || "code"}
        </span>
        <button
          type="button"
          onClick={() => void copyCode()}
          aria-label={copied ? "Copied code" : "Copy code"}
          className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] text-zinc-500 transition-colors hover:bg-white/[0.06] hover:text-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60"
        >
          {copied ? (
            <Check className="h-3 w-3 text-emerald-400" aria-hidden />
          ) : (
            <Copy className="h-3 w-3" aria-hidden />
          )}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="overflow-x-auto p-3 text-[12.5px] leading-relaxed text-zinc-200">
        <code className="font-mono">{text}</code>
      </pre>
    </div>
  );
}

function alignClass(align: Align): string {
  return align === "center" ? "text-center" : align === "right" ? "text-right" : "text-left";
}

function renderList(node: ListBlock, key: string, ctx: InlineContext): ReactNode {
  const hasTasks = node.items.some((item) => item.checked !== undefined);
  const className = `my-2 space-y-1 ${
    node.ordered ? "list-decimal" : hasTasks ? "list-none" : "list-disc"
  } pl-5 marker:text-zinc-500`;
  const items = node.items.map((item, itemIndex) => (
    <li
      key={`${key}-${itemIndex}`}
      className={item.checked !== undefined ? "flex flex-wrap items-start gap-x-2" : undefined}
    >
      {item.checked !== undefined ? (
        <span
          role="img"
          aria-label={item.checked ? "Checked task" : "Unchecked task"}
          className={`mt-[3px] inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border ${
            item.checked
              ? "border-[#ff9800] bg-[#ff9800] text-black"
              : "border-white/20 bg-white/[0.02]"
          }`}
        >
          {item.checked ? <Check className="h-2.5 w-2.5" strokeWidth={3} aria-hidden /> : null}
        </span>
      ) : null}
      <span className={item.checked !== undefined ? "min-w-0 flex-1" : undefined}>
        {renderInline(item.text, `${key}-${itemIndex}`, ctx)}
      </span>
      {item.children.length > 0 ? (
        <div className={item.checked !== undefined ? "basis-full pl-5" : "w-full"}>
          {item.children.map((child, childIndex) =>
            renderList(child, `${key}-${itemIndex}-c${childIndex}`, ctx),
          )}
        </div>
      ) : null}
    </li>
  ));
  if (node.ordered) {
    return (
      <ol key={key} start={node.start !== 1 ? node.start : undefined} className={className}>
        {items}
      </ol>
    );
  }
  return (
    <ul key={key} className={className}>
      {items}
    </ul>
  );
}

function renderBlocks(blocks: Block[], keyPrefix: string, ctx: InlineContext): ReactNode[] {
  return blocks.map((block, index) => {
    const key = `${keyPrefix}-b${index}`;
    if (block.kind === "code") {
      return <CodeBlock key={key} lang={block.lang} text={block.text} />;
    }
    if (block.kind === "math") {
      return (
        <div
          key={key}
          role="math"
          aria-label={block.text}
          className="my-3 overflow-x-auto rounded-xl border border-white/[0.08] bg-white/[0.02] px-3 py-2.5 text-center font-mono text-[13px] leading-relaxed text-zinc-100"
        >
          {formatMath(block.text)}
        </div>
      );
    }
    if (block.kind === "hr") {
      return <hr key={key} className="my-4 border-white/[0.08]" />;
    }
    if (block.kind === "heading") {
      const size =
        block.level <= 1
          ? "mt-5 mb-2 text-[17px]"
          : block.level === 2
            ? "mt-4 mb-1.5 text-[15.5px]"
            : block.level === 3
              ? "mt-3.5 mb-1.5 text-[14.5px]"
              : "mt-3 mb-1 text-[13.5px]";
      return (
        <p
          key={key}
          role="heading"
          aria-level={block.level}
          className={`font-semibold tracking-[-0.01em] text-zinc-100 ${size}`}
        >
          {renderInline(block.text, key, ctx)}
        </p>
      );
    }
    if (block.kind === "quote") {
      return (
        <blockquote
          key={key}
          className="my-3 border-l-2 border-[#ff9800]/50 bg-white/[0.02] py-1 pl-3 pr-2 text-zinc-400 [&_p]:my-1.5 [&_p]:text-zinc-400"
        >
          {renderBlocks(block.blocks, `${key}-q`, ctx)}
        </blockquote>
      );
    }
    if (block.kind === "table") {
      return (
        <div
          key={key}
          className="my-3 overflow-x-auto rounded-xl border border-white/[0.08] bg-white/[0.015]"
        >
          <table className="w-full min-w-[320px] border-collapse text-left text-[12.5px]">
            <thead>
              <tr className="border-b border-white/[0.08] bg-white/[0.03]">
                {block.headers.map((cell, cellIndex) => (
                  <th
                    key={cellIndex}
                    scope="col"
                    className={`px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-300 ${alignClass(
                      block.align[cellIndex] ?? "left",
                    )}`}
                  >
                    {renderInline(cell, `${key}-h${cellIndex}`, ctx)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, rowIndex) => (
                <tr
                  key={rowIndex}
                  className="border-b border-white/[0.05] last:border-0 even:bg-white/[0.012]"
                >
                  {block.headers.map((_, cellIndex) => (
                    <td
                      key={cellIndex}
                      className={`px-3 py-1.5 align-top leading-relaxed text-zinc-300 ${alignClass(
                        block.align[cellIndex] ?? "left",
                      )}`}
                    >
                      {renderInline(row[cellIndex] ?? "", `${key}-r${rowIndex}c${cellIndex}`, ctx)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    if (block.kind === "list") {
      return renderList(block, key, ctx);
    }
    return (
      <p key={key} className="my-2">
        {block.text.split("\n").map((line, lineIndex) => (
          <Fragment key={`${key}-l${lineIndex}`}>
            {lineIndex > 0 ? <br /> : null}
            {renderInline(line, `${key}-l${lineIndex}`, ctx)}
          </Fragment>
        ))}
      </p>
    );
  });
}

type Props = {
  text: string;
  sources?: { url: string }[];
  onCitationClick?: (index: number) => void;
};

export default function AssistantMarkdown({ text, sources, onCitationClick }: Props) {
  const blocks = parseBlocks(text);
  const ctx: InlineContext = {
    citationCount: sources?.length ?? 0,
    ...(onCitationClick ? { onCitationClick } : {}),
  };
  return (
    <div className="break-words text-[14px] leading-relaxed text-zinc-200">
      {renderBlocks(blocks, "md", ctx)}
    </div>
  );
}
