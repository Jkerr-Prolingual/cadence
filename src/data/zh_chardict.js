// Per-character Chinese study data: hanzi → { pinyin, gloss }.
// Characters are universal across all books, so this is a static bundled table
// (like ipaPhonemes.js), NOT authored per book. The reading view splits a
// Chinese word into its characters and looks each up here for the popup's
// character-study tier.
//
// SEED: this file currently holds a hand-entered seed covering the smoke-test
// book so the character tier works end to end. Replace it with the full set by
// running `node scripts/build-zh-chardict.mjs <Unihan_Readings.txt>` (Unihan's
// kMandarin → pinyin, kDefinition → gloss). The build script emits this exact
// shape.

export const zhCharDict = {
  '我': { pinyin: 'wǒ', gloss: 'I; me' },
  '在': { pinyin: 'zài', gloss: 'at; in; to exist' },
  '大': { pinyin: 'dà', gloss: 'big; large' },
  '学': { pinyin: 'xué', gloss: 'to study; to learn' },
  '食': { pinyin: 'shí', gloss: 'food; to eat' },
  '堂': { pinyin: 'táng', gloss: 'hall; main room' },
  '工': { pinyin: 'gōng', gloss: 'work; labor' },
  '作': { pinyin: 'zuò', gloss: 'to do; to make' },
  '每': { pinyin: 'měi', gloss: 'every; each' },
  '天': { pinyin: 'tiān', gloss: 'day; sky; heaven' },
  '都': { pinyin: 'dōu', gloss: 'all; both (also dū: capital)' },
  '很': { pinyin: 'hěn', gloss: 'very' },
  '忙': { pinyin: 'máng', gloss: 'busy' },
  '今': { pinyin: 'jīn', gloss: 'now; today; present' },
  '来': { pinyin: 'lái', gloss: 'to come' },
  '了': { pinyin: 'le', gloss: '(completed-action particle); (liǎo: to finish)' },
  '一': { pinyin: 'yī', gloss: 'one' },
  '个': { pinyin: 'gè', gloss: '(general measure word); individual' },
  '新': { pinyin: 'xīn', gloss: 'new' },
  '生': { pinyin: 'shēng', gloss: 'to be born; life; raw' },
  '她': { pinyin: 'tā', gloss: 'she; her' },
  '问': { pinyin: 'wèn', gloss: 'to ask' },
  '哪': { pinyin: 'nǎ', gloss: 'which; where' },
  '里': { pinyin: 'lǐ', gloss: 'inside; in; (unit of distance); village' },
};

/** Look up a single character's study data, or null. */
export function lookupChar(ch) {
  return zhCharDict[ch] || null;
}

/** Split a word into its characters with study data attached. */
export function wordChars(word) {
  return [...(word || '')].map((ch) => ({ ch, ...(zhCharDict[ch] || {}) }));
}
