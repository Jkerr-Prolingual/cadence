# Multilingual Graded Readers (L2 ≠ English)

**Status: experimental.** English is the production target language. Spanish
and Mandarin graded readers are in development. This doc is the running record
of that work — CLAUDE.md documents the stable (English) app; new decisions
about non-English readers land here until they stabilize.

## Terminology

- **L1** — the learner's native language (what translations/UI appear in).
  Relato supports es, zh, ja, ko (and en when the target is not English).
- **L2** — the **target language the reader is written in** (what the student
  is learning to read). Production: `en`. Experimental: `es`, `zh`.

L1 and L2 are independent axes. A Spanish or Mandarin reader is read by a
learner whose L1 is (for now) English.

## Current state (Dec 2026)

### English (L2 = `en`) — production
The whole app. Fully supported.

### Spanish (L2 = `es`) — usable
The vocabulary engine and library plumbing are built:

- **Vocab engine:** `src/data/cefrLookupEs.js` (ELELex CEFR, CC BY-NC-SA 4.0)
  and `src/data/lemmaMapEs.js` (FreeLing morphology, AGPL 3.0). `lookupCefr(word,
  l2)` branches on L2; `TextDisplay` is threaded with `l2`.
- **Target-language axis:** `profiles.l2` (migration 022) + signup/settings
  picker; `L2_LOCALES` in `src/lib/locales.js` (currently `en`, `es`).
- **Library separation:** `books.language` (022) and `curated_texts.language`
  (023). `LibraryPage` queries `.eq('language', l2)` for both books and texts,
  and reloads when the learner switches L2 — only readers matching the selected
  target language appear. AdminPanel's book form has a **Language** selector
  saved to `books.language`; chapters derive `language` from their parent book
  on save.
- **Translations:** `getL1Dict('en', 'es')` returns an empty dict by design —
  Spanish readers rely on the per-book vocabulary manifest + API fallback
  (`fetchTranslation`), not a bundled es→en dictionary. This matches the
  "don't machine-generate static dictionaries" principle.

**Known gaps / TODO for Spanish:**
- `en` is not offered as an L1 picker at signup unless L2 is English — decide
  whether non-English-target learners can also be non-English-L1, or whether
  L1 pins to `en` for them.
- Existing `curated_texts` backfill to `language = 'en'`; a chapter whose book
  later changes language must be re-saved to update its own `language`.
- Run migration 023 against Supabase.

### Mandarin (L2 = `zh`) — not yet rendering
Not selectable at signup (`zh` is absent from `L2_LOCALES`). The blocker is the
reader's render path, not NLP — see below.

## Mandarin design decision: no runtime word segmenter

Chinese has no spaces between words, so a general reader would need a segmenter
(jieba/ICU). **We don't need one, because our texts are curated.** The
word/phrase boundaries are *authored*, delivered as data alongside the text:

- **Syntax glosses** already tile the entire chapter contiguously (`text` +
  `constituents`). For a Mandarin book these spans *are* the segmentation at the
  phrase level.
- **Word-level** clickability and per-word CEFR need spans down to the word.
  The existing **particle span-annotation** mechanism already marks a character
  range as one clickable unit; for Mandarin it would partition the whole
  sentence rather than flag only select multi-word chunks.

So the segmenter problem is an *on-the-fly* problem. Authored content sidesteps
it. The real work:

1. **Render path** — branch `TextDisplay` so a non-Latin L2 builds tokens from
   authored span data instead of the Latin-only regex (`[a-zA-ZÀ-ÿ'-]`, which
   drops CJK entirely).
2. **Authoring + CEFR** — the graded-reader pipeline emits word-level spans;
   needs an HSK-based CEFR list (EFLLex is English-only) and zh TTS audio.

Enabling Mandarin at signup is then a one-line addition of `zh` to
`L2_LOCALES`, once the render path is ready.

## Open questions for future sessions

- Span-annotation schema the graded-reader project emits for CJK (word-level
  partition of each sentence).
- HSK → CEFR-style level mapping (or whether to keep HSK bands directly).
- L1 options for non-English-target learners.
