-- 0232_news_push_reach.sql
--
-- LET NOTIFY READ THE NEWEST VIEWS OF A POST, FOR THE OLDER COIN'S NEWS PUSH (policy.v325; the owner, 2026-12-14: "fix
-- the Poppy views being stored as 0"). public.item.counters is rewritten only when a post is fetched whole; TRACK's
-- re-reads of For You posts land in public.observation (0003). services/notify news-push.ts pushes once a post has its
-- views, so it reads the larger of the two — $Poppy's post was stored at 0, read 52 s after it was posted.
--
-- Read-only: the runner is the only writer of readings. The read is one row per post through the primary key
-- (item_id, kind, captured_at), newest first, for the handful of picks inside the push's two-hour window.
--
-- What breaks if changed carelessly: granting more than select. Without it notify's pass reads a permission error and
-- pushes nothing (news-push.ts treats 42501 as "nothing to push"), so the code can ship first.

grant select on public.observation to insidor_people;
