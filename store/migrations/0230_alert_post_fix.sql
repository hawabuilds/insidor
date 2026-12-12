-- 0230_alert_post_fix.sql
--
-- THE OWNER CAN SAY WHICH POST A PUSH WAS REALLY ABOUT (the owner, 2026-12-12: "fix the comeback pushes that have
-- wrong posts, as in the chart for them"). $Grokia's comeback push at 16:59 UTC named @genyrational's Roblox post;
-- what moved the coin was @elonmusk's repost at 16:58 of a song by six AI models. No rule of ours ties those two
-- (the coin-and-post question says "no", three times of three), so the tie is the owner's word, recorded as hers.
--
-- ── WHAT IS ADDED ────────────────────────────────────────────────────────
--
-- internal.alert_post_fix   one row per push whose post the owner corrected: the coin, the post the push named,
--                           the post that was really the moment, who said so, when and why. Written by hand only.
-- public.coin_alert_push    reads it: a corrected push carries the corrected post, and `fixed` is true. The read
--                           service no longer asks the comeback rule about a fixed push (services/read
--                           coin-about.ts alertsOf): the owner's word outranks the rule's.
--
-- ★ NOTHING SENT IS REWRITTEN. people.alert keeps the post the push named; only the chart's pin changes.
--
-- What breaks if changed carelessly: keying a fix by time. A push is found by its coin and the post it named,
-- which never change; 0228's planner note holds — the WHERE clauses stay exactly as they are.

create table internal.alert_post_fix (
  address     text        not null,
  named_item  text        not null,
  item_id     text        not null,
  said_by     text        not null,
  said_at     timestamptz not null default now(),
  why         text        not null,
  primary key (address, named_item)
);

comment on table internal.alert_post_fix is
  'The owner''s correction of the post a push was about, for the token chart''s pins (0230). Hand-written; people.alert is never changed.';

create or replace view public.coin_alert_push as
select f.address, coalesce(x.item_id, f.item_id) as item_id, f.alerted_at, f.mc_usd, f.comeback, x.item_id is not null as fixed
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
  left join internal.alert_post_fix x on x.address = f.address and x.named_item = f.item_id
 where f.delivery = 'push';

comment on view public.coin_alert_push is
  'One row per push about a coin that reached a phone (coin_launched incl. comebacks, coin_picked): the post (the owner''s correction where she made one, 0230), when, the cap it carried, whether it was a comeback (0229). No user. The token chart''s alert pins (0228); runs as its owner. Read by address only.';

grant select on public.coin_alert_push to insidor_app;

insert into internal.alert_post_fix (address, named_item, item_id, said_by, why) values
  ('4htgg1WaAis8nui7d5PrHiou6YyNykzzA35yA53Vpump', 'x:2131779275099357313', 'x:2131795542099575056', 'owner',
   '12 Dec: the comeback push named @genyrational''s Roblox post; the owner said @elonmusk''s 16:58 repost of @SXSIcom''s six-models song moved $Grokia.');
