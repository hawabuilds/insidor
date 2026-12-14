-- 0234_pump_callout.sql
--
-- EVERY COIN THE PUBLIC CALLOUT SENDER LOOKED AT, AND WHAT BECAME OF IT (the owner, 2026-12-14, policy.v327:
-- a coin push that reached phones is also posted as a text callout on the launchpad's own callout board, from
-- our one account, a few a day; services/notify pump-callout.ts).
--
-- ── WHY A TABLE ──────────────────────────────────────────────────────────
--
-- The board takes one callout per account per coin, and a callout POST that timed out may already be live.
-- So the sender must know, across restarts and across its two triggers (at the push, on confirmation), which
-- coins it has already started on — and it must know it BEFORE any outside call. The primary key on the
-- address is that claim: the row is written first, and a second claim of the same coin finds it and stops.
-- It also holds the day's count and the last callout's time (the daily cap and the gap), the texts already
-- posted (so the next one is written in a different shape), and the outcome of each step for the owner.
--
-- ── STATUSES ─────────────────────────────────────────────────────────────
--
--   claimed    a trigger fired and the coin is being worked; nothing outside has answered yet
--   skipped    the trigger's rule or the day's cap or gap said no (reason says which). A skipped coin may be
--              claimed again by a later trigger (confirmation after an at-push skip): that is the only re-claim
--   dry_run    the whole pipeline ran except the buy and the post; `text` is what would have been posted
--   bought     the position was bought (buy_signature) and the board has not been asked yet, or did not see it
--   posted     the board took it (callout_id)
--   refused    the board answered no (error says its code); not retried
--   unsure     the post timed out or failed on the server's side: it may be live. Never retried
--   failed     something of ours failed before the post (the buy, the text); error says what
--
-- What breaks if changed carelessly: the primary key. Without it two triggers, or a restart, can buy and post
-- the same coin twice; the board would refuse the second post, but the second buy is real money.

create table people.pump_callout (
  address        text primary key,
  subject        text not null,
  item_id        text,
  symbol         text,
  trigger        text not null check (trigger in ('at_push', 'confirmation')),
  status         text not null check (status in ('claimed', 'skipped', 'dry_run', 'bought', 'posted', 'refused', 'unsure', 'failed')),
  reason         text,
  text           text,
  text_source    text check (text_source in ('rewrite', 'plain')),
  pushed_at      timestamptz,
  push_cap_usd   double precision,
  trigger_cap_usd double precision,
  buy_signature  text,
  callout_id     text,
  error          text,
  claimed_at     timestamptz not null default now(),
  done_at        timestamptz
);

-- The day's count, the gap and the last texts: all read by claimed_at, newest first.
create index pump_callout_claimed_idx on people.pump_callout (claimed_at desc);

grant select, insert, update on people.pump_callout to insidor_people;

comment on table people.pump_callout is
  'One row per coin the public callout sender claimed (0234, Policy.notify.pumpCallout): at most one callout per coin; status says how far it got. Never deleted.';
