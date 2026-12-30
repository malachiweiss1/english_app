"use client";

import { memo, useMemo } from "react";
import type { Block } from "@/lib/books/types";
import { tokenInMarkedRange } from "@/lib/text/lemma";
import { tokenize } from "@/lib/text/tokenize";
import { cn } from "@/lib/utils";

export type VocabularyMatcher = {
  matchTokens: (tokens: ReturnType<typeof tokenize>) => Map<number, string>;
};

export interface ActiveRange {
  section: number;
  block: number;
  start: number;
  end: number;
}

interface BlockProps {
  block: Block;
  index: number;
  matcher: VocabularyMatcher | null;
  matcherVersion: number;
  activeStart?: number;
  activeEnd?: number;
  anchorStart?: number;
  markedStart?: number;
  /** Translated multi-word passages in this paragraph, as "start-end,start-end". */
  passages?: string;
}

/**
 * One paragraph. Every English word becomes a span carrying its character offsets so the
 * click handler can recover the exact word and its sentence without touching the DOM text.
 */
const InteractiveBlock = memo(function InteractiveBlock({ block, index, matcher, activeStart, activeEnd, anchorStart, markedStart, passages }: BlockProps) {
  const ranges = useMemo(() => (passages ? passages.split(",").map((r) => r.split("-").map(Number) as [number, number]) : []), [passages]);
  const tokens = useMemo(() => tokenize(block.text), [block.text]);
  // matcherVersion is part of the memo comparison so highlights refresh after saving.
  const saved = useMemo(() => (matcher ? matcher.matchTokens(tokens) : new Map<number, string>()), [matcher, tokens]);

  const children = tokens.map((token) => {
    if (token.kind !== "word") return token.text;
    const vocabId = saved.get(token.index);
    const inPassage = ranges.some(([from, to]) => token.start >= from && token.end <= to);
    // Every word of the selection is marked as pressed, not only a single tapped word:
    // a tap that resolved to an expression ("hang out") marks the whole expression.
    const inActive = tokenInMarkedRange(token.start, token.end, activeStart !== undefined && activeEnd !== undefined ? { start: activeStart, end: activeEnd } : null);
    const isRangeActive = inActive && activeEnd! - activeStart! > token.end - token.start;
    return (
      <span
        key={token.start}
        className={cn("w", (vocabId || inPassage) && "saved", inPassage && "passage", inActive && "active", isRangeActive && "range", anchorStart === token.start && "active", markedStart === token.start && "marked")}
        data-b={index}
        data-s={token.start}
        data-e={token.end}
        data-v={vocabId}
      >
        {token.text}
      </span>
    );
  });

  const common = { "data-block": index, dir: "auto" as const };
  if (block.type === "h") {
    const Tag = block.level === 1 ? "h1" : block.level === 3 ? "h3" : "h2";
    return <Tag {...common}>{children}</Tag>;
  }
  if (block.type === "quote") return <blockquote {...common}>{children}</blockquote>;
  return <p {...common}>{children}</p>;
});

export function TextSection({
  blocks,
  matcher,
  matcherVersion,
  active,
  anchor,
  marked,
  passages,
}: {
  blocks: Block[];
  matcher: VocabularyMatcher | null;
  matcherVersion: number;
  active: ActiveRange | null;
  anchor: ActiveRange | null;
  /** The "read up to here" word in this section, if any. */
  marked?: { block: number; char: number } | null;
  /** Translated passages by paragraph index (see passageKeysBySection). */
  passages?: Record<number, string>;
}) {
  return (
    <>
      {blocks.map((block, i) => (
        <InteractiveBlock
          key={i}
          block={block}
          index={i}
          matcher={matcher}
          matcherVersion={matcherVersion}
          activeStart={active?.block === i ? active.start : undefined}
          activeEnd={active?.block === i ? active.end : undefined}
          anchorStart={anchor?.block === i ? anchor.start : undefined}
          markedStart={marked?.block === i ? marked.char : undefined}
          passages={passages?.[i]}
        />
      ))}
    </>
  );
}
