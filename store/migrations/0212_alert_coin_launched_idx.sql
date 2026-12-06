-- 0212_alert_coin_launched_idx.sql
--
-- THE CALLS, FOUND WITHOUT READING EVERY ALERT (2026-12-06; the owner: "fix the remaining heavy readers too").
--
-- public.coin_call_alert (0172) is one row per coin we sent a "coin launched" notification for: the
-- first such alert per address, refused ones left out. It is a view over people.alert, and with no index
-- naming the kind, every read of it walked the whole table — 1.5M alerts, 938 MB, ~120,000 pages — to
-- find the 35,000 that are coin_launched. Three readers union it in: the runner's call-history passes
-- (call-history.ts DUE_SQL and MINUTES_DUE_SQL, 19 s and 13 s each, measured 6 Dec 01:10 UTC) and the
-- calls board (services/read calls.ts). In the 6 Dec 00:46 sample they were ~11% of every block the
-- database read while it sat at its ~60 MB/s ceiling and the one-coin pass waited on the same disk.
--
-- This index holds exactly the view's rows (the same kind, the same refused test), keyed by the view's
-- own address expression then time — the order its DISTINCT ON takes — so the view reads these index
-- pages and the ~5,000 heap pages the 35,000 alerts sit on. Same rows: an index changes how rows are
-- found, never which.
--
-- HOW IT IS APPLIED: as 0209 and 0211, built first by hand with CREATE INDEX CONCURRENTLY (the migrator
-- runs each file in a transaction, where CONCURRENTLY cannot run, and a plain build would hold every
-- alert write for as long as it reads the table). This file then finds it built and does nothing.
--
-- What breaks if changed carelessly: the expressions. The planner uses this index for the view only while
-- the key and the predicate are spelled as the view spells them; a change to 0172's address or refused
-- test must change this index with it, or every read walks the table again, silently.

create index if not exists alert_coin_launched_idx on people.alert ((coalesce(nullif(facts ->> 'address', ''), subject)), at)
  where kind = 'coin_launched' and coalesce(delivery, '') <> 'refused';
