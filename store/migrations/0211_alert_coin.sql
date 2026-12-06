-- 0211_alert_coin.sql
--
-- THE COINS ALERTS NAME, KEPT ONCE (2026-12-06; the owner: "fix the remaining heavy readers too").
--
-- The logo mirror (services/project coin-logos.ts) copies the logo of every coin the app shows,
-- and an alert's coins are shown on the Alerts and Watching lists. It found them by walking the
-- JSON of every alert ever sent, every two minutes: 1.48M rows, 937 MB, ~120,000 pages read and
-- 12.5 s a pass — about 8 MB/s of a database reading at its ~60 MB/s ceiling on 6 Dec, the largest
-- single reader. An alert's facts never change once written (notify only updates its delivery), so:
--
--   internal.alert_coin  every address any alert names, with the newest alert time naming it. The
--                        mirror adds to it each pass from the alerts stamped since the newest kept
--                        (less an hour of overlap), and the shown set reads it in place of the alerts.
--   people.alert (at)    the index that makes "the alerts since" a few pages. It is built first by hand
--                        with CREATE INDEX CONCURRENTLY (a plain build would hold every alert write for
--                        as long as it reads the table); this file then finds it built.
--
-- Facts only: the table is a copy of what alerts say, filled by the first pass from every alert.
--
-- What breaks if changed carelessly: deleting rows here. The removal tool (tools/logo-prune.ts) keeps
-- the logos of the shown set; a coin missing here looks unshown and its logo is removed.

create index if not exists alert_at_idx on people.alert (at);

create table if not exists internal.alert_coin (
  address text primary key,
  seen_at timestamptz not null
);

create index if not exists alert_coin_seen_idx on internal.alert_coin (seen_at);
