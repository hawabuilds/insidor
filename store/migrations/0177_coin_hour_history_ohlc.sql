-- 0177_coin_hour_history_ohlc.sql
--
-- A CALLED COIN'S TOKEN CHART DRAWS ITS WHOLE LIFE FROM WHAT WE ALREADY KEEP (the owner, 2026-11-14,
-- on $Chubby: our chart said "Chart from 4 Nov" and opened on one red candle, where the coin launched
-- on 25 October and ran to $200K).
--
-- ── WHY ──────────────────────────────────────────────────────────────────
--
-- A coin chainwatch began recording mid-life has our candles only from then (0144). For its whole
-- life the read service asks the market source and waits 1.5 s (services/read market.ts); on the free
-- plan that is often too slow or refused, and the chart falls back to ours, from mid-life. But every
-- call already has its pool's hourly history kept (internal.coin_hour, 0171) — from the launch hour
-- for $Chubby. The token chart (own-market.ts) now draws its hourly and daily views from those hours
-- before our recording began; it needs each hour's open and low as well as the high and close the
-- calls board reads.
--
-- ── WHAT CHANGES ─────────────────────────────────────────────────────────
--
-- public.coin_hour_history gains `o` and `l` (appended: a view's existing columns keep their places).
--
-- What breaks if changed carelessly: the column order. `create or replace view` may only add columns
-- at the end; the board's and the chart's reads name their columns.

create or replace view public.coin_hour_history as
select address, bucket, h, c, volume_usd, o, l from internal.coin_hour;

comment on view public.coin_hour_history is
  'Called coins'' hourly candles from their own pool (0171, open and low from 0177), for the calls board and the token chart. Runs as its owner.';
