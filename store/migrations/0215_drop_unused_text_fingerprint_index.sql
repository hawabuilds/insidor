-- 0215_drop_unused_text_fingerprint_index.sql
--
-- THE TEXT FINGERPRINT'S NEAREST-NEIGHBOUR INDEX IS DROPPED (2026-12-09; the database at 93% CPU, the
-- owner: "find a solution without upgrading the database").
--
-- fingerprint_text_hnsw (0002) indexes public.item_fingerprint.text_bits for "nearest text" search. No
-- query in this repository searches by it (no `<~>` or hamming lookup on text_bits anywhere), and
-- pg_stat_user_indexes showed idx_scan = 0 for it since the statistics were last reset on 12 Oct 2026.
-- Yet every new post's fingerprints pay to insert into it: an HNSW insert walks the graph, and on 9 Dec
-- 00:00 UTC the fingerprint insert was the largest single user of database time (13% over three
-- minutes, ~67 s a batch). Dropping it changes no read; the column, its values and the other indexes
-- stay, so it can be rebuilt (CREATE INDEX CONCURRENTLY) the day a feature needs it.
--
-- HOW IT IS APPLIED: dropped first by hand with DROP INDEX CONCURRENTLY (a plain drop takes a lock that
-- would hold every new post's write while it waits); this file then finds it gone and does nothing.
--
-- What breaks if changed carelessly: nothing reads it. Adding a text-similarity search later without
-- rebuilding the index makes that search a full scan of the table.

drop index if exists public.fingerprint_text_hnsw;
