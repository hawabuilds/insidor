-- 0219_coin_alert_recent.sql
--
-- THE LAST WEEK'S "COIN LAUNCHED" NOTIFICATIONS, PER POST, FOR THE DESKTOP'S JUST MATCHED COLUMN (the
-- owner, 2026-12-09: "just matched should be coming in as soon as we receive a notification about it or
-- as soon as a coin is matched").
--
-- ── WHY ──────────────────────────────────────────────────────────────────
--
-- The column listed only posts whose For You card names a coin, ordered by when the post went up. Of the
-- 17 posts pushed in the 24 hours before this, 13 never appeared in it: 4 were never For You members and
-- 9 had cards that no longer named the pushed coin. A notification is the match the person was told
-- about; it belongs in the column at the moment it was sent.
--
-- public.coin_call_alert (0172) already holds the post of each coin's FIRST alert, but it is a DISTINCT
-- ON over every alert ever sent: 5.5 s and 6,300 pages from disk when filtered to a week afterwards,
-- because the filter cannot reach inside the DISTINCT. Read every 20 s by every open desktop, that is the
-- database read ceiling again (2026-11-24).
--
-- ── WHAT IS ADDED ────────────────────────────────────────────────────────
--
-- public.coin_alert_recent   per coin shown in the last seven days (internal.coin_shown, 0145: about 40
--                            coins a day), its FIRST coin_launched notification that was not refused
--                            (0172's own rule) and the post that notification was about. Each coin is one
--                            lookup on 0172's partial index: 5.5 ms for the week's 52 rows, where grouping
--                            the week's 7,000 alert rows read 1,100 table pages (864 ms cold). No user, no
--                            delivery, no words: the read role sees that a call was made about a post,
--                            never to whom. Runs as its owner, as 0172's view does: the read role is never
--                            granted people or internal.
--
-- What breaks if changed carelessly: starting from people.alert instead of coin_shown puts the 1,100-page
-- read back on every desktop refresh. And the seven days stay inside the view: the services/read
-- desktop-columns.ts window (rising.scrollKeepMs, also seven days) relies on it.

create view public.coin_alert_recent as
select s.address, f.item_id, f.at as alerted_at
  from internal.coin_shown s
  cross join lateral (
    select nullif(a.facts ->> 'item', '') as item_id, a.at
      from people.alert a
     where a.kind = 'coin_launched'
       and coalesce(a.delivery, '') <> 'refused'
       and coalesce(nullif(a.facts ->> 'address', ''), a.subject) = s.address
     order by a.at
     limit 1) f
 where s.shown_at >= now() - interval '7 days'
   and f.item_id is not null;

comment on view public.coin_alert_recent is
  'Per coin shown in the last 7 days, its first coin_launched notification (not refused) and that notification''s post. For the desktop Just matched column (services/read desktop-columns.ts); runs as its owner (0219).';

grant select on public.coin_alert_recent to insidor_app;
