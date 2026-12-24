-- Add missing DELETE policies for the student-recordings storage bucket.
--
-- Background: the bucket had INSERT, UPDATE, and SELECT policies but NO DELETE
-- policy (see 002_assignments_encounters_auth.sql / full_schema.sql). With RLS
-- enabled on storage.objects, every delete from this bucket was silently
-- refused. The app's cleanup code could not remove files:
--   • pronunciation.js uploads a temp WAV per pronunciation/shadow check and
--     tries to delete it in a finally block — the delete always failed, so
--     every check (and every re-record) leaked a permanent WAV. This is what
--     filled the bucket (thousands of orphaned shadow_*.wav / *_fluency_chunk*.wav).
--   • resetProgress.js (resetChapterRecording / resetAllProgress) could not
--     remove saved recordings when a student reset their own progress.
--
-- All app delete paths operate on the caller's OWN folder (path is
-- `${auth.uid()}/...`), so a student self-delete policy is sufficient to make
-- the existing cleanup code work. An admin policy is added for parity with the
-- other buckets (book-covers / text-covers) and to enable server/admin cleanup.
--
-- This migration does NOT delete the already-leaked orphan files; those are
-- removed separately via the Storage API (dashboard or service-role script),
-- since deleting storage.objects rows directly would leave the underlying
-- blobs behind.

-- Students may delete files inside their own folder.
drop policy if exists "Students delete own recordings" on storage.objects;
create policy "Students delete own recordings"
  on storage.objects for delete
  using (
    bucket_id = 'student-recordings'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- Admins may delete any file in the bucket (cleanup / moderation).
drop policy if exists "Admins delete student recordings" on storage.objects;
create policy "Admins delete student recordings"
  on storage.objects for delete
  using (
    bucket_id = 'student-recordings'
    and public.is_admin()
  );
