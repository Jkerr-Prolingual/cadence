import { useEffect, useRef, useState } from 'react';
import { cefrColor, lookupCefr } from '../../lib/wordUtils';
import { lemmaMap } from '../../data/lemmaMap';
import { egpLookup } from '../../data/egpLookup';
import { egpL1Overlays } from '../../data/egpL1Overlays';
import { getL1Dict, getManifestTranslation, getManifestConstituents, getGlossTranslation, getGlossConstituents, fetchTranslation } from '../../lib/translations';
import { getL1Label, getUILabel } from '../../lib/locales';
import { lookupPhoneme } from '../../data/ipaPhonemes';
import { displayScore } from '../../lib/pronunciation';
import { getPhonemeVideo } from '../../data/phonemeVideos';
import { getMWAudioUrl, playMWAudio } from '../../lib/mwDictionary';
import { wordChars } from '../../data/zh_chardict';

const SPEECH_LANGS = { en: 'en-US', es: 'es-ES', zh: 'zh-CN', ja: 'ja-JP', ko: 'ko-KR' };

function speakWord(text, lang = 'en') {
  if ('speechSynthesis' in window) {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = SPEECH_LANGS[lang] || 'en-US';
    utterance.rate = 0.85;
    window.speechSynthesis.speak(utterance);
  }
}

function SpeakButton({ text, lang }) {
  return (
    <button
      onClick={(e) => { e.stopPropagation(); speakWord(text, lang); }}
      className="p-1 text-gray-400 hover:text-blue-500 active:text-blue-700 shrink-0"
      aria-label="Listen to pronunciation"
    >
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-4 h-4">
        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
        <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
      </svg>
    </button>
  );
}

