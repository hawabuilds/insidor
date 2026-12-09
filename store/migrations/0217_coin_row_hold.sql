-- 0217_coin_row_hold.sql
--
-- A FOR YOU POST'S COIN ROW, HELD UNTIL THE COIN HAS REAL BUYING (the owner, 2026-12-09; Policy.notify.coinRowHold,
-- services/notify coin-row-hold.ts).
--
-- ── WHY ──────────────────────────────────────────────────────────────────
--
-- The list row "Coin launched for this post … $1.7K MC" (`fyp_coin`) was written the moment a For You post got its
-- first coin. A launchpad coin has no buyers then: of the owner's 549 such rows of 2-9 Dec, 515 traded under $1,000
-- afterwards. Dropping the rows under a cap would have lost $Jesus (said at $1.9K, bought 1.5 hours later) and $DOOM
-- ($1.6K, bought 18.5 hours later), so the row is held instead: written once our own chart shows the buying, saying
-- the cap of that moment.
--
-- The wait can be eighteen hours, by which time the post has left the For You frame the row's words were read from,
-- and people.pipeline_seen cannot carry it: nothing is ever deleted from that table and the notify service holds it
-- in memory on that promise (seen.ts), so a hold that must END needs a row of its own that can be closed.
--
-- ── WHAT IS ADDED ────────────────────────────────────────────────────────
--
-- people.coin_row_hold     one row per post whose coin row is waiting, or has waited.
--   item_id        the post. The primary key: a post has one "coin found" row, ever (the `fyp-coin` stream spends
--                  the post in the same pass), so it has at most one hold.
--   address        the coin the row is about.
--   facts          what the row says, read when the post was on For You: who posted, their picture, the post's
--                  picture, the coin's logo and ticker, how long after the post it launched. NOT its cap.
--   first_cap_usd  the cap the card showed at first sight; null when it showed none. Kept as the record of what
--                  was held back. ★ NEVER SAID LATER: a row written hours on says the cap of that hour.
--   held_at        when the row would have been written before this table.
--   give_up_at     when the hold ends unshown. `held_at` plus Policy.notify.coinRowHold.giveUpMs, moved on by
--                  every minute our chart was not being written: an outage is not a quiet coin.
--   outcome        null while held; then `shown` (the row was written), `gave_up` (never bought in time), `scam`
--                  (marked a scam coin when its buying came) or `proven` (said as "Coin links this post" first).
--   ended_at, shown_cap_usd   when it ended, and the cap the written row said.
--
-- Ended rows are kept: they are the only record of which coins were held back and what became of them, which is
-- what the next replay of this bar is run on.
--
-- What breaks if changed carelessly: the grant. A delete granted and used to "tidy" ended rows loses that record; no
-- update, and a shown row is shown again on every pass until its buying stops (the alert claim keeps it off the
-- list twice, but every pass queues it for everyone). And `first_cap_usd` copied into `facts`: the row would say a
-- birth cap about a coin trading at twice it.

create table people.coin_row_hold (
  item_id        text primary key,
  address        text not null,
  facts          jsonb not null,
  first_cap_usd  double precision,
  held_at        timestamptz not null,
  give_up_at     timestamptz not null,
  outcome        text check (outcome in ('shown', 'gave_up', 'scam', 'proven')),
  ended_at       timestamptz,
  shown_cap_usd  double precision,
  -- A hold is open or it is closed with a reason; never closed without one, never dated while open.
  constraint coin_row_hold_ended_has_outcome check ((outcome is null) = (ended_at is null)),
  constraint coin_row_hold_shown_cap check (shown_cap_usd is null or outcome = 'shown')
);

-- Every pass reads the open holds and nothing else; ended rows only ever grow.
create index coin_row_hold_open_idx on people.coin_row_hold (held_at) where outcome is null;

grant select, insert, update on people.coin_row_hold to insidor_people;

comment on table people.coin_row_hold is
  'A For You post''s "coin found" list row held until the coin has real buying on our own chart (0217; Policy.notify.coinRowHold). outcome null = still held.';
