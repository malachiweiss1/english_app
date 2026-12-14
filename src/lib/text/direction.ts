const HEBREW = /[֐-׿יִ-ﭏ]/;

/**
 * Direction for a piece of generated text: anything containing Hebrew reads right-to-left
 * (so a Hebrew sentence ending in an English word keeps its punctuation in place);
 * pure English stays left-to-right.
 */
export function textDir(text: string | null | undefined): "rtl" | "ltr" {
  return text && HEBREW.test(text) ? "rtl" : "ltr";
}
