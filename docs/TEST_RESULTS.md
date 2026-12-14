# Test results

Run on 2026-12-13 in the development container against the local Supabase stack (Postgres 17). The AI was replaced by the test-only fake Gemini server (`tests/e2e/fake-gemini.mjs`), so the real Gemini API was **not** called; see "Not verified" below.

| Check | Command | Result |
|---|---|---|
| Lint | `npm run lint` | clean |
| Types | `npm run typecheck` | clean |
| Unit tests | `npm test` | 76 / 76 passed |
| Database tests | `npm run test:db` | 23 / 23 passed |
| Production build | `npm run build` | succeeded (20 routes) |
| End-to-end | `npm run test:e2e` | 29 / 29 passed (25 desktop Chromium, 4 iPhone 13 viewport) |

## End-to-end coverage

```
✓   1 [desktop] › tests/e2e/auth.spec.ts:4:3 › authentication & authorization › unauthenticated visitors are redirected to login; APIs return 401 (341ms)
✓   2 [desktop] › tests/e2e/auth.spec.ts:15:3 › authentication & authorization › wrong password shows an error (515ms)
✓   3 [desktop] › tests/e2e/auth.spec.ts:25:3 › authentication & authorization › public sign-up is disabled (5ms)
✓   4 [desktop] › tests/e2e/auth.spec.ts:36:3 › authentication & authorization › login, redirect back to the requested page, and sign out (1.1s)
✓   5 [desktop] › tests/e2e/auth.spec.ts:52:3 › authentication & authorization › a user cannot open another user's book (2.2s)
✓   6 [desktop] › tests/e2e/exercises.spec.ts:6:3 › AI exercises, evaluation and adaptive tracking › translation exercise: generation, AI evaluation with feedback, XP only on the first attempt (1.2s)
✓   7 [desktop] › tests/e2e/exercises.spec.ts:49:3 › AI exercises, evaluation and adaptive tracking › fill-in-the-blank is evaluated locally; grammar correction accepts the fix (1.4s)
✓   8 [desktop] › tests/e2e/exercises.spec.ts:65:3 › AI exercises, evaluation and adaptive tracking › sentence construction and free writing get structured AI feedback (1.3s)
✓   9 [desktop] › tests/e2e/exercises.spec.ts:80:3 › AI exercises, evaluation and adaptive tracking › reading comprehension needs reading progress and only uses text already read (7.5s)
✓  10 [desktop] › tests/e2e/exercises.spec.ts:100:3 › AI exercises, evaluation and adaptive tracking › conversation with corrections (978ms)
✓  11 [desktop] › tests/e2e/library-reader.spec.ts:6:3 › library, reader & contextual translation › TXT upload extracts metadata; words are clickable and translated in context; cache avoids repeat AI calls (1.9s)
✓  12 [desktop] › tests/e2e/library-reader.spec.ts:58:3 › library, reader & contextual translation › multi-word selection is translated as a phrase (1.3s)
✓  13 [desktop] › tests/e2e/library-reader.spec.ts:70:3 › library, reader & contextual translation › the book is one long scroll and only a long-press mark moves the reading position
✓  14 [desktop] › tests/e2e/library-reader.spec.ts:95:3 › library, reader & contextual translation › PDF upload: text extraction, page navigation and original layout mode (2.3s)
✓  15 [desktop] › tests/e2e/library-reader.spec.ts:115:3 › library, reader & contextual translation › scanned PDFs are detected and the user is warned (no silent failure) (1.5s)
✓  16 [desktop] › tests/e2e/library-reader.spec.ts:127:3 › library, reader & contextual translation › unsupported files are rejected with a message (720ms)
✓  17 [desktop] › tests/e2e/library-reader.spec.ts:132:3 › library, reader & contextual translation › library search, metadata edit and delete (1.9s)
✓  18 [desktop] › tests/e2e/pwa.spec.ts:3:1 › PWA manifest, icons and service worker are served (250ms)
✓  19 [desktop] › tests/e2e/quota.spec.ts:8:3 › AI quota exhaustion › reading, saved meanings and reviews keep working when the free quota is exhausted (3.3s)
✓  20 [desktop] › tests/e2e/quota.spec.ts:49:3 › AI quota exhaustion › the app-level daily request limit blocks further AI calls (635ms)
✓  21 [desktop] › tests/e2e/vocabulary-srs.spec.ts:14:3 › vocabulary, spaced repetition, XP and goals › saved words appear in the vocabulary list; flashcard reviews are scheduled with FSRS and award XP once (3.3s)
✓  22 [desktop] › tests/e2e/vocabulary-srs.spec.ts:59:3 › vocabulary, spaced repetition, XP and goals › dashboard shows XP, daily challenge progress and due reviews (4.0s)
✓  23 [desktop] › tests/e2e/vocabulary-srs.spec.ts:79:3 › vocabulary, spaced repetition, XP and goals › editing and deleting a vocabulary entry (2.3s)
✓  24 [mobile] › tests/e2e/mobile.spec.ts:6:3 › mobile (iPhone viewport) › bottom navigation works and pages do not overflow horizontally (1.7s)
✓  25 [mobile] › tests/e2e/mobile.spec.ts:18:3 › mobile (iPhone viewport) › tapping a word opens the translation panel inside the viewport (1.4s)
✓  26 [mobile] › tests/e2e/mobile.spec.ts › mobile (iPhone viewport) › touch long-press marks the word; a normal tap still translates
✓  27 [mobile] › tests/e2e/mobile.spec.ts › mobile (iPhone viewport) › Hebrew interface switches to RTL
26 passed (55.3s)
```

## Not verified

- **Real Gemini responses.** No API key was available here, and the network policy blocks Google's API. Request formatting, retries, quota and rate-limit handling, and schema validation are unit-tested against recorded response shapes. The first real run should be checked with a key: `npm run ai:models`, then translate a word.
- **The hosted Supabase project and Vercel deployment.** The credentials were not provided and both hosts are blocked from this environment. See "Deployment" in the README.
- **EPUB upload end-to-end.** EPUB HTML-to-text conversion is unit-tested, but no EPUB file was uploaded in the browser tests.
- **iOS Safari.** Mobile tests emulate an iPhone viewport in Chromium. Safari-specific behaviour (install to Home Screen, Web Speech voices) was not tested.
