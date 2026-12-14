-- 0235_push_attention.sql
--
-- THE REAL REACH OF THE POST BEHIND A PUSHED COIN, READ AT THE PUSH (policy.v328, Policy.notify.pumpCallout.attention;
-- the owner, 2026-12-14; services/notify attention.ts).
--
-- ── WHY ──────────────────────────────────────────────────────────────────
--
-- A pushed post often quotes, answers, reposts or links the post that actually went viral. $TWO on 9 Dec: the pushed
-- post x:2130635853492084908 had 6.5K views and quoted @imadvay's original x:2128754941787521466, which had millions;
-- we had read the original once, on 5 Dec, at 158K, and never again. The callout sender judged and wrote on 6.5K.
-- So when the sender takes a push it walks to the originals, reads the pushed post and those originals again in ONE
-- lookup, and uses the largest count. The reading it takes is a normal reading: stored exactly as the runner stores
-- one, so the app's post views and every later replay see it too.
--
-- ── WHAT IS ADDED ────────────────────────────────────────────────────────
--
-- public.push_originals(items)   for each post of `items` (at most 50): itself (rel 'self', hop 0), each post it quotes
--                                or answers back up to 6 steps (rel 'chain', 0224's walk), the post each of those
--                                reposts (rel 'repost'), the posts their own links name (rel 'link', 0118), and the
--                                first post of each one-subject narrative it is in (rel 'story', 0224's `wide`) —
--                                with the source's id, the handle, the posting time, the words, and the newest stored
--                                view count with its time (the larger of the post's own counters and its newest
--                                reading). A `security definer` read, as 0224's: notify's role is granted neither the
--                                reply graph, the links nor the narratives, and need not be.
-- grants                         insidor_people may APPEND readings (public.observation; the append-only trigger still
--                                refuses every update and delete) and keep a post's newest count for the screens
--                                (public.post_views, 0208). 0232 kept notify read-only "the runner is the only writer of
--                                readings"; this is the owner's decision to change that, for one lookup per push.
-- people.pump_callout            the reach each claim or skip was judged on: the count, the post it came from, whether
--                                it was the stale stored reading, and when it was read. And the e19 doors as triggers.
-- people.pump_callout_shadow     every call the swarm's winner D04 WOULD make, run live beside the real trigger and
--                                never posted or bought (services/notify callout-shadow.ts): its door, lead or
--                                companion, when, and the cap then, to set against the real trigger after seven days.
--                                Its own table, not rows of people.pump_callout: that table's key is one claim per
--                                coin, and the real trigger's day cap and gap must never count a shadow call.
--
-- Notify on the old code calls none of this and writes none of these columns, so this applies before the deploy.
--
-- What breaks if changed carelessly: the walk's edges. A narrative's first post is followed only for a one-subject
-- narrative (its coin chosen for all of it): a loose bucket's first post can be another story, and its views would
-- be claimed for this coin. And the grants: more than insert on observation would let notify rewrite history.

create function public.push_originals(items text[])
returns table (item_id text, rel text, hop int, orig_id text, source text, source_item_id text, handle text,
               posted_at timestamptz, body text, reach double precision, reach_at timestamptz)
language sql stable security definer set search_path = pg_catalog, public, internal as $$
  with recursive chain(item_id, hop, member_id) as (
    select x.item_id, 0, x.item_id from unnest(items[1:50]) as x(item_id)
    union all
    select c.item_id, c.hop + 1, coalesce(i.reproduction_of, r.reply_to)
      from chain c
      join public.item i on i.item_id = c.member_id
      left join internal.post_reply r on r.item_id = c.member_id
     where c.hop < 6 and coalesce(i.reproduction_of, r.reply_to) is not null and coalesce(i.reproduction_of, r.reply_to) <> c.member_id
  ),
  linked(item_id, rel, hop, orig_id) as (
    select c.item_id, case when c.hop = 0 then 'self' else 'chain' end, c.hop, c.member_id from chain c
    union all
    select c.item_id, 'repost', c.hop, i.rebroadcast_of
      from chain c join public.item i on i.item_id = c.member_id where i.rebroadcast_of is not null
    union all
    select c.item_id, 'link', c.hop, l.ref
      from chain c join internal.post_reference p on p.item_id = c.member_id cross join unnest(p.refers_to) as l(ref)
    union all
    select n.item_id, 'story', 0, n.first_item_id
      from public.push_story_narratives(items[1:50]) n where n.wide and n.first_item_id is not null
  )
  select l.item_id, l.rel, l.hop, l.orig_id, i.source, i.source_item_id, a.handle, coalesce(i.posted_at, i.first_seen_at),
         left(i.body, 2000), v.reach, v.reach_at
    from linked l
    join public.item i on i.item_id = l.orig_id
    left join public.author a on a.author_key = i.author_key
    left join lateral (
      select r.value as reach, r.at as reach_at from (
        select (i.counters -> 'reach' ->> 'value')::float8 as value,
               to_timestamp(((i.counters -> 'reach' ->> 'observedAt')::float8) / 1000) as at
        union all
        (select o.value, o.captured_at from public.observation o
          where o.item_id = l.orig_id and o.kind = 'reach' and o.value is not null order by o.captured_at desc limit 1)
      ) r where r.value is not null order by r.value desc, r.at desc limit 1
    ) v on true
$$;

revoke all on function public.push_originals(text[]) from public;
grant execute on function public.push_originals(text[]) to insidor_people;

comment on function public.push_originals(text[]) is
  'Per post: itself and the posts it quotes, answers, reposts or links, and its one-subject story''s first post, each with its newest stored view count (0235), for the callout sender''s read of a push''s real reach.';

grant insert on public.observation to insidor_people;
grant select, insert, update on public.post_views to insidor_people;

alter table people.pump_callout
  add column attention_views    double precision,
  add column attention_item     text,
  add column attention_stale    boolean,
  add column attention_read_at  timestamptz;

alter table people.pump_callout drop constraint pump_callout_trigger_check;
alter table people.pump_callout add constraint pump_callout_trigger_check
  check (trigger in ('at_push', 'confirmation', 'social', 'comeback', 'maker', 'stair'));

comment on column people.pump_callout.attention_views is
  'The largest view count of the pushed post and its originals when the sender took the push (0235); null: no reading of any.';
comment on column people.pump_callout.attention_stale is
  'True when attention_views is the newest STORED reading, because the fresh lookup failed, timed out or did not return that post.';

create table people.pump_callout_shadow (
  rule          text not null check (length(rule) between 1 and 40),
  address       text not null,
  subject       text not null,
  item_id       text,
  symbol        text,
  lane          text,
  push_day      date not null,
  door          text not null check (door in ('strong', 'maker', 'stair', 'surge', 'sleeper', 'comeback', 'norival', 'pvp')),
  role          text not null check (role in ('lead', 'comp')),
  pushed_at     timestamptz not null,
  called_at     timestamptz not null,
  push_cap_usd  double precision,
  cap_usd       double precision,
  close_at_call double precision,
  day_mood      double precision,
  recorded_at   timestamptz not null default now(),
  primary key (rule, address)
);

create index pump_callout_shadow_called_idx on people.pump_callout_shadow (called_at desc);

grant select, insert on people.pump_callout_shadow to insidor_people;

comment on table people.pump_callout_shadow is
  'Each call a shadow callout rule would have made (0235; rule d04 = the callout study''s winner), live, never posted or bought: door, role, time and cap at the call. Never deleted.';
