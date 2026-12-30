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
  // Split while keeping separators (odd indices) so we can track the absolute
  // code-point offset of every character into the original body. Even indices
  // are the same paragraphs the plain /\n\n+/ split would yield. The offsets
  // let word tokens record their body span (charStart/charEnd), which
  // detectSentencesCjk maps to per-character audio timings.
  const parts = (body || '').split(/(\n\n+)/);
  let globalCharIdx = 0; // code-point offset into body at the start of `part`
  let wordCharStart = -1;

  for (let pi = 0; pi < parts.length; pi++) {
    const part = parts[pi];
    if (pi % 2 === 1) {
      // paragraph separator — advance the offset, emit no tokens
      globalCharIdx += [...part].length;
      continue;
    }

    const tokens = [];
    let punctBuf = '';
    let localIdx = 0; // code-point offset within `part`

    const flushPunct = () => {
      if (punctBuf) {
        tokens.push({ type: 'punct', raw: punctBuf, tIdx: tIdx++ });
        punctBuf = '';
      }
    };

    for (const ch of part) {
      const absIdx = globalCharIdx + localIdx;
      const cur = units[u];
      const expected = cur ? cur.chars[c] : null;

      if (cur && ch === expected) {
        if (c === 0) { flushPunct(); wordCharStart = absIdx; } // a word is starting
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
            charStart: wordCharStart,
            charEnd: absIdx + 1, // exclusive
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
      localIdx += 1;
    }

    flushPunct();
    paragraphs.push(tokens);
    globalCharIdx += localIdx;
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
  let startChar = -1;
  let lastChar = -1;
  let idx = 0;
  let wordCount = 0;

  const close = () => {
    if (start != null && last >= start) {
      sentences.push({
        sentenceIdx: idx++,
        firstWordIdx: start,
        lastWordIdx: last,
        firstCharIdx: startChar,
        lastCharIdx: lastChar,
      });
    }
    start = null;
    last = -1;
    startChar = -1;
    lastChar = -1;
  };

  for (const tokens of paragraphs) {
    for (const t of tokens) {
      if (t.type === 'word') {
        if (start == null) { start = t.wordIdx; startChar = t.charStart; }
        last = t.wordIdx;
        lastChar = t.charEnd - 1;
        wordCount += 1;
      } else if (CJK_SENTENCE_END.test(t.raw)) {
        close();
      }
    }
    close(); // paragraph boundary ends any open sentence
  }
  close();

  if (timestamps?.length && sentences.length) {
    const hasCharIdx = timestamps.some(
      (x) => x && typeof x.charIndex === 'number' && x.charIndex >= 0
    );

    if (hasCharIdx) {
      // Per-character timings (from ElevenLabs, keyed by body code-point index).
      // Resolve each sentence's authored word span to its char range and read
      // the start of its first character and the end of its last.
      const byChar = new Map();
      for (const ts of timestamps) {
        if (ts && typeof ts.charIndex === 'number' && ts.charIndex >= 0) {
          byChar.set(ts.charIndex, ts);
        }
      }
      // Nearest timed character within a tolerance window — covers the odd
      // untimed char (ElevenLabs normalization drift, punctuation).
      const near = (charIdx, maxSpan) => {
        for (let d = 0; d <= maxSpan; d++) {
          const fwd = byChar.get(charIdx + d);
          if (fwd) return fwd;
          const back = byChar.get(charIdx - d);
          if (back) return back;
        }
        return null;
      };
      for (const s of sentences) {
        const st = near(s.firstCharIdx, 40);
        const en = near(s.lastCharIdx, 40);
        if (st) s.startTime = st.start;
        if (en) s.endTime = en.end;
      }
    } else {
      // Fallback: order-aligned proportional mapping for timestamp arrays that
      // lack per-character indices (e.g. legacy whole-text word timestamps).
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
  }

  return sentences;
}
