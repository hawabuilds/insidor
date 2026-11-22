-- 0178_scam_coin.sql
--
-- A SCAM COIN IS SHOWN NOWHERE (the owner, 2026-11-18, on a $GTA6 volume bot held by 256 GTA posts:
-- "we dont want scam coins displayed anywhere on the app").
--
-- ── WHY ──────────────────────────────────────────────────────────────────
--
-- The runner's scam screens (bundled holders, the volume bot and its slow drip: core match/bundle.ts and
-- match/volume-bot.ts) kept their verdicts in its memory and acted only on a post's or narrative's pick.
-- Search, the coin lists of a post or story, the Tape, Create's coin lists and the launches rail never
-- heard of them, and a restart forgot them. This table is the one place a coin is marked a scam, written
-- by the runner the moment a screen finds one and by the owner's word, and read by every surface that
-- lists coins: a marked coin is left out of every list. One table, so a new surface has one thing to read.
--
-- ── WHAT CHANGES ─────────────────────────────────────────────────────────
--
-- internal.scam_coin    one row per coin: which screen marked it (`kind`), what it saw, when.
-- public.scam_coin      the read service's view of it (address, kind, when).
-- public.tape_coin      the Tape (0141) leaves marked coins out; its columns are unchanged.
-- The owner's 13 scam calls of the real-runner review (2026-11-09) and the $GTA6 drip are seeded.
--
-- What breaks if changed carelessly: un-marking. A marked coin is never un-marked by a screen (a bundle stays
-- one; a bot that paused is still a bot). Only the owner may take a coin off, by deleting its row.

create table internal.scam_coin (
  address    text primary key,
  kind       text not null check (kind in ('bundle', 'volume_bot', 'drip', 'owner')),
  evidence   jsonb not null default '{}'::jsonb,
  flagged_at timestamptz not null default now()
);

comment on table internal.scam_coin is
  'Coins shown nowhere (0178): marked by the runner''s bundle and volume-bot screens or by the owner. Read by every coin list.';

grant select, insert, update on internal.scam_coin to insidor_internal;

create view public.scam_coin as select address, kind, flagged_at from internal.scam_coin;
comment on view public.scam_coin is 'The coins every surface leaves out (0178). Runs as its owner.';
grant select on public.scam_coin to insidor_app;

insert into internal.scam_coin (address, kind, evidence) values
  ('4nJoR7zYPKRMZmmf3jE1debHuTuvQTT841VVsYLMpump', 'owner', '{"note":"the owner checked it: a scam (reports/real-runners-2026-11-09)"}'),
  ('51gYnrYvbU5hbqvxovHoRbhnAZuLG7Xvsvfj9tj1MKcq', 'owner', '{"note":"the owner checked it: a scam (reports/real-runners-2026-11-09)"}'),
  ('5GhKTbF8c1P1bjkrFqBFc6P9H9VtToJjjR68QSzEFvP2', 'owner', '{"note":"the owner checked it: a scam (reports/real-runners-2026-11-09)"}'),
  ('67XYfxjEsAnyBMQ4p8z9rm6oknsN9ZA9ZU1aLihNpump', 'owner', '{"note":"the owner checked it: a scam (reports/real-runners-2026-11-09)"}'),
  ('6Mt1oHb12F7JvJhFqcYERPJ3YqKgMGF9b8623uFYpump', 'owner', '{"note":"the owner checked it: a scam (reports/real-runners-2026-11-09)"}'),
  ('8ctbRatrLwS6m35mNajbDimiaM4x7bmfGTprBmZnpump', 'owner', '{"note":"the owner checked it: a scam (reports/real-runners-2026-11-09)"}'),
  ('AjSsMLTfoajE8ndrQkWYNpa28JLu8PYUbCXEg8UyfkZH', 'owner', '{"note":"the owner checked it: a scam (reports/real-runners-2026-11-09)"}'),
  ('E5c1JvHbwEf3ud2m4PXPMugcMDevLrnskq7sj1FTpump', 'owner', '{"note":"the owner checked it: a scam (reports/real-runners-2026-11-09)"}'),
  ('FpSSpq3ihKik7gHy5R166ZB33V1tsdLtCbr4f4xtpump', 'owner', '{"note":"the owner checked it: a scam (reports/real-runners-2026-11-09)"}'),
  ('Rv97XEhwDCarAMNVFUfGg51WnxTukwHfHLRwV4Dpump', 'owner', '{"note":"the owner checked it: a scam (reports/real-runners-2026-11-09)"}'),
  ('fNe5xuFMZEinDmpvwPA45MumjUuXfuMdytjDpEhpump', 'owner', '{"note":"the owner checked it: a scam (reports/real-runners-2026-11-09)"}'),
  ('jJFXmmtwuYtsEuxxxuvY5QbLqZjWQFfE2xNgL6rpump', 'owner', '{"note":"the owner checked it: a scam (reports/real-runners-2026-11-09)"}'),
  ('v5AXPNX9izyj2vXYakFJxjZucaXF2PPFb3e2dYJpump', 'owner', '{"note":"the owner checked it: a scam (reports/real-runners-2026-11-09)"}'),
  ('A4BeFbdjGNK2KCHmyNQ3fLBSGcbSK6AKr37pEqBxpump', 'drip', '{"note":"9 buys a minute from returning wallets, no sells, 17-18 Nov; the owner: clearly a scam"}')
