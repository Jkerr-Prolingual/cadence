// audit-storage.mjs — READ-ONLY Supabase Storage audit.
//
// Lists every storage bucket, totals size per bucket, and flags reclaimable
// "orphan" files:
//   • Temp pronunciation WAVs in `student-recordings` (shadow_*.wav,
//     *_fluency_chunk*.wav) — these should never persist; always safe to delete.
//   • Files in `curated-text-audio` whose id has no row in `curated_texts`.
//   • `.webm` recordings in `student-recordings` with no matching
//     `student_recordings.storage_path` row.
//
// This script DELETES NOTHING. It writes a report (JSON) listing the orphans so
// a separate, explicit cleanup step can consume it.
//
// Usage (PowerShell):
//   $env:SUPABASE_SERVICE_ROLE_KEY="<service-role-key>"; node scripts/audit-storage.mjs
// Usage (bash/git-bash):
//   SUPABASE_SERVICE_ROLE_KEY="<service-role-key>" node scripts/audit-storage.mjs
//
// SUPABASE_URL is read from env, or falls back to VITE_SUPABASE_URL in a local
// .env file. The service-role key bypasses RLS and is required to see every
// user's files and every DB row — keep it out of git (it never gets written to
// disk by this script).

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

// --- env loading (no dependency) ---------------------------------------------
function loadEnvFile(path) {
  if (!existsSync(path)) return;
  const text = readFileSync(path, 'utf8');
  for (const line of text.split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (!m) continue;
    const key = m[1];
    let val = m[2].trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = val;
  }
}
for (const f of ['.env', '.env.local', 'scripts/.env']) loadEnvFile(f);

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error('\nMissing credentials.');
  console.error('  SUPABASE_URL (or VITE_SUPABASE_URL in .env): ' + (SUPABASE_URL ? 'ok' : 'MISSING'));
  console.error('  SUPABASE_SERVICE_ROLE_KEY: ' + (SERVICE_KEY ? 'ok' : 'MISSING'));
  console.error('\nSet the service-role key and rerun, e.g. (PowerShell):');
  console.error('  $env:SUPABASE_SERVICE_ROLE_KEY="<key>"; node scripts/audit-storage.mjs\n');
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false },
});

// --- helpers -----------------------------------------------------------------
function fmtBytes(n) {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let i = -1;
  do { n /= 1024; i++; } while (n >= 1024 && i < units.length - 1);
  return `${n.toFixed(2)} ${units[i]}`;
}

const PAGE = 1000;

// Recursively list every object in a bucket. Returns [{ path, size }].
async function listAll(bucket, prefix = '') {
  const out = [];
  let offset = 0;
  while (true) {
    const { data, error } = await supabase.storage.from(bucket).list(prefix, {
      limit: PAGE,
      offset,
      sortBy: { column: 'name', order: 'asc' },
    });
    if (error) throw new Error(`list ${bucket}/${prefix}: ${error.message}`);
    if (!data || data.length === 0) break;

    for (const entry of data) {
      const full = prefix ? `${prefix}/${entry.name}` : entry.name;
      // Folders come back with id === null and no metadata.
      if (entry.id === null || entry.metadata == null) {
        const nested = await listAll(bucket, full);
        out.push(...nested);
      } else {
        out.push({ path: full, size: entry.metadata.size ?? 0 });
      }
    }
    if (data.length < PAGE) break;
    offset += PAGE;
  }
  return out;
}

// Fetch a full column from a table, paging past the 1000-row cap.
async function fetchColumn(table, column) {
  const values = new Set();
  let from = 0;
  while (true) {
    const { data, error } = await supabase
      .from(table)
      .select(column)
      .range(from, from + 999);
    if (error) throw new Error(`select ${table}.${column}: ${error.message}`);
    if (!data || data.length === 0) break;
    for (const row of data) if (row[column] != null) values.add(row[column]);
    if (data.length < 1000) break;
    from += 1000;
  }
  return values;
}

const isTempWav = (name) =>
  /(^|\/)shadow_.*\.wav$/i.test(name) || /_fluency_chunk\d+\.wav$/i.test(name);

// --- main --------------------------------------------------------------------
console.log(`\nAuditing storage for ${SUPABASE_URL}\n`);

