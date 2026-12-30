# English Journey: technical handoff

This is the starting point for an agent taking over this app. Read it first, then `AGENTS.md`, `README.md` (features, environment variables, deployment) and `docs/ARCHITECTURE.md` (data flow, directory layout).

## 1. What it is

English Journey is a personal English-learning PWA for **one user**, a Hebrew speaker who uses it on an iPhone.

The core loop:
1. Read a book.
2. Tap a word to get a contextual Hebrew translation.
3. The word goes into the vocabulary.
4. Practise it with spaced-repetition flashcards and AI-generated exercises.

The UI is in English and Hebrew (RTL); the user chooses in Settings. The user writes to the agent in Hebrew, so answer in Hebrew.

| | |
|---|---|
| Repository | `malachiweiss1/english_app` |
| Working branch | `claude/sharp-hawking-mj833f` (Vercel deploys every push) |
| Production | https://english-app-new-blush.vercel.app |
| Supabase project | `ywdkxjcquwenobujpjgz` (free plan) |
| Cost | **Zero.** Every service is on a free tier. |

## 2. Hard rules (from the owner, always in force)

- **Secrets:**
  - Never hardcode or commit secrets.
  - Credentials live only in Vercel and `.env.local`.
- **Gemini:** all calls are **server-side only** (`src/lib/ai/*` is `server-only`).
- **Supabase keys:**
  - Only the **publishable (anon) key** is used.
  - **Never** use a service-role or secret key in the app, in the browser or in server routes. RLS protects everything.
- **No paid services, and no billing,** without the owner's explicit approval. Never fall back to a paid API automatically.
  - Gemini uses a key from a Google Cloud project with no billing, so going over the quota gives HTTP 429 and never a charge.
  - Supabase is on the free plan, with a 50 MB per-file limit and 1 GB of storage.
- **Privacy:**
  - All user data and uploaded books stay private.
  - The `books` storage bucket is private, with per-user path policies.
- **Auth:**
  - Supabase Auth, with public sign-up **disabled**.
  - The optional `ALLOWED_EMAILS` allowlist is enforced in `src/proxy.ts`.
- **Repository hygiene:**
  - Don't put the owner's email or any model identifiers in commits, code or docs.
  - Open no pull request unless asked.

## 3. Stack

| Area | Tools |
|---|---|
| Framework | **Next.js 16.5** (App Router, React 19, TypeScript), Tailwind CSS 4 |
| UI | shadcn-style components on Radix, `lucide-react`, `sonner` toasts, TanStack Query, Recharts |
| Data | **Supabase**: Postgres 17, Auth, Storage (bucket `books`). Most reads and writes go directly from the browser with `supabase-js`, protected by RLS. |
| AI | **Google Gemini** REST API with Zod-validated structured JSON |
| Books | pdf.js, epub.js and a custom TXT parser, all in the **browser** |
| Learning | `ts-fsrs` (spaced repetition), Web Speech (pronunciation) |
| Tests | Vitest (`unit` and `db` projects), Playwright (e2e, desktop and iPhone viewports) |

**Next.js 16 differs from older versions:**
- Middleware is now `src/proxy.ts`.
- Read `node_modules/next/dist/docs/` before using an API.
- The lint rules are strict:
  - No `Date.now()` or ref writes during render.
  - Define a `useMemo` before any function that uses its value.
  - Wrap `useSearchParams` in `<Suspense>`.

## 4. Layout

```
src/app/                      routes
  (app)/                      pages with the bottom nav:
                              /, /daily, /library, /library/discover, /practice,
                              /practice/[type], /practice/chat, /practice/choose,
                              /vocabulary, /vocabulary/review, /progress, /settings
  read/[bookId]               full-screen reader
  login, offline, manifest.ts
  api/                        server routes (auth check, zod input, AI budget):
    translate                 word, phrase or sentence translation, and word forms
    daily/prepare             batch glossary, summary and expressions for a passage
    exercises/{next,prepare,submit,difficulty}
    chat, recap               book chat; "Where were we?" recap
    catalog/{search,download} Project Gutenberg (Gutendex)
    ai/{status,models}        quota state
src/proxy.ts                  session refresh, redirect to /login, ALLOWED_EMAILS
src/components/
  daily/                      daily-reading.tsx (main daily screen), daily-practice.tsx (quick quiz),
                              daily-preparer.tsx (background preparation)
  reader/                     reader.tsx, translation-panel.tsx, text-section.tsx,
                              pdf-layout-page.tsx, recap-dialog.tsx
  practice/                   practice-hub.tsx (stations, progress), exercise-runner.tsx,
                              chat-view.tsx, sentence-pairs-view.tsx, tappable-english.tsx
  vocabulary/                 vocabulary-view.tsx, review-session.tsx (flashcards), word-family.tsx
  library/, dashboard/, progress/, settings/, app/ (nav), ui/ (primitives)
src/lib/
  ai/                         gemini.ts (client, retries, quota), config.ts, usage-store.ts (budget),
                              translate.ts, daily.ts, exercises.ts, chat.ts, recap.ts, schemas.ts
  books/                      index.ts (upload, download, cache, delete; parts for files over 50 MB),
                              pdf.ts, epub.ts, txt.ts, passage.ts
  daily/                      chunk.ts (passage splitting), prepare.ts (create and prepare passages,
                              startAnotherPassage), session.ts, practice.ts (mergeQuizResult),
                              practice-prep.ts (prepare exercises ahead, practice book/reading choice)
  text/                       tokenize, sentence, lemma (matcher, expressions), diff (compareWords),
                              similarity, direction, quote
  srs/                        fsrs.ts, choices.ts (quiz options, cardPair)
  vocabulary/                 save.ts (saveWord), saved-meaning.ts
  reader/                     position, active-time, speech, translation-memory, translated-passages
  data/                       hooks.ts (TanStack hooks), db-status.ts (checks which migrations exist)
  i18n/messages.ts            all strings, en and he (a unit test checks that the keys match)
  supabase/                   client.ts, server.ts, env.ts, database.types.ts (generated)
supabase/
  migrations/                 the source of truth
  setup.sql                   all migrations concatenated (for a new project)
  updates.sql                 the migrations added after the first deploy (idempotent, safe to rerun)
tests/unit, tests/db, tests/e2e (fake-gemini.mjs = local fake AI server)
docs/ARCHITECTURE.md, docs/TEST_RESULTS.md
```

