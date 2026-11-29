-- 0200_push_trade_flow.sql
--
-- THE SELLING SIDE OF A COIN'S TRADE MINUTES, FOR THE DUMP PUSH SCREEN (the owner, 2026-11-28: "yes build the second
-- screen too"; Policy.notify.launch.screens.dump, services/notify push-screens.ts).
--
-- ── WHY ──────────────────────────────────────────────────────────────────
--
-- $Bedlington was pushed to everyone at 15:36 on 28 Nov saying $222.9K while it was being dumped: 90-125 wallets a
-- minute were "buying", 1-4 of them new, while 50-65 SOL a minute left and the price fell 82% in thirteen minutes.
-- 0196's push_trade_minutes hands the screens the buying side only. Telling a dump propped up by recycled buyers from
-- a coin people are still buying needs the SOL sold and the cap at each minute too.
--
-- ── WHAT IS ADDED ────────────────────────────────────────────────────────
--
-- public.push_trade_flow(addrs, since)   each minute of trading since `since`: SOL sold and the cap in SOL at the
--                                        minute's last trade (0112). No rows: not watched. NULL stays NULL.
--
-- A separate function, not a wider push_trade_minutes: a notify still running the old code keeps calling 0196's
-- function unchanged, so this can be applied before or after the deploy. A `security definer` read by primary key
-- (coin_trade_minute's (address, minute)), as 0196's three; at most the coins of one push pass.
--
-- What breaks if changed carelessly: the grants. Revoked, the dump screen reads nothing and judges nothing (the
-- caller treats a failed read as "not judged"); granted to insidor_app, the read role would see our trade record.

create function public.push_trade_flow(addrs text[], since timestamptz)
returns table (address text, minute timestamptz, sell_sol double precision, last_mcap_sol double precision)
language sql stable security definer set search_path = pg_catalog, internal as $$
  select m.address, m.minute, m.sell_sol::float8, m.last_mcap_sol::float8
    from internal.coin_trade_minute m
   where m.address = any(addrs[1:200]) and m.minute >= since
   order by m.address, m.minute
$$;

revoke all on function public.push_trade_flow(text[], timestamptz) from public;
grant execute on function public.push_trade_flow(text[], timestamptz) to insidor_people;

comment on function public.push_trade_flow(text[], timestamptz) is
  'Per coin and minute since `since`: SOL sold and the cap in SOL at the minute''s last trade (0200), for the push screens'' dump check.';
