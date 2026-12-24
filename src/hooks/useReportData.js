import { useMemo, useCallback } from 'react';

function median(arr) {
  if (arr.length === 0) return null;
  const sorted = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

const WEAK_PHONEME_THRESHOLD = 50;
const WEAK_PHONEME_MIN_SESSIONS = 1;

export default function useReportData({
  students,
  allTexts,
  books,
  fluencySessions,
  pronunciationAssessments,
  phonemeSessions,
  srsCards,
  exerciseResults,
  lastActivity,
  bookFilter,
}) {
  const textBookMap = useMemo(() => {
    const map = {};
    for (const t of allTexts) {
      if (t.book_id) map[t.id] = t.book_id;
    }
    return map;
  }, [allTexts]);

  const bookChapters = useMemo(() => {
    const map = {};
    for (const t of allTexts) {
      if (t.book_id) {
        if (!map[t.book_id]) map[t.book_id] = [];
        map[t.book_id].push(t);
      }
    }
    for (const id of Object.keys(map)) {
      map[id].sort((a, b) => (a.chapter_order ?? 0) - (b.chapter_order ?? 0));
    }
    return map;
  }, [allTexts]);

  const bookMap = useMemo(() => {
    const map = {};
    for (const b of books) map[b.id] = b;
    return map;
  }, [books]);

  // Every dated engagement event, per student: reading sessions, pronunciation
  // assessments, phoneme sessions, and exercises. This replaces the old
  // assignment-based scoping — a book/chapter is "in scope" when the student
  // has actually engaged with it.
  const engagementByStudent = useMemo(() => {
    const map = {};
    const push = (uid, textId, date) => {
      if (!uid || !textId) return;
      if (!map[uid]) map[uid] = [];
      map[uid].push({ textId, date: date || null });
    };
    for (const f of fluencySessions) push(f.user_id, f.text_id, f.session_date);
    for (const a of pronunciationAssessments) push(a.user_id, a.text_id, a.processed_at);
    for (const ps of phonemeSessions) push(ps.user_id, ps.text_id, ps.session_date);
    for (const er of exerciseResults || []) push(er.user_id, er.text_id, er.completed_at);
    return map;
  }, [fluencySessions, pronunciationAssessments, phonemeSessions, exerciseResults]);

  // Books any enrolled student has engaged with (drives the book selector).
  const engagedBookIds = useMemo(() => {
    const ids = new Set();
    for (const uid of Object.keys(engagementByStudent)) {
      for (const e of engagementByStudent[uid]) {
        const b = textBookMap[e.textId];
        if (b) ids.add(b);
      }
    }
    return ids;
  }, [engagementByStudent, textBookMap]);

  // Most recent engagement date per book, for one student (sorted desc keys).
  const bookRecencyFor = useCallback((sid) => {
    const latest = {};
    for (const e of engagementByStudent[sid] || []) {
      const b = textBookMap[e.textId];
      if (!b || !e.date) continue;
      if (!latest[b] || e.date > latest[b]) latest[b] = e.date;
    }
    return latest;
  }, [engagementByStudent, textBookMap]);

  // The student's current book = the book of their most recent engagement.
  const currentBookFor = useCallback((sid) => {
    const latest = bookRecencyFor(sid);
    let best = null;
    let bestDate = '';
    for (const [b, d] of Object.entries(latest)) {
      if (d > bestDate) { bestDate = d; best = b; }
    }
    return best;
  }, [bookRecencyFor]);

  const rosterRows = useMemo(() => {
    return students.map(student => {
      const sid = student.id;
      const bookId = bookFilter || currentBookFor(sid);
      const chapters = bookId ? (bookChapters[bookId] || []) : [];
      const chapterIds = new Set(chapters.map(c => c.id));

      const paByText = mostRecentByTextIdMap(
        pronunciationAssessments.filter(a => a.user_id === sid),
        'processed_at'
      );
      const flByText = mostRecentByTextIdMap(
        fluencySessions.filter(f => f.user_id === sid),
        'session_date'
      );

      const wpmValues = [];
      const accuracyValues = [];
      const fluencyValues = [];
      for (const ch of chapters) {
        const pa = paByText[ch.id];
        const fl = flByText[ch.id];
        const wpm = pa?.wpm ?? fl?.wpm ?? null;
        wpmValues.push(wpm != null ? Math.round(wpm) : null);
        accuracyValues.push(pa?.overall_accuracy != null ? Math.round(pa.overall_accuracy) : null);
        fluencyValues.push(pa?.azure_fluency_score != null ? Math.round(pa.azure_fluency_score) : null);
      }

      const studentPhonemes = phonemeSessions.filter(
        ps => ps.user_id === sid && chapterIds.has(ps.text_id)
      );
      const weakPhonemes = computeWeakPhonemes(studentPhonemes);

      const lastActiveIso = lastActivity?.[sid] || null;
      const lastActiveTs = lastActiveIso ? new Date(lastActiveIso).getTime() : 0;

      return {
        studentId: sid,
        studentName: student.name,
        bookId,
        bookTitle: bookId ? (bookMap[bookId]?.title || bookId) : null,
        wpmValues,
        accuracyValues,
        fluencyValues,
        weakPhonemes,
        lastActive: lastActiveIso,
        lastActiveTs,
      };
    });
  }, [students, bookFilter, currentBookFor, bookChapters, bookMap, pronunciationAssessments, fluencySessions, phonemeSessions, lastActivity]);

  const getStudentReport = useCallback((studentId) => {
    const student = students.find(s => s.id === studentId);
    if (!student) return null;

    const sid = studentId;
    const studentCards = (srsCards || []).filter(c => c.user_id === sid);
    const now = new Date();

    const totalCards = studentCards.length;
    const masteredCards = studentCards.filter(c => (c.leitner_box || 1) >= 4).length;
    const overdueCards = studentCards.filter(c => c.next_review_date && new Date(c.next_review_date) <= now).length;
    const lastReviewDate = studentCards.reduce((latest, c) => {
      if (!c.last_review_date) return latest;
      return !latest || c.last_review_date > latest ? c.last_review_date : latest;
    }, null);
    const globalLeitner = [0, 0, 0, 0, 0];
    for (const c of studentCards) {
      const box = (c.leitner_box || 1) - 1;
      if (box >= 0 && box < 5) globalLeitner[box]++;
    }

    const allStudentPhonemes = phonemeSessions.filter(ps => ps.user_id === sid);
    const globalWeak = computeWeakPhonemes(allStudentPhonemes);

    // Books the student has engaged with, most recent first.
    const recency = bookRecencyFor(sid);
    const engagedBookList = Object.keys(recency)
      .filter(bookId => bookMap[bookId] && bookChapters[bookId])
      .sort((a, b) => (recency[b] || '').localeCompare(recency[a] || ''));

    const bookReports = engagedBookList.map(bookId => {
      const chapters = bookChapters[bookId];
      const chapterTextIds = new Set(chapters.map(ch => ch.id));

      const chapterAssessments = pronunciationAssessments.filter(
        a => a.user_id === sid && chapterTextIds.has(a.text_id)
      );
      const latestAcc = mostRecentByTextId(chapterAssessments, 'processed_at');
      const accSorted = sortByChapterOrder(latestAcc, allTexts);
      const accValues = accSorted.map(a => Math.round(a.overall_accuracy));
      const accLabels = accSorted.map(a => chapterLabel(a.text_id, chapters));

      const bookWpmByText = {};
      for (const a of latestAcc) {
        if (a.wpm != null) bookWpmByText[a.text_id] = a.wpm;
      }
      const chapterFluency = fluencySessions.filter(
        f => f.user_id === sid && chapterTextIds.has(f.text_id)
      );
      for (const f of chapterFluency) {
        if (!(f.text_id in bookWpmByText) && f.wpm != null) bookWpmByText[f.text_id] = f.wpm;
      }
      const wpmEntries = Object.entries(bookWpmByText).map(([text_id, wpm]) => ({ text_id, wpm }));
      const wpmSorted = sortByChapterOrder(wpmEntries, allTexts);
      const wpmValues = wpmSorted.map(e => e.wpm);
      const wpmLabels = wpmSorted.map(e => chapterLabel(e.text_id, chapters));

      const fluencyValues = accSorted.map(a => a.azure_fluency_score != null ? Math.round(a.azure_fluency_score) : null).filter(v => v != null);
      const fluencyLabels = accSorted.filter(a => a.azure_fluency_score != null).map(a => chapterLabel(a.text_id, chapters));

      const chapterPhonemes = allStudentPhonemes.filter(ps => chapterTextIds.has(ps.text_id));
      const phonemeHistogram = computePhonemeHistogram(chapterPhonemes);
      const phonemeGrowth = computePhonemeGrowth(chapterPhonemes);
      const confusionTrends = computeConfusionTrends(chapterPhonemes);

      const chapterExercises = (exerciseResults || []).filter(
        er => er.user_id === sid && chapterTextIds.has(er.text_id)
      );
      const exSorted = sortByChapterOrder(chapterExercises, allTexts);
      const exValues = exSorted.map(er => er.total > 0 ? Math.round((er.score / er.total) * 100) : 0);
      const exLabels = exSorted.map(er => chapterLabel(er.text_id, chapters));
      const exAvg = exValues.length > 0 ? Math.round(exValues.reduce((a, b) => a + b, 0) / exValues.length) : 0;

      const bookCards = studentCards.filter(c => chapterTextIds.has(c.text_id));
      const bookLeitner = [0, 0, 0, 0, 0];
      for (const c of bookCards) {
        const box = (c.leitner_box || 1) - 1;
        if (box >= 0 && box < 5) bookLeitner[box]++;
      }

      return {
        bookId,
        bookTitle: bookMap[bookId]?.title || bookId,
        lastActive: recency[bookId] || null,
        chapters: chapters.map(ch => ({
          textId: ch.id,
          label: ch.title || `Ch ${(ch.chapter_order ?? 0) + 1}`,
          chapterOrder: ch.chapter_order ?? 0,
        })),
        wpm: {
          values: wpmValues,
          labels: wpmLabels,
          median: median(wpmValues),
        },
        accuracy: {
          values: accValues,
          labels: accLabels,
          median: median(accValues),
        },
        fluency: {
          values: fluencyValues,
          labels: fluencyLabels,
          median: median(fluencyValues),
        },
        phonemes: {
          histogram: phonemeHistogram,
          growthTable: phonemeGrowth,
          confusionTrends,
        },
        exercises: {
          values: exValues,
          labels: exLabels,
          bookAvg: exAvg,
        },
        flashcards: {
          total: bookCards.length,
          mastered: bookCards.filter(c => (c.leitner_box || 1) >= 4).length,
          overdue: bookCards.filter(c => c.next_review_date && new Date(c.next_review_date) <= now).length,
          distribution: bookLeitner,
          cards: bookCards.map(c => ({
            word: c.word,
            box: c.leitner_box || 1,
            cefr: c.cefr,
            lastReview: c.last_review_date,
            overdue: c.next_review_date && new Date(c.next_review_date) <= now,
          })),
        },
      };
    });

    return {
      studentId: sid,
      studentName: student.name,
      global: {
        booksEngaged: String(engagedBookList.length),
        totalCards,
        masteredCards,
        overdueCards,
        lastReviewDate,
        leitnerDistribution: globalLeitner,
        weakPhonemes: globalWeak,
      },
      books: bookReports,
    };
  }, [students, srsCards, phonemeSessions, fluencySessions, pronunciationAssessments, exerciseResults, bookRecencyFor, bookChapters, bookMap, allTexts]);

  const getChapterDetail = useCallback((studentId, textId) => {
    const student = students.find(s => s.id === studentId);
    if (!student) return null;

    const text = allTexts.find(t => t.id === textId);
    if (!text) return null;

    const sid = studentId;

    const chapterAssessment = pronunciationAssessments
      .filter(a => a.user_id === sid && a.text_id === textId)
      .sort((a, b) => (a.processed_at || '').localeCompare(b.processed_at || ''));
    const latestAssessment = chapterAssessment.length > 0 ? chapterAssessment[chapterAssessment.length - 1] : null;

    const chapterFluency = fluencySessions
      .filter(f => f.user_id === sid && f.text_id === textId)
      .sort((a, b) => (a.session_date || '').localeCompare(b.session_date || ''));
    const latestFluency = chapterFluency.length > 0 ? chapterFluency[chapterFluency.length - 1] : null;
    const latestWpm = latestAssessment?.wpm ?? latestFluency?.wpm ?? null;

    const chapterPhonemes = phonemeSessions.filter(
      ps => ps.user_id === sid && ps.text_id === textId
    );
    const phonemeHistogram = computePhonemeHistogram(chapterPhonemes);
    const phonemeGrowth = computePhonemeGrowth(chapterPhonemes);
    const confusionTrends = computeConfusionTrends(chapterPhonemes);

    const chapterExercises = (exerciseResults || []).filter(
      er => er.user_id === sid && er.text_id === textId
    );
    const latestExercise = chapterExercises.length > 0
      ? chapterExercises.sort((a, b) => (b.completed_at || '').localeCompare(a.completed_at || ''))[0]
      : null;

    const chapterCards = (srsCards || []).filter(
      c => c.user_id === sid && c.text_id === textId
    );
    const leitnerDist = [0, 0, 0, 0, 0];
    for (const c of chapterCards) {
      const box = (c.leitner_box || 1) - 1;
      if (box >= 0 && box < 5) leitnerDist[box]++;
    }
    const now = new Date();

    return {
      studentId: sid,
      studentName: student.name,
      textId,
      chapterTitle: text.title || `Chapter ${(text.chapter_order ?? 0) + 1}`,
      bookId: text.book_id,
      fluency: latestWpm != null ? {
        wpm: latestWpm,
        date: latestAssessment?.processed_at || latestFluency?.session_date,
        wordsRead: latestAssessment?.words_read || latestFluency?.words_read,
      } : null,
      assessment: latestAssessment ? {
        accuracy: latestAssessment.overall_accuracy,
        fluency: latestAssessment.azure_fluency_score,
        prosody: latestAssessment.azure_prosody_score,
        completeness: latestAssessment.azure_completeness_score,
        processedAt: latestAssessment.processed_at,
      } : null,
      phonemes: {
        histogram: phonemeHistogram,
        growthTable: phonemeGrowth,
        confusionTrends,
        sessions: chapterPhonemes.map(ps => ({
          id: ps.id,
          sessionDate: ps.session_date,
          overallAccuracy: ps.overall_accuracy,
          fluencyScore: ps.fluency_score,
          wpm: ps.duration_seconds > 0 && ps.words_assessed > 0
            ? Math.round((ps.words_assessed / ps.duration_seconds) * 60)
            : null,
          wordsAssessed: ps.words_assessed,
        })).sort((a, b) => (a.sessionDate || '').localeCompare(b.sessionDate || '')),
      },
      exercise: latestExercise ? {
        score: latestExercise.score,
        total: latestExercise.total,
        pct: latestExercise.total > 0 ? Math.round((latestExercise.score / latestExercise.total) * 100) : 0,
        completedAt: latestExercise.completed_at,
        answers: latestExercise.answers || [],
      } : null,
      flashcards: {
        cards: chapterCards.map(c => ({
          word: c.word,
          box: c.leitner_box || 1,
          cefr: c.cefr,
          lastReview: c.last_review_date,
          overdue: c.next_review_date && new Date(c.next_review_date) <= now,
        })),
        total: chapterCards.length,
        mastered: chapterCards.filter(c => (c.leitner_box || 1) >= 4).length,
        overdue: chapterCards.filter(c => c.next_review_date && new Date(c.next_review_date) <= now).length,
        distribution: leitnerDist,
      },
    };
  }, [students, allTexts, fluencySessions, pronunciationAssessments, phonemeSessions, exerciseResults, srsCards]);

  return { rosterRows, getStudentReport, getChapterDetail, engagedBookIds };
}

function mostRecentByTextId(sessions, dateField) {
  const map = {};
  for (const s of sessions) {
    const existing = map[s.text_id];
    if (!existing || (s[dateField] && (!existing[dateField] || s[dateField] > existing[dateField]))) {
      map[s.text_id] = s;
    }
  }
  return Object.values(map);
}

function mostRecentByTextIdMap(sessions, dateField) {
  const map = {};
  for (const s of sessions) {
    if (!s.text_id) continue;
    const existing = map[s.text_id];
    if (!existing || (s[dateField] && (!existing[dateField] || s[dateField] > existing[dateField]))) {
      map[s.text_id] = s;
    }
  }
  return map;
}

function sortByChapterOrder(items, allTexts) {
  const orderMap = {};
  for (const t of allTexts) {
    orderMap[t.id] = t.chapter_order ?? 9999;
  }
  return [...items].sort((a, b) => {
    const textIdA = a.text_id;
    const textIdB = b.text_id;
    return (orderMap[textIdA] ?? 9999) - (orderMap[textIdB] ?? 9999);
  });
}

function chapterLabel(textId, chapters) {
  const ch = chapters.find(c => c.id === textId);
  if (!ch) return textId;
  return `${(ch.chapter_order ?? 0) + 1}`;
}

function computePhonemeHistogram(phonemeSessions) {
  const data = {};
  for (const ps of phonemeSessions) {
    const medians = ps.phoneme_medians || {};
    const date = ps.session_date;
    for (const [phoneme, val] of Object.entries(medians)) {
      if (!data[phoneme] || (date && (!data[phoneme].date || date > data[phoneme].date))) {
        data[phoneme] = { median: val, date };
      }
    }
  }
  return Object.entries(data).map(([phoneme, entry]) => ({
    phoneme,
    median: Math.round(entry.median),
  }));
}

function computePhonemeGrowth(phonemeSessions) {
  const data = {};
  for (const ps of phonemeSessions) {
    const medians = ps.phoneme_medians || {};
    const date = ps.session_date;
    for (const [phoneme, median] of Object.entries(medians)) {
      if (!data[phoneme]) data[phoneme] = [];
      data[phoneme].push({ median, date });
    }
  }
  return Object.entries(data).map(([phoneme, entries]) => {
    const sorted = entries.sort((a, b) => (a.date || '').localeCompare(b.date || ''));
    const first = Math.round(sorted[0].median);
    const current = Math.round(sorted[sorted.length - 1].median);
    return {
      phoneme,
      current,
      first,
      change: current - first,
      sessions: sorted.length,
      values: sorted.map(e => Math.round(e.median)),
    };
  });
}

function computeConfusionTrends(phonemeSessions) {
  const pairHistory = {};
  for (const ps of phonemeSessions) {
    const confusions = ps.phoneme_confusions;
    if (!confusions) continue;
    const date = ps.session_date;
    for (const [key, data] of Object.entries(confusions)) {
      if (!pairHistory[key]) pairHistory[key] = { expected: data.expected, alternate: data.alternate, entries: [] };
      pairHistory[key].entries.push({ gap: data.gap, date });
    }
  }
  return Object.entries(pairHistory)
    .filter(([, data]) => data.entries.length >= 2)
    .map(([key, data]) => {
      const sorted = data.entries.sort((a, b) => (a.date || '').localeCompare(b.date || ''));
      const first = sorted[0].gap;
      const current = sorted[sorted.length - 1].gap;
      return {
        key,
        expected: data.expected,
        alternate: data.alternate,
        current,
        first,
        change: current - first,
        sessions: sorted.length,
        values: sorted.map(e => e.gap),
        resolved: current < 0,
      };
    })
    .sort((a, b) => b.current - a.current);
}

function computeWeakPhonemes(phonemeSessions) {
  const phonemeData = {};
  for (const ps of phonemeSessions) {
    const medians = ps.phoneme_medians || {};
    for (const [phoneme, median] of Object.entries(medians)) {
      if (!phonemeData[phoneme]) phonemeData[phoneme] = [];
      phonemeData[phoneme].push(median);
    }
  }

  const weak = [];
  for (const [phoneme, scores] of Object.entries(phonemeData)) {
    if (scores.length < WEAK_PHONEME_MIN_SESSIONS) continue;
    const med = median(scores);
    if (med < WEAK_PHONEME_THRESHOLD) {
      weak.push({ phoneme, median: Math.round(med), sessions: scores.length });
    }
  }
  return weak.sort((a, b) => a.median - b.median);
}
