-- 0182_feed_post_crowded.sql
--
-- FOR YOU'S SCROLL KEEPS THE SAME BALANCE AS ITS LIVE LIST (the owner, 2026-11-22: "gta flooded the
-- fyp i want there to be a balance of events and topics").
--
-- ── WHY ──────────────────────────────────────────────────────────────────
--
-- The live list has had a topic share since policy.v183 (services/project variety.ts: at most three of
-- one topic in any twenty cards) and an account share since v190. The scroll under it (0075
-- public.feed_post, read by services/read feed-page.ts) had neither: it shows every member newest
-- first, and the posts the share kept off the live list were exactly the ones that then filled it. On
-- GTA VI's launch weekend that was about 30 of the scroll's next 80 cards.
--
-- ── WHAT CHANGES ─────────────────────────────────────────────────────────
--
-- public.feed_post.crowded   true while the projector's scroll pass (services/project scroll-variety.ts)
--                            finds the member over its topic's or its account's share among the
--                            scroll's window; For You's pages skip it. Rewritten every pass, so a member
--                            comes back the moment its topic thins out. Not a withdrawal: the post is
--                            still a member, still on Popular and its story's page.
--
-- What breaks if changed carelessly: reading `crowded` as `withdrawn_at`. A withdrawal is a fact about the
-- post (the owner's "Not a meme", a promotion, an adult picture) and is never undone by a rule; crowded is
-- only how much of the scroll one topic may take, and is recomputed each pass.

alter table public.feed_post add column crowded boolean not null default false;

comment on column public.feed_post.crowded is
  'Over its topic''s or account''s share of For You''s scroll this pass (0182, services/project scroll-variety.ts); the scroll''s pages skip it.';
