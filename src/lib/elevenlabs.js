export function getVoiceOptions() {
  const ids = (import.meta.env.VITE_ELEVENLABS_VOICE_IDS || '').split(',').filter(Boolean);
  const names = (import.meta.env.VITE_ELEVENLABS_VOICE_NAMES || '').split(',').filter(Boolean);
  return ids.map((id, i) => ({ id: id.trim(), name: (names[i] || `Voice ${i + 1}`).trim() }));
}

let cachedKey = null;

async function getApiKey() {
  if (cachedKey) return cachedKey;
  const res = await fetch('/.netlify/functions/elevenlabs-key');
  if (!res.ok) throw new Error('Failed to fetch ElevenLabs API key');
  const { key } = await res.json();
  cachedKey = key;
  return key;
}

export async function generateAudio(text, voiceId, options = {}) {
  const {
    modelId = 'eleven_turbo_v2',
    stability = 0.5,
    similarityBoost = 0.75,
    speed = 0.92,
    language = null,
  } = options;

  const apiKey = await getApiKey();

  const response = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}/with-timestamps`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'xi-api-key': apiKey,
      },
      body: JSON.stringify({
        text,
        model_id: modelId,
        voice_settings: { stability, similarity_boost: similarityBoost, speed },
      }),
    }
  );

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`ElevenLabs API error: ${response.status} — ${errorText}`);
  }

  const data = await response.json();

  const audioBytes = atob(data.audio_base64);
  const audioBuffer = new Uint8Array(audioBytes.length);
  for (let i = 0; i < audioBytes.length; i++) {
    audioBuffer[i] = audioBytes.charCodeAt(i);
  }
  const audioBlob = new Blob([audioBuffer], { type: 'audio/mpeg' });
  const audioUrl = URL.createObjectURL(audioBlob);
  const audioTimestamps = (language === 'zh' || looksCjk(text))
    ? charTimestampsToCharTimestamps(text, data.alignment)
    : charTimestampsToWordTimestamps(text, data.alignment);

  return { audioUrl, audioBlob, audioTimestamps };
}

// Spaceless scripts (Chinese) have no whitespace word boundaries, so the
// whitespace-grouping path collapses the whole chapter into one "word".
// Heuristic: treat text as CJK when a majority of its non-space characters
// are CJK ideographs.
function looksCjk(text) {
  const chars = (text || '').replace(/\s/g, '');
  if (!chars) return false;
  let han = 0;
  for (const ch of chars) {
    const cp = ch.codePointAt(0);
    if (
      (cp >= 0x4e00 && cp <= 0x9fff) ||   // CJK Unified Ideographs
      (cp >= 0x3400 && cp <= 0x4dbf) ||   // Extension A
      (cp >= 0x3000 && cp <= 0x303f) ||   // CJK punctuation
      (cp >= 0xff00 && cp <= 0xffef)      // fullwidth forms (，。！？)
    ) han++;
  }
  return han / [...chars].length > 0.3;
}

// For CJK: keep ElevenLabs' native per-character timings keyed by the source
// text's code-point index. Each Chinese character is its own timed unit, so
// no whitespace grouping is possible or wanted. detectSentencesCjk resolves
// sentence boundaries (authored word spans) to these char indices for timing.
// Shape mirrors the word path's entries: { char, charIndex, start, end }.
function charTimestampsToCharTimestamps(text, alignment) {
  const {
    characters,
    character_start_times_seconds: starts,
    character_end_times_seconds: ends,
  } = alignment;

  const cps = [...text]; // code points, so astral hanzi stay whole
  const result = [];
  let ai = 0; // pointer into alignment.characters

  for (let ci = 0; ci < cps.length; ci++) {
    const ch = cps[ci];
    if (/\s/.test(ch)) continue; // source whitespace carries no timing

    // ElevenLabs echoes the (normalized) input, so alignment chars should
    // track the source 1:1. Tolerate minor drift by scanning a small window.
    let matchAi = -1;
    for (let j = ai; j < Math.min(ai + 4, characters.length); j++) {
      if (characters[j] === ch) { matchAi = j; break; }
    }
    if (matchAi === -1) continue; // no timing for this char; lookup tolerates gaps
    ai = matchAi + 1;

    result.push({
      char: ch,
      charIndex: ci,
      start: starts[matchAi] ?? 0,
      end: ends[matchAi] ?? (starts[matchAi] ?? 0) + 0.1,
    });
  }
  return result;
}

function normalize(s) {
  return s.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function extractTextWords(text) {
  const regex = /\S+/g;
  const words = [];
  let m;
  while ((m = regex.exec(text)) !== null) {
    words.push({ word: m[0], charIndex: m.index });
  }
  return words;
}

function matchWordsToText(sourceWords, textWords, getTimestamp) {
  const result = [];
  let textIdx = 0;
  let i = 0;
  while (i < sourceWords.length) {
    const w = sourceWords[i];
    const normW = normalize(w.word);
    if (!normW) { i++; continue; }

    let matched = null;
    for (let j = textIdx; j < textWords.length && j < textIdx + 3; j++) {
      if (normalize(textWords[j].word) === normW) {
        matched = textWords[j];
        textIdx = j + 1;
        break;
      }
    }

    if (!matched) {
      const scanLimit = Math.min(textIdx + 20, textWords.length);
      for (let j = textIdx; j < scanLimit; j++) {
        if (normalize(textWords[j].word) === normW) {
          matched = textWords[j];
          textIdx = j + 1;
          break;
        }
      }
    }

    // Check if consecutive source words combine to match the current text word
    // (handles Whisper splitting hyphenated words like "Forty-four" → "forty" + "four")
    if (!matched && textIdx < textWords.length) {
      const normText = normalize(textWords[textIdx].word);
      let combined = normW;
      let ahead = 1;
      while (ahead <= 3 && combined.length < normText.length && i + ahead < sourceWords.length) {
        combined += normalize(sourceWords[i + ahead].word);
        if (combined === normText) {
          matched = textWords[textIdx];
          textIdx++;
          // Emit entries for all combined source words, all pointing to the same text word
          for (let k = 0; k <= ahead; k++) {
            result.push({
              word: matched.word,
              charIndex: matched.charIndex,
              ...getTimestamp(sourceWords[i + k]),
            });
          }
          i += ahead + 1;
          break;
        }
        ahead++;
      }
      if (matched) continue;
    }

    result.push({
      word: matched?.word ?? w.word,
      charIndex: matched?.charIndex ?? -1,
      ...getTimestamp(w),
    });
    i++;
  }
  return result;
}

export function whisperTimestampsToWordTimestamps(text, whisperWords) {
  const textWords = extractTextWords(text);
  return matchWordsToText(whisperWords, textWords, w => ({ start: w.start, end: w.end }));
}

function charTimestampsToWordTimestamps(text, alignment) {
  const { characters, character_start_times_seconds, character_end_times_seconds } = alignment;

  const words = [];
  let currentWord = '';
  let wordStartIdx = -1;

  for (let i = 0; i < characters.length; i++) {
    const ch = characters[i];
    if (ch.trim() === '') {
      if (currentWord) {
        words.push({ word: currentWord, startIdx: wordStartIdx, endIdx: i - 1 });
        currentWord = '';
        wordStartIdx = -1;
      }
    } else {
      if (!currentWord) wordStartIdx = i;
      currentWord += ch;
    }
  }
  if (currentWord) {
    words.push({ word: currentWord, startIdx: wordStartIdx, endIdx: characters.length - 1 });
  }

  const textWords = extractTextWords(text);
  return matchWordsToText(words, textWords, w => ({
    start: character_start_times_seconds[w.startIdx] ?? 0,
    end: character_end_times_seconds[w.endIdx] ?? (character_start_times_seconds[w.startIdx] ?? 0) + 0.1,
  }));
}
