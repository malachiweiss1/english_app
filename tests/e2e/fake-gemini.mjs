// Test double for the Gemini REST API, used ONLY by the end-to-end tests
// (the app is pointed at it through GEMINI_API_BASE_URL). It returns schema-valid
// structured responses derived from the request, and can simulate quota exhaustion.
//
//   node tests/e2e/fake-gemini.mjs            (port 8787)
//   POST /__control {"mode":"quota"|"ok"}     switch behaviour
//   GET  /__stats                             number of generateContent calls

import { createServer } from "node:http";

const port = Number(process.env.FAKE_GEMINI_PORT ?? 8787);
let mode = "ok";
let calls = 0;
const prompts = [];

const HEBREW = {
  ephemeral: "חולף", bank: "גדה", river: "נהר", money: "כסף", resilient: "עמיד", ran: "רץ", run: "לרוץ",
  quickly: "במהירות", house: "בית", old: "ישן", garden: "גינה", "looked forward to": "ציפה ל",
};

function lemmaOf(word) {
  const w = word.toLowerCase();
  if (w === "ran") return "run";
  if (w.endsWith("ies")) return w.slice(0, -3) + "y";
  if (w.endsWith("ed") && w.length > 4) return w.slice(0, -2);
  if (w.endsWith("s") && !w.endsWith("ss") && w.length > 3) return w.slice(0, -1);
  return w;
}

function translation(userText, isRetry = false) {
  const selection = /SELECTION: """([\s\S]*?)"""/.exec(userText)?.[1] ?? "word";
  // Simulates the model reducing a long selection to its phrasal verb, with Russian letters
  // in the Hebrew, on the first try only.
  if (/hold in no longer/.test(selection) && !isRetry) {
    return {
      phrase_type: "phrasal_verb", translation_he: "התאפק", alternatives_he: ["сдержал את עצמו", "שמר בבטן"], lemma: "hold in",
      part_of_speech: "phrasal verb", definition_en: "To keep feelings inside.", example_en: "She held in her laughter.", example_he: "היא התאפקה מלצחוק.",
      ipa: "", forms: [], note: "", word_family: [],
    };
  }
  if (/hold in no longer/.test(selection)) {
    return {
      phrase_type: "sentence", translation_he: "אבל יוהאן בודנברוק הזקן לא יכול היה להתאפק עוד", alternatives_he: [], lemma: selection,
      part_of_speech: "sentence", definition_en: "", example_en: "", example_he: "", ipa: "", forms: [], note: "hold in = להתאפק", word_family: [],
      // "could" is a basic word the app filters out even when the model lists it.
      key_words: [
        { word: "could", lemma: "can", translation_he: "יכול", part_of_speech: "verb", definition_en: "Was able to." },
        { word: "hold in", lemma: "hold in", translation_he: "להתאפק", part_of_speech: "phrasal verb", definition_en: "To keep a feeling inside." },
        { word: "no longer", lemma: "no longer", translation_he: "כבר לא", part_of_speech: "adverb", definition_en: "Not any more." },
      ],
    };
  }
  const sentence = /SENTENCE: """([\s\S]*?)"""/.exec(userText)?.[1] ?? "";
  const words = selection.trim().split(/\s+/);
  const isSentence = words.length > 6;
  const lemma = isSentence ? selection : words.length > 1 ? selection.toLowerCase() : lemmaOf(selection);
  // Context-dependent meaning, so tests can verify context-aware caching.
  let he = HEBREW[lemma] ?? HEBREW[selection.toLowerCase()] ?? `תרגום של ${selection}`;
  if (lemma === "bank" && /money|account/i.test(sentence)) he = "בנק";
  // One word of an expression: the model answers for the whole expression ("walked" of "walked down").
  if (selection.toLowerCase() === "walked" && /walked down/i.test(sentence)) {
    return {
      phrase_type: "phrasal_verb", translation_he: "ירדה ברגל", alternatives_he: [], lemma: "walk down", part_of_speech: "phrasal verb",
      definition_en: "To walk to a lower place.", example_en: "She walked down the hill.", example_he: "היא ירדה ברגל מהגבעה.",
      ipa: "", forms: [], note: "", word_family: [],
    };
  }
  return {
    phrase_type: isSentence ? "sentence" : words.length > 1 ? "phrase" : "word",
    translation_he: he,
    alternatives_he: [],
    lemma,
    part_of_speech: isSentence ? "sentence" : words.length > 1 ? "phrase" : "noun",
    definition_en: `Definition of ${lemma}.`,
    example_en: `This is an example with ${lemma}.`,
    example_he: `זו דוגמה עם ${he}.`,
    ipa: "",
    forms: [],
    note: "",
    word_family: words.length > 1 ? [] : [
      { form: `${lemma}s`, label_he: "רבים", translation_he: he, kind: "inflection", example_en: `There are two ${lemma}s here.`, example_he: `יש כאן שני ${he}.` },
      { form: `${lemma}y`, label_he: "שם תואר", translation_he: `קשור ל${he}`, kind: "related", example_en: `It looks very ${lemma}y.`, example_he: `זה נראה מאוד קשור ל${he}.` },
    ],
  };
}