on conflict (address) do nothing;

create or replace view public.tape_coin as
with origin as (
  select address from internal.post_coin_pick where outcome = 'picked' and address is not null
  union
  select address from internal.narrative_coin_pick where outcome = 'picked' and address is not null
  union
  select coin_address from internal.owner_feedback where subject_kind = 'coin_match' and verdict in ('right', 'wrong') and coin_address is not null
),
coin as (
  select a.address, a.symbol, a.image_uri, a.venue_id, a.origin, a.asset_key
    from public.asset a join origin o on o.address = a.address
   where a.chain = 'solana'
     and not exists (select 1 from internal.scam_coin s where s.address = a.address)
),
hours as (
  select m.asset_key, date_trunc('hour', m.taken_at) as h, max(m.volume_1h_usd) as v
    from public.market_reading m join coin c on c.asset_key = m.asset_key
   where m.taken_at >= now() - interval '24 hours' and m.volume_1h_usd is not null
   group by 1, 2
),
day as (select asset_key, sum(v) as volume_24h from hours group by 1),
latest as (
  select distinct on (m.asset_key) m.asset_key, m.taken_at, m.market_cap_usd, m.price_change_24h_pct, m.volume_1h_usd,
         coalesce(m.buys_1h, 0) + coalesce(m.sells_1h, 0) as trades, m.tradable
    from public.market_reading m join coin c on c.asset_key = m.asset_key
   where m.taken_at >= now() - interval '2 hours'
   order by m.asset_key, m.taken_at desc
)
select jsonb_build_object(
         'coinId', 'solana:' || c.address, 'address', c.address, 'ticker', c.symbol, 'imageUrl', c.image_uri,
         'tradable', coalesce(l.tradable, false),
         'marketCapUsd', jsonb_build_object('v', l.market_cap_usd),
         'priceChange24h', jsonb_build_object('v', l.price_change_24h_pct),
         'volume1hUsd', jsonb_build_object('v', l.volume_1h_usd),
         'trades1h', jsonb_build_object('v', l.trades),
         'volume24hUsd', jsonb_build_object('v', d.volume_24h)
       ) as coin,
       (extract(epoch from l.taken_at) * 1000)::bigint as at_ms, c.venue_id, c.origin
  from coin c join latest l on l.asset_key = c.asset_key join day d on d.asset_key = c.asset_key;
