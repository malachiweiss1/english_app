"use client";

import { useMemo, useSyncExternalStore } from "react";
import { extractSentence } from "@/lib/text/sentence";
import { tokenize } from "@/lib/text/tokenize";
import { TranslationPanel, type TranslationRequest } from "@/components/reader/translation-panel";

// One translation panel for the whole practice screen (the word tapped last).
let current: TranslationRequest | null = null;
const listeners = new Set<() => void>();
function show(request: TranslationRequest | null) {
  current = request;
  listeners.forEach((l) => l());
}

/**
 * English text of an exercise where any word can be tapped for its meaning in this sentence
 * (shown in the translation panel; known words come from memory, without the AI). Not used
 * where the English is the answer (translation tasks, the blank's options).
 */
export function TappableEnglish({ text, className, inline = false }: { text: string; className?: string; inline?: boolean }) {
  const tokens = useMemo(() => tokenize(text), [text]);
  const Tag = inline ? "span" : "p";
  return (
    <Tag dir="ltr" lang="en" className={className} data-testid="tappable-english">
      {tokens.map((token) =>
        token.kind !== "word" || !/\p{L}/u.test(token.text) ? token.text : (
          <span
            key={token.start}
            role="button"
            tabIndex={0}
            className="cursor-pointer rounded-sm transition-colors hover:bg-accent active:bg-highlight"
            onClick={() => {
              const ctx = extractSentence(text, token.start, token.end);
              show({ surface: token.text, sentence: ctx.sentence, before: ctx.before });
            }}
            onKeyDown={(e) => {
              if (e.key !== "Enter" && e.key !== " ") return;
              e.preventDefault();
              const ctx = extractSentence(text, token.start, token.end);
              show({ surface: token.text, sentence: ctx.sentence, before: ctx.before });
            }}
            data-testid="tappable-word"
          >
            {token.text}
          </span>
        ),
      )}
    </Tag>
  );
}

/** The panel for words tapped in TappableEnglish (render once per practice screen). */
export function TappableHost() {
  const request = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
    () => null,
  );
  if (!request) return null;
  // Looking a word up while practising does not add it to the vocabulary (the "Add" button does).
  return <TranslationPanel request={request} noAutoSave onClose={() => show(null)} />;
}
