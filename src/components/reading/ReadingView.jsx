import { useState, useCallback, useEffect, useLayoutEffect, useRef, useMemo } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import TextSelector from './TextSelector';
import TextDisplay from './TextDisplay';
import WordPopup from './WordPopup';
import CardCreator from './CardCreator';
import ToolSetSelector from './ToolSetSelector';
import ListenReadStrip from './ListenReadStrip';
import ShadowReadStrip from './ShadowReadStrip';
import RecordReviewStrip from './RecordReviewStrip';
import AssignmentsDashboard from './AssignmentsDashboard';
import useAudioRecorder from '../../hooks/useAudioRecorder';
import useAudioPreFlight from '../../hooks/useAudioPreFlight';
import { supabase } from '../../lib/supabase';
import { cleanToken } from '../../lib/wordUtils';
import { findCurrentWord, findCurrentSentence, detectSentences, findSentenceForWord } from '../../lib/audioUtils';
import { detectSentencesCjk } from '../../lib/cjkText';
import { completeTaskForText, getAssignments, getProgress } from '../../lib/assignments';
import { buildWordAssessmentMap, assessSentencePronunciation, getWordPositions, extractChunkText, runRecordingAssessment, getPhonemeSessionsForText, buildPhonemeWordExamples, displayScore } from '../../lib/pronunciation';
import { resetChapterRecording } from '../../lib/resetProgress';
import PhonemeSummaryReport from './PhonemeSummaryReport';
import { getUILabel } from '../../lib/locales';
import { useAuth } from '../../context/AuthContext';

