import { describe, expect, it } from "vitest";
import { extractSentence } from "@/lib/text/sentence";
import { quoted } from "@/lib/text/quote";

describe("sentence start after closing quotes", () => {
  it("leaves the previous sentence's closing quotes out", () => {
    const text = "“It was the year 1835.’” She was in smooth waters now, beaming with joy.";
    const at = text.indexOf("beaming");
    expect(extractSentence(text, at, at + 7).sentence).toBe("She was in smooth waters now, beaming with joy.");
  });

  it("drops stray closing quotes from already saved sentences when shown", () => {
    expect(quoted("’” She was beaming with joy.")).toBe("“She was beaming with joy.”");
  });
});
