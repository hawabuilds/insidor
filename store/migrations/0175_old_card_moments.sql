-- 0175_old_card_moments.sql
--
-- AN OLD CALL'S CHART MARKS THE MOMENT THE BOARD MEASURES FROM (the owner, 2026-11-14, on $Maxxing:
-- the board said 14:13 at $3.3K while its token chart's Insidor logo said 14:26 at $19.4K — "match
-- them").
--
-- ── WHY ──────────────────────────────────────────────────────────────────
--
-- 0145 began writing a coin's card moment on 27 October 18:35 UTC. For a coin first shown before then,
-- internal.coin_shown holds only its first alert. The calls board (services/read calls.ts) already
-- starts such a call when its For You card first showed the coin, if that came first: the post's first
-- For You frame, or the coin's match to the post when that came later (0173) — $FTR a minute after
-- launch, its alert five hours later. The token chart reads coin_shown, so it kept marking the alert,
-- and the two disagreed on 217 coins.
--
-- ── WHAT CHANGES ─────────────────────────────────────────────────────────
--
-- Those coins' coin_shown rows move to the board's card moment, source 'card', with the market cap of
-- the first reading within ten minutes after it (the board's START_READING_MIN) — or no cap, which the
-- chart shows as the time alone, never a guessed figure (47 of 217 had no reading). The selection is
-- calls.ts's own `moved` rule, so after this the rule finds nothing left to move and both read the one
-- moment.
--
-- What breaks if changed carelessly: the cut-off and `card_at < shown_at`. A row from 0145 on is a
-- real card moment and must not be replaced; a card after the alert is not an earlier showing.

with card as (
  select distinct on (f.payload #>> '{coins,coin,address}')
         f.payload #>> '{coins,coin,address}' as address, f.item_id, f.first_shown_at
    from public.feed_post f
   where f.feed_id = 'fyp' and f.withdrawn_at is null
     and f.payload #>> '{coins,kind}' in ('one', 'matched')
     and coalesce(f.payload #>> '{coins,coin,address}', '') <> ''
   order by f.payload #>> '{coins,coin,address}', f.first_shown_at
), m as (
  select s.address, s.shown_at, a.minted_at, coalesce(cd.item_id, al.item_id) as item_id,
         coalesce(cd.first_shown_at,
                  (select min(f.first_shown_at) from public.feed_post f where f.feed_id = 'fyp' and f.item_id = al.item_id)) as first_shown_at
    from internal.coin_shown s
    join public.asset a on a.chain = 'solana' and a.address = s.address
    left join card cd on cd.address = s.address
    left join public.coin_call_alert al on al.address = s.address
   where s.source = 'alert' and s.shown_at < timestamptz '2026-10-27 18:35:18+00'
), k as (
  select m.*, greatest(m.first_shown_at, coalesce(fm.found_at, m.first_shown_at)) as card_at
    from m
    left join public.coin_first_matched fm on fm.item_id = m.item_id and fm.address = m.address
), moved as (
  select k.address, k.item_id, k.card_at,
         (select r.market_cap_usd from public.market_reading r
           where r.chain = 'solana' and r.address = k.address and r.market_cap_usd > 0
             and r.taken_at >= k.card_at and r.taken_at < k.card_at + interval '10 minutes'
           order by r.taken_at limit 1) as cap
    from k
   where k.card_at > k.minted_at and k.card_at < k.shown_at
)
update internal.coin_shown s
   set shown_at = v.card_at, mc_usd = v.cap, item_id = v.item_id, feed_id = 'fyp', source = 'card'
  from moved v
 where v.address = s.address;
