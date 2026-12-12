-- 0228_coin_alert_push.sql
--
-- EVERY PUSH WE SENT ABOUT A COIN, NOT ONLY THE FIRST (the owner, 2026-12-12, after $Grokia: we pushed it on
-- 17 Nov and again as a comeback on 12 Dec, and the token page showed neither the comeback's post nor a mark
-- for it — the chart's keyhole pin stood only at the first time we showed the coin).
--
-- ── WHY ──────────────────────────────────────────────────────────────────
--
-- The token page reads when we told people about a coin from public.coin_notified (0143, since 0145 the first
-- time the app showed the coin) and the push's post from public.coin_call_alert (0172, the FIRST coin_launched
-- notification). Both are one row per coin by design. A comeback push (kind coin_launched, facts.comeback) and
-- an every-pick push (kind coin_picked, the person asked for every pick) are later rows of people.alert the read
-- role cannot see: the read role is never granted people.
--
-- ── WHAT IS ADDED ────────────────────────────────────────────────────────
--
-- public.coin_alert_push   one row per push about a coin that reached at least one phone: the coin's address,
--                          the post the push was about (facts.item), when it was first delivered to a phone,
--                          and the market cap the push carried (facts.mcUsd; null when it carried none). One push
--                          is fanned out to every profile as one alert row each, all with the same subject, so a
--                          push is a subject. A subject none of whose rows reached a phone (no device, held,
--                          already pushed) is not a push and is left out. No user, no delivery, no words: the read
--                          role sees that a push was sent about a post, never to whom. Runs as its owner, as
--                          0172's view does.
-- people.alert_coin_picked_idx   the coin_picked pushes by address and time (531 rows on 12 Dec). Without it the
--                          view's coin_picked half walks every pushed alert (4.7 s, 11,000 pages, measured 12 Dec).
--
-- ★ READ BY ADDRESS ONLY. Filtered by address, the coin_launched half is one lookup on 0212's partial index
-- (33 ms, 64 pages for $Grokia's 290 rows, measured 12 Dec); read without an address it groups every coin push
-- ever sent. The read service only ever asks for one coin (services/read coin-about.ts ALERTS_SQL).
--
-- HOW IT IS APPLIED: as 0212, the index is built first by hand with CREATE INDEX CONCURRENTLY (the migrator runs
-- each file in a transaction, where CONCURRENTLY cannot run, and a plain build holds every alert write while it
-- reads the 1.1 GB table). This file then finds it built and does nothing for it:
--   create index concurrently if not exists alert_coin_picked_idx on people.alert ((coalesce(nullif(facts ->> 'address', ''), subject)), at)
--     where kind = 'coin_picked' and delivery = 'push';
--
-- What breaks if changed carelessly: the filters. The planner uses 0212's index only while the coin_launched half
-- spells its key and predicate exactly as 0212 does — adding `delivery = 'push'` to that WHERE (the obvious
-- shortcut) makes it pick 0143's subject index instead and read every pushed coin alert, 16 s. That is why the
-- push test is made after the DISTINCT ON, not inside the WHERE.

create index if not exists alert_coin_picked_idx on people.alert ((coalesce(nullif(facts ->> 'address', ''), subject)), at)
  where kind = 'coin_picked' and delivery = 'push';

create view public.coin_alert_push as
select f.address, f.item_id, f.alerted_at, f.mc_usd
  from (
    /* Per push (subject), its first row that reached a phone, else its first row (then dropped below). */
    select distinct on (p.address, p.subject)
           p.address, p.delivery, nullif(p.facts ->> 'item', '') as item_id, p.at as alerted_at,
           case when jsonb_typeof(p.facts -> 'mcUsd') = 'number' then (p.facts ->> 'mcUsd')::float8 end as mc_usd
      from (
        select coalesce(nullif(a.facts ->> 'address', ''), a.subject) as address, a.subject, a.delivery, a.at, a.facts
          from people.alert a
         where a.kind = 'coin_launched'
           and coalesce(a.delivery, '') <> 'refused'
        union all
        select coalesce(nullif(a.facts ->> 'address', ''), a.subject), a.subject, a.delivery, a.at, a.facts
          from people.alert a
         where a.kind = 'coin_picked'
           and a.delivery = 'push'
      ) p
     order by p.address, p.subject, p.delivery is distinct from 'push', p.at
  ) f
 where f.delivery = 'push';

comment on view public.coin_alert_push is
  'One row per push about a coin that reached a phone (coin_launched incl. comebacks, coin_picked): the post, when, the cap it carried. No user. The token chart''s alert pins (0228); runs as its owner. Read by address only.';

grant select on public.coin_alert_push to insidor_app;
