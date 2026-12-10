-- 0221_launch_bundle_follow.sql
--
-- WHAT A LAUNCH'S BUNDLE DID IN ITS FIRST HOURS (policy.v307; the owner, 2026-12-10, after $SHIBAGETTI: "dont
-- ship these just start recording then we will revisit this"). $SHIBAGETTI launched with 67% of its supply
-- bought by seven wallets other than the creator; they sold small amounts into real buyers for five minutes,
-- so the price rose and the young-coin hold passed it, and dumped two seconds after the push. The launch's
-- share alone is no screen (24 runners of 26 Nov–9 Dec launched 60–92% bundled); what the bundle does before
-- a push may be, and nothing kept says it: launch_open (0150, 0194) stops at the first minute, and
-- coin_trade_minute counts no wallet and starts only when a coin is watched.
--
-- chainwatch (bundle-follow.ts) follows the launch block's wallets, creator left out, of every launch whose
-- block took launchSignals.bundleFollow.minShare+ of the supply, for windowMs, and writes one row when that
-- window ends. The minute arrays are parallel and sparse: only minutes in which a bundle wallet traded.
--
--   minutes        minutes since the launch (0 = the launch's own) with a trade by a bundle wallet.
--   sold_tokens    tokens the bundle sold in that minute; against bundle_tokens, the share already out.
--   sold_sol       SOL those sells took out (a sell quoted in another token adds tokens, no SOL).
--   bought_tokens  tokens the bundle bought back after the block.
--   sells, sellers sells, and distinct bundle wallets that sold.
--
-- Internal, never shown; recorded only, nothing decides on it. Not pruned: research rows, a few thousand a
-- day, and the owner's rule is that training data is never deleted.
--
-- What breaks if changed carelessly: a missing row is not a bundle that held. A launch in flight when
-- chainwatch restarts is never written; a row with empty arrays is a bundle that did not trade.

create table internal.launch_bundle_follow (
  address        text        primary key check (length(address) between 1 and 200),
  launched_at    timestamptz not null,
  wallets        integer     not null check (wallets >= 0),
  bundle_tokens  double precision not null check (bundle_tokens >= 0),
  window_ms      integer     not null check (window_ms > 0),
  minutes        integer[]   not null,
  sold_tokens    double precision[] not null,
  sold_sol       double precision[] not null,
  bought_tokens  double precision[] not null,
  sells          integer[]   not null,
  sellers        integer[]   not null,
  recorded_at    timestamptz not null default now(),
  check (cardinality(sold_tokens) = cardinality(minutes) and cardinality(sold_sol) = cardinality(minutes)
     and cardinality(bought_tokens) = cardinality(minutes) and cardinality(sells) = cardinality(minutes)
     and cardinality(sellers) = cardinality(minutes))
);

create index launch_bundle_follow_launched_idx on internal.launch_bundle_follow (launched_at);

comment on table internal.launch_bundle_follow is
  'Each bundled launch''s block wallets (creator left out) followed for launchSignals.bundleFollow.windowMs: per-minute tokens sold and bought back, SOL out, sells and sellers (0221, policy.v307). Recorded only. No row: not followed, or chainwatch restarted mid-window.';
