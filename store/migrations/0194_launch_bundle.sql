-- 0194_launch_bundle.sql
--
-- EACH LAUNCH'S BUNDLE, KEPT: the wallets other than the creator that bought in the launch block, and
-- how many tokens they bought (2026-11-24; the owner: the token page's Info tab should say "how much
-- bundle still left vs organic buyers", the bundle being the launch-block buyers).
--
-- chainwatch's launch tracker (services/chainwatch launch-open.ts) already counts the launch block's
-- tokens for `block_share` (0154) and keeps the first-second buyers (`first_buyers`); the launch
-- block's own wallets and their tokens were counted only in the launch-intel archive, never here. The
-- Info tab reads what these wallets hold now (one chain call, services/read coin-holders.ts) against
-- what they bought.
--
--   block_buyers    the wallets, creator left out, that bought within launchSignals.blockWindowMs of
--                   the launch, in buying order, at most launchSignals.blockBuyersKept. Empty: the
--                   launch block held no buyer but the creator. NULL: not recorded (a launch before
--                   this migration), which the tab says rather than reading as no bundle.
--   bundle_tokens   the tokens those wallets bought in the launch block, whole tokens.
--
-- One function for the read service, whose role reads no internal table: the bundle of one coin.
-- Security definer, as 0193's. (Smart wallets are not offered to it: that list is our own judgement of a
-- wallet, and the screen shows facts about the world, never our reasoning.)
--
-- What breaks if changed carelessly: NULL and empty must stay apart. NULL is "we did not watch this
-- launch's block"; empty is "the block had no buyer but the creator". The tab shows the first as a dash
-- with its reason and the second as no bundle.

alter table internal.launch_open
  add column block_buyers  text[] check (block_buyers is null or cardinality(block_buyers) <= 64),
  add column bundle_tokens double precision check (bundle_tokens is null or bundle_tokens >= 0);

comment on column internal.launch_open.block_buyers is
  'The launch block''s buyers other than the creator, in buying order, at most launchSignals.blockBuyersKept (0194). NULL: not recorded (before 0194).';
comment on column internal.launch_open.bundle_tokens is
  'The tokens block_buyers bought in the launch block, whole tokens (0194). NULL with block_buyers.';

create function public.coin_launch_bundle(addr text)
returns table (block_buyers text[], bundle_tokens double precision)
language sql stable security definer set search_path = pg_catalog, internal as $$
  select o.block_buyers, o.bundle_tokens from internal.launch_open o where o.address = addr
$$;

revoke all on function public.coin_launch_bundle(text) from public;
grant execute on function public.coin_launch_bundle(text) to insidor_app;

comment on function public.coin_launch_bundle(text) is
  'A coin''s launch-block buyers and their tokens (0194), for the token page''s Info tab. No row: the launch was not watched.';
