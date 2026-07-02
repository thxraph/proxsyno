/**
 * A deliberately tiny Markdown renderer for the Files preview pane. It emits
 * React nodes (never raw HTML), so it is XSS-safe by construction: text becomes
 * text nodes React escapes, and only a fixed set of elements is produced. Link
 * hrefs are sanitized to block `javascript:` / `data:` schemes.
 *
 * Supported: ATX headings, fenced/indented code blocks, unordered + ordered
 * lists, blockquotes, horizontal rules, paragraphs, and inline code / bold /
 * italic / links. Anything fancier degrades to plain text — good enough for a
 * quick look, without pulling a heavy dependency.
 */
import { type ReactNode } from 'react';

/** Allow http(s), mailto, root-relative, anchor, and relative links only. */
function safeHref(url: string): string | undefined {
  const u = url.trim();
  return /^(https?:|mailto:|\/|#|\.)/i.test(u) ? u : undefined;
}

// Split inline text into nodes, handling `code`, **bold**, *italic*/_italic_,
// and [text](url) — scanning for whichever token appears earliest.
function renderInline(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  let rest = text;
  let i = 0;
  const patterns: { re: RegExp; make: (m: RegExpMatchArray, key: string) => ReactNode }[] = [
    { re: /`([^`]+)`/, make: (m, k) => <code key={k} className="rounded bg-zinc-800 px-1 py-0.5 text-[0.85em] text-zinc-200">{m[1]}</code> },
    { re: /\*\*([^*]+)\*\*/, make: (m, k) => <strong key={k}>{renderInline(m[1], k)}</strong> },
    { re: /(?:\*([^*]+)\*|_([^_]+)_)/, make: (m, k) => <em key={k}>{renderInline(m[1] ?? m[2], k)}</em> },
    {
      re: /\[([^\]]+)\]\(([^)]+)\)/,
      make: (m, k) => {
        const href = safeHref(m[2]);
        return href ? (
          <a key={k} href={href} target="_blank" rel="noopener noreferrer" className="text-accent-400 underline hover:text-accent-300">
            {m[1]}
          </a>
        ) : (
          <span key={k}>{m[1]}</span>
        );
      },
    },
  ];

  while (rest.length > 0) {
    let best: { idx: number; len: number; node: ReactNode } | null = null;
    for (const { re, make } of patterns) {
      const m = rest.match(re);
      if (m && m.index !== undefined) {
        if (!best || m.index < best.idx) {
          best = { idx: m.index, len: m[0].length, node: make(m, `${keyBase}-${i++}`) };
        }
      }
    }
    if (!best) {
      out.push(rest);
      break;
    }
    if (best.idx > 0) out.push(rest.slice(0, best.idx));
    out.push(best.node);
    rest = rest.slice(best.idx + best.len);
  }
  return out;
}

export function renderMarkdown(src: string): ReactNode {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;
  let key = 0;
  const k = () => `md-${key++}`;

  while (i < lines.length) {
    const line = lines[i];

    // Blank line — skip.
    if (/^\s*$/.test(line)) {
      i++;
      continue;
    }

    // Fenced code block ```
    const fence = line.match(/^\s*```/);
    if (fence) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) body.push(lines[i++]);
      i++; // closing fence
      blocks.push(
        <pre key={k()} className="overflow-x-auto rounded-lg bg-zinc-950 p-3 text-xs text-zinc-200">
          <code>{body.join('\n')}</code>
        </pre>,
      );
      continue;
    }

    // ATX heading
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      const level = h[1].length;
      const size = ['text-2xl', 'text-xl', 'text-lg', 'text-base', 'text-sm', 'text-sm'][level - 1];
      const Tag = (`h${level}` as unknown) as keyof JSX.IntrinsicElements;
      blocks.push(
        <Tag key={k()} className={`mt-3 mb-1 font-semibold text-zinc-100 ${size}`}>
          {renderInline(h[2], k())}
        </Tag>,
      );
      i++;
      continue;
    }

    // Horizontal rule
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      blocks.push(<hr key={k()} className="my-3 border-zinc-800" />);
      i++;
      continue;
    }

    // Blockquote (consume consecutive > lines)
    if (/^\s*>/.test(line)) {
      const quote: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) quote.push(lines[i++].replace(/^\s*>\s?/, ''));
      blocks.push(
        <blockquote key={k()} className="my-2 border-l-2 border-zinc-700 pl-3 text-zinc-400">
          {renderInline(quote.join(' '), k())}
        </blockquote>,
      );
      continue;
    }

    // Lists (unordered or ordered) — consume consecutive item lines.
    const ordered = /^\s*\d+\.\s+/.test(line);
    const unordered = /^\s*[-*+]\s+/.test(line);
    if (ordered || unordered) {
      const items: ReactNode[] = [];
      const itemRe = ordered ? /^\s*\d+\.\s+(.*)$/ : /^\s*[-*+]\s+(.*)$/;
      while (i < lines.length && itemRe.test(lines[i])) {
        const m = lines[i].match(itemRe)!;
        items.push(<li key={k()}>{renderInline(m[1], k())}</li>);
        i++;
      }
      blocks.push(
        ordered ? (
          <ol key={k()} className="my-2 list-decimal space-y-1 pl-6">{items}</ol>
        ) : (
          <ul key={k()} className="my-2 list-disc space-y-1 pl-6">{items}</ul>
        ),
      );
      continue;
    }

    // Paragraph — gather until a blank line or a block starter.
    const para: string[] = [];
    while (
      i < lines.length &&
      !/^\s*$/.test(lines[i]) &&
      !/^\s*```/.test(lines[i]) &&
      !/^(#{1,6})\s+/.test(lines[i]) &&
      !/^\s*>/.test(lines[i]) &&
      !/^\s*([-*+]|\d+\.)\s+/.test(lines[i])
    ) {
      para.push(lines[i++]);
    }
    blocks.push(
      <p key={k()} className="my-2 leading-relaxed">
        {renderInline(para.join('\n'), k())}
      </p>,
    );
  }

  return <div className="text-sm text-zinc-300">{blocks}</div>;
}
