-- 0222_comeback_coin.sql
--
-- AN OLDER COIN TIED TO AN AUTHOR'S NEW POST BECAUSE IT WOKE WHEN THEY POSTED AGAIN (policy.v308,
-- Policy.runnerLink.comeback; the owner, 2026-12-10, $LAURA).
--
-- ── WHY ──────────────────────────────────────────────────────────────────
--
-- Michael Saylor's 5 Dec post woke $LAURA, the coin made for his 6 Nov post, from $6K to $16K in ten minutes
-- and again on 6 Dec to $29K before it ran to $383K. Nothing tied the old coin to the new post: the coin's link
-- names the old post, and the one-coin rule only weighs coins found for a post in its first hours. The runner
-- (services/runner work/comeback.ts, core match/comeback.ts) writes one row here per new post and coin, once,
-- in the minute the coin woke; the projector shows it on the post's card and lets the post into For You, and
-- notify pushes it once.
--
--   item_id          the author's new post
--   address          the coin that woke
--   earlier_item_id  the author's earlier post the coin is tied to
--   woke_at          the minute candle that met the bars (the push's moment)
--   cap_usd          that minute's close as a cap; baseline_usd the close at the post (null: it did not trade)
--   buys             that minute's buys
--
-- Never shown as such: the card carries the coin and facts about the world; the push says the post and the cap.
-- Not pruned: a few rows a day, and the owner's rule is that training data is never deleted.
--
-- What breaks if changed carelessly: the key. One row per post and coin is what keeps the push to one per
-- (post, coin) — a second wake of the same coin on the same post is the same news, while the author's next
-- post that wakes it again is a new row and a new push, as the owner asked.

create table internal.comeback_coin (
  item_id          text        not null,
  address          text        not null check (length(address) between 1 and 200),
  earlier_item_id  text        not null,
  woke_at          timestamptz not null,
  cap_usd          double precision not null check (cap_usd >= 0),
  baseline_usd     double precision check (baseline_usd is null or baseline_usd >= 0),
  buys             integer     not null check (buys >= 0),
  recorded_at      timestamptz not null default now(),
  primary key (item_id, address)
);

create index comeback_coin_woke_idx on internal.comeback_coin (woke_at desc);

comment on table internal.comeback_coin is
  'An older coin tied to an author''s new post because it woke (our minute candles) within two hours of it (0222, policy.v308, Policy.runnerLink.comeback). One row per post and coin. Read by the projector (card, For You) and notify (one push).';

grant select on internal.comeback_coin to insidor_people;
