# Architecture

English Journey is a single Next.js application deployed on Vercel. It uses Supabase for Postgres, Auth and Storage, and Google Gemini for AI features. Most work happens in the browser. The server only handles authentication, session refresh and the AI routes, so the Gemini key never reaches the client.

```
Browser (PWA)                                   Vercel (Next.js server)              External
─────────────────────────────────────────────   ──────────────────────────────────   ─────────────────
React UI ── TanStack Query ── supabase-js ──────────────── RLS-protected ─────────▶ Supabase Postgres
   │             (publishable key + user JWT)                                        Supabase Storage
   │                                                                                 (private bucket)
   ├─ pdf.js / epub.js / TXT parser (book files never leave the user's storage + device)
   │
   └─ fetch /api/translate, /api/exercises/*, /api/chat ─▶ Route handlers ──────────▶ Gemini REST API
                                                          (auth check, zod input,      (free tier only)
                                                           budget, cache, schema
                                                           validation, usage log)
```

## Directory layout

| Path | Contents |
|---|---|
| `src/app` | Routes. `(app)/` holds the pages with navigation: dashboard, library, practice, vocabulary, progress and settings. `read/[bookId]` is the full-screen reader. `login`, `offline`, `api/*` and `manifest.ts` complete the set. |
| `src/proxy.ts` | Next.js 16 "proxy" (formerly middleware). It refreshes the Supabase session and redirects anonymous users to `/login` (APIs get 401). It also enforces the optional `ALLOWED_EMAILS`. |
| `src/components` | UI. `reader/` holds the reader, translation panel and PDF layout page; `practice/` holds exercises and chat; plus `dashboard/`, `progress/`, `settings/`, `library/`, `vocabulary/`, and `ui/` primitives. |
| `src/lib/books` | Parsing and opening books (`pdf.ts`, `epub.ts`, `txt.ts`), uploads, and caching files on the device. `passage.ts` extracts already-read text. |
| `src/lib/text` | Tokenisation, sentence extraction, lemma candidates, vocabulary matching, and answer similarity. |
| `src/lib/ai` | Gemini client, budget and usage tracking, schemas, translation, exercises and chat. All files are server-only. |
| `src/lib/srs` | FSRS wrapper: scheduling, previews and the mastery rule. |
| `src/lib/reader` | Active-time counter, position persistence and speech. |
| `src/lib/i18n` | English and Hebrew dictionaries, plus the locale context (sets `dir` to ltr or rtl). |
| `supabase/migrations` | Schema, RLS, functions and triggers, and the achievements seed. |
| `tests/unit`, `tests/db`, `tests/e2e` | Vitest unit tests; database tests against local Postgres; Playwright tests with a fake Gemini server. |

## Security model

- **Authentication.** Supabase Auth with email and password. Public sign-up is disabled (`enable_signup: false` locally; the dashboard switch in production). The proxy guards every page and API route, and `ALLOWED_EMAILS` adds defence in depth.
- **Authorisation.** Every table has Row Level Security; users can only reach rows where `user_id = auth.uid()`. Triggers check that referenced books, vocabulary, exercises and conversations belong to the same user, which stops cross-user foreign keys.
- **Server-authoritative gamification.** `xp_events`, `daily_activity`, `reading_sessions`, `vocabulary_reviews`, `user_achievements` and `skill_levels` are **read-only for clients**. Only `SECURITY DEFINER` functions and triggers write to them: `award_xp`, `record_review`, `reading_heartbeat`, and the attempt and vocabulary triggers. A trigger protects `profiles.total_xp` from client updates. Internal helpers have `EXECUTE` revoked from `anon` and `authenticated`.
- **Storage.** The `books` bucket is private. Its policies require the first path segment to equal `auth.uid()`. The client uploads directly (`{uid}/{bookId}/book.{ext}`) and reads through short-lived signed URLs or authenticated downloads.
- **Secrets.** Only the publishable key reaches the browser. `GEMINI_API_KEY` is read in `server-only` modules. No service-role key is used anywhere in the app.
- **Prompt injection.** Book text and user answers are wrapped as data in every prompt. Outputs are parsed and validated with Zod before use or storage.
- **Headers.** `X-Frame-Options: DENY`, `nosniff`, a strict referrer policy and a permissions policy (`next.config.ts`).

## Books

1. **Upload.** In the browser, `detectFormat` sniffs magic bytes, and `analyzeBook` extracts title, author, cover, table of contents, page or section count, text status and section weights. The file and cover go straight to Supabase Storage, then a `books` row is inserted; on failure the uploaded objects are removed.
2. **Scanned PDF detection.** Up to 12 sample pages are checked for text: `ok`, `partial` or `scanned`. The user is warned at upload, in the library (badge) and in the reader. Scanned books open in original-layout mode.
3. **Opening.** The file is fetched once and kept in Cache Storage (`ej-books-v1`) for offline reading and fast reopening; it is cleared on sign-out. Books are one continuous scroll built from sections (a chapter for EPUB or TXT, a page for PDF). Only a window of a few sections is mounted; sections are loaded as the reader nears either edge and trimmed at the far end. The reader keeps its own scroll anchor (the first visible paragraph) so content added or resized above never moves the text; native `overflow-anchor` is off because Safari lacks it.
4. **PDF text mode.** Text items are grouped into lines by baseline, then into paragraphs using vertical gaps measured between body lines, indentation and sentence ends. Hyphenation is repaired, page numbers are removed and larger lines become headings. **Layout mode** renders the canvas with pdf.js's `TextLayer`, so words remain tappable.
5. **Progress.** Progress is computed from per-section weights (text length), and the position is stored as `{section, block, offset, char?}`: the word the learner long-pressed (`char` is its offset in the paragraph; layout-mode marks store the vertical fraction of the page in `offset`).