/** Daily reading: every marked word of the list, in order. */
function dailyWords(userText) {
  const items = [...userText.matchAll(/(\d+)\. WORD: """([\s\S]*?)"""/g)].map(([, index, word]) => {
    const lemma = lemmaOf(word);
    const he = HEBREW[lemma] ?? HEBREW[word.toLowerCase()] ?? `תרגום של ${word}`;
    return {
      index: Number(index), phrase_type: "word", translation_he: he, lemma, part_of_speech: "noun",
      definition_en: `Definition of ${lemma}.`, example_en: `An example with ${lemma}.`, example_he: `דוגמה עם ${he}.`, note: "",
    };
  });
  return { items };
}

function batch(userText) {
  const count = Number(/Create (\d+)/.exec(userText)?.[1] ?? 3);
  const items = [];
  for (let i = 0; i < count; i++) {
    if (/Hebrew sentences for the learner to translate/.test(userText)) {
      items.push({ hebrew: `הבית הישן עומד ליד הנהר ${i + 1}.`, reference_en: "The old house stands by the river.", alternatives_en: ["The old house is next to the river."], target_words: ["house"], skills: ["article"] });
    } else if (/fill-in-the-blank/.test(userText)) {
      items.push({ sentence: "The garden was ___ and beautiful.", answer: "old", options: ["old", "fast", "loud", "empty"], hint_he: "ישן", explanation: "'old' describes the garden's age." });
    } else if (/realistic grammar mistakes/.test(userText)) {
      items.push({ incorrect: "She go to school yesterday.", corrected: "She went to school yesterday.", hint: "Check the verb tense.", explanation: "Use the past simple 'went' for yesterday.", skills: ["verb_tense"] });
    } else if (/sentence-construction tasks/.test(userText)) {
      items.push({ target_word: "resilient", translation_he: "עמיד", part_of_speech: "adjective", definition_en: "Able to recover quickly.", instruction: "Write a sentence about a person you admire using 'resilient'.", example: "My grandmother is very resilient." });
    } else if (/comprehension questions/.test(userText)) {
      items.push({ question: `Where does the old house stand? (${i + 1})`, options: ["By the river", "On a hill", "In the city", "Near the sea"], correct_index: 0, explanation: "The passage says it stands by the river.", quote: "stands by the river" });
    } else {
      items.push({ task: "Summarise what you have read so far in a few sentences.", min_words: 30, max_words: 120, tips: ["Use the past tense."] });
    }
  }
  return { items };
}

function evaluation(userText, isRetry) {
  const answer = /Learner's (?:translation|correction|sentence|text)[^"]*"""([\s\S]*?)"""/.exec(userText)?.[1] ?? "";
  // Reproduces a real model slip: "corrected" drops "next" that its own mistake list requires.
  if (/in the next summer/i.test(answer)) {
    return {
      score: 85, is_correct: true,
      corrected: isRetry ? "We will travel around Europe next summer." : "We will travel to Europe in the summer.",
      alternatives: [], explanation: "Almost there.", explanation_he: "כמעט.",
      criteria: { meaning: 100, grammar: 80, vocabulary: 90, naturalness: 85, spelling: 100 },
      mistakes: [{ category: "article", description: "לא משתמשים ב-the לפני next summer.", wrong: "in the next summer", correct: "next summer" }],
      strengths: [],
    };
  }
  const bad = /\bgo to school yesterday\b|\bwrong\b/i.test(answer);
  return {
    score: bad ? 40 : 88,
    is_correct: !bad,
    corrected: bad ? `${answer.replace(/go to school/i, "went to school")} (went)` : answer,
    alternatives: ["An alternative natural phrasing."],
    explanation: bad ? "The verb tense is wrong." : "Good answer with a small improvement possible.",
    explanation_he: bad ? "זמן הפועל שגוי." : "תשובה טובה.",
    criteria: { meaning: 90, grammar: bad ? 30 : 85, vocabulary: 85, naturalness: 80, spelling: 95 },
    mistakes: bad ? [{ category: "verb_tense", description: "Use past simple.", wrong: "go", correct: "went" }] : [],
    strengths: ["Clear meaning"],
  };
}