export default function ReadingView() {
  const { user, isTeacher, l1, l2, textSize } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [curatedTexts, setCuratedTexts] = useState([]);

  const [selectedTextId, _setSelectedTextId] = useState(() => searchParams.get('text'));
  const setSelectedTextId = useCallback((id) => {
    _setSelectedTextId(id);
    if (id) {
      setSearchParams({ text: id }, { replace: true });
    } else {
      setSearchParams({}, { replace: true });
    }
  }, [setSearchParams]);

  const allTexts = useMemo(() => {
    const curated = curatedTexts.map(t => ({
      ...t,
      cefr: t.cefr_estimate || t.cefr,
    }));
    return curated;
  }, [curatedTexts]);

  const selectorTexts = useMemo(() => {
    const text = allTexts.find(t => t.id === selectedTextId);
    if (text?.book_id) {
      return allTexts
        .filter(t => t.book_id === text.book_id)
        .sort((a, b) => (a.chapter_order ?? 0) - (b.chapter_order ?? 0));
    }
    return allTexts.filter(t => !t.book_id);
  }, [allTexts, selectedTextId]);

  const chapterNav = useMemo(() => {
    const text = allTexts.find(t => t.id === selectedTextId);
    if (!text?.book_id) return null;
    const siblings = selectorTexts;
    const idx = siblings.findIndex(t => t.id === selectedTextId);
    if (idx === -1) return null;
    return {
      prev: idx > 0 ? siblings[idx - 1] : null,
      next: idx < siblings.length - 1 ? siblings[idx + 1] : null,
      current: idx + 1,
      total: siblings.length,
      bookId: text.book_id,
    };
  }, [allTexts, selectorTexts, selectedTextId]);
  const [popup, setPopup] = useState(null);
  const navigatingRef = useRef(false);
  const navViewRef = useRef(null);
  const [cardCreator, setCardCreator] = useState(null);
  const [encounters, setEncounters] = useState({});
  const [bookManifest, setBookManifest] = useState(null);
  const [syntaxGlosses, setSyntaxGlosses] = useState(null);
  const [showStructures, setShowStructures] = useState(false);
  const [checklistKey, setChecklistKey] = useState(0);
  // Height of the bottom control strip, so the mobile popup sheet can sit above it
  // instead of covering the listening controls.
  const controlStripRef = useRef(null);
  const [controlStripHeight, setControlStripHeight] = useState(0);
  const selectedTextIdRef = useRef(selectedTextId);
  selectedTextIdRef.current = selectedTextId;

  useLayoutEffect(() => {
    const el = controlStripRef.current;
    if (!el) return;
    // Anchor the mobile popup above the controls using the strip's real top edge, not just
    // its height: on mobile, browser chrome can make 100vh taller than the visible viewport,
    // so offsetHeight alone leaves the sheet overlapping the controls. The gap from the
    // visible viewport bottom up to the strip's top is what the sheet must clear.
    const measure = () => {
      const rect = el.getBoundingClientRect();
      const gap = Math.round(window.innerHeight - rect.top);
      setControlStripHeight(Math.max(el.offsetHeight, gap, 0));
    };
    measure();
    let ro;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(measure);
      ro.observe(el);
    }
    window.addEventListener('resize', measure);
    return () => {
      if (ro) ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  // Student enrollment + pending assignment count
  const [isEnrolled, setIsEnrolled] = useState(false);
  const [pendingAssignmentCount, setPendingAssignmentCount] = useState(0);

  // Tool set state — resets on text change
  const [toolSet, setToolSet] = useState('listen');

  useEffect(() => {
    if (!user?.id || isTeacher) return;
    (async () => {
      const { data: enrollments } = await supabase
        .from('class_enrollments')
        .select('class_id')
        .eq('student_id', user.id);
      const classIds = (enrollments || []).map(e => e.class_id);
      if (classIds.length === 0) { setIsEnrolled(false); setPendingAssignmentCount(0); return; }
      setIsEnrolled(true);
      const [assigns, prog] = await Promise.all([
        getAssignments(classIds),
        getProgress(user.id),
      ]);
      const pending = assigns.filter(a => {
        if (a.archivedAt) return false;
        const p = prog.find(pr => pr.assignmentId === a.id);
        const tasks = Object.entries(a.tasks).filter(([, v]) => v);
        if (tasks.length === 0) return true;
        return !tasks.every(([key]) => p?.completed?.[key]);
      });
      setPendingAssignmentCount(pending.length);
    })();
  }, [user?.id, isTeacher, checklistKey]);

  const scrollContainerRef = useRef(null);
  const audioRef = useRef(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1.0);
  const [currentWordIdx, setCurrentWordIdx] = useState(-1);
  const [currentSentenceIdx, setCurrentSentenceIdx] = useState(-1);
  const [loopSentenceIdx, setLoopSentenceIdx] = useState(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

  // Popup-initiated sentence playback (Listen / Loop from WordPopup)
  const [sentencePlayMode, setSentencePlayMode] = useState(null); // 'listen' | 'loop' | null
  const loopRepeatRef = useRef(false);
  const popupPlayActiveRef = useRef(false);

  // Full-text recording (Record & Review tool set)
  const recorder = useAudioRecorder();
  const preFlight = useAudioPreFlight();
  const preFlightCalibrated = useRef(false);
  const [preFlightDismissed, setPreFlightDismissed] = useState(false);
  const [recordingMode, setRecordingMode] = useState('idle');
  const [recordingElapsed, setRecordingElapsed] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const elapsedTimerRef = useRef(null);
  const playbackRef = useRef(null);
  const [playbackPlaying, setPlaybackPlaying] = useState(false);

  // Sentence-loop ephemeral recording (Shadow Read tool set)
  const loopRecorder = useAudioRecorder();
  const [loopRecordingMode, setLoopRecordingMode] = useState('idle');
  const loopPlaybackRef = useRef(null);

  // Shadow reading sentence tracking
  const shadowedSentencesRef = useRef(new Set());
  const shadowRepeatModeRef = useRef(true);
  const [shadowRepeatActive, setShadowRepeatActive] = useState(false);

  // Pronunciation assessment
  const [assessmentStatus, setAssessmentStatus] = useState(null);
  const [assessmentError, setAssessmentError] = useState(null);
  const [assessmentData, setAssessmentData] = useState(null);
  const [wordAssessmentMap, setWordAssessmentMap] = useState(null);
  const [hasRecording, setHasRecording] = useState(false);

  // Shadow read pronunciation feedback (per-sentence, client-side only)
  const [shadowFeedbackMap, setShadowFeedbackMap] = useState(new Map());
  const [shadowFeedbackLoading, setShadowFeedbackLoading] = useState(false);

  // Recording analysis
  const [analysisProgress, setAnalysisProgress] = useState(null);
  const [phonemeSession, setPhonemeSession] = useState(null);
  const [phonemeHistory, setPhonemeHistory] = useState([]);
  const [showPhonemeReport, setShowPhonemeReport] = useState(false);

  const selectedText = allTexts.find((t) => t.id === selectedTextId);
  // Tokenization/lookup follow the content's language, not the reader's L2
  // preference (they normally match, since the library filters by L2).
  const textL2 = selectedText?.language || l2 || 'en';
  const hasAudio = !!(selectedText?.audioUrl && selectedText?.audioTimestamps);

  const chapterGlosses = useMemo(() => {
    if (!syntaxGlosses?.chapters || !selectedText) return null;
    const order = selectedText.chapter_order;
    if (order == null) return null;
    const key = `ch${String(order).padStart(2, '0')}`;
    return syntaxGlosses.chapters[key] || null;
  }, [syntaxGlosses, selectedText]);

  const sentences = useMemo(() => {
    if (!selectedText?.body) return [];
    if (textL2 === 'zh') {
      return detectSentencesCjk(selectedText.body, chapterGlosses || [], hasAudio ? selectedText.audioTimestamps : null);
    }
    return detectSentences(selectedText.body, hasAudio ? selectedText.audioTimestamps : null);
  }, [selectedText, hasAudio, textL2, chapterGlosses]);

  // Reset state on text change
  useEffect(() => {
    shadowedSentencesRef.current = new Set();
    setIsPlaying(false);
    setCurrentWordIdx(-1);
    setCurrentSentenceIdx(-1);
    setLoopSentenceIdx(null);
    setCurrentTime(0);
    setDuration(0);
    setPopup(null);
    setToolSet('listen');
    loopRepeatRef.current = false;
    setSentencePlayMode(null);
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    if (recordingMode !== 'idle') {
      recorder.stopRecording();
      recorder.clearRecording();
      setRecordingMode('idle');
      if (elapsedTimerRef.current) { clearInterval(elapsedTimerRef.current); elapsedTimerRef.current = null; }
    }
    setAssessmentStatus(null);
    setAssessmentError(null);
    setAssessmentData(null);
    setWordAssessmentMap(null);
    setHasRecording(false);
    setShadowFeedbackMap(new Map());
    setShadowFeedbackLoading(false);
    setAnalysisProgress(null);
    setPhonemeSession(null);
    setShowPhonemeReport(false);
  }, [selectedTextId]);

  // Load existing assessment + recording state when text changes
  useEffect(() => {
    if (!user?.id || !selectedTextId) return;
    let cancelled = false;

    (async () => {
      const [assessRes, recRes] = await Promise.all([
        supabase
          .from('pronunciation_assessments')
          .select('*')
          .eq('user_id', user.id)
          .eq('text_id', selectedTextId)
          .maybeSingle(),
        supabase
          .from('student_recordings')
          .select('assessment_status, assessment_error')
          .eq('user_id', user.id)
          .eq('text_id', selectedTextId)
          .maybeSingle(),
      ]);
      if (cancelled) return;
      if (recRes.error) console.warn('Failed to check recording status:', recRes.error);
      if (assessRes.error) console.warn('Failed to check assessment:', assessRes.error);

      const assessment = assessRes.data;
      const rec = recRes.data;
      setHasRecording(!!rec);

      if (rec) {
        setAssessmentStatus(rec.assessment_status || null);
        setAssessmentError(rec.assessment_error || null);
      }

      if (assessment && rec?.assessment_status === 'complete' && sentences.length > 0) {
        setAssessmentData(assessment);
      }
    })();

    return () => { cancelled = true; };
  }, [selectedTextId, user?.id, sentences.length]);

  // Load phoneme session history
  useEffect(() => {
    if (!user?.id || !selectedTextId) return;
    let cancelled = false;
    (async () => {
      const sessions = await getPhonemeSessionsForText(supabase, user.id, selectedTextId);
      if (cancelled) return;
      setPhonemeHistory(sessions);
      if (sessions.length > 0) {
        setPhonemeSession(sessions[sessions.length - 1]);
      }
    })();
    return () => { cancelled = true; };
  }, [selectedTextId, user?.id]);

  // Reset tool-specific state when switching tool sets
  useEffect(() => {
    shadowedSentencesRef.current = new Set();
    setShadowFeedbackMap(new Map());
    if (toolSet === 'record' && assessmentData && assessmentStatus === 'complete' && sentences.length > 0) {
      setWordAssessmentMap(buildWordAssessmentMap(assessmentData, sentences));
    } else {
      setWordAssessmentMap(null);
    }
    if (audioRef.current && !audioRef.current.paused) {
      audioRef.current.pause();
      setIsPlaying(false);
    }
    setShadowRepeatActive(false);
    loopRepeatRef.current = false;
    setSentencePlayMode(null);
    if (toolSet === 'shadow' && sentences.length > 0) {
      setLoopSentenceIdx(0);
      shadowRepeatModeRef.current = true;
      if (audioRef.current) {
        audioRef.current.currentTime = getLoopStart(0);
      }
    } else {
      setLoopSentenceIdx(null);
    }
    if (recordingMode !== 'idle') {
      recorder.stopRecording();
      recorder.clearRecording();
      setRecordingMode('idle');
      if (elapsedTimerRef.current) { clearInterval(elapsedTimerRef.current); elapsedTimerRef.current = null; }
    }
  }, [toolSet]);

  useEffect(() => {
    if (toolSet === 'record' && assessmentData && assessmentStatus === 'complete' && sentences.length > 0) {
      setWordAssessmentMap(buildWordAssessmentMap(assessmentData, sentences));
    }
  }, [assessmentData, assessmentStatus, toolSet, sentences.length]);

  // DISABLED: Audio pre-flight check — interfering with recording in student testing.
  // Re-enable when root cause is identified and thresholds are tuned.
  // useEffect(() => {
  //   if (toolSet === 'record' && !preFlightCalibrated.current && preFlight.status === 'idle') {
  //     preFlightCalibrated.current = true;
  //     setPreFlightDismissed(false);
  //     preFlight.calibrate();
  //   }
  // }, [toolSet, preFlight.status]);
  //
  // useEffect(() => {
  //   if (recorder.activeStream && recordingMode === 'recording') {
  //     preFlight.attachStream(recorder.activeStream);
  //     preFlight.startMonitoring();
  //     return () => {
  //       preFlight.stopMonitoring();
  //       preFlight.detach();
  //     };
  //   }
  // }, [recorder.activeStream, recordingMode]);

  useEffect(() => {
    if (!allTexts.length) return;
    if (selectedTextId && allTexts.find(t => t.id === selectedTextId)) return;
    navigate('/', { replace: true });
  }, [allTexts]);

  useEffect(() => {
    loadCuratedTexts();
    loadEncounters();
    return () => {
      if (elapsedTimerRef.current) clearInterval(elapsedTimerRef.current);
    };
  }, []);

  async function loadCuratedTexts() {
    try {
      const { data, error } = await supabase
        .from('curated_texts')
        .select('*')
        .eq('status', 'published');
      if (error) throw error;

      const textsWithAudio = await Promise.all((data || []).map(async (t) => {
        let audioUrl = null;
        if (t.audio_urls?.mp3) {
          const { data: signedData } = await supabase.storage
            .from('curated-text-audio')
            .createSignedUrl(t.audio_urls.mp3, 3600);
          if (signedData?.signedUrl) audioUrl = signedData.signedUrl;
        }
        return {
          id: t.id,
          title: t.title,
          author: t.author,
          body: t.body,
          cefr_estimate: t.cefr_estimate,
          cefr: t.cefr_estimate,
          audioUrl,
          audioTimestamps: t.audio_timestamps,
          book_id: t.book_id,
          chapter_order: t.chapter_order,
          images: t.images || [],
        };
      }));

      setCuratedTexts(textsWithAudio);
    } catch (e) {
      console.warn('Failed to load curated texts', e);
    }
  }

  const currentBookId = selectedText?.book_id;
  useEffect(() => {
    if (!currentBookId) { setBookManifest(null); setSyntaxGlosses(null); return; }
    let cancelled = false;
    supabase
      .from('books')
      .select('vocabulary_manifest, syntax_glosses')
      .eq('id', currentBookId)
      .single()
      .then(({ data }) => {
        if (!cancelled) {
          setBookManifest(data?.vocabulary_manifest || null);
          setSyntaxGlosses(data?.syntax_glosses || null);
        }
      });
    return () => { cancelled = true; };
  }, [currentBookId]);

  const hasSyntaxGlosses = !!chapterGlosses?.length;
  // Phrase-translation layer: always on in Listen mode, no toggle. Surfaced via the
  // Word·Phrase·Sentence tabs in the popup (all languages). The in-text phrase underlines
  // are off (glossUnderline={false} on TextDisplay); the gloss spans still render so
  // phrase-by-phrase popup nav and the tap-highlight keep working.
  const glossOverlayActive = toolSet === 'listen' && hasSyntaxGlosses;

  const manifestHasStructures = useMemo(() => {
    if (!bookManifest?.entries) return false;
    return Object.values(bookManifest.entries).some(e => e.type === 'structure');
  }, [bookManifest]);

  useEffect(() => {
    if (audioRef.current) audioRef.current.playbackRate = playbackRate;
  }, [playbackRate]);

  useEffect(() => {
    if (currentSentenceIdx < 0) return;
    const el = document.querySelector(`[data-sidx="${currentSentenceIdx}"]`);
    if (el) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [currentSentenceIdx]);

  async function loadEncounters() {
    try {
      if (!user?.id) return;
      const { data, error } = await supabase
        .from('encounters')
        .select('headword')
        .eq('user_id', user.id);
      if (error) throw error;
      const counts = {};
      for (const enc of (data || [])) {
        counts[enc.headword] = (counts[enc.headword] || 0) + 1;
      }
      setEncounters(counts);
    } catch {}
  }

  async function recordEncounter(token) {
    const headword = token.lemma || cleanToken(token.raw);
    if (!headword || !user?.id) return;
    try {
      await supabase.from('encounters').insert({
        user_id: user.id,
        headword,
        word: token.raw,
        cefr: token.cefr,
        text_id: selectedTextIdRef.current,
        type: 'lookup',
      });
      trackActivity('lookup');
      setEncounters((prev) => ({
        ...prev,
        [headword]: (prev[headword] || 0) + 1,
      }));
    } catch {}
  }

  function trackActivity(eventType) {
    if (!user?.id || !selectedTextIdRef.current) return;
    supabase.from('activity_events').insert({
      user_id: user.id,
      text_id: selectedTextIdRef.current,
      event_type: eventType,
    }).then(null, () => {});
  }

  // ── Audio playback ────────────────────────────────────────────────────────────

  function handleTimeUpdate() {
    const audio = audioRef.current;
    if (!audio || !selectedText?.audioTimestamps) return;
    const ct = audio.currentTime;
    setCurrentTime(ct);

    const widx = findCurrentWord(selectedText.audioTimestamps, ct);
    setCurrentWordIdx(widx);
    setCurrentSentenceIdx(findCurrentSentence(sentences, ct));

    if (loopSentenceIdx != null) {
      const sentence = sentences[loopSentenceIdx];
      const loopEnd = sentence.endTime + 0.05;
      if (sentence?.endTime != null && ct >= loopEnd) {
        if (loopRepeatRef.current) {
          // Continuous loop (popup "Loop") — rewind and keep playing.
          audio.currentTime = getLoopStart(loopSentenceIdx);
        } else if (toolSet === 'shadow' && !shadowRepeatModeRef.current) {
          const nextIdx = loopSentenceIdx + 1;
          if (nextIdx < sentences.length) {
            setLoopSentenceIdx(nextIdx);
          } else {
            audio.pause();
            setIsPlaying(false);
          }
        } else {
          audio.pause();
          setIsPlaying(false);
          setShadowRepeatActive(false);
          audio.currentTime = getLoopStart(loopSentenceIdx);
          setSentencePlayMode(null);
          popupPlayActiveRef.current = false;
        }
      }
    }
  }

  function handlePlayPause() {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      if (toolSet === 'shadow') {
        shadowRepeatModeRef.current = false;
        setShadowRepeatActive(false);
      }
      audio.play();
      setIsPlaying(true);
      trackActivity('audio_play');
    } else {
      audio.pause();
      setIsPlaying(false);
    }
  }

  function handleSeek(time) {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = time;
    setCurrentTime(time);
  }

  function handleSpeedChange(speed) {
    setPlaybackRate(speed);
  }

  function getLoopStart(sentenceIdx) {
    const sentence = sentences[sentenceIdx];
    return Math.max(0, sentence.startTime - 0.05);
  }

  function trackShadowedSentence(sentenceIdx) {
    if (toolSet !== 'shadow') return;
    if (shadowedSentencesRef.current.has(sentenceIdx)) return;
    shadowedSentencesRef.current.add(sentenceIdx);
    if (user?.id && selectedTextIdRef.current) {
      completeTaskForText(user.id, selectedTextIdRef.current, 'shadowReading', {
        done: true,
        sentencesLooped: shadowedSentencesRef.current.size,
        totalSentences: sentences.length,
      }).catch(() => {});
      setChecklistKey(k => k + 1);
    }
  }

  function handleSentenceLoop(wordIdx) {
    const sentence = findSentenceForWord(sentences, wordIdx);
    if (!sentence || !hasAudio) return;

    if (loopSentenceIdx === sentence.sentenceIdx) {
      setLoopSentenceIdx(null);
    } else {
      trackShadowedSentence(sentence.sentenceIdx);
      setLoopSentenceIdx(sentence.sentenceIdx);
      trackActivity('sentence_loop');
      const audio = audioRef.current;
      if (audio) {
        audio.currentTime = getLoopStart(sentence.sentenceIdx);
        audio.play();
        setIsPlaying(true);
      }
    }
  }

  function handleLoopByIndex(sentenceIdx) {
    const sentence = sentences[sentenceIdx];
    if (!sentence || !hasAudio) return;

    if (loopSentenceIdx === sentenceIdx) {
      setLoopSentenceIdx(null);
    } else {
      trackShadowedSentence(sentenceIdx);
      setLoopSentenceIdx(sentenceIdx);
      trackActivity('sentence_loop');
      const audio = audioRef.current;
      if (audio) {
        audio.currentTime = getLoopStart(sentenceIdx);
        audio.play();
        setIsPlaying(true);
      }
    }
  }

  function handleClearLoop() {
    setLoopSentenceIdx(null);
  }

  function handleReplaySentence() {
    const idx = loopSentenceIdx ?? Math.max(0, currentSentenceIdx);
    const sentence = sentences[idx];
    if (!sentence || !hasAudio) return;
    loopRepeatRef.current = false;
    setSentencePlayMode(null);
    trackShadowedSentence(idx);
    shadowRepeatModeRef.current = true;
    setShadowRepeatActive(true);
    setLoopSentenceIdx(idx);
    const audio = audioRef.current;
    if (audio) {
      audio.currentTime = getLoopStart(idx);
      audio.play();
      setIsPlaying(true);
    }
  }

  function handleShadowPrev() {
    const idx = loopSentenceIdx ?? Math.max(0, currentSentenceIdx);
    const prev = Math.max(0, idx - 1);
    const wasPlaying = isPlaying;
    loopRepeatRef.current = false;
    setSentencePlayMode(null);
    setShadowRepeatActive(false);
    if (wasPlaying) {
      shadowRepeatModeRef.current = false;
    }
    trackShadowedSentence(prev);
    setLoopSentenceIdx(prev);
    const audio = audioRef.current;
    if (audio) {
      audio.currentTime = getLoopStart(prev);
      if (wasPlaying) {
        audio.play();
      }
    }
  }

  function handleShadowNext() {
    const idx = loopSentenceIdx ?? Math.max(0, currentSentenceIdx);
    const next = Math.min(sentences.length - 1, idx + 1);
    const audio = audioRef.current;
    if (!audio) return;
    loopRepeatRef.current = false;
    setSentencePlayMode(null);
    setShadowRepeatActive(false);
    if (isPlaying) {
      shadowRepeatModeRef.current = false;
    }
    trackShadowedSentence(next);
    setLoopSentenceIdx(next);
    audio.currentTime = getLoopStart(next);
    if (isPlaying) {
      audio.play();
    }
  }

  // ── Full-text recording controls (Record & Review) ────────────────────────────

  async function handleStartRecording() {
    setSaveError(null);
    if (audioRef.current && !audioRef.current.paused) {
      audioRef.current.pause();
      setIsPlaying(false);
    }
    await recorder.startRecording();
    setRecordingMode('recording');
    setRecordingElapsed(0);
    elapsedTimerRef.current = setInterval(() => {
      setRecordingElapsed(recorder.getElapsedSeconds());
    }, 500);
  }

  function handleStopRecording() {
    recorder.stopRecording();
    if (elapsedTimerRef.current) { clearInterval(elapsedTimerRef.current); elapsedTimerRef.current = null; }
    setRecordingMode('review');
    if (audioRef.current) { audioRef.current.pause(); setIsPlaying(false); }
  }

  function handleListenBack() {
    if (playbackRef.current) {
      playbackRef.current.pause();
      playbackRef.current = null;
      setPlaybackPlaying(false);
      return;
    }
    if (recorder.audioUrl) {
      const a = new Audio(recorder.audioUrl);
      a.onended = () => { playbackRef.current = null; setPlaybackPlaying(false); };
      playbackRef.current = a;
      setPlaybackPlaying(true);
      a.play().catch(() => { setPlaybackPlaying(false); });
    }
  }

  async function handleSaveRecording() {
    if (!recorder.audioBlob || !user?.id) return;
    setSaving(true);
    setSaveError(null);
    const textId = selectedTextIdRef.current;
    try {
      const storagePath = `${user.id}/${textId}.webm`;

      const { error: uploadError } = await supabase.storage
        .from('student-recordings')
        .upload(storagePath, recorder.audioBlob, {
          contentType: 'audio/webm',
          upsert: true,
        });
      if (uploadError) throw uploadError;

      const { error: dbError } = await supabase
        .from('student_recordings')
        .upsert({
          user_id: user.id,
          text_id: textId,
          storage_path: storagePath,
          duration_seconds: recordingElapsed,
          playback_rate: playbackRate,
        }, { onConflict: 'user_id,text_id' });
      if (dbError) throw dbError;
    } catch (err) {
      setSaveError('Save failed — try again');
      setSaving(false);
      return;
    }
    await completeTaskForText(user.id, textId, 'recordAudio').catch(() => {});
    setChecklistKey(k => k + 1);
    if (playbackRef.current) { playbackRef.current.pause(); playbackRef.current = null; setPlaybackPlaying(false); }
    recorder.clearRecording();
    setRecordingMode('idle');
    setSaving(false);
    setHasRecording(true);
    setAssessmentStatus(null);
    setAssessmentError(null);
    setAssessmentData(null);
    setWordAssessmentMap(null);
  }

  async function handleAnalyze(audioBlob) {
    if (!user?.id || !selectedText?.body) return;
    const textId = selectedTextIdRef.current;

    setRecordingMode('idle');
    setAssessmentStatus('processing');
    setAssessmentError(null);
    setAnalysisProgress(0);

    await new Promise(r => setTimeout(r, 100));

    let blob = audioBlob || null;
    let storagePath;

    if (blob) {
      storagePath = `${user.id}/${textId}.webm`;
      try {
        await supabase.storage
          .from('student-recordings')
          .upload(storagePath, blob, { contentType: 'audio/webm', upsert: true });

        await supabase
          .from('student_recordings')
          .upsert({
            user_id: user.id,
            text_id: textId,
            storage_path: storagePath,
            duration_seconds: recordingElapsed,
            playback_rate: 1.0,
          }, { onConflict: 'user_id,text_id' });

        setHasRecording(true);
      } catch (err) {
        setAssessmentStatus('error');
        setAssessmentError(err.message);
        return;
      }
    } else {
      const { data: rec } = await supabase
        .from('student_recordings')
        .select('storage_path')
        .eq('user_id', user.id)
        .eq('text_id', textId)
        .single();
      if (!rec) { setAssessmentStatus('error'); setAssessmentError('No recording found'); return; }
      storagePath = rec.storage_path;

      const { data: downloaded } = await supabase.storage
        .from('student-recordings')
        .download(storagePath);
      if (!downloaded) { setAssessmentStatus('error'); setAssessmentError('Could not download recording'); return; }
      blob = downloaded;
    }

    try {
      const result = await runRecordingAssessment({
        userId: user.id,
        textId,
        fullText: selectedText.body,
        audioBlob: blob,
        storagePath,
        supabase,
        onProgress: (p) => setAnalysisProgress(p),
      });

      if (result.success) {
        if (selectedTextIdRef.current !== textId) return;
        setAssessmentData(result.assessmentData);
        setWordAssessmentMap(buildWordAssessmentMap(result.assessmentData, sentences));
        setAssessmentStatus('complete');
        setAssessmentError(null);
        if (result.phonemeSession) {
          setPhonemeSession(result.phonemeSession);
          const sessions = await getPhonemeSessionsForText(supabase, user.id, textId);
          if (selectedTextIdRef.current === textId) setPhonemeHistory(sessions);
        }
        setAnalysisProgress(1);
        await completeTaskForText(user.id, textId, 'recordAudio').catch(() => {});
        setChecklistKey(k => k + 1);
      } else {
        setAssessmentStatus('error');
        setAssessmentError(result.error);
      }
    } catch (err) {
      setAssessmentStatus('error');
      setAssessmentError(err.message);
    }

    recorder.clearRecording();
  }

  function handleDiscardRecording() {
    if (playbackRef.current) { playbackRef.current.pause(); playbackRef.current = null; setPlaybackPlaying(false); }
    recorder.clearRecording();
    setRecordingMode('idle');
    setSaveError(null);
  }


  // ── Sentence-loop ephemeral recording (Shadow Read) ───────────────────────────

  async function handleStartLoopRecording() {
    await loopRecorder.startRecording();
    setLoopRecordingMode('recording');
  }

  function handleStopLoopRecording() {
    loopRecorder.stopRecording();
    setLoopRecordingMode('playback');
  }

  function handlePlayLoopRecording() {
    if (loopPlaybackRef.current) { loopPlaybackRef.current.pause(); loopPlaybackRef.current = null; }
    if (loopRecorder.audioUrl) {
      const a = new Audio(loopRecorder.audioUrl);
      loopPlaybackRef.current = a;
      a.onended = () => { loopPlaybackRef.current = null; };
      a.play().catch(() => {});
    }
  }

  function handleDiscardLoopRecording() {
    if (loopPlaybackRef.current) { loopPlaybackRef.current.pause(); loopPlaybackRef.current = null; }
    loopRecorder.clearRecording();
    setLoopRecordingMode('idle');
  }

  useEffect(() => {
    handleDiscardLoopRecording();
  }, [loopSentenceIdx]);

  // ── Shadow read pronunciation feedback ─────────────────────────────────────────

  function buildShadowWordAssessmentMap(feedbackMap) {
    const combined = new Map();
    for (const sentenceMap of feedbackMap.values()) {
      for (const [refIdx, assessment] of sentenceMap) {
        combined.set(refIdx, assessment);
      }
    }
    return combined;
  }

  async function handleRequestShadowFeedback() {
    const sentIdx = loopSentenceIdx;
    if (sentIdx == null || !loopRecorder.audioBlob || !selectedText?.body) return;
    const sentence = sentences[sentIdx];
    if (!sentence) return;

    setShadowFeedbackLoading(true);
    try {
      const wordPositions = getWordPositions(selectedText.body);
      const refText = extractChunkText(selectedText.body, wordPositions, sentence.firstWordIdx, sentence.lastWordIdx);
      const result = await assessSentencePronunciation({
        audioBlob: loopRecorder.audioBlob,
        referenceText: refText,
        firstWordIdx: sentence.firstWordIdx,
        lastWordIdx: sentence.lastWordIdx,
        supabase,
        userId: user?.id,
        textId: selectedTextId,
      });

      setShadowFeedbackMap(prev => {
        const next = new Map(prev);
        next.set(sentIdx, result.map);
        setWordAssessmentMap(buildShadowWordAssessmentMap(next));
        return next;
      });
    } catch (err) {
      console.error('Shadow feedback error:', err);
    } finally {
      setShadowFeedbackLoading(false);
    }
  }

  function handleClearShadowFeedback(sentIdx) {
    setShadowFeedbackMap(prev => {
      const next = new Map(prev);
      next.delete(sentIdx);
      setWordAssessmentMap(next.size > 0 ? buildShadowWordAssessmentMap(next) : null);
      return next;
    });
  }

  async function handleStartFresh() {
    if (!user?.id || !selectedTextId) return;
    await resetChapterRecording(user.id, selectedTextId);
    setHasRecording(false);
    setAssessmentStatus(null);
    setAssessmentError(null);
    setAssessmentData(null);
    setWordAssessmentMap(null);
    setPhonemeSession(null);
    setAnalysisProgress(null);
  }

  // ── Word click / popup ────────────────────────────────────────────────────────

  const popupSentence = useMemo(() => {
    if (!popup || !sentences.length) return null;
    return findSentenceForWord(sentences, popup.token.wordIdx);
  }, [popup, sentences]);

  function startPopupSentencePlay(mode) {
    const s = popupSentence;
    if (!s || !hasAudio || s.startTime == null) return;
    loopRepeatRef.current = mode === 'loop';
    popupPlayActiveRef.current = true;
    setSentencePlayMode(mode);
    setLoopSentenceIdx(s.sentenceIdx);
    trackActivity(mode === 'loop' ? 'sentence_loop' : 'audio_play');
    const audio = audioRef.current;
    if (audio) {
      audio.currentTime = getLoopStart(s.sentenceIdx);
      audio.play();
      setIsPlaying(true);
    }
  }

  function stopPopupSentencePlay() {
    loopRepeatRef.current = false;
    popupPlayActiveRef.current = false;
    setSentencePlayMode(null);
    setLoopSentenceIdx(null);
    const audio = audioRef.current;
    if (audio && !audio.paused) { audio.pause(); setIsPlaying(false); }
  }

  function handleClosePopup() {
    if (sentencePlayMode) stopPopupSentencePlay();
    setPopup(null);
  }

  const handleWordClick = useCallback((token, position) => {
    if (popupPlayActiveRef.current) stopPopupSentencePlay();
    if (audioRef.current && !audioRef.current.paused && hasAudio) {
      audioRef.current.pause();
      setIsPlaying(false);
    }
    const fromNav = navigatingRef.current;
    const navView = navViewRef.current;
    navigatingRef.current = false;
    navViewRef.current = null;
    setPopup({ token, position, fromNav, navView });
    recordEncounter(token);
    // Below the panel breakpoint the sheet covers the lower viewport — lift the tapped word above it.
    if (window.innerWidth < 1024 && scrollContainerRef.current) {
      const delta = position.y - window.innerHeight * 0.28;
      if (Math.abs(delta) > 24) {
        scrollContainerRef.current.scrollBy({ top: delta, behavior: 'smooth' });
      }
    }
  }, [hasAudio, sentences]);

  const handleNavigate = useCallback((direction, mode = 'word', restoreView = null) => {
    if (!popup) return;
    const container = scrollContainerRef.current;
    if (!container) return;

    const isTranslate = glossOverlayActive && !!popup.token.syntaxGloss;
    let targetEl;

    if (mode === 'sentence' && !isTranslate) {
      // Zoomed to the phrase/sentence tab: step whole sentences, land on the first word.
      if (!popupSentence) return;
      const target = sentences[popupSentence.sentenceIdx + direction];
      if (!target) return;
      targetEl = container.querySelector(`[data-widx="${target.firstWordIdx}"]`);
    } else if (isTranslate) {
      const glossSpans = Array.from(container.querySelectorAll('[data-gloss-seq]'));
      glossSpans.sort((a, b) => Number(a.dataset.glossSeq) - Number(b.dataset.glossSeq));
      const currentWordEl = container.querySelector(`[data-widx="${popup.token.wordIdx}"]`);
      const currentGloss = currentWordEl?.closest('[data-gloss-seq]');
      if (!currentGloss) return;
      const currentSeq = Number(currentGloss.dataset.glossSeq);
      const nextSeq = currentSeq + direction;
      const nextGloss = glossSpans.find(el => Number(el.dataset.glossSeq) === nextSeq);
      if (!nextGloss) return;
      targetEl = nextGloss.querySelector('[data-widx]');
    } else {
      const wordEls = Array.from(container.querySelectorAll('[data-widx]'));
      wordEls.sort((a, b) => Number(a.dataset.widx) - Number(b.dataset.widx));
      const currentPos = wordEls.findIndex(el => Number(el.dataset.widx) === popup.token.wordIdx);
      const nextPos = currentPos + direction;
      if (nextPos < 0 || nextPos >= wordEls.length) return;
      targetEl = wordEls[nextPos];
    }

    if (!targetEl) return;
    const containerRect = container.getBoundingClientRect();
    const targetRect = targetEl.getBoundingClientRect();
    if (targetRect.top < containerRect.top || targetRect.bottom > containerRect.bottom) {
      targetEl.scrollIntoView({ block: 'center', behavior: 'instant' });
    }
    navigatingRef.current = true;
    navViewRef.current = restoreView;
    targetEl.click();
  }, [popup, glossOverlayActive, popupSentence, sentences]);

  function handleResumeAudio() {
    loopRepeatRef.current = false;
    setSentencePlayMode(null);
    setLoopSentenceIdx(null);
    setPopup(null);
    if (audioRef.current) {
      audioRef.current.play();
      setIsPlaying(true);
    }
  }

  function handleOpenCardCreator() {
    if (!popup) return;
    if (sentencePlayMode) stopPopupSentencePlay();
    const { token } = popup;
    if (token.structure) {
      const egp = token.structure.egp || {};
      setCardCreator({
        word: token.raw,
        lemma: token.lemma,
        cefr: token.structure.override_cefr || egp.level || token.cefr,
        sentence: token.sentence || '',
        isStructure: true,
        structureData: token.structure,
      });
    } else {
      setCardCreator({
        word: token.raw,
        lemma: token.lemma,
        cefr: token.cefr,
        sentence: token.sentence || '',
      });
    }
    setPopup(null);
  }

  // ── Render control strip for active tool set ──────────────────────────────────

  function renderControlStrip() {
    if (toolSet === 'assignments') return null;

    if (toolSet === 'listen' && hasAudio) {
      return (
        <ListenReadStrip
          isPlaying={isPlaying}
          currentTime={currentTime}
          duration={duration}
          playbackRate={playbackRate}
          onPlayPause={handlePlayPause}
          onSeek={handleSeek}
          onSpeedChange={handleSpeedChange}
        />
      );
    }

    if (toolSet === 'shadow' && hasAudio) {
      return (
        <ShadowReadStrip
          isPlaying={isPlaying}
          playbackRate={playbackRate}
          loopSentenceIdx={loopSentenceIdx}
          currentSentenceIdx={currentSentenceIdx}
          sentences={sentences}
          shadowRepeatActive={shadowRepeatActive}
          onPlayPause={handlePlayPause}
          onReplay={handleReplaySentence}
          onPrev={handleShadowPrev}
          onNext={handleShadowNext}
          onSpeedChange={handleSpeedChange}
          loopRecordingMode={loopRecordingMode}
          loopRecorderAudioUrl={loopRecorder.audioUrl}
          onStartLoopRecording={handleStartLoopRecording}
          onStopLoopRecording={handleStopLoopRecording}
          onPlayLoopRecording={handlePlayLoopRecording}
          onDiscardLoopRecording={handleDiscardLoopRecording}
          sentenceFeedback={(() => {
            const accMap = new Map();
            for (const [sIdx, sentMap] of shadowFeedbackMap) {
              const scores = [...sentMap.values()]
                .filter(a => a.type !== 'omission')
                .map(a => displayScore(a))
                .filter(s => s != null);
              if (scores.length > 0) accMap.set(sIdx, Math.round(scores.reduce((a, b) => a + b, 0) / scores.length));
            }
            return accMap;
          })()}
          feedbackLoading={shadowFeedbackLoading}
          onRequestFeedback={handleRequestShadowFeedback}
          onClearFeedback={handleClearShadowFeedback}
          l1={l1}
        />
      );
    }

    if (toolSet === 'record') {
      return (
        <RecordReviewStrip
          recordingMode={recordingMode}
          recordingElapsed={recordingElapsed}
          onStartRecording={handleStartRecording}
          onStopRecording={handleStopRecording}
          onListenBack={handleListenBack}
          onSaveRecording={handleSaveRecording}
          onDiscardRecording={handleDiscardRecording}
          saving={saving}
          saveError={saveError}
          recorderError={recorder.error}
          audioBlobReady={!!recorder.audioBlob}
          l1={l1}
          hasRecording={hasRecording}
          assessmentStatus={assessmentStatus}
          assessmentError={assessmentError}
          assessmentData={assessmentData}
          onAnalyze={() => handleAnalyze(recorder.audioBlob)}
          onStartFresh={handleStartFresh}
          analysisProgress={analysisProgress}
          playbackPlaying={playbackPlaying}
          onShowPhonemeReport={() => setShowPhonemeReport(true)}
          phonemeSession={phonemeSession}
          previousSession={phonemeHistory.length >= 2 ? phonemeHistory[phonemeHistory.length - 2] : null}
          preFlightStatus="idle"
          preFlightCondition={null}
          preFlightLevel={0}
          onCalibrate={() => {}}
          onDismissPreFlight={() => {}}
        />
      );
    }

    if (!hasAudio) {
      return (
        <div className="border-t border-gray-100 px-4 py-2 flex items-center justify-between text-xs text-gray-400">
          <span>{Object.keys(encounters).length} {getUILabel('wordsEncountered', l1)}</span>
          <span>{getUILabel('clickToLookUp', l1)}</span>
        </div>
      );
    }

    return null;
  }

  return (
    <div className="flex h-full">
      <div className="flex flex-col h-full flex-1 min-w-0">
      <TextSelector
        texts={selectorTexts}
        selectedId={selectedTextId}
        onSelect={(id) => { setSelectedTextId(id); setPopup(null); }}
      />

      <div className="flex-1 overflow-y-auto" ref={scrollContainerRef}>
        {toolSet === 'assignments' ? (
          <div className="max-w-3xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
            <ToolSetSelector
              active={toolSet}
              onSelect={(id) => setToolSet(id)}
              hasAudio={hasAudio}
              hasSyntaxGlosses={hasSyntaxGlosses}
              isEnrolled={isEnrolled}
              assignmentCount={pendingAssignmentCount}
              l1={l1}
            />
            <div className="mt-4">
              <AssignmentsDashboard
                userId={user?.id}
                refreshKey={checklistKey}
                onSelectText={(id) => { setSelectedTextId(id); setToolSet('listen'); setPopup(null); }}
                l1={l1}
              />
            </div>
          </div>
        ) : (
        <div className="max-w-2xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
          {selectedText && (
            <>
              <div className="mb-6 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2 sm:gap-4">
                <div>
                  <h2 className="text-xl sm:text-2xl font-semibold text-gray-900">
                    {selectedText.title}
                  </h2>
                  <p className="text-sm text-gray-500 mt-1">
                    {selectedText.author} · {selectedText.cefr || selectedText.cefrEstimate}
                  </p>
                </div>
                <ToolSetSelector
                  active={toolSet}
                  onSelect={(id) => setToolSet(id)}
                  hasAudio={hasAudio}
                  hasSyntaxGlosses={hasSyntaxGlosses}
                  isEnrolled={isEnrolled}
                  assignmentCount={pendingAssignmentCount}
                  l1={l1}
                />
              </div>

              <TextDisplay
                text={selectedText.body}
                onWordClick={handleWordClick}
                encounters={encounters}
                currentWordIdx={currentWordIdx}
                currentSentenceIdx={currentSentenceIdx}
                loopSentenceIdx={loopSentenceIdx}
                sentences={sentences}
                manifest={bookManifest}
                showStructures={showStructures}
                syntaxGlosses={chapterGlosses}
                translationMode={glossOverlayActive}
                glossUnderline={false}
                images={selectedText.images}
                l1={l1}
                l2={textL2}
                wordAssessmentMap={(toolSet === 'record' || toolSet === 'shadow') ? wordAssessmentMap : null}
                textSize={textSize}
                endpointWordIdx={null}
                popupWordIdx={popup?.token?.wordIdx ?? null}
              />

              {chapterNav && (
                <div className="mt-8 pt-6 border-t border-gray-200 flex items-center justify-between">
                  <div>
                    {chapterNav.prev ? (
                      <button
                        onClick={() => { setSelectedTextId(chapterNav.prev.id); setPopup(null); scrollContainerRef.current?.scrollTo(0, 0); }}
                        className="text-sm text-gray-500 hover:text-gray-800 flex items-center gap-1"
                      >
                        <span>&larr;</span> {chapterNav.prev.title}
                      </button>
                    ) : (
                      <button
                        onClick={() => navigate(`/book/${chapterNav.bookId}`)}
                        className="text-sm text-gray-500 hover:text-gray-800 flex items-center gap-1"
                      >
                        <span>&larr;</span> {getUILabel('allChapters', l1)}
                      </button>
                    )}
                  </div>
                  <span className="text-xs text-gray-400">
                    {chapterNav.current} / {chapterNav.total}
                  </span>
                  <div>
                    {chapterNav.next ? (
                      <button
                        onClick={() => { setSelectedTextId(chapterNav.next.id); setPopup(null); scrollContainerRef.current?.scrollTo(0, 0); }}
                        className="text-sm text-gray-500 hover:text-gray-800 flex items-center gap-1"
                      >
                        {chapterNav.next.title} <span>&rarr;</span>
                      </button>
                    ) : (
                      <button
                        onClick={() => navigate(`/book/${chapterNav.bookId}`)}
                        className="text-sm text-gray-500 hover:text-gray-800 flex items-center gap-1"
                      >
                        {getUILabel('allChapters', l1)} <span>&rarr;</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
        )}
      </div>

      {hasAudio && (
        <audio
          ref={audioRef}
          src={selectedText.audioUrl}
          onTimeUpdate={handleTimeUpdate}
          onEnded={() => {
            setIsPlaying(false);
            setCurrentWordIdx(-1);
            setCurrentSentenceIdx(-1);
            if (user?.id && selectedTextIdRef.current) {
              completeTaskForText(user.id, selectedTextIdRef.current, 'readingPass')
                .then(() => setChecklistKey(k => k + 1));
            }
          }}
          onLoadedMetadata={() => setDuration(audioRef.current?.duration || 0)}
          preload="auto"
        />
      )}

      <div ref={controlStripRef}>{renderControlStrip()}</div>
      </div>

      {popup && (
        <WordPopup
          word={popup.token.raw}
          cefr={popup.token.cefr}
          lemma={popup.token.lemma}
          via={popup.token.via}
          position={popup.position}
          bottomOffset={controlStripHeight}
          onClose={handleClosePopup}
          onResumeAudio={hasAudio && audioRef.current && audioRef.current.paused ? handleResumeAudio : null}
          onAddFlashcard={handleOpenCardCreator}
          particle={popup.token.particle || null}
          structure={popup.token.structure || null}
          manifest={bookManifest}
          syntaxGloss={popup.token.syntaxGloss || null}
          l1={l1}
          l2={textL2}
          pinyin={popup.token.pinyin || null}
          inContextEn={popup.token.en || null}
          hsk={popup.token.hsk ?? null}
          assessmentInfo={(toolSet === 'record' || toolSet === 'shadow') ? (wordAssessmentMap?.get(popup.token.wordIdx) || null) : null}
          toolSet={toolSet}
          translationMode={glossOverlayActive}
          sentence={popup.token.sentence || null}
          hasSentenceAudio={hasAudio && !!popupSentence && popupSentence.startTime != null}
          sentencePlayMode={sentencePlayMode}
          isPlaying={isPlaying}
          onListenSentence={() => startPopupSentencePlay('listen')}
          onLoopSentence={() => startPopupSentencePlay('loop')}
          onStopSentence={stopPopupSentencePlay}
          navView={popup.navView || null}
          onNavigatePrev={(mode, restoreView) => handleNavigate(-1, mode, restoreView)}
          onNavigateNext={(mode, restoreView) => handleNavigate(1, mode, restoreView)}
          fromNav={popup.fromNav}
        />
      )}

      {cardCreator && (
        <CardCreator
          word={cardCreator.word}
          lemma={cardCreator.lemma}
          cefr={cardCreator.cefr}
          sentence={cardCreator.sentence}
          textId={selectedTextId}
          textTitle={selectedText?.title}
          isStructure={cardCreator.isStructure || false}
          structureData={cardCreator.structureData || null}
          l1={l1}
          onClose={() => setCardCreator(null)}
          onCreated={() => {
            if (user?.id && selectedTextId) {
              completeTaskForText(user.id, selectedTextId, 'flashcards')
                .then(() => setChecklistKey(k => k + 1));
            }
          }}
        />
      )}

      {showPhonemeReport && (
        <PhonemeSummaryReport
          phonemeSession={phonemeSession}
          phonemeHistory={phonemeHistory}
          phonemeWordExamples={assessmentData?.azure_word_scores ? buildPhonemeWordExamples(assessmentData.azure_word_scores) : null}
          l1={l1}
          onClose={() => setShowPhonemeReport(false)}
        />
      )}
    </div>
  );
}