## Reader and translation

- Each word is a `span.w` with offsets into its block, built by the tokenizer. The tokenizer handles contractions, internal apostrophes and hyphens, and Unicode letters.
- Tapping a word extracts the surrounding sentence. `extractSentence` handles abbreviations, initials, decimals, quotes and paragraph boundaries. Only the selection, that sentence and a short preceding context go to `/api/translate`, **never the book**.
- **Cache key:** `sha256(promptVersion + normalised selection + normalised sentence)`. The same word in a different sentence gets its own entry, so "bank" by a river and "bank" with money are translated separately. The cache is per user, in `translation_cache`.
- **When AI is unavailable** (quota, daily limit, not configured, rate-limited), the server falls back first to the user's saved vocabulary, then to any cached translation of the word in another context. The panel marks the result as a fallback. Reading never depends on AI.
- **Highlighting** uses a vocabulary matcher. It covers lemma candidates (irregular verbs, -s/-ed/-ing/-ies forms, contractions), stored inflected forms and multi-word phrases.
- **Position.** Scrolling never moves it. A long press (about 0.55 s, cancelled by movement or scrolling) marks a word in yellow; the mark is saved locally (instant restore, offline) and to the server immediately, and pages count towards the daily goal only when the mark moves forward. When opening a book, the most recent of the local and server marks wins and the reader scrolls to it. Reading-comprehension passages end at the marked word.
- **Active time.** `ActiveTimeCounter` credits time only while the page is visible and focused, with an interaction in the last 60 s. A heartbeat every 30 s calls `reading_heartbeat`, which clamps the credited seconds to wall-clock time since the previous beat (at most 120 s) and awards 1 XP per active minute.

## Vocabulary and spaced repetition

- Saving a word inserts a `vocabulary` row, unique per `(lemma, Hebrew meaning)`, so different senses are separate entries. It also inserts a `vocabulary_occurrences` row with the source sentence. A trigger creates two FSRS cards (en→he and he→en), bumps the new-words goal and awards 2 XP.
- **Review.** The client computes the next FSRS state with `ts-fsrs` (retention 0.9, max interval 3 years, fuzz). `record_review` stores it only if `reps` advanced by exactly one, which prevents stale or replayed submissions. It logs the review and gives XP once per card per day.
- **Mastered** requires both cards to be in the Review state with stability ≥ 21 days and ≥ 3 repetitions, so one success can never master a word. Status moves New → Learning → Reviewing → Mastered, and drops back after lapses.

## AI layer

- `callGemini` uses the REST `generateContent` endpoint with `responseMimeType: application/json` and a JSON schema generated from Zod. Thinking is disabled for 2.5 models to save tokens. It enforces a timeout and retries with backoff on 5xx and per-minute 429s, using `RetryInfo`.
- A **daily quota** 429 (`PerDay` quota id) is surfaced at once as `quota_exceeded`; it is never retried and never sent to another provider. Model 404 and permission 403 errors map to configuration errors.
- `generateStructured` checks the budget first: the server limit, the user's own lower limit, a per-minute limit and today's quota state. It logs every attempt to `ai_usage` (the Pacific-time date matches Google's reset) and validates the output with one corrective retry.
- **Exercises are generated in batches** (3–6 per call) and stored. `findReusableExercise` serves stored, unattempted ones first, then spaced retries of poorly answered ones, before generating more.
  - **Learner context:** estimated level, weakest mistake categories, words with lapses, and sentences from the user's reading.
  - **Comprehension** batches are tied to the book and the reading progress of their passage. They are only served if the user has read at least that far, which prevents spoilers.
- **Evaluation:**
  - Done locally (no AI call) for fill-in-the-blank, multiple-choice comprehension, and exact matches with reference answers.
  - Otherwise the AI scores meaning, grammar, vocabulary, naturalness and spelling, accepts any valid phrasing, and returns a correction, alternatives, categorised mistakes and a short Hebrew summary.
- **XP for exercises:** only the first attempt per exercise counts, worth max(1, score/10), capped daily. Re-submitting the same exercise can never farm XP.

## Gamification and analytics

- **`award_xp(user, source, key, amount)`** is idempotent through a unique key `(user_id, source, source_key)`. Daily caps per source: reading 60, new words 40, reviews 150, exercises 250. It updates `daily_activity`, `profiles.total_xp` and the level, where reaching level L takes 50·L·(L−1) XP. It then checks achievements.
- **Daily goals** are evaluated whenever activity changes. Each goal pays its reward once per local day (key `goal_type:date`), capped at 100 XP per goal. Days use the user's time zone (default Asia/Jerusalem).
- **Streaks** count consecutive days with XP or at least 60 s of reading. They are computed with a gaps-and-islands query, and the current streak survives until the end of today.
- `get_dashboard()` and `get_stats(days)` return everything the dashboard and progress pages need in a single round trip each.

## PWA

`app/manifest.ts` provides the manifest; icons live in `public/icons`. `public/sw.js` handles caching:

- Static assets, pdf.js assets and fonts are cache-first.
- Page navigations are network-first, falling back to the cached page and then `/offline`.
- APIs, auth and cross-origin requests (Supabase, Gemini) are never cached.

Signing out clears the cached pages and book files.

## Internationalisation

The interface is in English and Hebrew; all strings live in `src/lib/i18n/messages.ts`, and a test checks that both languages have the same keys. The locale is stored in a cookie for server rendering and in `user_settings` for cross-device sync. Hebrew sets `<html dir="rtl">`. Book text is always LTR, and Hebrew text inside English UI uses `dir="rtl"`.
