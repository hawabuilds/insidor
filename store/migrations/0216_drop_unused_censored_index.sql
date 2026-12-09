-- 0216_drop_unused_censored_index.sql
--
-- THE CENSORED-READINGS INDEX IS DROPPED (2026-12-09; the database at 93% CPU, no compute upgrade).
--
-- observation_censored_idx (0003) was made for a weekly "censoring rate" report that was never written:
-- no query in this repository filters public.observation on `censored`, and pg_stat_user_indexes showed
-- idx_scan = 0 for it since the statistics were last reset on 12 Oct 2026. It is 163 MB that every view
-- reading with a censored value pays to write. Dropping it changes no read; the column stays, and the
-- index can be rebuilt (CREATE INDEX CONCURRENTLY) the day that report exists.
--
-- HOW IT IS APPLIED: dropped first by hand with DROP INDEX CONCURRENTLY (a plain drop would hold every
-- view reading's write while it waits for its lock); this file then finds it gone and does nothing.
--
-- What breaks if changed carelessly: nothing reads it. A censoring-rate query added later without the
-- index reads the whole 15M-row table.

drop index if exists public.observation_censored_idx;
