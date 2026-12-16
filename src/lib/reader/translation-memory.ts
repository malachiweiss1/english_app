import { TRANSLATION_PROMPT_VERSION } from "@/lib/ai/version";
import { countWords, normalizeWord } from "@/lib/text/tokenize";

/**
 * Translations remembered on this device, so tapping a word again shows it instantly with
 * no network request and no AI call. Exact selection+sentence first; for single words, the
 * last translation of the same word in any sentence. Cleared on sign-out.
 */

export interface RememberedTranslation<R = unknown> {
  result: R;
  source: "cache" | "ai" | "fallback" | "reuse" | "saved";
  fallbackContext?: string;
}

interface Entry {
  d: RememberedTranslation;
  /** The sentence it was translated in. */
  ctx: string;
  t: number;
}

export const MEMORY_PREFIX = "ej:tr:";
const STORAGE_KEY = `${MEMORY_PREFIX}${TRANSLATION_PROMPT_VERSION}`;
const MAX_ENTRIES = 400;

const exactKey = (surface: string, sentence: string) => `c:${surface.trim().toLowerCase()}\u0000${sentence.trim()}`;
const wordKey = (surface: string) => `w:${normalizeWord(surface)}`;
const isSingleWord = (surface: string) => countWords(surface) === 1;

function load(): Record<string, Entry> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, Entry>) : {};
  } catch {
    return {};
  }
}

let staleRemoved = false;

function save(entries: Record<string, Entry>) {
  // Translations from an older prompt version are not reused; free their space once.
  if (!staleRemoved) {
    staleRemoved = true;
    try {
      for (const key of Object.keys(localStorage)) if (key.startsWith(MEMORY_PREFIX) && key !== STORAGE_KEY) localStorage.removeItem(key);
    } catch {
      // Unavailable storage.
    }
  }
  const keys = Object.keys(entries);
  if (keys.length > MAX_ENTRIES) {
    keys.sort((a, b) => entries[a].t - entries[b].t);
    for (const k of keys.slice(0, keys.length - MAX_ENTRIES)) delete entries[k];
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Storage full or unavailable: the network path still works.
  }
}

export function recallTranslation<R>(surface: string, sentence: string): RememberedTranslation<R> | undefined {
  if (typeof localStorage === "undefined") return undefined;
  const entries = load();
  const exact = entries[exactKey(surface, sentence)];
  // Phrases remembered before hard words were listed are fetched once more.
  const result = exact?.d.result as { key_words?: unknown } | undefined;
  if (exact && (isSingleWord(surface) || result?.key_words)) return exact.d as RememberedTranslation<R>;
  if (!isSingleWord(surface)) return undefined;
  const word = entries[wordKey(surface)];
  if (!word) return undefined;
  return { ...(word.d as RememberedTranslation<R>), source: "reuse", fallbackContext: word.ctx };
}

export function rememberTranslation(surface: string, sentence: string, data: RememberedTranslation) {
  if (typeof localStorage === "undefined") return;
  const entries = load();
  const t = Date.now();
  entries[exactKey(surface, sentence)] = { d: data, ctx: sentence, t };
  // Only meanings made for their own sentence stand in for the word elsewhere.
  if (isSingleWord(surface) && (data.source === "ai" || data.source === "cache")) {
    entries[wordKey(surface)] = { d: data, ctx: sentence, t };
  }
  save(entries);
}

export function forgetTranslations() {
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(MEMORY_PREFIX)) localStorage.removeItem(key);
  } catch {
    // Unavailable storage.
  }
}
