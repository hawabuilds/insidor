-- 0198_push_chart_newest.sql
--
-- WHETHER OUR OWN CHART IS LIVE AT ALL, FOR THE DEAD-COIN PUSH SCREEN (the owner, 2026-11-26: "build fix 1";
-- services/notify push-screens.ts).
--
-- ── WHY ──────────────────────────────────────────────────────────────────
--
-- 0196's price screen judges a coin only on a candle from the last few minutes. A coin that crashed and stopped
-- trading never has one, so it was never judged: $StareCat crashed to $1.3K at 13:23 on 25 Nov and was pushed to
-- everyone at 14:57 as a $27.9K coin. The screen now also reads a coin's last candle when it is old — a coin with
-- no trades since is still at that price. But that is true only while chainwatch is writing candles: in an outage
-- every coin's last candle goes old at once, and a coin running through the outage would be refused on a price
-- from before it ran. An outage is not a claim. This function says when ANY coin last traded on our chart, so the
-- screen reads an old candle only while the chart as a whole is live.
--
-- ── WHAT IS ADDED ────────────────────────────────────────────────────────
--
-- public.push_chart_newest()   the newest one-minute candle's minute across all coins. NULL: nothing charted.
--
-- A `security definer` read of one value off coin_candle_1m_bucket_idx (0144), as 0196's three: the notify role is
-- never granted `internal`.
--
-- What breaks if changed carelessly: the index. Without coin_candle_1m_bucket_idx this is a scan of the minute
-- table on every push pass.

create function public.push_chart_newest()
returns timestamptz
language sql stable security definer set search_path = pg_catalog, internal as $$
  select max(bucket) from internal.coin_candle_1m
$$;

revoke all on function public.push_chart_newest() from public;
grant execute on function public.push_chart_newest() to insidor_people;

comment on function public.push_chart_newest() is
  'The newest one-minute candle''s minute across all coins (0198): whether our own chart is live, for the push screens'' dead-coin check.';
