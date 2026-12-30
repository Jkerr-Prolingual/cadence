// Per-target-language proficiency leveling.
//
// English/Spanish readers use CEFR (A1–C1). Mandarin readers use HSK 3.0
// (levels 1–9, three bands). The reading view doesn't color words by level
// (that's a VocabFrontier feature Relato dropped), so this is used for the
// library's level badges/filters and the admin book form.

import { CEFR_LEVELS, CEFR_COLORS } from './wordUtils';

export const HSK_LEVELS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

// Beginner (1–3) → intermediate (4–6) → advanced (7–9), low→high hue ramp.
export const HSK_COLORS = {
  '1': '#22c55e', '2': '#10b981', '3': '#3b82f6',
  '4': '#6366f1', '5': '#a855f7', '6': '#d946ef',
  '7': '#f59e0b', '8': '#f97316', '9': '#ef4444',
};

const FALLBACK = '#6b7280';

/** The leveling system for a target language (L2). */
export function levelSystem(l2) {
  if (l2 === 'zh') {
    return {
      id: 'hsk',
      levels: HSK_LEVELS,
      color: (lvl) => HSK_COLORS[String(lvl)] || FALLBACK,
      label: (lvl) => (lvl ? `HSK ${lvl}` : ''),
      fieldLabel: 'HSK Level',
      defaultLevel: '3',
    };
  }
  return {
    id: 'cefr',
    levels: CEFR_LEVELS,
    color: (lvl) => CEFR_COLORS[lvl] || CEFR_COLORS.unclassified,
    label: (lvl) => lvl || '',
    fieldLabel: 'CEFR Estimate',
    defaultLevel: 'B1',
  };
}
