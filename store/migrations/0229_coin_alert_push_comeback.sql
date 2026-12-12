-- 0229_coin_alert_push_comeback.sql
--
-- SAY WHICH PUSHES WERE COMEBACKS, SO THE CHART CAN DROP THE ONES WE NO LONGER STAND BEHIND (the owner, 2026-12-12:
-- "why is it still showing the Roblox post on the Grokia chart"). policy.v320 stopped the comeback rule tying a new
-- post from a busy account; the six comeback pushes sent before it (Karabaş, T37, Pinu, Solve, z0, Grokia — every
-- one a news or caller account posting 11–350 times a day) were still drawn as pins, because 0228 lists every push
-- that reached a phone and could not tell a comeback from the first push.
--
-- ── WHAT CHANGES ─────────────────────────────────────────────────────────
--
-- public.coin_alert_push gains `comeback`: true when the push was a comeback (people.alert facts carry `comeback`).
-- Nothing else moves: same rows, same filters. The read service re-asks the comeback rule (core comebackPostFits)
-- of each comeback row and leaves off the ones it refuses (services/read coin-about.ts alertsOf). The alerts
-- themselves stay in people.alert untouched: they were sent, and that record is not ours to rewrite.
--
-- What breaks if changed carelessly: 0228's planner note holds — keep the WHERE clauses exactly as they are; the
-- flag is a selected column only. A new column goes last (create or replace view cannot reorder).

create or replace view public.coin_alert_push as
select f.address, f.item_id, f.alerted_at, f.mc_usd, f.comeback
  from (
    /* Per push (subject), its first row that reached a phone, else its first row (then dropped below). */
    select distinct on (p.address, p.subject)
           p.address, p.delivery, nullif(p.facts ->> 'item', '') as item_id, p.at as alerted_at,
           case when jsonb_typeof(p.facts -> 'mcUsd') = 'number' then (p.facts ->> 'mcUsd')::float8 end as mc_usd,
           p.facts ? 'comeback' as comeback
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
  'One row per push about a coin that reached a phone (coin_launched incl. comebacks, coin_picked): the post, when, the cap it carried, whether it was a comeback (0229). No user. The token chart''s alert pins (0228); runs as its owner. Read by address only.';

grant select on public.coin_alert_push to insidor_app;