export default function WordPopup({ word, cefr, lemma, via, onClose, onResumeAudio, onAddFlashcard, particle, manifest, structure, syntaxGloss, l1 = 'es', l2 = 'en', pinyin = null, inContextEn = null, hsk = null, assessmentInfo = null, toolSet = null, onNavigatePrev = null, onNavigateNext = null, translationMode = false, navView = null, sentence = null, hasSentenceAudio = false, sentencePlayMode = null, isPlaying = false, onListenSentence = null, onLoopSentence = null, onStopSentence = null }) {
  const popupRef = useRef(null);
  // Below the panel breakpoint (1024px) the popup is a bottom sheet; at/above it docks as a right panel.
  const [isNarrow, setIsNarrow] = useState(() => typeof window !== 'undefined' && window.innerWidth < 1024);
  const defaultView = () => {
    // After a tab-aware navigation, reopen on the tab the user was on.
    if (navView === 'sentence') return 'sentence';
    if (navView === 'gloss' && syntaxGloss) return 'gloss';
    if (navView === 'word') return 'word';
    if (structure && !particle && !syntaxGloss) return 'structure';
    // en/es land on the combined phrase box; zh lands on the Word tab (the tapped word),
    // with the Phrase/Sentence tabs a tap away.
    if (l2 !== 'zh' && translationMode && syntaxGloss) return 'gloss';
    if (particle) return 'particle';
    return 'word';
  };
  const [view, setView] = useState(defaultView);
  const [structureDrillDown, setStructureDrillDown] = useState(false);
  const [activePhoneme, setActivePhoneme] = useState(null);
  const [mwAudioUrl, setMwAudioUrl] = useState(null);
  const [showVideo, setShowVideo] = useState(null);
  const [panelWidth, setPanelWidth] = useState(() => {
    if (typeof window === 'undefined') return 448;
    const saved = parseInt(window.localStorage.getItem('relato.panelWidth') || '', 10);
    return Number.isFinite(saved) ? Math.min(Math.max(saved, 320), 820) : 448;
  });
  const panelWidthRef = useRef(panelWidth);

  useEffect(() => {
    setView(defaultView());
    setStructureDrillDown(false);
    setActivePhoneme(null);
    setShowVideo(null);
  }, [word, particle, structure, syntaxGloss, navView]);

  useEffect(() => {
    setMwAudioUrl(null);
    if (!word) return;
    const lookupWord = (lemma || word).toLowerCase();
    getMWAudioUrl(lookupWord).then(url => { if (url) setMwAudioUrl(url); });
  }, [word, lemma]);

  useEffect(() => {
    function handleClickOutside(e) {
      if (popupRef.current && !popupRef.current.contains(e.target)) {
        // A click on another word will replace the popup — don't close/reopen (avoids panel flicker).
        if (e.target.closest?.('[data-widx]')) return;
        onClose();
      }
    }
    function handleEscape(e) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('touchstart', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [onClose]);

  useEffect(() => {
    function onResize() { setIsNarrow(window.innerWidth < 1024); }
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  function handleContentClick(e) {
    if (e.target.closest('button, a, [data-no-close]')) return;
    if (window.getSelection()?.toString()) return;
    onClose();
  }

  // Desktop only: drag the panel's left edge to resize it (and reflow the text).
  // Width is clamped to keep a readable text column and persisted across sessions.
  function startResize(e) {
    e.preventDefault();
    e.stopPropagation();
    const onMove = (ev) => {
      const maxW = Math.max(360, Math.min(820, window.innerWidth - 360));
      const w = Math.min(Math.max(window.innerWidth - ev.clientX, 320), maxW);
      panelWidthRef.current = w;
      setPanelWidth(w);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
      try { window.localStorage.setItem('relato.panelWidth', String(panelWidthRef.current)); } catch { /* ignore */ }
    };
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'col-resize';
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  const isZh = l2 === 'zh';
  const l1Dict = getL1Dict(l1, l2);
  const l1Label = l1 === 'en' ? getL1Label('es') : getL1Label(l1);
  const lookupKey = lemma || word.toLowerCase();
  const morphLemma = lemmaMap[word.toLowerCase()];
  const manifestEntry = manifest?.entries?.[lookupKey] || manifest?.entries?.[word.toLowerCase()] || (morphLemma && manifest?.entries?.[morphLemma]);
  const staticTranslation = getManifestTranslation(manifestEntry, l1) || l1Dict[lookupKey] || l1Dict[word.toLowerCase()] || (morphLemma && l1Dict[morphLemma]);
  const [apiTranslation, setApiTranslation] = useState(null);
  const [apiLoading, setApiLoading] = useState(false);

  useEffect(() => {
    if (staticTranslation || apiTranslation) return;
    let cancelled = false;
    setApiLoading(true);
    fetchTranslation(lookupKey, l2, l1).then((result) => {
      if (!cancelled) {
        setApiTranslation(result);
        setApiLoading(false);
      }
    });
    return () => { cancelled = true; };
  }, [lookupKey, l2, l1, staticTranslation, apiTranslation]);

  const wordTranslation = staticTranslation || apiTranslation;
  const wordLevel = cefr || 'unclassified';
  const wordColor = cefrColor(wordLevel);

  const particleLevel = particle?.cefr || 'unclassified';
  const particleColor = cefrColor(particleLevel);
  const particleTranslation = particle?.translations?.[l1] || particle?.spanish || null;
  const particleConstituents = particle?.constituents_l1?.[l1] || particle?.constituents_es || null;

  function constituentTranslation(token) {
    const key = token.lemma || token.raw.toLowerCase();
    const mLemma = lemmaMap[token.raw.toLowerCase()];
    if (particleConstituents?.[key]) return particleConstituents[key];
    if (particleConstituents?.[token.raw.toLowerCase()]) return particleConstituents[token.raw.toLowerCase()];
    const mEntry = manifest?.entries?.[key] || manifest?.entries?.[token.raw.toLowerCase()] || (mLemma && manifest?.entries?.[mLemma]);
    const mTranslation = getManifestTranslation(mEntry, l1);
    if (mTranslation) return mTranslation;
    return l1Dict[key] || l1Dict[token.raw.toLowerCase()] || (mLemma && l1Dict[mLemma]) || null;
  }

  function renderParticleView() {
    return (
      <>
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-1">
            <span className="text-lg font-semibold text-gray-900">{particle.phrase}</span>
            <SpeakButton text={particle.phrase} lang={l2} />
          </div>
          <span
            className="text-xs font-bold px-2 py-0.5 rounded"
            style={{ backgroundColor: particleColor + '20', color: particleColor }}
          >
            {particleLevel === 'unclassified' ? '—' : particleLevel}
          </span>
        </div>

        {particle.compositionality && (
          <div className="text-xs text-gray-400 mb-2">
            {particle.compositionality === 'non-compositional'
              ? getUILabel('meaningAsUnit', l1)
              : getUILabel('compositionalPhrase', l1)}
          </div>
        )}

        {particleTranslation ? (
          <div className="mb-2">
            <span className="text-xs font-medium text-gray-500 uppercase tracking-wide">{l1Label}</span>
            <p className="text-base text-gray-800 mt-0.5">{particleTranslation}</p>
          </div>
        ) : (
          <p className="text-base text-gray-400 italic mb-2">{getUILabel('noTranslation', l1)}</p>
        )}

        {particle.note && l1 === 'es' && (
          <p className="text-xs text-gray-500 italic mb-2">{particle.note}</p>
        )}

        <button
          onClick={() => setView('word')}
          className="text-xs text-blue-500 hover:text-blue-700 mb-1"
        >
          {getUILabel('seeIndividualWords', l1)} &darr;
        </button>
      </>
    );
  }

  function renderZhWordView() {
    const chars = wordChars(word);
    return (
      <>
        <div className="flex items-center justify-between mb-1">
          <div className="flex items-center gap-1.5">
            <span className="text-2xl font-semibold text-gray-900 leading-none">{word}</span>
            <SpeakButton text={word} lang="zh" />
          </div>
          {hsk != null && (
            <span className="text-xs font-bold px-2 py-0.5 rounded bg-gray-100 text-gray-600 shrink-0">
              HSK {hsk}
            </span>
          )}
        </div>

        {pinyin && <p className="text-sm text-gray-500 mb-2">{pinyin}</p>}

        {inContextEn ? (
          <p className="text-base text-gray-800 mb-3">{inContextEn}</p>
        ) : (
          <p className="text-base text-gray-400 italic mb-3">{getUILabel('noTranslation', l1)}</p>
        )}

        {chars.length > 1 && (
          <div>
            <span className="text-xs font-medium text-gray-500 uppercase tracking-wide">Characters</span>
            <div className="mt-1.5 space-y-1.5">
              {chars.map((c, i) => (
                <div key={i} className="flex items-baseline gap-2">
                  <span className="text-lg font-semibold text-gray-900 leading-none">{c.ch}</span>
                  {c.pinyin && <span className="text-sm text-gray-500 shrink-0">{c.pinyin}</span>}
                  <span className="text-sm text-gray-700">{c.gloss || '—'}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </>
    );
  }

  function renderWordView() {
    if (isZh) return renderZhWordView();
    const showBackLink = !!particle;

    if (showBackLink && particle.constituents && particle.constituents.length > 1) {
      return (
        <>
          <button
            onClick={() => setView('particle')}
            className="text-xs text-blue-500 hover:text-blue-700 mb-2 flex items-center gap-1"
          >
            &uarr; {particle.phrase}
          </button>

          <div className="space-y-2">
            {particle.constituents.map((c, i) => {
              const cLookup = lookupCefr(c.raw);
              const cLevel = cLookup.cefr || 'unclassified';
              const cColor = cefrColor(cLevel);
              const cSpanish = constituentTranslation(c);

              return (
                <div key={i} className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-base font-semibold text-gray-900">{c.raw}</span>
                      <span
                        className="text-xs font-bold px-1.5 py-0.5 rounded shrink-0"
                        style={{ backgroundColor: cColor + '20', color: cColor }}
                      >
                        {cLevel === 'unclassified' ? '—' : cLevel}
                      </span>
                    </div>
                    {cLookup.lemma && cLookup.lemma !== c.raw.toLowerCase() && (
                      <span className="text-xs text-gray-400">→ {cLookup.lemma}</span>
                    )}
                    {cSpanish ? (
                      <p className="text-base text-gray-700 mt-0.5">{cSpanish}</p>
                    ) : (
                      <p className="text-sm text-gray-400 italic mt-0.5">{getUILabel('noTranslation', l1)}</p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      );
    }

    return (
      <>
        {showBackLink && (
          <button
            onClick={() => setView('particle')}
            className="text-xs text-blue-500 hover:text-blue-700 mb-2 flex items-center gap-1"
          >
            &uarr; {particle.phrase}
          </button>
        )}

        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-1">
            <span className="text-lg font-semibold text-gray-900">{word}</span>
            <SpeakButton text={word} lang={l2} />
          </div>
          <span
            className="text-xs font-bold px-2 py-0.5 rounded"
            style={{ backgroundColor: wordColor + '20', color: wordColor }}
          >
            {wordLevel === 'unclassified' ? '—' : wordLevel}
          </span>
        </div>

        {lemma && lemma !== word.toLowerCase() && (
          <div className="text-xs text-gray-400 mb-2">
            → {lemma}
          </div>
        )}

        {wordTranslation ? (
          <div className="mb-2">
            <span className="text-xs font-medium text-gray-500 uppercase tracking-wide">{l1Label}</span>
            <p className="text-base text-gray-800 mt-0.5">{wordTranslation}</p>
          </div>
        ) : apiLoading ? (
          <p className="text-base text-gray-400 italic">…</p>
        ) : (
          <p className="text-base text-gray-400 italic">{getUILabel('noTranslation', l1)}</p>
        )}

        {manifestEntry?.note && l1 === 'es' && (
          <p className="text-xs text-gray-500 italic mb-2">{manifestEntry.note}</p>
        )}
      </>
    );
  }

  function renderStructureView() {
    const egp = structure?.egp || egpLookup[structure?.egp_id];
    if (!egp) return null;
    const overlay = egpL1Overlays[String(structure.egp_id)];
    const sLevel = structure.override_cefr || egp.level;
    const sColor = cefrColor(sLevel);

    if (structureDrillDown && overlay) {
      return (
        <>
          <button
            onClick={() => setStructureDrillDown(false)}
            className="text-xs text-blue-500 hover:text-blue-700 mb-2 flex items-center gap-1"
          >
            &larr; Back
          </button>

          <div className="flex items-center justify-between mb-2">
            <span className="text-base font-semibold text-gray-900">{overlay.pattern}</span>
            <span
              className="text-xs font-bold px-2 py-0.5 rounded shrink-0"
              style={{ backgroundColor: sColor + '20', color: sColor }}
            >
              {sLevel}
            </span>
          </div>

          {overlay.explanations?.[l1] && (
            <div className="mb-2">
              <span className="text-xs font-medium text-gray-500 uppercase tracking-wide">{l1Label}</span>
              <p className="text-sm text-gray-800 mt-0.5">{overlay.explanations[l1]}</p>
            </div>
          )}

          {overlay.contrasts?.[l1] && (
            <div className="mb-2">
              <span className="text-xs font-medium text-gray-500 uppercase tracking-wide">{l1Label} vs EN</span>
              <p className="text-sm text-gray-800 mt-0.5">{overlay.contrasts[l1]}</p>
            </div>
          )}

          {overlay.examples?.[l1]?.length > 0 && (
            <div className="mb-1">
              <span className="text-xs font-medium text-gray-500 uppercase tracking-wide">{getUILabel('examples', l1)}</span>
              <div className="mt-1 space-y-1.5">
                {overlay.examples[l1].map((ex, i) => (
                  <div key={i} className="text-xs">
                    <p className="text-gray-800">{ex.en}</p>
                    <p className="text-gray-500 italic">{ex.l1}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      );
    }

    return (
      <>
        <div className="flex items-center justify-between mb-2">
          <span className="text-base font-semibold text-gray-900">
            {overlay?.pattern || egp.guideword}
          </span>
          <span
            className="text-xs font-bold px-2 py-0.5 rounded shrink-0"
            style={{ backgroundColor: sColor + '20', color: sColor }}
          >
            {sLevel}
          </span>
        </div>

        {!overlay && (
          <p className="text-sm text-gray-700 mb-2">{egp.canDo}</p>
        )}

        {overlay && (
          <button
            onClick={() => setStructureDrillDown(true)}
            className="text-xs text-blue-500 hover:text-blue-700 mb-1"
          >
            {getUILabel('learnMore', l1)} &rsaquo;
          </button>
        )}
      </>
    );
  }

  function renderZhChunksView() {
    const chunks = Array.isArray(syntaxGloss.chunks) ? syntaxGloss.chunks : [];
    return (
      <>
        <div className="mb-3">
          <p className="text-base text-gray-800 leading-snug">{syntaxGloss.text}</p>
          {syntaxGloss.pinyin && (
            <p className="text-sm text-gray-500 mt-1">{syntaxGloss.pinyin}</p>
          )}
        </div>

        {chunks.length > 0 && (
          <div className="space-y-2 mb-2">
            {chunks.map((ch, i) => (
              <div key={i} className="min-w-0">
                <div className="flex items-baseline gap-2 flex-wrap">
                  <span className="text-base font-semibold text-gray-900">{ch.zh}</span>
                  {ch.pinyin && <span className="text-sm text-gray-500">{ch.pinyin}</span>}
                </div>
                {ch.en && <p className="text-sm text-gray-700 mt-0.5">{ch.en}</p>}
              </div>
            ))}
          </div>
        )}

        {syntaxGloss.note && (
          <p className="text-xs text-gray-500 italic mb-2">{syntaxGloss.note}</p>
        )}
      </>
    );
  }

  function renderGlossView() {
    if (!syntaxGloss) return null;

    // zh: the phrase layer is the authored chunk breakdown (ordered, no CEFR,
    // separate from the Latin string-keyed `constituents` path).
    if (isZh && syntaxGloss.chunks) return renderZhChunksView();

    return (
      <>
        <div className="mb-2">
          <p className="text-base text-gray-600 italic leading-snug">"{syntaxGloss.text}"</p>
        </div>

        <div className="mb-2">
          <p className="text-base text-gray-800">{getGlossTranslation(syntaxGloss, l1)}</p>
        </div>

        {syntaxGloss.note && (
          <p className="text-xs text-gray-500 italic mb-2">{syntaxGloss.note}</p>
        )}

        {getGlossConstituents(syntaxGloss, l1) && Object.keys(getGlossConstituents(syntaxGloss, l1)).length > 0 && (
          <button
            onClick={() => setView('gloss-constituents')}
            className="text-xs text-blue-500 hover:text-blue-700 mb-1"
          >
            {getUILabel('seeIndividualWords', l1)} &darr;
          </button>
        )}
      </>
    );
  }

  function renderGlossConstituentsView() {
    const glossConstituents = getGlossConstituents(syntaxGloss, l1);
    if (!glossConstituents) return null;
    const textLower = syntaxGloss.text.toLowerCase();
    const entries = Object.entries(glossConstituents)
      .sort((a, b) => textLower.indexOf(a[0].toLowerCase()) - textLower.indexOf(b[0].toLowerCase()));

    return (
      <>
        <button
          onClick={() => setView('gloss')}
          className="text-xs text-blue-500 hover:text-blue-700 mb-2 flex items-center gap-1"
        >
          &uarr; {getUILabel('backToPhrase', l1)}
        </button>

        <div className="space-y-2">
          {entries.map(([key, translation], i) => {
            const lookup = lookupCefr(key.split(/\s+/)[0]);
            const level = lookup.cefr || 'unclassified';
            const color = cefrColor(level);
            return (
              <div key={i} className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-base font-semibold text-gray-900">{key}</span>
                    <span
                      className="text-xs font-bold px-1.5 py-0.5 rounded shrink-0"
                      style={{ backgroundColor: color + '20', color }}
                    >
                      {level === 'unclassified' ? '—' : level}
                    </span>
                  </div>
                  <p className="text-base text-gray-700 mt-0.5">{translation}</p>
                </div>
              </div>
            );
          })}
        </div>
      </>
    );
  }

  function renderSentenceView() {
    const listening = sentencePlayMode === 'listen';
    const looping = sentencePlayMode === 'loop';
    // Non-English-target books (zh, es, …) use English as the support language —
    // the full-sentence reading lives in the gloss's `en` translation.
    const sentenceTranslation = l2 !== 'en' ? getGlossTranslation(syntaxGloss, 'en') : null;
    return (
      <>
        {sentence && (
          <div className="mb-3">
            <p className="text-base text-gray-700 leading-snug">"{sentence}"</p>
            {isZh && syntaxGloss?.pinyin && (
              <p className="text-sm text-gray-500 mt-1">{syntaxGloss.pinyin}</p>
            )}
            {sentenceTranslation && (
              <p className="text-base text-gray-800 mt-2 leading-snug">{sentenceTranslation}</p>
            )}
          </div>
        )}
        {hasSentenceAudio ? (
          <div className="flex items-center gap-2">
            <button
              onClick={(e) => { e.stopPropagation(); (listening && isPlaying) ? onStopSentence?.() : onListenSentence?.(); }}
              className={`flex items-center gap-1.5 px-4 py-2.5 rounded-full text-sm font-medium transition-colors min-h-[44px] ${
                listening ? 'bg-amber-500 text-white hover:bg-amber-600 active:bg-amber-700'
                  : 'border-2 border-gray-300 text-gray-600 hover:border-gray-400 hover:text-gray-800 active:bg-gray-50'
              }`}
            >
              {listening && isPlaying ? (
                <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor"><rect x="2" y="1" width="3.5" height="12" rx="1" /><rect x="8.5" y="1" width="3.5" height="12" rx="1" /></svg>
              ) : (
                <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor"><path d="M3 1.5v11l9-5.5z" /></svg>
              )}
              {getUILabel('listen', l1)}
            </button>
            <button
              onClick={(e) => { e.stopPropagation(); looping ? onStopSentence?.() : onLoopSentence?.(); }}
              className={`flex items-center gap-1.5 px-4 py-2.5 rounded-full text-sm font-medium transition-colors min-h-[44px] ${
                looping ? 'bg-amber-500 text-white hover:bg-amber-600 active:bg-amber-700'
                  : 'border-2 border-gray-300 text-gray-600 hover:border-gray-400 hover:text-gray-800 active:bg-gray-50'
              }`}
            >
              <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 10a7 7 0 0 1 12.25-4.6" /><path d="M17 10a7 7 0 0 1-12.25 4.6" /><path d="M15.25 2.5v3h-3" /><path d="M4.75 17.5v-3h3" />
              </svg>
              {getUILabel('loop', l1)}
            </button>
          </div>
        ) : (
          <p className="text-sm text-gray-400 italic">{getUILabel('audioUnavailable', l1)}</p>
        )}
      </>
    );
  }

  // Audio repeat control (Listen / Loop), inlined into the non-zh single-box panel.
  function renderAudioControl() {
    if (!hasSentenceAudio) return null;
    const listening = sentencePlayMode === 'listen';
    const looping = sentencePlayMode === 'loop';
    return (
      <div className="flex items-center gap-2 mt-3 pt-3 border-t border-gray-100">
        <button
          onClick={(e) => { e.stopPropagation(); (listening && isPlaying) ? onStopSentence?.() : onListenSentence?.(); }}
          className={`flex items-center gap-1.5 px-4 py-2.5 rounded-full text-sm font-medium transition-colors min-h-[44px] ${
            listening ? 'bg-amber-500 text-white hover:bg-amber-600 active:bg-amber-700'
              : 'border-2 border-gray-300 text-gray-600 hover:border-gray-400 hover:text-gray-800 active:bg-gray-50'
          }`}
        >
          {listening && isPlaying ? (
            <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor"><rect x="2" y="1" width="3.5" height="12" rx="1" /><rect x="8.5" y="1" width="3.5" height="12" rx="1" /></svg>
          ) : (
            <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor"><path d="M3 1.5v11l9-5.5z" /></svg>
          )}
          {getUILabel('listen', l1)}
        </button>
        <button
          onClick={(e) => { e.stopPropagation(); looping ? onStopSentence?.() : onLoopSentence?.(); }}
          className={`flex items-center gap-1.5 px-4 py-2.5 rounded-full text-sm font-medium transition-colors min-h-[44px] ${
            looping ? 'bg-amber-500 text-white hover:bg-amber-600 active:bg-amber-700'
              : 'border-2 border-gray-300 text-gray-600 hover:border-gray-400 hover:text-gray-800 active:bg-gray-50'
          }`}
        >
          <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 10a7 7 0 0 1 12.25-4.6" /><path d="M17 10a7 7 0 0 1-12.25 4.6" /><path d="M15.25 2.5v3h-3" /><path d="M4.75 17.5v-3h3" />
          </svg>
          {getUILabel('loop', l1)}
        </button>
      </div>
    );
  }

  // Non-zh (English/Spanish target) translation-mode box: natural translation on
  // top, then the phrase breakdown, then the audio repeat control — no tabs.
  function renderGlossCombined() {
    const natural = getGlossTranslation(syntaxGloss, l1);
    const glossConstituents = getGlossConstituents(syntaxGloss, l1);
    const textLower = syntaxGloss.text.toLowerCase();
    const entries = glossConstituents
      ? Object.entries(glossConstituents)
          .sort((a, b) => textLower.indexOf(a[0].toLowerCase()) - textLower.indexOf(b[0].toLowerCase()))
      : [];
    // Non-English-target books use English as the support reading language.
    const supportReading = l2 !== 'en' ? getGlossTranslation(syntaxGloss, 'en') : null;
    return (
      <>
        {natural ? (
          <p className="text-lg text-gray-900 leading-snug">{natural}</p>
        ) : (
          <p className="text-base text-gray-400 italic">{getUILabel('noTranslation', l1)}</p>
        )}
        <p className="text-sm text-gray-500 italic leading-snug mt-1">"{syntaxGloss.text}"</p>
        {supportReading && (
          <p className="text-sm text-gray-700 leading-snug mt-1">{supportReading}</p>
        )}
        {syntaxGloss.note && (
          <p className="text-xs text-gray-500 italic mt-2">{syntaxGloss.note}</p>
        )}

        {entries.length > 0 && (
          <div className="mt-3 pt-3 border-t border-gray-100 space-y-2">
            {entries.map(([key, translation], i) => (
              <div key={i}>
                <span className="text-xs text-gray-400">{key}</span>
                <p className="text-sm text-gray-800 leading-snug">{translation}</p>
              </div>
            ))}
          </div>
        )}

        {renderAudioControl()}
      </>
    );
  }

  // Prev/next step by sentence (and keep the tab) when zoomed to phrase/sentence,
  // otherwise word-by-word. navRestoreView tells the reopened popup which tab to show.
  const navIsSentenceLevel = view === 'gloss' || view === 'gloss-constituents' || view === 'sentence';
  const navMode = navIsSentenceLevel ? 'sentence' : 'word';
  const navRestoreView = view === 'sentence' ? 'sentence'
    : (view === 'gloss' || view === 'gloss-constituents') ? 'gloss'
    : null;

  const hasPhraseRung = !!syntaxGloss || !!particle;
  const showSentenceRung = !!hasSentenceAudio;
  const phraseView = syntaxGloss ? 'gloss' : 'particle';
  const isPhraseView = view === 'gloss' || view === 'gloss-constituents' || view === 'particle';
  // Tabs are a zh-only affordance. For English/Spanish the panel is a single flat
  // box (translation + breakdown + audio), so no zoom control is rendered there.
  const showZoomControl = isZh && !(toolSet === 'shadow' && assessmentInfo) && view !== 'structure'
    && (hasPhraseRung || showSentenceRung);

  function renderZoomControl() {
    const rungs = [{ id: 'word', label: getUILabel('zoomWord', l1), active: view === 'word', go: () => setView('word') }];
    if (hasPhraseRung) rungs.push({ id: 'phrase', label: getUILabel('zoomPhrase', l1), active: isPhraseView, go: () => setView(phraseView) });
    if (showSentenceRung) rungs.push({ id: 'sentence', label: getUILabel('zoomSentence', l1), active: view === 'sentence', go: () => setView('sentence') });
    return (
      <div className="flex items-center gap-1 mb-3 p-0.5 bg-gray-100 rounded-lg" data-no-close>
        {rungs.map(r => (
          <button
            key={r.id}
            onClick={(e) => { e.stopPropagation(); r.go(); }}
            className={`flex-1 px-2 py-1.5 text-xs font-medium rounded-md transition-colors min-h-[32px] ${
              r.active ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700'
            }`}
          >
            {r.label}
          </button>
        ))}
      </div>
    );
  }

  return (
    <div
      ref={popupRef}
      className={`bg-white overflow-y-auto ${
        isNarrow
          ? 'fixed z-50 left-0 right-0 bottom-0 rounded-t-2xl w-full border border-gray-200 shadow-xl'
          : 'relative z-10 h-full min-h-0 shrink-0 border-l border-gray-200 shadow-[-4px_0_12px_rgba(0,0,0,0.04)]'
      }`}
      style={isNarrow
        ? { maxHeight: '60vh', padding: '12px 16px 16px' }
        : { width: panelWidth, padding: '20px' }
      }
      onClick={handleContentClick}
    >
      {!isNarrow && (
        <div
          onPointerDown={startResize}
          className="group absolute left-0 top-0 z-20 h-full w-2 -ml-1 cursor-col-resize"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize panel"
          data-no-close
        >
          <div className="mx-auto h-full w-px bg-transparent transition-colors group-hover:bg-blue-400 group-active:bg-blue-500" />
        </div>
      )}
      <div
        className="flex items-center justify-between mb-2 pb-2 border-b border-gray-100 select-none"
        data-no-close
      >
        <button
          onClick={() => onNavigatePrev?.(navMode, navRestoreView)}
          disabled={!onNavigatePrev}
          className="p-1.5 text-gray-400 hover:text-gray-700 disabled:opacity-25 disabled:cursor-default rounded-md hover:bg-gray-50 active:bg-gray-100 min-h-[32px] min-w-[32px] flex items-center justify-center"
          aria-label="Previous"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M10 12L6 8L10 4" />
          </svg>
        </button>
        <div className="flex-1 flex justify-center items-center gap-0.5">
          <span className="w-1 h-1 rounded-full bg-gray-300"></span>
          <span className="w-1 h-1 rounded-full bg-gray-300"></span>
          <span className="w-1 h-1 rounded-full bg-gray-300"></span>
        </div>
        <button
          onClick={() => onNavigateNext?.(navMode, navRestoreView)}
          disabled={!onNavigateNext}
          className="p-1.5 text-gray-400 hover:text-gray-700 disabled:opacity-25 disabled:cursor-default rounded-md hover:bg-gray-50 active:bg-gray-100 min-h-[32px] min-w-[32px] flex items-center justify-center"
          aria-label="Next"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M6 4L10 8L6 12" />
          </svg>
        </button>
      </div>

      {!(toolSet === 'shadow' && assessmentInfo) && (
        isZh ? (
          <>
            {showZoomControl && renderZoomControl()}
            {view === 'gloss' && renderGlossView()}
            {view === 'gloss-constituents' && renderGlossConstituentsView()}
            {view === 'particle' && renderParticleView()}
            {view === 'structure' && renderStructureView()}
            {view === 'sentence' && renderSentenceView()}
            {view === 'word' && renderWordView()}
          </>
        ) : view === 'structure' ? (
          <>{renderStructureView()}{renderAudioControl()}</>
        ) : (translationMode && syntaxGloss && view !== 'word') ? (
          renderGlossCombined()
        ) : view === 'particle' ? (
          <>{renderParticleView()}{renderAudioControl()}</>
        ) : (
          <>{renderWordView()}{renderAudioControl()}</>
        )
      )}

      {assessmentInfo && (
        <div className={toolSet === 'shadow' ? '' : 'mt-2 pt-2 border-t border-gray-100'}>
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-gray-500 uppercase tracking-wide">{getUILabel('pronunciation', l1)}</span>
            {toolSet === 'shadow' && (
              <div className="flex items-center gap-1">
                <span className="text-sm font-semibold text-gray-800">{word}</span>
                {mwAudioUrl ? (
                  <button
                    onClick={(e) => { e.stopPropagation(); playMWAudio(mwAudioUrl); }}
                    className="p-1 text-blue-500 hover:text-blue-700 active:text-blue-900 shrink-0"
                    aria-label="Listen to word pronunciation"
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-5 h-5">
                      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                      <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                      <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                    </svg>
                  </button>
                ) : (
                  <SpeakButton text={word} lang={l2} />
                )}
              </div>
            )}
          </div>
          {assessmentInfo.type === 'omission' ? (
            <p className="text-sm text-red-600 mt-1">{getUILabel('skipped', l1)}</p>
          ) : (
            <div className="mt-1">
              {assessmentInfo.type === 'substitution' && (
                <p className="text-sm text-orange-600 mb-1">
                  {getUILabel('youSaid', l1)}: <strong>{assessmentInfo.spokenWord}</strong>
                </p>
              )}
              {assessmentInfo.accuracy != null && (
                <div className="flex items-center gap-2">
                  <div className="flex-1 h-1.5 bg-gray-100 rounded-full overflow-hidden">
                    {(() => {
                      const score = displayScore(assessmentInfo);
                      return (
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${score}%`,
                            backgroundColor: score >= 85 ? '#9333ea'
                              : score >= 70 ? '#22c55e'
                              : score >= 50 ? '#eab308'
                              : score >= 30 ? '#f97316' : '#ef4444',
                          }}
                        />
                      );
                    })()}
                  </div>
                  <span className="text-xs text-gray-600 tabular-nums">{Math.round(displayScore(assessmentInfo))}%</span>
                </div>
              )}
              {assessmentInfo.phonemes?.length > 0 && (
                <>
                  <div className="flex flex-wrap gap-x-0.5 gap-y-1 mt-1.5">
                    {assessmentInfo.phonemes.map((p, i) => (
                      <button
                        key={i}
                        onClick={(e) => { e.stopPropagation(); setActivePhoneme(activePhoneme === i ? null : i); }}
                        className="text-base font-mono leading-none px-1 py-0.5 rounded cursor-pointer transition-all"
                        style={{
                          color: p.accuracyScore == null ? '#6b7280'
                            : p.accuracyScore >= 85 ? '#7e22ce'
                            : p.accuracyScore >= 70 ? '#16a34a'
                            : p.accuracyScore >= 50 ? '#ca8a04'
                            : p.accuracyScore >= 30 ? '#ea580c' : '#dc2626',
                          backgroundColor: p.accuracyScore == null ? 'transparent'
                            : p.accuracyScore >= 85 ? '#faf5ff'
                            : p.accuracyScore >= 70 ? '#f0fdf4'
                            : p.accuracyScore >= 50 ? '#fefce8'
                            : p.accuracyScore >= 30 ? '#fff7ed' : '#fef2f2',
                          outline: activePhoneme === i ? '2px solid #3b82f6' : 'none',
                          outlineOffset: '1px',
                        }}
                        aria-label={`${p.phoneme}: ${p.accuracyScore != null ? Math.round(p.accuracyScore) + '%' : 'no score'}`}
                      >
                        {p.phoneme}
                      </button>
                    ))}
                  </div>
                  {activePhoneme == null && (
                    <p className="text-xs text-gray-400 mt-1">{getUILabel('tapPhonemes', l1)}</p>
                  )}
                  {activePhoneme != null && assessmentInfo.phonemes[activePhoneme] && (() => {
                    const p = assessmentInfo.phonemes[activePhoneme];
                    const pd = lookupPhoneme(p.phoneme);
                    const accColor = p.accuracyScore == null ? '#6b7280'
                      : p.accuracyScore >= 85 ? '#7e22ce'
                      : p.accuracyScore >= 70 ? '#16a34a'
                      : p.accuracyScore >= 50 ? '#ca8a04'
                      : p.accuracyScore >= 30 ? '#ea580c' : '#dc2626';
                    return (
                      <div className="mt-2 p-2.5 bg-gray-50 rounded-lg border border-gray-100">
                        <div className="flex items-center gap-3 mb-2">
                          <span className="text-2xl font-mono" style={{ color: accColor }}>/{p.phoneme}/</span>
                          {p.accuracyScore != null && (
                            <span className="text-sm font-semibold tabular-nums" style={{ color: accColor }}>
                              {Math.round(p.accuracyScore)}%
                            </span>
                          )}
                        </div>
                        {pd ? (
                          <>
                            <p className="text-sm text-gray-700 mt-1 leading-snug">{(pd.instructions?.[l1]) || pd.instruction}</p>
                            <p className="text-xs text-gray-500 mt-1">
                              {getUILabel('asIn', l1)}: <strong>{pd.example}</strong>{' '}
                              <span className="text-gray-400">({pd.exampleHighlight})</span>
                            </p>
                            {(() => {
                              const vid = getPhonemeVideo(l1, p.phoneme);
                              if (!vid) return null;
                              return (
                                <button
                                  onClick={(e) => { e.stopPropagation(); setShowVideo(vid); }}
                                  className="mt-2 flex items-center gap-1.5 text-sm text-red-600 hover:text-red-700 active:text-red-800 font-medium"
                                >
                                  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4">
                                    <path d="M19.615 3.184c-3.604-.246-11.631-.245-15.23 0C.488 3.45.029 5.804 0 12c.029 6.185.484 8.549 4.385 8.816 3.6.245 11.626.246 15.23 0C23.512 20.55 23.971 18.196 24 12c-.029-6.185-.484-8.549-4.385-8.816zM9 16V8l8 4-8 4z"/>
                                  </svg>
                                  {getUILabel('watchVideo', l1)}
                                </button>
                              );
                            })()}
                          </>
                        ) : (
                          <p className="text-xs text-gray-400 italic">{getUILabel('noArticulationGuide', l1)}</p>
                        )}
                      </div>
                    );
                  })()}
                </>
              )}
            </div>
          )}
          {assessmentInfo.pauseMs && (
            <p className="text-xs text-gray-500 mt-1">{getUILabel('pause', l1)} {(assessmentInfo.pauseMs / 1000).toFixed(1)}s</p>
          )}
        </div>
      )}

      <div className="flex items-center justify-between mt-3 pt-2 border-t border-gray-100">
        <button
          onClick={onAddFlashcard}
          className="text-sm text-blue-600 hover:text-blue-800 active:text-blue-900 font-medium px-2 py-2 -mx-2 min-h-[44px] flex items-center"
        >
          {view === 'structure' ? '+ Cloze card' : '+ Flashcard'}
        </button>
        <div className="flex items-center gap-1">
          <button
            onClick={onClose}
            className="text-sm text-gray-400 hover:text-gray-600 active:text-gray-800 px-2 py-2 -mr-2 min-h-[44px] flex items-center"
          >
            Close
          </button>
        </div>
      </div>

      {showVideo && (
        <div
          className="fixed inset-0 z-[60] bg-black/70 flex items-center justify-center p-4"
          onClick={() => setShowVideo(null)}
        >
          <div
            className="relative w-full max-w-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              onClick={() => setShowVideo(null)}
              className="absolute -top-10 right-0 text-white hover:text-gray-300 text-sm font-medium flex items-center gap-1"
            >
              Close
              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-5 h-5">
                <path d="M6.28 5.22a.75.75 0 00-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 101.06 1.06L10 11.06l3.72 3.72a.75.75 0 101.06-1.06L11.06 10l3.72-3.72a.75.75 0 00-1.06-1.06L10 8.94 6.28 5.22z" />
              </svg>
            </button>
            <div className="relative w-full" style={{ paddingBottom: '56.25%' }}>
              <iframe
                className="absolute inset-0 w-full h-full rounded-lg"
                src={`https://www.youtube.com/embed/${showVideo.videoId}?start=${showVideo.start}&autoplay=1`}
                title="Pronunciation video"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
                allowFullScreen
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
