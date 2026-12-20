# English Journey

A personal web app for learning English through real books. Read your own PDF, EPUB or TXT books and tap any word for a Hebrew translation that fits its context. Save words into spaced-repetition flashcards (FSRS), and practise with AI exercises built from what you read and the words you saved. A dashboard, streaks, XP, daily challenges and statistics track your progress.

- **Single user, private.** Supabase Auth with public sign-up disabled. Row Level Security on every table. Books live in a private storage bucket.
- **Mobile-first PWA.** Installable on iPhone and desktop. English (LTR) and Hebrew (RTL) interface, light and dark themes.
- **Zero monthly cost.** Fits the free tiers of Vercel, Supabase and the Gemini API. The app never falls back to a paid API.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the design. Known limitations and test results are listed below.

---

## Features

| Area | What it does |
|---|---|
| **Dashboard** | Continue reading (position and %); daily challenge (100 XP by default); today's and total XP; level; current and longest streak; words due for review; mastered words; this week's activity; weekly goals; quick access to every exercise; recent achievements. |
| **Daily reading** | Each day a short passage of whole paragraphs (about 200 words by default; change the "Read N words" goal in Settings), continuing from your mark in the daily book. Choose the daily book on the Today’s reading page: each book has its own passages and practice, and the vocabulary holds all words. Passages are prepared ahead in the background: when you finish today’s, tomorrow’s is made and every word in it is translated (a few AI requests of 25 words each), together with a Hebrew summary and the passage’s multi-word expressions ("lay down"); opening the app also prepares today’s if it is missing. (This runs in the app, not on a server clock: a server job would need a privileged database key and would have to parse your private books on the server.) While you read, a tap on any word shows its meaning instantly, with no AI call; a word of an expression shows the whole expression. "Word forms" in the panel fetches the word’s inflections once. Tapped words are saved, and after reading every practice station is shown at once: a quick quiz, flashcards, and the AI exercises — all about the words you tapped. Every exercise type (including comprehension questions and writing tasks about the day’s passage) is made in the background right after reading, so practice never waits for the AI to create an exercise (checking a written answer still uses it). Each station (and the quick quiz) is completed to 100%: what was answered wrong comes back until it is right; then "More exercises" makes new ones. Words in the exercises' English text can be tapped for their meaning, practice words are shown as written in the book, and a double tap on one opens its full panel with all its forms. The Practice tab starts with a book choice and shows the practice of the last day you read that book. Options with the same meaning (herd / flock = עדר) are merged, never right against wrong. After finishing, **"Start another daily reading"** turns the book's next passage (tomorrow's, already prepared) into a second reading today, like an extra reading day, and a new passage for tomorrow is prepared after it. In the quick quiz and the flashcards a right answer moves on by itself after half a second; a wrong one waits for "Continue". A flashcard word can be left out of practice ("Don’t practise"); it stays in the vocabulary and can be brought back from its details. |
| **Library** | Upload PDF, EPUB or TXT straight from the browser to private storage. Title, author and cover are extracted automatically. You can also edit metadata, search, delete, and track progress per book. Scanned PDFs (no text layer) are detected and you get a warning. **Discover books**: search free public-domain classics from Project Gutenberg (by title, author or topic) and add the EPUB to your books in one tap. |
| **Reader** | Every word is tappable, with an instant popup: context-aware Hebrew translation, lemma, part of speech, English definition, example, pronunciation (Web Speech) and word forms (past, plural, -ing, comparative… and words from the same root, each with its Hebrew meaning). A single tapped word is saved to the vocabulary automatically and can be removed from the same popup; phrases and sentences are saved with a button.<br>Phrase mode and native text selection handle idioms and whole sentences. Saved words are highlighted.<br>Also: bookmarks; font, size, spacing and themes (light, sepia, dark); table of contents and go-to-page; PDF text mode or original layout with a selectable text layer. The whole book is one continuous scroll. The yellow "I read up to here" mark comes only from the **daily reading**: finishing a daily passage puts it at the end of that passage's last paragraph (it cannot be set by hand in the reader). That mark (not scrolling) sets the saved position and progress, synced across devices. "Go to my mark" jumps back to it. When you return to a book, **"Where were we?"** gives an AI recap in Hebrew (summary, where you stopped, characters, helpful words) built only from the pages before your mark — no spoilers; it is kept on the device for that mark, so reopening it costs no AI call. |
| **Vocabulary** | Word, lemma, Hebrew, definition, word forms, source sentence and book, examples, occurrences, review history, mastery and next review. Statuses: New, Learning, Reviewing, Mastered. A word is only mastered after both card directions are mature (several successful reviews over weeks). You can search, filter, edit and delete entries. |
| **Flashcards** | FSRS scheduling in both directions (English→Hebrew and Hebrew→English), an optional typed answer with spelling tolerance, and keyboard shortcuts (Space, 1–4). |
| **Practice** | Hebrew→English translation (judged on meaning, grammar, vocabulary, naturalness and spelling; any valid answer is accepted). Also: fill-in-the-blank, grammar correction, sentence building with your words, reading comprehension (only from text you have already read, so no spoilers), free writing with structured feedback, and a conversation about your book with optional corrections. |
| **Adaptive learning** | Mistakes are categorised: tenses, prepositions, articles, word order, spelling, vocabulary, sentence structure and more. Exercise generation targets weak categories and words with many lapses. Difficulty follows an estimated level per exercise type, adjusted by your scores and by the **Too easy / Too hard** buttons on every exercise (one whole step each, 1–5). The level is an internal estimate and **not** an official CEFR assessment. |
| **Gamification** | XP for real activity only: idempotent events with daily caps per source. Also levels, configurable daily challenges, streaks, 20 achievements, weekly goals and personal records. Days follow your time zone (Asia/Jerusalem by default). |
| **Progress** | Weekly and monthly views: reading time, XP history, vocabulary growth, retention, exercise accuracy, common and recent mistakes, skill levels, records, books completed, and all achievements (locked and unlocked). |

### Default daily challenge (configurable in Settings)

| Goal | Target | XP |
|---|---|---|
| Read (words the "read up to here" mark moves past) | 1,000 words | 30 |
| Learn new words | 5 | 20 |
| Review words | 10 | 20 |
| Translate sentences | 5 | 20 |
| Answer comprehension questions | 1 | 10 |

Active reading time counts only while the page is visible and focused, and only if you interacted within the last 60 seconds. The server also caps each heartbeat by the wall-clock time since the previous one.

---

## Tech stack

- **App:** Next.js 16 (App Router) with TypeScript and React 19; Tailwind CSS 4; shadcn-style components on Radix; TanStack Query; Recharts.
- **Data:** Supabase (Postgres 17, Auth and Storage), with migrations in `supabase/migrations`.
- **AI:** Google Gemini REST API, server-side only, with structured JSON output validated by Zod.
- **Books:** pdf.js (client-side text extraction and layout rendering), epub.js, and a custom TXT parser.
- **Learning and tests:** ts-fsrs for spaced repetition; Vitest (unit and database) and Playwright (end-to-end).

---

## Local development

Prerequisites: Node 20.9+ and Docker (for the local Supabase stack).

```bash
npm install                      # also copies pdf.js worker/assets to public/pdfjs
npx supabase start               # local Postgres/Auth/Storage (sign-up disabled, see supabase/config.jsonc)
cp .env.example .env.local       # then fill in the values printed by `npx supabase status`
npm run dev
```

Public sign-up is disabled, so create your user with the local admin API or in Studio (if you enable it):

```bash
SERVICE_KEY=$(npx supabase status -o env | grep '^SERVICE_ROLE_KEY=' | cut -d= -f2- | tr -d '"')
curl -X POST http://127.0.0.1:54321/auth/v1/admin/users \
  -H "apikey: $SERVICE_KEY" -H "Authorization: Bearer $SERVICE_KEY" -H "Content-Type: application/json" \
  -d '{"email":"you@example.com","password":"a-long-password","email_confirm":true}'
```

### Environment variables

| Variable | Where | Purpose |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | browser + server | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | browser + server | Publishable (anon) key. Safe in the browser because RLS protects all data. |
| `GEMINI_API_KEY` | **server only** | Gemini API key. Never exposed to the browser. |
| `GEMINI_MODEL` | server | Free-tier model, default `gemini-2.5-flash-lite` (run `npm run ai:models` to list the models available to your key) |
| `GEMINI_STRONG_MODEL` | server | Stronger free-tier model for phrases, sentences and "translate again", default `gemini-flash-latest`. Falls back to `GEMINI_MODEL` when unavailable or out of quota; set it empty to disable |
| `GUTENDEX_BASE_URL`, `GUTENBERG_BASE_URL` | server | Optional. Catalogue and download hosts for "Discover books" (default `https://gutendex.com` and `https://www.gutenberg.org`, both free, no key); used by the tests to point at a local fake |
| `AI_DAILY_REQUEST_LIMIT` | server | App-wide daily AI request cap (default 250). Users can set a lower personal limit in Settings. |
| `GEMINI_RPM_LIMIT` | server | Requests per minute per user (default 10) |
| `GEMINI_TIMEOUT_MS`, `GEMINI_MAX_RETRIES`, `GEMINI_API_BASE_URL` | server | Optional tuning. The base URL is overridden only by tests. |
| `ALLOWED_EMAILS` | server | Optional comma-separated allowlist. Signed-in users not on it are signed out. |

No privileged Supabase key (service role or secret) is used by the app at all.

### Scripts

| Command | What it does |
|---|---|
| `npm run dev` / `build` / `start` | Next.js |
| `npm run lint` / `typecheck` | ESLint / `tsc --noEmit` |
| `npm test` | Unit tests (Vitest, jsdom) |
| `npm run test:db` | Database tests against the local Supabase stack: RLS, triggers, XP, goals, streaks, FSRS reviews, storage policies |
| `npm run test:e2e` | Playwright end-to-end tests. They need `npx supabase start` and `npm run build`, and use a local fake Gemini server, so no real AI quota is consumed. If Playwright's browsers are not installed, set `E2E_CHROMIUM_PATH` to a Chromium binary. |
| `npm run db:types` | Regenerate `src/lib/supabase/database.types.ts` from the local database |

---

## Deployment (Vercel + Supabase, free tiers)

These steps need your own credentials, so they have to be done once by hand.

1. **Database.** Apply the migrations to the hosted project `ywdkxjcquwenobujpjgz`:
   ```bash
   npx supabase login
   npx supabase link --project-ref ywdkxjcquwenobujpjgz
   npx supabase db push
   ```
   Alternatively, paste `supabase/setup.sql` (all files in `supabase/migrations/`, in order) into the SQL editor. On an existing project, run only the migrations added since. They also create the private `books` storage bucket and its policies.
2. **Auth.** In the Supabase dashboard:
   - Open *Authentication → Sign In / Providers* and turn **off** "Allow new users to sign up".
   - Open *Authentication → Users → Add user*, create your account and tick "Auto Confirm User".
   - Open *Authentication → URL Configuration*, set **Site URL** to your Vercel production URL and add `https://<your-app>.vercel.app/**` to the redirect URLs.
3. **Gemini.** Create an API key in Google AI Studio **in a Google Cloud project without billing enabled**. That keeps usage strictly on the free tier: requests over the quota fail with HTTP 429 and are never charged. The app detects quota exhaustion and keeps reading and flashcards working.
4. **Vercel.** Import the GitHub repository (framework preset: Next.js). Then set these environment variables for Production (and Preview if you want):
   - `NEXT_PUBLIC_SUPABASE_URL=https://ywdkxjcquwenobujpjgz.supabase.co`
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<from Supabase → Project Settings → API Keys>`
   - `GEMINI_API_KEY=<your key>`
   - optionally `GEMINI_MODEL`, `AI_DAILY_REQUEST_LIMIT`, `GEMINI_RPM_LIMIT`, and `ALLOWED_EMAILS=<your email>`

   Deploy. The CLI alternative is `npx vercel link`, then `npx vercel env add …`, then `npx vercel --prod`.
5. **Install the PWA.** On iPhone, open the site in Safari, tap *Share*, then *Add to Home Screen*.

Supabase pauses free projects after a week without activity; opening the app wakes it up.

---

## Test results

Run in this repository's development environment (local Supabase, a fake Gemini server for end-to-end tests):

| Suite | Result |
|---|---|
| ESLint | clean |
| TypeScript (`tsc --noEmit`) | clean |
| Unit tests (Vitest): text tokenisation, sentence extraction, lemmas, vocabulary matching, FSRS, AI client (retries, quota and rate-limit handling, schema validation, caching, budget), gamification, i18n parity, TXT, PDF and EPUB parsing, progress mapping, long-press mark progress, active time, positions, text direction, quoting, word-family parsing | 76 / 76 passed |
| Database tests (Vitest + local Postgres): RLS isolation, protected columns, storage policies, XP idempotency and caps, daily goals, streaks, review replay protection, heartbeat clamping, achievements, completion XP, difficulty feedback | 23 / 23 passed |
| Production build (`next build`) | succeeded |
| End-to-end tests (Playwright, desktop + iPhone viewport) | 31 / 31 passed — details in [docs/TEST_RESULTS.md](docs/TEST_RESULTS.md) |

---

## Known limitations

- **Scanned PDFs** (images only) cannot be translated: there is no OCR. They open in original-layout mode, and the app warns you at upload and in the library.
- **EPUB** is rendered as reflowed text (headings, paragraphs and quotes). Complex layouts, tables and embedded images are simplified, and fixed-layout EPUBs are not supported.
- **PDF text mode** rebuilds paragraphs from line positions. Unusual multi-column layouts may merge columns; switch to original layout for those pages.
- **AI quality** depends on the free Gemini model. Answers are validated against a schema, but translations and evaluations can still be imperfect.
- **The estimated level** is an internal heuristic from exercise results, not a CEFR certification.
- **Pronunciation** uses the device's Web Speech voices, so quality varies by device and browser.
- **Offline use:** books you opened before (cached on the device) and visited pages can be read offline, and your mark is kept locally until you are back online. Flashcard reviews, AI features, uploads and syncing need a connection.
- **Single user by design.** The schema supports several accounts, but nothing in the UI shares data between users.
