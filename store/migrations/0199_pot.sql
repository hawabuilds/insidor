-- 0199_pot.sql
--
-- THE POT (the owner, 2026-11-28, the hackathon feature): a person puts SOL into a second wallet of
-- their own — the pot — and every coin Insidor pushes them is bought from it at once, with the
-- amount they preset, then sold by their take-profit rules (a multiple, "2x", or a gain, "+60%").
-- services/notify pot.ts decides; services/trade pot.ts builds, simulates and sends, signed by the
-- wallet provider under a policy that reaches only the launchpad and the aggregator.
--
-- Three tables, all the person's own, all in `people` beside people.auto_buy (0167):
--
--   people.pot             one row per person: the pot wallet and its rules.
--     wallet          the pot's address. A second embedded wallet of the person's own, checked
--                     with the provider when it is registered: theirs, and our signer on it.
--     wallet_ref      the provider's id for that wallet, which the signing call names.
--     is_on           false: nothing is bought; sells of what is held still run.
--     buy_lamports    each buy, in lamports. Never a float; capped again by the trade service.
--     max_cap_usd     skip a coin pushed above this market cap; null: no limit.
--     slippage_bps    the most the price may move against a buy or a sell.
--     rungs           the take-profit rules, in order: [{ "kind": "x" | "pct", "at": 2, "sellPct": 50 }].
--                     "x" 2 is twice the entry; "pct" 60 is +60%. sellPct is of what was bought.
--
--   people.pot_buy         one row per person and coin: the claim on a buy, then its outcome.
--     ★ THE PRIMARY KEY IS WHAT MAKES IT ONE BUY PER COIN. The claim is inserted BEFORE anything is
--     built; a second pass, a restart, a second process, or the same coin pushed twice finds the row
--     and buys nothing. A claim is never deleted or reset.
--     outcome         claimed, sent (not seen landed yet), held (landed, tokens known), skipped or
--                     failed (with its reason), dry (built and simulated, not sent).
--     entry_cap_usd   the coin's cap from our own trades when the push went, which every rung is
--                     measured against; tokens_in the coin the buy actually delivered.
--
--   people.pot_sell        one row per person, coin and rung: the claim on that rung's sell.
--     ★ THE SAME PRIMARY-KEY RULE: a rung sells once, ever.
--
-- What breaks if changed carelessly: removing either primary key, or deleting a claim, can buy or
-- sell the same coin twice with real money. `wallet` must stay the registered pot: a buy never comes
-- from any other wallet.

create table people.pot (
  user_id       text primary key references people.profile(user_id) on delete cascade,
  wallet        text not null unique,
  wallet_ref    text not null,
  is_on         boolean not null default false,
  buy_lamports  bigint not null check (buy_lamports > 0),
  max_cap_usd   numeric check (max_cap_usd is null or max_cap_usd > 0),
  slippage_bps  integer not null check (slippage_bps between 1 and 5000),
  rungs         jsonb not null default '[]'::jsonb,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table people.pot_buy (
  user_id        text not null references people.profile(user_id) on delete cascade,
  mint           text not null,
  symbol         text,
  item_id        text,
  wallet         text not null,
  outcome        text not null check (outcome in ('claimed', 'sent', 'held', 'skipped', 'failed', 'dry')),
  reason         text,
  lamports_in    bigint,
  tokens_in      numeric,
  entry_cap_usd  numeric,
  tx             text,
  claimed_at     timestamptz not null default now(),
  settled_at     timestamptz,
  primary key (user_id, mint)
);
create index pot_buy_held_idx on people.pot_buy (outcome) where outcome = 'held';

create table people.pot_sell (
  user_id        text not null,
  mint           text not null,
  rung           smallint not null check (rung between 0 and 9),
  outcome        text not null check (outcome in ('claimed', 'sent', 'sold', 'failed', 'dry')),
  reason         text,
  tokens         numeric,
  lamports_out   bigint,
  cap_usd        numeric,
  tx             text,
  claimed_at     timestamptz not null default now(),
  settled_at     timestamptz,
  primary key (user_id, mint, rung),
  foreign key (user_id, mint) references people.pot_buy(user_id, mint) on delete cascade
);

grant select, insert, update, delete on people.pot to insidor_people;
grant select, insert, update on people.pot_buy to insidor_people;
grant select, insert, update on people.pot_sell to insidor_people;
