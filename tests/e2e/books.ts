/** Generates small test books (TXT and PDF) so the suite has no binary fixtures. */

export const RIVER_PARAGRAPHS = [
  "The old house stands by the river. Every morning Anna walked down to the bank and watched the water move slowly past the reeds.",
  "Her brother needed money, so he went to the bank in town to open an account. He waited in a long line for an hour.",
  "In the garden behind the house there were apple trees, a wooden bench and a small pond where frogs sang at night.",
  "Anna looked forward to the summer. She liked to read on the bench and listen to the birds while the sun went down.",
  "One day a letter arrived from the city. Nobody in the family knew who had sent it, and Anna decided to find out.",
];

export function makeTxtBook(chapters = 3): string {
  const parts = [
    "The Project Gutenberg eBook of The River House",
    "",
    "Title: The River House",
    "",
    "Author: Test Writer",
    "",
    "*** START OF THE PROJECT GUTENBERG EBOOK THE RIVER HOUSE ***",
    "",
  ];
  for (let c = 1; c <= chapters; c++) {
    parts.push(`CHAPTER ${["I", "II", "III", "IV", "V", "VI"][c - 1]}`, "");
    for (let r = 0; r < 4; r++) {
      for (const p of RIVER_PARAGRAPHS) parts.push(c === 1 && r === 0 ? p : `${p} (Part ${c}.${r + 1}.)`, "");
    }
  }
  parts.push("*** END OF THE PROJECT GUTENBERG EBOOK THE RIVER HOUSE ***", "");
  return parts.join("\n");
}

function escapePdf(text: string) {
  return text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

/** Builds a valid multi-page PDF. With `scanned`, pages contain only graphics (no text layer). */
export function makePdf({ pages, scanned = false, title = "PDF Test Book" }: { pages: string[][]; scanned?: boolean; title?: string }): Buffer {
  const objects: string[] = [];
  const add = (body: string) => objects.push(body) ;
  // 1: catalog, 2: pages, 3: font, 4: info; then per page: page + content
  add("<< /Type /Catalog /Pages 2 0 R >>");
  const kids = pages.map((_, i) => `${5 + i * 2} 0 R`).join(" ");
  add(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  add(`<< /Title (${escapePdf(title)}) /Author (PDF Author) >>`);
  pages.forEach((lines, i) => {
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${6 + i * 2} 0 R >>`);
    let stream: string;
    if (scanned) {
      stream = lines.map((_, j) => `0.2 0.2 0.2 rg 72 ${760 - j * 18} ${300 + ((j * 37) % 150)} 10 re f`).join("\n");
    } else {
      stream = `BT /F1 12 Tf 16 TL 72 770 Td\n${lines.map((l) => `(${escapePdf(l)}) Tj T*`).join("\n")}\nET\nBT /F1 10 Tf 290 40 Td (${i + 1}) Tj ET`;
    }
    add(`<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`);
  });

  let out = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, "latin1"));
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 4 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

/** Wraps paragraphs into ~70-character lines and splits them into pages. */
export function paragraphsToPages(paragraphs: string[], linesPerPage = 40): string[][] {
  const lines: string[] = [];
  for (const p of paragraphs) {
    let line = "";
    for (const word of p.split(" ")) {
      if ((line + " " + word).trim().length > 70) {
        lines.push(line);
        line = word;
      } else line = (line + " " + word).trim();
    }
    if (line) lines.push(line);
    lines.push("");
  }
  const pages: string[][] = [];
  for (let i = 0; i < lines.length; i += linesPerPage) pages.push(lines.slice(i, i + linesPerPage));
  return pages;
}
