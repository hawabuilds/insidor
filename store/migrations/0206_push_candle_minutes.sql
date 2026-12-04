-- 0206_push_candle_minutes.sql
--
-- OUR OWN CHART'S LAST MINUTES OF A COIN, FOR THE PAINTED-CHART PUSH SCREEN (the owner, 2026-12-04: "two more scams
-- we received a notification for"; Policy.notify.launch.screens.painted, services/notify push-screens.ts).
--
-- ── WHY ──────────────────────────────────────────────────────────────────
--
-- $NORESTOCK was pushed to everyone at 02:28 on 4 Dec saying $45K and $Tesla at 22:15 on 3 Dec saying $57K. A machine
-- was painting both charts: 88-90 buys in every single minute at $5.86 a trade, and ~280 buys a minute at $2.08.
-- $Tesla was at $1.4K five minutes later, $NORESTOCK two hours later. The bot-buying and dump screens (0196, 0200)
-- read internal.coin_trade_minute, which chainwatch fills for a coin's first watched hour only and for SOL-quoted
-- coins only; these two were 3.5 and 7 hours old when they were pushed, so those screens had no rows and judged
-- nothing. The minute candles (0144) are written for every coin busy enough to chart (twenty trades in half an hour,
-- which a coin bought every minute always is), for as long as it trades, in any quote token we can price, and each
-- row carries the minute's buys, sells and dollars traded: enough to see the machine.
--
-- ── WHAT IS ADDED ────────────────────────────────────────────────────────
--
-- public.push_candle_minutes(addrs, since)   each one-minute candle of these coins since `since`: its minute, its
--                                            close in dollars per token, the dollars traded, the buys and the sells
--                                            (0144). No rows: not charted, or no trade since.
--
-- A separate function, not a wider push_last_candle: a notify still running the old code keeps calling 0196's
-- function unchanged, so this can be applied before or after the deploy. A `security definer` read by primary key
-- (chart_coin's address, then coin_candle_1m's (coin_id, bucket)), as 0196's three; at most the coins of one push
-- pass and the dozen minutes the screen reads of each.
--
-- What breaks if changed carelessly: the grants. Revoked, the painted screen reads nothing and judges nothing (the
-- caller treats a failed read as "not judged"); granted to insidor_app, the read role would see our trade counts.
-- And `since`: dropped, the read is every minute each coin traded in the week the minute table keeps.

create function public.push_candle_minutes(addrs text[], since timestamptz)
returns table (address text, bucket timestamptz, c double precision, volume_usd double precision, buys integer, sells integer)
language sql stable security definer set search_path = pg_catalog, internal as $$
  select k.address, m.bucket, m.c, m.volume_usd, m.buys, m.sells
    from internal.chart_coin k
    join internal.coin_candle_1m m on m.coin_id = k.id and m.bucket >= since
   where k.address = any(addrs[1:200])
   order by k.address, m.bucket
$$;

revoke all on function public.push_candle_minutes(text[], timestamptz) from public;
grant execute on function public.push_candle_minutes(text[], timestamptz) to insidor_people;

comment on function public.push_candle_minutes(text[], timestamptz) is
  'Per coin and minute since `since`: the one-minute candle''s close in dollars per token, dollars traded, buys and sells (0206), for the push screens'' painted-chart check.';
