-- 0227_author_handle_idx.sql
--
-- AN ACCOUNT BY ITS HANDLE (2026-12-12; the owner: "I don't see the X profile picture when hovering over the X
-- logo"). A coin's own X link names an account by handle (x.com/Punch_on_sol), and the coin page's hover shows
-- that account's picture, which public.author holds. Nothing indexed the handle: finding one account read all
-- ~350,000 rows, 5.5 s measured 12 Dec, on a database at its read ceiling. Every coin page asks once.
--
-- Keyed on lower(handle) because a link's case is the coin maker's typing (Punch_on_sol, punch_on_sol), and the
-- read asks `lower(handle) = any($1)` with lower-cased handles. Same rows: an index changes how rows are found,
-- never which.
--
-- HOW IT IS APPLIED: as 0209-0213, built first by hand with CREATE INDEX CONCURRENTLY (a plain build would hold
-- every new author's write while it reads the table); this file then finds it built and does nothing.
--
-- What breaks if changed carelessly: the expression. An index on plain `handle` is not used by `lower(handle)`,
-- and the read falls back to the whole-table scan without a word.

create index if not exists author_handle_lower_idx on public.author (lower(handle));
