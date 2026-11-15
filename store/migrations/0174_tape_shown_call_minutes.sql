-- 0174_tape_shown_call_minutes.sql
--
-- THE TAPE IS A PLACE WE SHOW A COIN, AND A CALL IS MEASURED ON THE MINUTE (the owner, 2026-11-14:
-- "Kim and Maxxing don't seem right ... the chart says a different market cap from when we caught
-- them"; "I was able to see, even from the tape, the Nihao coin at that time, around 200 market cap";
-- "when a coin enters tape, show the Insidor logo on the chart where it first entered, and what market
-- cap").
--
-- ── WHY ──────────────────────────────────────────────────────────────────
--
-- internal.coin_shown (0145) is each coin's first appearance in the app — the moment the token chart's
-- Insidor bubble marks and the calls board (services/read calls.ts) measures from. It knew two places:
-- a For You card and a coin notification. The running coins strip (the Tape, 0141) shows coins too, and
-- nothing wrote down when. $NIHAO was on it from 00:05 at about $288K; the board started it at its
-- 00:16 alert, at $1.3M.
--
-- And the board read a call's own hour from hourly candles, whose high can come BEFORE the call: $Kim
-- ran to $65K and was dumped to $1.9K at 14:46; our alert went out at 14:47, and the board counted the
-- hour's $65K high as a 33x. Only minute prices can say what traded after the call.
--
-- ── WHAT IS ADDED ────────────────────────────────────────────────────────
--
-- coin_shown.source 'tape'     a coin's first moment on the Tape, with the market cap the Tape showed
-- public.note_tape_shown()     how the read service records it: the read role writes nothing else, so
--                              this one function runs as its owner and only ever adds a coin's FIRST
--                              appearance (a coin already shown keeps its moment, as a card's does)
-- the past, once               a coin confirmed as a post's pick that passed the Tape's own filters at a
--                              market reading before it was first shown (launchpad coin, tradable, cap
--                              $20K–$50M, not down half on the day, $24K traded over the day — the
--                              policy's runningCoins values on this date) is moved to that reading.
--                              The strip's twelve-coin cut is not replayed: nothing recorded it. 98
--                              coins on the day it was written.
-- internal.coin_call_minute    a called coin's one-minute candles around its call, from its own pool
--                              (the runner's work/call-history.ts and tools/call-history.ts) or copied
--                              from ours (0144) before those are pruned (seven days)
-- internal.coin_call_minute_read  when each coin's minutes were read, for which hour, and how it went
-- public.coin_call_minute_history the minutes, for the read role
--
-- What breaks if changed carelessly: note_tape_shown's `do nothing`. Letting a Tape entry replace an
-- earlier moment would move a call LATER every time a coin came back onto the strip.

alter table internal.coin_shown drop constraint coin_shown_source_check;
alter table internal.coin_shown add constraint coin_shown_source_check check (source in ('card', 'alert', 'tape'));

comment on table internal.coin_shown is
  'Each coin''s first appearance in the app: as a post''s matched coin or in its PvP list (source card), its first notification (alert), or its first moment on the running coins strip (tape, 0174), with the market cap shown then.';

create function public.note_tape_shown(addresses text[], caps float8[]) returns void
  language sql security definer set search_path = pg_catalog, internal as $$
  insert into internal.coin_shown (address, shown_at, mc_usd, item_id, feed_id, source)
  select a, clock_timestamp(), case when c > 0 then c end, null, null, 'tape'
    from unnest(addresses, caps) as x(a, c)
   where a is not null and a <> ''
  on conflict (address) do nothing
$$;

revoke all on function public.note_tape_shown(text[], float8[]) from public;
grant execute on function public.note_tape_shown(text[], float8[]) to insidor_app;

with pick as (
  select p.address, min(p.decided_at) as picked_at
    from internal.post_coin_pick p
   where p.outcome = 'picked' and (p.evidence ->> 'confirmed')::boolean is true
   group by p.address
), cand as (
  select s.address, s.shown_at, greatest(k.picked_at, a.minted_at) as from_at
    from internal.coin_shown s
    join pick k on k.address = s.address and k.picked_at < s.shown_at
    join public.asset a on a.chain = 'solana' and a.address = s.address
   where a.venue_id = 'solana:pumpfun' and a.origin in ('live_stream', 'backfill', 'operator')
), first_on as (
  select c.address, t.taken_at, t.market_cap_usd
    from cand c
    cross join lateral (
      select m.taken_at, m.market_cap_usd
        from public.market_reading m
       where m.chain = 'solana' and m.address = c.address
         and m.taken_at >= c.from_at and m.taken_at < c.shown_at
         and m.tradable and m.market_cap_usd between 20000 and 50000000
         and m.price_change_24h_pct > -50
         and (select sum(h.v)
                from (select max(d.volume_1h_usd) as v
                        from public.market_reading d
                       where d.chain = 'solana' and d.address = c.address
                         and d.taken_at > m.taken_at - interval '24 hours' and d.taken_at <= m.taken_at
                         and d.volume_1h_usd is not null
                       group by date_trunc('hour', d.taken_at)) h) >= 24000
       order by m.taken_at
       limit 1) t
)
update internal.coin_shown s
   set shown_at = f.taken_at, mc_usd = f.market_cap_usd, item_id = null, feed_id = null, source = 'tape'
  from first_on f
 where f.address = s.address and f.taken_at < s.shown_at;

create table internal.coin_call_minute (
  address    text             not null,
  bucket     timestamptz      not null,
  o          double precision not null,
  h          double precision not null,
  l          double precision not null,
  c          double precision not null,
  volume_usd double precision,
  primary key (address, bucket)
);

comment on table internal.coin_call_minute is
  'A called coin''s one-minute candles around its call, in dollars per coin, with the dollars traded (0174). For the calls board''s start and its call hour''s peak.';

create table internal.coin_call_minute_read (
  address  text        primary key,
  hour     timestamptz not null,
  read_at  timestamptz not null,
  status   text        not null check (status in ('read', 'ours', 'no_pool', 'failed'))
);

comment on table internal.coin_call_minute_read is
  'When each called coin''s minutes were read, for which call hour, and from where: its pool (read) or our own candles (ours) (0174).';

create view public.coin_call_minute_history as
select address, bucket, h, c, volume_usd from internal.coin_call_minute;

comment on view public.coin_call_minute_history is
  'Called coins'' one-minute highs, closes and dollars traded around the call (0174), for the calls board. Runs as its owner.';

grant select on public.coin_call_minute_history to insidor_app;
