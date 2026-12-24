import { useState } from 'react';
import { accuracyColor, formatRelativeDate } from '../../lib/reportUtils';
import SparkBars from './SparkBars';

const COLUMNS = [
  { key: 'studentName', label: 'Student', align: 'left' },
  { key: 'lastActive', label: 'Last active', align: 'left' },
  { key: 'bookTitle', label: 'Book', align: 'left' },
  { key: 'wpm', label: 'WPM', align: 'left' },
  { key: 'accuracy', label: 'Accuracy', align: 'left' },
  { key: 'fluency', label: 'Fluency', align: 'left' },
  { key: 'weakPhonemes', label: 'Weak Phonemes', align: 'left' },
];

const STALE_MS = 3 * 24 * 60 * 60 * 1000;

function lastHeadline(values) {
  if (!Array.isArray(values)) return -Infinity;
  for (let i = values.length - 1; i >= 0; i--) {
    if (values[i] != null) return values[i];
  }
  return -Infinity;
}

function sortValue(row, key) {
  if (key === 'weakPhonemes') return row.weakPhonemes.length;
  if (key === 'lastActive') return row.lastActiveTs ?? 0;
  if (key === 'bookTitle') return row.bookTitle || '';
  if (key === 'studentName') return row.studentName || '';
  if (key === 'wpm') return lastHeadline(row.wpmValues);
  if (key === 'accuracy') return lastHeadline(row.accuracyValues);
  if (key === 'fluency') return lastHeadline(row.fluencyValues);
  return -Infinity;
}

export default function RosterTable({ rows, onSelectStudent }) {
  const [sortCol, setSortCol] = useState('lastActive');
  const [sortDir, setSortDir] = useState('desc');
  // Capture render-time "now" once (useState initializer is the sanctioned
  // place for an impure read) to flag students idle for 3+ days.
  const [nowTs] = useState(() => Date.now());

  function handleSort(key) {
    if (sortCol === key) {
      setSortDir(d => d === 'asc' ? 'desc' : 'asc');
    } else {
      setSortCol(key);
      setSortDir('asc');
    }
  }

  const sorted = [...rows].sort((a, b) => {
    const va = sortValue(a, sortCol);
    const vb = sortValue(b, sortCol);
    const cmp = typeof va === 'string' ? va.localeCompare(vb) : (va - vb);
    return sortDir === 'asc' ? cmp : -cmp;
  });

  return (
    <div className="overflow-x-auto border border-gray-200 rounded-lg">
      <table className="w-full text-sm">
        <thead>
          <tr className="bg-gray-50 border-b border-gray-200">
            {COLUMNS.map(col => (
              <th
                key={col.key}
                onClick={() => handleSort(col.key)}
                className={`px-3 py-2.5 font-medium text-gray-500 text-xs cursor-pointer hover:text-gray-700 select-none whitespace-nowrap text-${col.align}`}
              >
                {col.label}
                {sortCol === col.key && (
                  <span className="ml-1 text-gray-400">{sortDir === 'asc' ? '↑' : '↓'}</span>
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.map(row => (
            <tr
              key={row.studentId}
              onClick={() => onSelectStudent(row.studentId)}
              className="border-b border-gray-100 hover:bg-gray-50 cursor-pointer transition-colors"
            >
              <td className="px-3 py-2.5 font-medium text-gray-900 text-left whitespace-nowrap">
                {row.studentName}
              </td>

              {/* Last active */}
              <td className="px-3 py-2.5 text-left whitespace-nowrap">
                <LastActive
                  ts={row.lastActiveTs}
                  iso={row.lastActive}
                  stale={row.lastActiveTs > 0 && nowTs - row.lastActiveTs > STALE_MS}
                />
              </td>

              {/* Current book */}
              <td className="px-3 py-2.5 text-left">
                {row.bookTitle ? (
                  <span className="text-gray-600 text-xs">{row.bookTitle}</span>
                ) : (
                  <span className="text-gray-300 text-xs">—</span>
                )}
              </td>

              {/* WPM — neutral bars */}
              <td className="px-3 py-2.5 text-left">
                <SparkBars values={row.wpmValues} />
              </td>

              {/* Accuracy — colored bars */}
              <td className="px-3 py-2.5 text-left">
                <SparkBars values={row.accuracyValues} colorByAccuracy />
              </td>

              {/* Fluency — colored bars */}
              <td className="px-3 py-2.5 text-left">
                <SparkBars values={row.fluencyValues} colorByAccuracy />
              </td>

              {/* Weak phonemes */}
              <td className="px-3 py-2.5 text-left">
                <WeakPhonemesBadges phonemes={row.weakPhonemes} />
              </td>
            </tr>
          ))}
          {sorted.length === 0 && (
            <tr>
              <td colSpan={COLUMNS.length} className="px-3 py-8 text-center text-gray-400 text-sm">
                No students enrolled
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function LastActive({ ts, iso, stale }) {
  if (!ts) return <span className="text-gray-300 text-xs italic">never</span>;
  return (
    <span className={`text-xs ${stale ? 'text-amber-600' : 'text-gray-600'}`}>
      {formatRelativeDate(iso)}
      {stale && <span className="ml-1" title="No activity in 3+ days">⚠</span>}
    </span>
  );
}

function WeakPhonemesBadges({ phonemes, maxShow = 5 }) {
  if (!phonemes || phonemes.length === 0) {
    return <span className="text-gray-300 text-xs">—</span>;
  }
  const shown = phonemes.slice(0, maxShow);
  const overflow = phonemes.length - maxShow;
  return (
    <span className="flex flex-wrap gap-1">
      {shown.map(p => (
        <span
          key={p.phoneme}
          className="inline-block px-1.5 py-0.5 rounded text-xs font-medium"
          style={{ backgroundColor: accuracyColor(p.median) + '18', color: accuracyColor(p.median) }}
          title={`/${p.phoneme}/ — median ${p.median}, ${p.sessions} sessions`}
        >
          /{p.phoneme}/
        </span>
      ))}
      {overflow > 0 && (
        <span className="text-xs text-gray-400">+{overflow}</span>
      )}
    </span>
  );
}
