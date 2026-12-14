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

function translation(userText) {
  const selection = /SELECTION: """([\s\S]*?)"""/.exec(userText)?.[1] ?? "word";
  const sentence = /SENTENCE: """([\s\S]*?)"""/.exec(userText)?.[1] ?? "";
  const words = selection.trim().split(/\s+/);
  const isSentence = words.length > 6;
  const lemma = isSentence ? selection : words.length > 1 ? selection.toLowerCase() : lemmaOf(selection);
  // Context-dependent meaning, so tests can verify context-aware caching.
  let he = HEBREW[lemma] ?? HEBREW[selection.toLowerCase()] ?? `תרגום של ${selection}`;
  if (lemma === "bank" && /money|account/i.test(sentence)) he = "בנק";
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
      { form: `${lemma}s`, label_he: "רבים", translation_he: he, kind: "inflection" },
      { form: `${lemma}y`, label_he: "שם תואר", translation_he: `קשור ל${he}`, kind: "related" },
    ],
  };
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
  if (req.url === "/__stats") return send(200, { calls, mode });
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
  let payload;
  if (/contextual dictionary/.test(system)) payload = translation(lastUser);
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
