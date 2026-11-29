-- 0196_push_screens.sql
--
-- WHAT A COIN PUSH CHECKS JUST BEFORE IT GOES OUT (the owner, 2026-11-25: "build them", "without delaying
-- push"; Policy.notify.launch.screens, services/notify push-screens.ts).
--
-- ── WHY ──────────────────────────────────────────────────────────────────
--
-- Of the 212 coins pushed 10-25 Nov, 116 had already crashed when the push arrived or lost 70% within the hour.
-- Three things we already record told most of them apart at the moment of sending, and none of the 13 real
-- runners pushed in that time: a team-bundled launch whose creator sold in its first minute (the launch's own
-- row), buying by recycled wallets in tiny amounts (our trade minutes), and a card cap far above the coin's
-- price on our own trades (our minute candles). The notify service reads as insidor_people, which is never
-- granted `internal`; these functions hand it exactly those facts for the coins of one pass, and nothing else.
--
-- ── WHAT IS ADDED ────────────────────────────────────────────────────────
--
-- public.push_launch_facts(addrs)          per coin: the tokens the launch block's other buyers bought
--                                          (0194), the creator's opening buy in SOL and whether the creator
--                                          sold in the first minute (0154). No row: launch not watched.
-- public.push_trade_minutes(addrs, since)  each closed or filling minute of trading since `since`: buys,
--                                          buyers, new buyers, SOL bought (0112). No rows: not watched.
-- public.push_last_candle(addrs)           each coin's newest one-minute candle: its minute and close in
--                                          dollars per token (0144). No row: not charted.
--
-- All three are `security definer` reads by primary key, as 0194's coin_launch_bundle; each takes at most the
-- coins of one push pass. NULL stays NULL: a fact not recorded is never handed over as zero or false.
--
-- What breaks if changed carelessly: the grants. Revoked, the screens read nothing and every push goes as
-- before (the caller treats a failed read as "not judged"); granted to insidor_app, the read role would see
-- our own launch reasoning, which the screen never shows.

create function public.push_launch_facts(addrs text[])
returns table (address text, bundle_tokens double precision, dev_buy_sol double precision, dev_sold boolean)
language sql stable security definer set search_path = pg_catalog, internal as $$
  select o.address, o.bundle_tokens, o.dev_buy_sol, o.dev_sold
    from internal.launch_open o
   where o.address = any(addrs[1:200])
$$;

create function public.push_trade_minutes(addrs text[], since timestamptz)
returns table (address text, minute timestamptz, buys integer, buyers integer, new_buyers integer, buy_sol double precision)
language sql stable security definer set search_path = pg_catalog, internal as $$
  select m.address, m.minute, m.buys, m.buyers, m.new_buyers, m.buy_sol::float8
    from internal.coin_trade_minute m
   where m.address = any(addrs[1:200]) and m.minute >= since
   order by m.address, m.minute
$$;

create function public.push_last_candle(addrs text[])
returns table (address text, bucket timestamptz, c double precision)
language sql stable security definer set search_path = pg_catalog, internal as $$
  select k.address, m.bucket, m.c
    from internal.chart_coin k
    cross join lateral (
      select x.bucket, x.c from internal.coin_candle_1m x where x.coin_id = k.id order by x.bucket desc limit 1
    ) m
   where k.address = any(addrs[1:200])
$$;

revoke all on function public.push_launch_facts(text[]) from public;
revoke all on function public.push_trade_minutes(text[], timestamptz) from public;
revoke all on function public.push_last_candle(text[]) from public;
grant execute on function public.push_launch_facts(text[]) to insidor_people;
grant execute on function public.push_trade_minutes(text[], timestamptz) to insidor_people;
grant execute on function public.push_last_candle(text[]) to insidor_people;

comment on function public.push_launch_facts(text[]) is
  'Per coin: the launch block''s other buyers'' tokens, the creator''s opening buy (SOL) and first-minute sale (0196), for the push screens. No row: not watched.';
comment on function public.push_trade_minutes(text[], timestamptz) is
  'Per coin and minute since `since`: buys, buyers, new buyers, SOL bought (0196), for the push screens.';
comment on function public.push_last_candle(text[]) is
  'Per coin: its newest one-minute candle''s minute and close in dollars per token (0196), for the push screens.';
