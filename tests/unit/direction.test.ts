import { describe, expect, it } from "vitest";
import { textDir } from "@/lib/text/direction";

describe("textDir", () => {
  it("is RTL for any text containing Hebrew, even ending (or starting) with English", () => {
    expect(textDir("כאשר מדברים על מגורים במרחב סגור כמו בית או דירה, משתמשים במילת היחס in.")).toBe("rtl");
    expect(textDir("XP ניתן פעם אחת לכל תרגיל")).toBe("rtl");
  });
  it("is LTR for English or empty text", () => {
    expect(textDir("XP is awarded once per exercise.")).toBe("ltr");
    expect(textDir("")).toBe("ltr");
    expect(textDir(undefined)).toBe("ltr");
  });
});

describe("quoted", () => {
  it("adds quotes only when the sentence has none", async () => {
    const { quoted } = await import("@/lib/text/quote");
    expect(quoted("It is going to rain.")).toBe("“It is going to rain.”");
    expect(quoted("“I’m sure,” he remarked.")).toBe("“I’m sure,” he remarked.");
  });
});

describe("parseWordFamily", () => {
  it("keeps valid entries and drops malformed ones", async () => {
    const { parseWordFamily } = await import("@/lib/ai/schemas");
    expect(parseWordFamily([{ form: "ran", label_he: "עבר", translation_he: "רץ", kind: "inflection" }, { form: "" }, "x"])).toHaveLength(1);
    expect(parseWordFamily(null)).toEqual([]);
  });
});