function chat(userText) {
  const hasMistake = /\bI has\b/i.test(userText);
  return {
    reply: "That sounds interesting! What did you like most about the chapter?",
    corrections: hasMistake ? [{ original: "I has", corrected: "I have", explanation: "Use 'have' with 'I'.", category: "agreement" }] : [],
  };
}

// ---- Project Gutenberg doubles (GUTENDEX_BASE_URL=/gutendex, GUTENBERG_BASE_URL=/gutenberg) ----
const CATALOG = [
  { id: 1342, title: "Pride and Prejudice", authors: [{ name: "Austen, Jane" }], subjects: ["Love stories"], download_count: 90000 },
  { id: 84, title: "Frankenstein; Or, The Modern Prometheus", authors: [{ name: "Shelley, Mary Wollstonecraft" }], subjects: ["Science fiction"], download_count: 80000 },
  { id: 9999, title: "No Epub Here", authors: [], subjects: [], download_count: 5, noEpub: true },
].map(({ noEpub, ...b }) => ({
  ...b,
  copyright: false,
  formats: noEpub ? { "text/plain; charset=us-ascii": "x" } : { "application/epub+zip": `https://www.gutenberg.org/ebooks/${b.id}.epub3.images` },
}));

async function makeEpub(title, author) {
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
  zip.file("META-INF/container.xml", `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`);
  zip.file("OEBPS/content.opf", `<?xml version="1.0" encoding="UTF-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">test-${title}</dc:identifier><dc:title>${title}</dc:title><dc:creator>${author}</dc:creator><dc:language>en</dc:language></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/></spine></package>`);
  zip.file("OEBPS/nav.xhtml", `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="toc"><ol><li><a href="c1.xhtml">Chapter 1</a></li></ol></nav></body></html>`);
  zip.file("OEBPS/c1.xhtml", `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>Chapter 1</title></head><body><h1>Chapter 1</h1><p>It is a truth universally acknowledged, that a single man in possession of a good fortune, must be in want of a wife.</p><p>The old house stands by the river, and the garden is quiet in the morning.</p></body></html>`);
  return zip.generateAsync({ type: "nodebuffer", mimeType: "application/epub+zip" });
}

async function catalogRoute(req, res, send) {
  const url = new URL(req.url ?? "/", "http://x");
  if (url.pathname === "/gutendex/books") {
    const q = (url.searchParams.get("search") ?? "").toLowerCase();
    const topic = (url.searchParams.get("topic") ?? "").toLowerCase();
    const results = CATALOG.filter((b) =>
      (!q || `${b.title} ${b.authors.map((a) => a.name).join(" ")}`.toLowerCase().includes(q)) &&
      (!topic || b.subjects.some((s) => s.toLowerCase().includes(topic))));
    send(200, { count: results.length, next: null, previous: null, results });
    return true;
  }
  const m = /^\/gutenberg\/ebooks\/(\d+)\.(epub3\.images|epub\.images|epub\.noimages)$/.exec(url.pathname);
  if (m) {
    const book = CATALOG.find((b) => b.id === Number(m[1]) && b.formats["application/epub+zip"]);
    if (!book) { send(404, { error: "not found" }); return true; }
    const buffer = await makeEpub(book.title, book.authors[0]?.name.split(", ").reverse().join(" ") ?? "");
    res.writeHead(200, { "content-type": "application/epub+zip", "content-length": buffer.length });
    res.end(buffer);
    return true;
  }
  return false;
}

