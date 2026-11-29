-- 0193_coin_opened.sql
--
-- WHEN A COIN'S PAGE WAS LAST OPENED, so the post its launch links is read again while people look
-- at it (the owner, 2026-11-24: "hide stale views and add the rereads").
--
-- ── WHY ──────────────────────────────────────────────────────────────────
--
-- The token page's post card shows the views of the post a coin's launch links (services/read
-- coin-about.ts LINKED_POST_SQL), read from public.item.counters. That count is the one taken when
-- the coin's link step first fetched the post (runner work/coin-links.ts), and nothing fetched it
-- again: of 206,987 linked posts with a count on 24 Nov, 53,309 read 0, 99% of those read within ten
-- minutes of the post (median 18 seconds). "0 views" on a post that may now have millions.
--
-- The runner's linked-post re-read (work/linked-reread.ts, Policy.feed.linkedReread) fetches those
-- posts again whole, which rewrites item.counters. It reads only the posts of coins someone is
-- looking at: coins whose page was opened lately (this table) and coins the app first showed lately
-- (internal.coin_shown, 0145). Nothing recorded a page being opened before this.
--
-- ── WHAT IS ADDED ────────────────────────────────────────────────────────
--
-- internal.coin_opened         one row per coin: the last time its About read was asked for
-- public.note_coin_opened()    how the read service records it: the read role writes nothing else,
--                              so this one function runs as its owner and only ever moves a coin's
--                              time forward
--
-- What breaks if changed carelessly: the row is per coin and holds only the LAST open. A row per
-- open would grow with every page view; the re-read only asks "opened lately?", and the cap that
-- bounds its money is the lane's daily dollars (internal.lane_spend), not this table.

create table internal.coin_opened (
  address   text primary key,
  opened_at timestamptz not null
);

create index coin_opened_at on internal.coin_opened (opened_at);

comment on table internal.coin_opened is
  'The last time each coin''s page asked for its About read (0193): the runner re-reads the post the coin links while people look at it.';

create function public.note_coin_opened(addr text) returns void
  language sql security definer set search_path = pg_catalog, internal as $$
  insert into internal.coin_opened (address, opened_at)
  select addr, clock_timestamp()
   where addr is not null and addr <> ''
  on conflict (address) do update set opened_at = excluded.opened_at
   where internal.coin_opened.opened_at < excluded.opened_at
$$;

revoke all on function public.note_coin_opened(text) from public;
grant execute on function public.note_coin_opened(text) to insidor_app;