## 5. Database

**Tables (all with RLS on `user_id = auth.uid()`):**
- profiles, user_settings
- books, reading_positions, reading_sessions, bookmarks
- vocabulary, vocabulary_cards, vocabulary_reviews, vocabulary_occurrences
- exercises, exercise_attempts, user_mistakes, skill_levels
- conversations, conversation_messages
- translation_cache, ai_usage
- xp_events, daily_activity, daily_goals, achievements, user_achievements
- daily_sessions, sentence_pair_dismissals

**Key functions:**
- `get_dashboard()`, `get_daily_state()` and `get_stats()` (SECURITY DEFINER, scoped to the caller).
- `record_review()` for FSRS reviews.
- `award_xp()`, `reading_heartbeat()`, `record_words_read()`, `evaluate_daily_goals()`, `check_achievements()`.
- Triggers on books, positions, vocabulary and attempts.

**`daily_sessions`** has one row per daily reading:
- `user_id`, `book_id`, `session_date`, `seq`. `seq` is the reading number within a day; it is unique per (user, date, book, seq).
- `start_loc` and `end_loc`.
- `status`: `marking`, `reading`, `practice` or `done`.
- `translations` (json):
  - `g:<word>` keys hold the prepared glossary.
  - `section:block:start` keys hold the words the user tapped.
- `phrases`: the passage's expressions.
- `summary_he`.
- `practice` (`{correct,total,missed}`): the quick-quiz result.
- `word_count`.

`exercises.daily_session_id` ties prepared exercises to a reading.

**`vocabulary.skip_practice`** marks a word the user chose not to practise. Such words are excluded from flashcards and from the dashboard counts.

**Migrations workflow:**
1. Add `supabase/migrations/<timestamp>_<name>.sql`. Make it idempotent (`if not exists`, `create or replace`).
2. Append the same SQL to **both** `setup.sql` and `updates.sql`, under a `-- ===== <name> =====` header.
3. Add a probe to `src/lib/data/db-status.ts` if the UI depends on the migration.
4. Run `npm run db:types`.
5. **The owner applies the SQL by hand** in the Supabase SQL Editor (from `updates.sql`). Give them the exact SQL in chat, and tell them whenever a change needs SQL.

The last migration so far is `20261221000001_skip_practice`.

## 6. How the main flows work

### Upload
- Everything runs in the browser: parse the file (title, author, cover, TOC, section weights), upload it straight to Storage at `<uid>/<bookId>/book.<ext>`, then insert the `books` row.
- **Files over 50 MB** (up to 250 MB) are stored as `book.<ext>.part0..N` in 45 MB parts. Which applies follows from `file_size`; see `filePaths()`.
- `getBookFile()` downloads the parts, joins them, and caches the file in Cache Storage (`ej-books-v1`) for offline use.

### Reader
- Every word is tappable, and `/api/translate` gives a contextual translation (cached in `translation_cache`).
- A tapped single word is saved automatically by `saveWord`.
- **Expressions:** if the lemma that comes back has more than one word (for example "dry" → "dry goods"), the selection widens and the whole expression is saved (`findExpression`, `expressionSurface`).
- The vocabulary matcher never matches an expression entry by one of its words alone.
- **The reading mark (yellow line) is set only by the daily reading.** There is no manual mark in the reader.

### Daily reading (`/daily`)
- **Passages:** `chunk.ts` cuts about N words (Settings) of whole paragraphs, starting from the book's mark.
- **Preparation is client-driven:**
  - `daily-preparer` and `prepare.ts` call `/api/daily/prepare` for batches of 25 words plus the summary and expressions.
  - When today's reading is finished, tomorrow's is created and prepared.
  - There is **no** server cron: a cron would need a privileged key and would have to parse private books on the server.
