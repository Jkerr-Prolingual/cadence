import { createClient } from '@supabase/supabase-js';

// Scheduled cleanup of leaked temporary pronunciation WAV files in the
// `student-recordings` bucket.
//
// Why this exists: the pronunciation pipeline (src/lib/pronunciation.js) uploads
// a short-lived WAV per assessment and deletes it in a finally block. Before the
// storage DELETE policy was added (migration 026), those deletes were silently
// refused by RLS and every temp file leaked permanently. Migration 026 fixes the
// leak at the source; this function (a) drains any residual backlog and (b)
// catches the rare trickle from sessions interrupted mid-cleanup (tab closed /
// network drop before the delete completes).
//
// SAFETY — this is an automated deleter, so it is deliberately conservative:
//   1. It only ever touches the `student-recordings` bucket.
//   2. It only deletes files matching the temp-WAV name patterns
//      (shadow_*.wav, *_fluency_chunk*.wav). Saved recordings are .webm and are
//      never matched. (The bucket has no legitimate .wav files at all.)
//   3. It skips any file younger than MIN_AGE_MS so an in-flight assessment's
//      temp file can never be deleted out from under it.
//   4. It is DRY-RUN by default. It deletes nothing unless the environment
//      variable STORAGE_CLEANUP_ENABLED is exactly "true". Deploy it, read the
//      Netlify function logs to confirm the count looks right, then set that
//      env var to arm it.
//   5. It deletes at most MAX_DELETE_PER_RUN files per invocation, in small
//      chunks, so a large backlog drains safely over several runs and a single
//      run can never time out.
//
// To test immediately without waiting for the schedule:
//   netlify functions:invoke storage-cleanup
// (or temporarily shorten the schedule below and redeploy).

const BUCKET = 'student-recordings';
const MIN_AGE_MS = 60 * 60 * 1000;   // 1h — never delete a possibly-in-flight temp file
const MAX_DELETE_PER_RUN = 1000;     // per-invocation cap; backlog drains over runs
const REMOVE_CHUNK = 100;            // files per storage.remove() call
const LIST_PAGE = 1000;

const isTempWav = (name) =>
  /(^|\/)shadow_.*\.wav$/i.test(name) || /_fluency_chunk\d+\.wav$/i.test(name);

export default async () => {
  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) {
    console.error('[storage-cleanup] Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
    return Response.json({ error: 'Missing Supabase env vars' }, { status: 500 });
  }

  const armed = process.env.STORAGE_CLEANUP_ENABLED === 'true';
  const supabase = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } });
  const cutoff = Date.now() - MIN_AGE_MS;

  const candidates = [];
  let scanned = 0;

  // Walk the bucket, collecting temp-WAV orphans up to the per-run cap. Stops
  // scanning early once the cap is reached to bound the work per invocation.
  async function collect(prefix) {
    let offset = 0;
    while (candidates.length < MAX_DELETE_PER_RUN) {
      const { data, error } = await supabase.storage.from(BUCKET).list(prefix, {
        limit: LIST_PAGE,
        offset,
        sortBy: { column: 'name', order: 'asc' },
      });
      if (error) throw new Error(`list "${prefix}": ${error.message}`);
      if (!data || data.length === 0) break;

      for (const entry of data) {
        const full = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.id === null || entry.metadata == null) {
          await collect(full); // folder -> recurse
          if (candidates.length >= MAX_DELETE_PER_RUN) break;
          continue;
        }
        scanned++;
        if (!isTempWav(full)) continue;
        const createdMs = entry.created_at ? Date.parse(entry.created_at) : 0;
        if (createdMs && createdMs > cutoff) continue; // too new — leave it alone
        candidates.push({ path: full, size: entry.metadata.size ?? 0 });
        if (candidates.length >= MAX_DELETE_PER_RUN) break;
      }

      if (data.length < LIST_PAGE) break;
      offset += LIST_PAGE;
    }
  }

  try {
    await collect('');
  } catch (err) {
    console.error('[storage-cleanup] scan failed:', err.message);
    return Response.json({ error: err.message }, { status: 500 });
  }

  const bytes = candidates.reduce((s, c) => s + c.size, 0);
  const mb = (bytes / 1024 / 1024).toFixed(1);

  if (candidates.length === 0) {
    console.log(`[storage-cleanup] scanned ${scanned} files; no temp-WAV orphans older than 1h. Nothing to do.`);
    return Response.json({ scanned, found: 0, deleted: 0, armed });
  }

  if (!armed) {
    console.log(
      `[storage-cleanup] DRY RUN — would delete ${candidates.length} temp WAV(s) (~${mb} MB). ` +
      `Set STORAGE_CLEANUP_ENABLED=true to arm. Sample:`,
      candidates.slice(0, 5).map((c) => c.path),
    );
    return Response.json({ dryRun: true, found: candidates.length, bytes, deleted: 0 });
  }

  let deleted = 0;
  const errors = [];
  for (let i = 0; i < candidates.length; i += REMOVE_CHUNK) {
    const chunk = candidates.slice(i, i + REMOVE_CHUNK).map((c) => c.path);
    const { error } = await supabase.storage.from(BUCKET).remove(chunk);
    if (error) {
      errors.push(error.message);
      continue;
    }
    deleted += chunk.length;
  }

  console.log(
    `[storage-cleanup] deleted ${deleted}/${candidates.length} temp WAV(s) (~${mb} MB); ` +
    `${errors.length} error(s)${errors.length ? ': ' + errors.join('; ') : ''}`,
  );
  return Response.json({ found: candidates.length, deleted, bytes, errors });
};

// Runs hourly. Draining a large backlog spreads over several runs (cap
// MAX_DELETE_PER_RUN per run); steady-state it just sweeps the occasional
// interrupted-session leftover.
export const config = {
  schedule: '@hourly',
};
