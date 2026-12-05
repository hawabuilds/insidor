-- 0208_post_views.sql
--
-- EACH POST'S NEWEST VIEW COUNT, WHERE THE READ SERVICE CAN SEE IT (the owner, 2026-12-05: a post
-- sheet showed 190k views on a post X put at 1.03 million).
--
-- ── WHY ──────────────────────────────────────────────────────────────────
--
-- The readings loop (services/runner/src/work/readings.ts) reads For You's posts on a cadence and
-- reads a post again the moment its sheet is opened. Every reading lands in public.observation,
-- which the read service is not allowed to see (0001's split: the app's role has no SELECT on it).
-- What the read service shows is the projector's copy, written once a frame (rising_row and
-- feed_post payloads), and the stored post (public.item.counters), written only when the whole post
-- is fetched again. So a reading taken between frames, and above all the one a sheet open asks for,
-- reached nobody: on 5 Dec the sheet for x:2128756918101704781 was opened at 14:26, the read came
-- back at 1,034,178, and the sheet kept showing the frame's 190,153 from 18 hours before.
--
-- ── WHAT IS ADDED ────────────────────────────────────────────────────────
--
-- public.post_views (item_id, views, read_at)   one row per post: the newest uncensored view
--                                               count the readings loop took, with when. A row only
--                                               moves forward in time (the upsert's `where`).
--
-- A table of its own, not a write into public.item.counters: a dozen steps read the stored count
-- (narrative bars, watch accounts, promotions, the coin link's floors, admission) as "the count
-- when the post was fetched", and moving it under them would change what they decide. Here only the
-- screens that show a count read it, each taking whichever of its own and this one is newer.
--
-- It is a fact about the world (X's own view count and when we read it), so the app's role may read
-- it; nothing derived from it lives here.
--
-- What breaks if changed carelessly: the forward-only `where` in the writer
-- (store/src/repo/readings.ts `noteViews`). Without it a slow pass could land after a faster one
-- and put an older count back on screen.

create table public.post_views (
  item_id  text primary key check (length(item_id) between 1 and 200),
  views    double precision not null check (views >= 0),
  read_at  timestamptz not null
);

comment on table public.post_views is
  'Each post''s newest uncensored view count from the readings loop, with when it was read (0208); the post sheet and the coin page show it when it is newer than their own copy.';

grant select on public.post_views to insidor_app;
