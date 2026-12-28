-- 023: add language to curated_texts
-- Mirrors books.language (migration 022) so the library can filter standalone
-- texts and chapters by the learner's target language (L2). Existing rows
-- backfill to 'en'. For chapters, AdminPanel derives this from the parent book.
alter table curated_texts add column if not exists language text default 'en';
