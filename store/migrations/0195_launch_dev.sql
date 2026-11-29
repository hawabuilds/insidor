-- 0195_launch_dev.sql
--
-- EACH LAUNCH'S CREATOR WALLET, AS THE LAUNCH ITSELF SHOWED IT (2026-11-24): the token page's Info tab
-- says what the dev holds now (services/read coin-holders.ts), and its creator came only from
-- public.asset.creator, which no launch row of the last minutes had (the live stream's rows carry no
-- creator), so "Dev holds" read "not recorded" on nearly every coin.
--
-- chainwatch's launch tracker already takes the creator to be the maker of the launch's first trade,
-- its opening buy in the launch transaction (services/chainwatch launch-open.ts, the `dev` it watches
-- for an early sell since 0154). This keeps that wallet with the row.
--
--   dev   the maker of the launch's first trade when it was a buy; NULL when no opening buy was seen
--         (the same case as dev_buy_usd NULL) or the launch was before this migration.
--
-- coin_launch_bundle (0194) is replaced to return it too: a function's result columns cannot be
-- changed in place, so it is dropped and made again with the same grant.
--
-- What breaks if changed carelessly: the dev is the opening buyer, not the fee payer or the mint
-- authority. A launch made by one wallet and bought by another in the same transaction is the rare
-- case, and then the buyer is what this names.

alter table internal.launch_open
  add column dev text check (dev is null or length(dev) between 32 and 44);

comment on column internal.launch_open.dev is
  'The maker of the launch''s opening buy, the creator as chainwatch takes it (0195). NULL: no opening buy seen, or before 0195.';

drop function public.coin_launch_bundle(text);

create function public.coin_launch_bundle(addr text)
returns table (block_buyers text[], bundle_tokens double precision, dev text)
language sql stable security definer set search_path = pg_catalog, internal as $$
  select o.block_buyers, o.bundle_tokens, o.dev from internal.launch_open o where o.address = addr
$$;

revoke all on function public.coin_launch_bundle(text) from public;
grant execute on function public.coin_launch_bundle(text) to insidor_app;

comment on function public.coin_launch_bundle(text) is
  'A coin''s launch-block buyers, their tokens and its creator wallet (0194, 0195), for the token page''s Info tab. No row: the launch was not watched.';
