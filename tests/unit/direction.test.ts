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