const server = createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  const send = (status, json) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(json));
  };

  if (req.url === "/__control" && req.method === "POST") {
    mode = JSON.parse(body || "{}").mode ?? "ok";
    return send(200, { mode });
  }
  if (req.url === "/__stats") return send(200, { calls, mode, prompts });
  if (await catalogRoute(req, res, send)) return;
  if (/\/models(\?|$)/.test(req.url ?? "") && req.method === "GET") {
    return send(200, { models: [
      { name: "models/gemini-2.5-flash-lite", displayName: "Gemini 2.5 Flash-Lite", supportedGenerationMethods: ["generateContent"] },
      { name: "models/gemini-flash-latest", displayName: "Gemini Flash Latest", supportedGenerationMethods: ["generateContent"] },
      { name: "models/text-embedding-004", displayName: "Embedding", supportedGenerationMethods: ["embedContent"] },
    ] });
  }
  if (!/:generateContent$/.test(req.url ?? "")) return send(404, { error: { message: "Not found" } });
  if (!req.headers["x-goog-api-key"]) return send(403, { error: { message: "API key missing" } });

  calls++;
  if (mode === "quota") {
    return send(429, {
      error: {
        code: 429, status: "RESOURCE_EXHAUSTED", message: "You exceeded your current quota.",
        details: [{ "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier" }] }],
      },
    });
  }

  const request = JSON.parse(body);
  const system = request.systemInstruction?.parts?.[0]?.text ?? "";
  const lastUser = [...(request.contents ?? [])].reverse().find((c) => c.role === "user")?.parts?.[0]?.text ?? "";
  // The latest prompts, for tests that check what was asked.
  prompts.push({ system: system.slice(0, 400), user: lastUser.slice(0, 4000) });
  if (prompts.length > 40) prompts.shift();
  let payload;
  if (/numbered list of WORDS/.test(system)) payload = dailyWords(lastUser);
  else if (/PASSAGE they read today/.test(system)) payload = {
    // Echo the start of the passage so tests can check what was summarised.
    summary_he: `סיכום הקריאה של היום. הקטע מתחיל ב: ${(/"""([\s\S]*)"""/.exec(lastUser)?.[1] ?? "").trim().slice(0, 30)}`,
    // One real expression of the test book, and one that is not in the passage (dropped).
    phrases: [
      { text: "walked down", lemma: "walk down", phrase_type: "phrasal_verb", translation_he: "ירדה ברגל", part_of_speech: "phrasal verb", definition_en: "to walk to a lower place" },
      { text: "gave up", lemma: "give up", phrase_type: "phrasal_verb", translation_he: "ויתר", part_of_speech: "phrasal verb", definition_en: "to stop trying" },
    ].filter((p) => lastUser.includes(p.text)),
  };
  else if (/contextual dictionary/.test(system)) {
    const firstUser = (request.contents ?? []).find((c) => c.role === "user")?.parts?.[0]?.text ?? "";
    payload = translation(firstUser, (request.contents ?? []).some((c) => c.role === "model"));
  }
  else if (/You create English exercises/.test(system)) payload = batch(lastUser);
  else if (/evaluating answers/.test(system)) {
    const firstUser = (request.contents ?? []).find((c) => c.role === "user")?.parts?.[0]?.text ?? "";
    payload = evaluation(firstUser, (request.contents ?? []).some((c) => c.role === "model"));
  }
  else if (/get back into it/.test(system)) payload = {
    // Echo the end of the passage so tests can check nothing after the mark was sent.
    summary_he: `סיכום של מה שקראת. סוף הקטע: ${(/"""([\s\S]*)"""/.exec(lastUser)?.[1] ?? "").trim().slice(-40)}`,
    last_scene_he: "אנה עומדת ליד הנהר.",
    characters: [{ name: "Anna", who_he: "הגיבורה" }],
    key_terms: [{ en: "bank", he: "גדה" }],
  };
  else payload = chat(lastUser);

  send(200, {
    candidates: [{ content: { role: "model", parts: [{ text: JSON.stringify(payload) }] }, finishReason: "STOP" }],
    usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 50 },
  });
});

server.listen(port, "127.0.0.1", () => console.log(`fake gemini on http://127.0.0.1:${port}`));
