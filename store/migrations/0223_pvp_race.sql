-- 0223_pvp_race.sql
--
-- THE MOMENTS OF A PUSHED POST'S PVP RACE (policy.v309, Policy.runnerLink.pvpRace; the owner, 2026-12-10:
-- "notified before it surpasses it and then be notified again when it surpasses it").
--
-- ── WHY ──────────────────────────────────────────────────────────────────
--
-- After a post's first push, a rival coin tied to the post can start running at any hour. The old switch alert
-- waited for the pick to move by three times the held coin's hour, and $GOAT, $Suzy and $Singularity switched at
-- their tops or never. The runner (services/runner work/pvp-race.ts, core match/pvp-race.ts) now reads both coins
-- on our minute candles from the push on and writes one row per post, coin and kind the minute it happens:
--
--   item_id          the pushed post
--   address          the rival coin
--   kind             'heads_up' (being bought toward the leader) or 'passed' (above it two minutes running)
--   against          the coin leading at that minute (the pushed coin, or a rival that passed it before)
--   at               the minute candle that met the bars (the moment notify tells)
--   cap_usd          the rival's close as a cap; against_cap_usd the leader's close at that minute
--   buys             the rival's buys that minute
--
-- Notify (services/notify pvp-race-push.ts) tells each row once to the people the post's first push reached.
-- Never shown as such: the push says both coins and their caps, facts about the world.
-- Not pruned: a few rows a day, and the owner's rule is that training data is never deleted.
--
-- What breaks if changed carelessly: the key. One row per post, coin and kind is what keeps each alert to one;
-- a key without the kind would let a heads-up swallow the pass that follows it.

create table internal.pvp_race (
  item_id          text        not null,
  address          text        not null check (length(address) between 1 and 200),
  kind             text        not null check (kind in ('heads_up', 'passed')),
  against          text        not null check (length(against) between 1 and 200),
  at               timestamptz not null,
  cap_usd          double precision not null check (cap_usd >= 0),
  against_cap_usd  double precision not null check (against_cap_usd >= 0),
  buys             integer     not null check (buys >= 0),
  recorded_at      timestamptz not null default now(),
  primary key (item_id, address, kind)
);

create index pvp_race_at_idx on internal.pvp_race (at desc);

comment on table internal.pvp_race is
  'A pushed post''s PvP race on our minute candles (0223, policy.v309, Policy.runnerLink.pvpRace): a rival catching up with the leading coin (heads_up) or passing it two minutes running (passed). One row per post, coin and kind. Read by notify (one alert each to whom the first push reached).';

grant select on internal.pvp_race to insidor_people;
