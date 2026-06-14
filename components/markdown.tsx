import { memo, useMemo } from "react";
import { marked } from "marked";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

// Hoisted to module scope so their identity is STABLE across renders — inline
// literals here would defeat the per-block memo below.
const REMARK_PLUGINS = [remarkGfm];

const COMPONENTS: Components = {
  p: (props) => <p className="mb-2" {...props} />,
  ul: (props) => <ul className="mb-2 list-disc pl-5" {...props} />,
  ol: (props) => <ol className="mb-2 list-decimal pl-5" {...props} />,
  li: (props) => <li className="mb-1" {...props} />,
  strong: (props) => <strong className="font-semibold" {...props} />,
  em: (props) => <em className="italic" {...props} />,
  a: (props) => (
    <a
      className="text-primary underline underline-offset-2"
      target="_blank"
      rel="noreferrer"
      {...props}
    />
  ),
  code: (props) => (
    <code
      className="rounded bg-surface-muted px-1 py-0.5 font-mono text-[0.85em]"
      {...props}
    />
  ),
  pre: (props) => (
    <pre className="mb-2 overflow-x-auto rounded-lg bg-surface-muted p-3 text-xs" {...props} />
  ),
  h1: (props) => <h1 className="mb-2 text-base font-semibold" {...props} />,
  h2: (props) => <h2 className="mb-2 text-base font-semibold" {...props} />,
  h3: (props) => <h3 className="mb-1 text-sm font-semibold" {...props} />,
  blockquote: (props) => (
    <blockquote className="mb-2 border-l-2 border-border pl-3 text-muted" {...props} />
  ),
};

// Split markdown into top-level blocks so that, while streaming, only the LAST
// (changing) block re-parses — the earlier blocks are byte-identical and the
// per-block memo skips them. This is the Vercel cookbook pattern.
function parseMarkdownIntoBlocks(markdown: string): string[] {
  if (!markdown) return [];
  try {
    return marked.lexer(markdown).map((token) => token.raw);
  } catch {
    return [markdown];
  }
}

const MarkdownBlock = memo(
  function MarkdownBlock({ content }: { content: string }) {
    return (
      <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={COMPONENTS}>
        {content}
      </ReactMarkdown>
    );
  },
  (prev, next) => prev.content === next.content,
);

// Memoized so identical text skips re-render entirely (settled messages + static
// session results parse exactly once).
export const Markdown = memo(function Markdown({ children }: { children: string }) {
  const blocks = useMemo(() => parseMarkdownIntoBlocks(children), [children]);
  return (
    <div className="text-sm leading-relaxed [&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
      {blocks.map((block, i) => (
        <MarkdownBlock key={`block-${i}`} content={block} />
      ))}
    </div>
  );
});
