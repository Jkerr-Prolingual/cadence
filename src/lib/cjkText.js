// CJK text tokenization for space-less target languages (zh).
//
// Latin scripts delimit words with whitespace, so TextDisplay splits the body
// with a regex. Chinese has no such delimiter, so the *authored* syntax-gloss
// `words` arrays are the only word boundaries we have. This module aligns those
// authored words back onto the chapter body and produces the same paragraph /
// token shape the Latin path produces, so the renderer can consume either.
//
// Division of labor:
//   - the body supplies layout: paragraph breaks, punctuation, whitespace
//   - the glosses supply word boundaries + per-word metadata (pinyin/en/hsk)
//
// Alignment walks the body by code point. Characters that match the next
// expected word are consumed into a word token; everything else (punctuation,
// quotation marks, spaces, stray Latin) becomes a punct token. The tiling
// contract from the handoff guarantees this consumes every authored word
// exactly once; `ok`/`error` report any drift so ingestion can reject it.

/** Flatten glosses (in order) into a single stream of word units. */
function flattenWords(glosses) {
  const units = [];
  (glosses || []).forEach((gloss, glossIdx) => {
    (gloss?.words || []).forEach((wd) => {
      if (!wd || !wd.w) return;
      units.push({
        w: wd.w,
        chars: [...wd.w], // code points, so astral hanzi stay whole
        pinyin: wd.pinyin || null,
        en: wd.en || null,
        hsk: wd.hsk ?? null,
        glossIdx,
        gloss,
      });
    });
  });
  return units;
}

/**
 * Tokenize a CJK chapter body against its authored syntax glosses.
 * Returns the same shape the Latin tokenizer yields, plus zh metadata.
 *
 * @param {string} body - chapter body text (Chinese)
 * @param {Array}  glosses - the chapter's ordered syntax-gloss objects
 * @returns {{ paragraphs: Array, glossSpans: Array, wordCount: number, ok: boolean, error: string|null }}
 */
export function tokenizeCjk(body, glosses) {
  const units = flattenWords(glosses);

  let u = 0; // index into units
  let c = 0; // code-point index within units[u].chars
  let globalWordIdx = 0;
  let tIdx = 0;
  let error = null;

  const paragraphs = [];
  const paras = (body || '').split(/\n\n+/);

  for (const para of paras) {
    const tokens = [];
    let punctBuf = '';

    const flushPunct = () => {
      if (punctBuf) {
        tokens.push({ type: 'punct', raw: punctBuf, tIdx: tIdx++ });
        punctBuf = '';
      }
    };

    for (const ch of para) {
      const cur = units[u];
      const expected = cur ? cur.chars[c] : null;

      if (cur && ch === expected) {
        if (c === 0) flushPunct(); // a word is starting
        c += 1;
        if (c === cur.chars.length) {
          // word complete
          tokens.push({
            type: 'word',
            raw: cur.w,
            w: cur.w,
            lemma: cur.w,
            pinyin: cur.pinyin,
            en: cur.en,
            hsk: cur.hsk,
            glossIdx: cur.glossIdx,
            gloss: cur.gloss,
            wordIdx: globalWordIdx++,
            tIdx: tIdx++,
          });
          u += 1;
          c = 0;
        }
      } else {
        // Not part of the current word. If we were mid-word, the authored
        // segmentation disagrees with the body — a tiling violation.
        if (cur && c > 0 && !error) {
          error = `Word "${cur.w}" (gloss ${cur.glossIdx}) does not match the body around "${punctBuf}${ch}".`;
          c = 0; // resync: treat the partial match as punctuation and move on
        }
        punctBuf += ch;
      }
    }

    flushPunct();
    paragraphs.push(tokens);
  }

  if (!error && u !== units.length) {
    error = `${units.length - u} authored word(s) were not found in the body (first unconsumed: "${units[u]?.w}").`;
  }

  // Per-gloss word-index span, for translation-mode overlays.
  const glossSpans = [];
  for (const tokens of paragraphs) {
    for (const t of tokens) {
      if (t.type !== 'word') continue;
      const span = glossSpans[t.glossIdx];
      if (!span) {
        glossSpans[t.glossIdx] = {
          gloss: t.gloss,
          firstWordIdx: t.wordIdx,
          lastWordIdx: t.wordIdx,
        };
      } else {
        span.lastWordIdx = t.wordIdx;
      }
    }
  }

  return {
    paragraphs,
    glossSpans,
    wordCount: globalWordIdx,
    ok: error === null,
    error,
  };
}

const CJK_SENTENCE_END = /[。！？!?]/;

/**
 * Detect sentences in a CJK chapter, aligned to the same word stream the
 * renderer uses (wordIdx from tokenizeCjk). A sentence ends at a punctuation
 * token containing 。！？ (or ASCII ! ?) and at every paragraph boundary.
 * Returns the same shape as audioUtils.detectSentences:
 *   { sentenceIdx, firstWordIdx, lastWordIdx, startTime?, endTime? }
 *
 * @param {string} body
 * @param {Array}  glosses
 * @param {Array|null} timestamps - per-word audio timestamps, if any
 */
export function detectSentencesCjk(body, glosses, timestamps = null) {
  const { paragraphs } = tokenizeCjk(body, glosses);
  const sentences = [];
  let start = null;
  let last = -1;
  let idx = 0;
  let wordCount = 0;

  const close = () => {
    if (start != null && last >= start) {
      sentences.push({ sentenceIdx: idx++, firstWordIdx: start, lastWordIdx: last });
    }
    start = null;
    last = -1;
  };

  for (const tokens of paragraphs) {
    for (const t of tokens) {
      if (t.type === 'word') {
        if (start == null) start = t.wordIdx;
        last = t.wordIdx;
        wordCount += 1;
      } else if (CJK_SENTENCE_END.test(t.raw)) {
        close();
      }
    }
    close(); // paragraph boundary ends any open sentence
  }
  close();

  // Best-effort timing when per-word timestamps exist: order-aligned,
  // proportional mapping (zh audio timestamp alignment is a later slice).
  if (timestamps?.length && sentences.length) {
    const sorted = timestamps
      .filter((x) => x && typeof x.start === 'number')
      .sort((a, b) => a.start - b.start);
    if (sorted.length) {
      const ratio = sorted.length / Math.max(wordCount, 1);
      for (const s of sentences) {
        const si = Math.min(Math.round(s.firstWordIdx * ratio), sorted.length - 1);
        const ei = Math.min(Math.round(s.lastWordIdx * ratio), sorted.length - 1);
        s.startTime = sorted[si]?.start ?? 0;
        s.endTime = sorted[ei]?.end ?? sorted[ei]?.start ?? 0;
      }
    }
  }

  return sentences;
}