const { data: buckets, error: bucketErr } = await supabase.storage.listBuckets();
if (bucketErr) {
  console.error('Could not list buckets: ' + bucketErr.message);
  process.exit(1);
}

let grandTotal = 0;
const bucketReports = [];
const perBucketFiles = {};

for (const b of buckets) {
  const files = await listAll(b.name);
  perBucketFiles[b.name] = files;
  const total = files.reduce((s, f) => s + f.size, 0);
  grandTotal += total;
  bucketReports.push({ bucket: b.name, files: files.length, bytes: total });
}

bucketReports.sort((a, b) => b.bytes - a.bytes);

console.log('=== STORAGE BY BUCKET ===');
for (const r of bucketReports) {
  console.log(`  ${r.bucket.padEnd(22)} ${fmtBytes(r.bytes).padStart(12)}   (${r.files} files)`);
}
console.log(`  ${'TOTAL'.padEnd(22)} ${fmtBytes(grandTotal).padStart(12)}`);
console.log(`  Free-plan limit: 1.00 GB\n`);

// --- orphan detection --------------------------------------------------------
const orphans = { tempWavs: [], curatedAudio: [], studentWebm: [] };

// 1. Temp WAVs in student-recordings (always orphans)
const srFiles = perBucketFiles['student-recordings'] || [];
for (const f of srFiles) {
  if (isTempWav(f.path)) orphans.tempWavs.push(f);
}

// 2. curated-text-audio files whose id is gone from curated_texts
const ctaFiles = perBucketFiles['curated-text-audio'] || [];
if (ctaFiles.length) {
  const liveTextIds = await fetchColumn('curated_texts', 'id');
  for (const f of ctaFiles) {
    const base = f.path.replace(/\.[^.]+$/, ''); // strip extension -> id
    if (!liveTextIds.has(base)) orphans.curatedAudio.push(f);
  }
}

// 3. .webm recordings in student-recordings with no DB row
if (srFiles.length) {
  const livePaths = await fetchColumn('student_recordings', 'storage_path');
  for (const f of srFiles) {
    if (isTempWav(f.path)) continue;
    if (/\.webm$/i.test(f.path) && !livePaths.has(f.path)) orphans.studentWebm.push(f);
  }
}

const sumSize = (arr) => arr.reduce((s, f) => s + f.size, 0);
const tempBytes = sumSize(orphans.tempWavs);
const ctaBytes = sumSize(orphans.curatedAudio);
const webmBytes = sumSize(orphans.studentWebm);
const reclaimable = tempBytes + ctaBytes + webmBytes;

console.log('=== RECLAIMABLE (orphans — nothing deleted) ===');
console.log(`  Temp pronunciation WAVs           ${String(orphans.tempWavs.length).padStart(5)} files  ${fmtBytes(tempBytes).padStart(12)}`);
console.log(`  Audio w/ no curated_texts row     ${String(orphans.curatedAudio.length).padStart(5)} files  ${fmtBytes(ctaBytes).padStart(12)}`);
console.log(`  Recordings w/ no student_rec row  ${String(orphans.studentWebm.length).padStart(5)} files  ${fmtBytes(webmBytes).padStart(12)}`);
console.log(`  ${'TOTAL RECLAIMABLE'.padEnd(34)}        ${fmtBytes(reclaimable).padStart(12)}`);
console.log(`  Projected total after cleanup: ${fmtBytes(grandTotal - reclaimable)}\n`);

// --- write report ------------------------------------------------------------
const report = {
  generatedAt: new Date().toISOString(),
  supabaseUrl: SUPABASE_URL,
  grandTotalBytes: grandTotal,
  buckets: bucketReports,
  orphans: {
    tempWavs: orphans.tempWavs,
    curatedAudio: orphans.curatedAudio,
    studentWebm: orphans.studentWebm,
  },
  reclaimableBytes: reclaimable,
};
const outPath = 'scripts/.cache/storage-audit-report.json';
try {
  writeFileSync(outPath, JSON.stringify(report, null, 2));
  console.log(`Full orphan list written to ${outPath}`);
  console.log('Review it, then run a cleanup step against that file to delete.\n');
} catch (e) {
  console.log(`(Could not write report file: ${e.message})`);
  console.log('Create scripts/.cache/ first, or run from the project root.\n');
}