- **Reading needs no AI.** A tap uses the prepared glossary.
- **The panel closes on any scroll over 8 px** (`SCROLL_CLOSES_PX`).
- **Finishing a reading:** the book's mark moves to the end of the passage, and the stations open.
- **"Start another daily reading"** (`startAnotherPassage`):
  - Moves tomorrow's prepared passage to today with `seq + 1`, then prepares a new one for tomorrow.
  - An undo exists while no word has been tapped in the new reading.
- **Navigation:**
  - Tabs for the readings of the same day.
  - ‹ › arrows across every reading of the book up to today (`TodaysReadings`).
  - An earlier reading hides "another reading".
- **Quick quiz:**
  - `mergeQuizResult` makes a "missed-only" round shrink the missed list, and a full round never loses questions that were already right.
  - `/daily?quiz=<sessionId>` opens the quiz of a given reading.

### Practice (`/practice`)
- **Scope:** choose the book and the reading. The choice is kept in localStorage `ej:practiceReading`.
- **Required stations:** quiz, translation, fill_blank, grammar_correction, sentence_construction, reading_comprehension.
- **Optional stations:** free_writing, choose_correct, chat, flashcards.
- **Progress:** each reading shows its overall % and a % per task (`useReadingProgress`).
- **Exercises are prepared ahead** (`/api/exercises/prepare`), tied to `daily_session_id`. Wrong items come back until they reach 100%.
- **Grading:**
  - A missing end period or a lowercase first letter is not an error (`EVALUATOR_RULES`, `withoutPunctuationNits`).
  - The UI shows the user's sentence against the right one with a word diff (`compareWords`).
- **Difficulty** adapts per exercise type (1–5), from scores and from the "too easy" and "too hard" buttons.

### Flashcards
- FSRS in both directions.
- A right answer moves on after 500 ms; a wrong one needs "Continue".
- "Don't practise" sets `skip_practice`.

### AI budget
- `usage-store.ts`:
  - Enforces a daily app-wide cap (`AI_DAILY_REQUEST_LIMIT`, default 250) and an optional lower personal limit.
  - Enforces a per-user requests-per-minute limit (`GEMINI_RPM_LIMIT`).
  - Logs every call to `ai_usage`.
- When the quota runs out, the AI features fail gracefully; reading and flashcards keep working.

## 7. Environment variables

The full table is in README.md.
- **Browser and server:** `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`.
- **Server only:** `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_STRONG_MODEL`, `AI_DAILY_REQUEST_LIMIT`, `GEMINI_RPM_LIMIT`, `ALLOWED_EMAILS`.
- **Optional tuning and test overrides:** `GUTENDEX_BASE_URL`, `GUTENBERG_BASE_URL`, `GEMINI_API_BASE_URL`, `GEMINI_TIMEOUT_MS`, `GEMINI_MAX_RETRIES`.

`.env.example` lists them.

## 8. Develop and test

```bash
npm install
npx supabase start                # local stack; sign-up disabled
cp .env.example .env.local        # fill in from `npx supabase status`
npm run dev

npm run lint && npm run typecheck
npm test                          # unit tests
npm run test:db                   # RLS, triggers, XP and others, against the local DB
npm run build && npm run test:e2e # Playwright; uses tests/e2e/fake-gemini.mjs, so no real quota is used
```

- **E2E server:** the e2e tests run `next start` on **port 3100**. Kill a leftover server before a new run.
- **Chromium:** if Playwright's browser isn't installed, set `E2E_CHROMIUM_PATH`. Pass `--trace off`.
- **Fake Gemini:** add any new AI behaviour to `tests/e2e/fake-gemini.mjs`.
- **Expected state:** every suite green. Unit: 169 tests. E2E: 41 tests.

**Before every push:** run the typecheck, lint, the unit tests, and the e2e specs for the area you changed, or the full suite.

## 9. Conventions

- **Strings:** every user-visible string goes in `src/lib/i18n/messages.ts`, in **both** `en` and `he`.
- **Mobile first:** check the iPhone viewport, RTL in Hebrew, and `dir="auto"` for English text.
- **Testids:** use `data-testid` for test hooks. Tests use the English UI.
- **Data access:** browser → Supabase with RLS. Only AI calls (and the Gutenberg proxy) go through API routes.
- **Commits:** small and descriptive. Push to the working branch.
- **Owner communication:** after each change, tell the owner in Hebrew:
  - what changed;
  - whether SQL must be run (and give the SQL);
  - to close and reopen the PWA after Vercel deploys.

## 10. Known limits

- **Scanned PDFs:** no OCR, so they open in layout view only.
- **EPUB:** reflowed. Fixed-layout EPUBs are not supported.
- **PDF text mode:** may merge multi-column pages.
- **AI quality:** depends on the free Gemini model.
- **Level:** an internal estimate, not CEFR.
- **Offline:** previously opened books work offline; AI, reviews and sync need a connection.
- **Supabase free plan:**
  - The project pauses after about a week without activity; opening the app wakes it.
  - Storage is limited to 1 GB.
