# Handoff: Mandarin (zh) vocabulary manifest + syntax glosses for Relato

**To:** the graded-reader pipeline session.
**Goal:** produce `vocabulary_manifest.json` and `syntax_glosses.json` for a
**Mandarin** graded reader in the shape Relato can ingest and render. This
differs from the English/Spanish shape in specific, load-bearing ways. Read all
of it before authoring — several rules are the opposite of the English guidance.

---

## The core difference: Chinese has no spaces, so the data *is* the segmentation

Relato does **not** run a word segmenter (no jieba/ICU). For English/Spanish the
app splits text on whitespace; for Chinese there is nothing to split on. So the
authored glosses — specifically their per-gloss word breakdown — **are** the
word boundaries Relato uses to render clickable words. If a span isn't in the
data, the learner can't tap it. Completeness of the tiling is therefore a hard
requirement, not a nicety.

## Orientation flip: the anchor language is Chinese; translations are English

Every example in Relato's CLAUDE.md assumes the text is English. For a Mandarin
reader that inverts:

| Field | English reader | **Mandarin reader** |
|---|---|---|
| gloss `text` | English | **Chinese** |
| gloss/word breakdown keys | English | **Chinese** |
| `translations` keyed by | L1 (`es`, `zh`…) | **`en`** (the learner's L1 is English) |
| manifest entry keys | English lemma | **Chinese word/phrase** |

Keep `translations` a locale-keyed object (`{ "en": "…" }`) so other L1s (e.g.
`es`) can be added later, but `en` is the only required locale.

## Leveling: HSK 3.0, not CEFR

Do **not** emit CEFR levels. Use **HSK 3.0** (the 2021 standard: levels 1–9 in
three bands — 1–3 beginner, 4–6 intermediate, 7–9 advanced). Book-level field is
`target_hsk`; per-word field is `hsk` (integer 1–9). Pull the level from the
official HSK 3.0 word lists programmatically — do not hand-guess. (HSK values in
the examples below are illustrative.)

## Do NOT author character-level meanings

Relato supplies per-**character** pinyin + base meanings itself, from a bundled
Unihan/CC-CEDICT table, for every book (characters are universal). The pipeline
authors down to the **word**; Relato splits words into characters at render
time. So: no per-character glossing in these files.

---

## Syntax glosses — schema

Same top-level shape as English (`book`, `target_*`, `generated`, `chapters`),
plus `language: "zh"`. The gloss object changes in two ways:

1. `text` and the word breakdown are Chinese; `translations` is `{ "en": … }`.
2. The word breakdown is an **ordered array called `words`**, not a
   `constituents` object. It must be an array because (a) order is the
   segmentation and (b) the same word can occur twice in one phrase, which an
   object keyed by word would collapse. Each element is
   `{ "w", "pinyin", "en", "hsk" }`.

```json
{
  "book": "cafeteria_days_zh",
  "target_hsk": 3,
  "generated": "2026-12-30",
  "language": "zh",
  "chapters": {
    "ch01": [
      {
        "text": "我在大学食堂工作。",
        "translations": { "en": "I work at the university cafeteria." },
        "type": "simple clause",
        "complexity": "simple",
        "words": [
          { "w": "我",   "pinyin": "wǒ",      "en": "I",            "hsk": 1 },
          { "w": "在",   "pinyin": "zài",     "en": "at / in",      "hsk": 1 },
          { "w": "大学", "pinyin": "dàxué",   "en": "university",   "hsk": 2 },
          { "w": "食堂", "pinyin": "shítáng", "en": "cafeteria",    "hsk": 3 },
          { "w": "工作", "pinyin": "gōngzuò", "en": "to work",      "hsk": 1 }
        ]
      },
      {
        "text": "每天我都很忙。",
        "translations": { "en": "Every day I am very busy." },
        "type": "topic-comment",
        "complexity": "simple",
        "words": [
          { "w": "每天", "pinyin": "měitiān", "en": "every day",          "hsk": 2 },
          { "w": "我",   "pinyin": "wǒ",      "en": "I",                  "hsk": 1 },
          { "w": "都",   "pinyin": "dōu",     "en": "[emphasis adverb]",  "hsk": 1 },
          { "w": "很",   "pinyin": "hěn",     "en": "very",               "hsk": 1 },
          { "w": "忙",   "pinyin": "máng",    "en": "busy",               "hsk": 2 }
        ],
        "note": "都 here reinforces 每天; it is an adverb, not 'all'."
      }
    ]
  }
}
```

### Gloss field reference (zh deltas only)

| Field | Required | Notes |
|---|---|---|
| `text` | yes | Exact Chinese substring of the chapter body, punctuation included. |
| `translations.en` | yes | Full English translation of the phrase. |
| `type` | yes | Grammatical type. Reuse English labels where they fit (`simple clause`, `relative clause`, `prepositional phrase`, `fragment`…) and add Chinese-specific types as needed: `ba-construction` (把), `bei-passive` (被), `shi…de`, `topic-comment`, `resultative complement`, `directional complement`, `serial verb`. Labels stay English (teacher/UI facing). |
| `complexity` | yes | `"simple"` or `"complex"`. |
| `words` | yes | Ordered array tiling `text` at word granularity. See contracts. |
| `words[].w` | yes | The Chinese word as it appears in `text`. |
| `words[].pinyin` | yes | Tone-marked pinyin for **this word in this context** (resolve polyphones, e.g. 行 xíng vs háng — Relato can't derive this). |
| `words[].en` | yes | In-context English gloss for the word. Grammatical particles get a short functional gloss in brackets, e.g. 了 → `"[completed action]"`. |
| `words[].hsk` | yes | HSK 3.0 level 1–9 from official lists. Use `null` for words above HSK 9 / proper nouns. |
| `note` | no | English pedagogical note. |

### Contracts (checked at ingestion)

1. **Chapter tiling (character-level):** concatenating every gloss `text` in
   order, across the chapter, reproduces the chapter body exactly — same scope
   rules as English (skip `# Chapter N` headers and `---` rules; strip `*`
   markers; keep punctuation and quotation marks). No gaps, no overlaps.
2. **Word tiling within a gloss:** concatenating `words[].w` in order, allowing
   only the punctuation/whitespace that appears in `text` between them,
   reproduces `text`. Every Chinese word belongs to exactly one `words` entry —
   including grammatical particles. Punctuation is **not** a `words` entry
   (Relato renders it as non-interactive).
3. **Order is meaning.** The array order is the reading order and the
   segmentation; do not sort.

---

## Vocabulary manifest — schema

Same role as English: the book's curated **vocabulary spine** plus multi-word
chunks and pedagogical notes. It is **not** a full word list — the glosses'
`words` arrays already carry every word in context. Keep the manifest to the
book's teaching targets, idioms/chunks, and anything needing a note (typically
20–50 entries). Keyed by Chinese word or chunk.

```json
{
  "book": "cafeteria_days_zh",
  "target_hsk": 3,
  "generated": "2026-12-30",
  "language": "zh",
  "entries": {
    "食堂": {
      "type": "word",
      "pos": "n",
      "pinyin": "shítáng",
      "hsk": 3,
      "translations": { "en": "cafeteria; canteen" },
      "note": "校园食堂 = campus cafeteria; a key setting word in this book."
    },
    "马马虎虎": {
      "type": "particle",
      "compositionality": "non-compositional",
      "pinyin": "mǎmǎhūhū",
      "hsk": 4,
      "translations": { "en": "so-so; careless" },
      "note": "Chengyu (idiom) — meaning is not the sum of 马 (horse) + 虎 (tiger)."
    },
    "一边": {
      "type": "particle",
      "compositionality": "compositional",
      "pinyin": "yìbiān",
      "hsk": 3,
      "translations": { "en": "(doing one thing) while (doing another)" },
      "note": "Often paired: 一边…一边… — may appear discontinuously in the text."
    }
  }
}
```

### Manifest field reference (zh deltas only)

| Field | Required | Notes |
|---|---|---|
| entry key | yes | Chinese word or chunk, exactly as written in the text. |
| `type` | yes | `"word"` or `"particle"` (particle = multi-character chunk/idiom treated as one unit). |
| `pos` | yes (words) | n, v, adj, adv, etc. |
| `pinyin` | yes | Tone-marked, context sense. |
| `hsk` | yes | HSK 3.0 level, or `null` if off-list. |
| `translations.en` | yes | English. Multiple senses separated by ` / `. |
| `compositionality` | yes (particles) | `"compositional"` or `"non-compositional"` — drives whether the popup offers a word breakdown. |
| `words` | optional (compositional particles only) | If a compositional chunk should decompose, use the same ordered `words` array form as glosses. Omit for non-compositional idioms. |
| `note` | no | English, L1 = English audience (measure words, polyphone warnings, idiom origin, cultural context). Not Spanish false-friend notes. |

---

## What NOT to do (summary)

- Don't emit CEFR — use HSK 3.0.
- Don't gloss individual characters — Relato supplies character data.
- Don't use a `constituents` **object** for the word breakdown — use the ordered
  **`words` array** (handles order + repeated words).
- Don't assume whitespace word boundaries — the `words` arrays are the only
  segmentation Relato has.
- Don't leave text untiled — every character of body text must fall inside some
  gloss, and every word inside some `words` entry.

## Ingestion into Relato (for reference)

Both files are pasted into AdminPanel's book form and stored as JSONB on the
`books` row (`vocabulary_manifest`, `syntax_glosses`), with the book's
`language` set to `zh` — identical to the English/Spanish flow. Audio (Chinese
TTS) is generated separately in Relato, not by the pipeline.
