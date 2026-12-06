-- 0214_post_video.sql
--
-- A SHOWN SHORT VIDEO'S FILE, COPIED INTO OUR OWN STORAGE, so the post plays in the app's own
-- player the way a text-source video does (the owner, 2026-12-06).
--
-- The short-video source hands a video's file out only as a signed link that stops loading within
-- a day (6 hours from a by-id read, 24 from a search; measured 2026-12-06), and whose address does
-- not end in `.mp4`, which the read service and the app both require of a file they play. So the
-- file is copied once, while its link loads, into the public picture bucket as
-- `post-videos/<file>.mp4`, and the read service lays that address onto the post's media when the
-- post is read. The copy does not expire.
--
-- One row per POST, not per link (0119 keys a picture by its link's path): a video's signed link
-- is different on every read, host and path included, so the link names nothing stable; the post's
-- id does, and it is what every read that plays a video already holds.
--
-- ★ WHY ITS OWN TABLE AND NOT A FIELD IN public.item.media. The item upsert replaces `media` whole
-- on every new sighting of a post (store/src/repo/items.ts), so an address written there would be
-- gone the next time a search found the post again.
--
--   item_id     the post
--   play_url    the full public address of our copy; the read service sends it as it is, so it
--               needs no storage setting of its own. Null: tried, no copy
--   bytes       the copy's size; what the bucket holds is `sum(bytes)`
--   tried_link  the exact link last taken up, copied or not. A post that got no copy is taken up
--               again only with a different link, and only after `postVideos.retryAfterMs`
--   tried_at    when it was last taken up
--   copied_at   when the copy was written; the per-day cap counts these
--   why         why the last try made no copy, in the copier's own short words (too-long, too-big,
--               expired, not-video, http-403, timeout …). Null on a copy
--
-- Nothing else about the post is stored here: no author, no words.
--
-- `public`, read by the app role (the read service joins a post's copy by its id). Written only by
-- the copier (services/project/src/post-videos.ts), on the service credential.
--
-- What breaks if changed carelessly: `play_url`'s shape. The read service and the app play a file
-- only from an https address ending in `.mp4`, so anything else stored here would be a video that
-- silently stays a still; the check below holds the copier to the one shape it writes
-- (adapters/storage/supabase/src/post-video.ts). A row with `play_url` must also be a post whose
-- stored media has a length, or the app treats the file as a silent looping clip; the copier takes
-- up no other. The read service and the copier both treat a missing table as "no copies yet", so
-- code deployed before this migration behaves as before.

create table public.post_video (
  item_id     text primary key,
  play_url    text check (play_url is null or play_url ~ '^https://[^/]+/post-videos/[0-9a-f]{32}\.mp4$'),
  bytes       integer,
  tried_link  text not null check (tried_link like 'https://%'),
  tried_at    timestamptz not null default now(),
  /* Tries in a row with `tried_link`: a passing failure (our store, a timeout) is retried with the
     same link a few times (policy `postVideos.sameLinkTries`), and this is the count. */
  tries       integer not null default 1 check (tries >= 1),
  copied_at   timestamptz,
  why         text,
  /* The per-day cap counts `copied_at`, so a copy always has one and a row without a copy never does. */
  constraint post_video_copied_when check ((play_url is null) = (copied_at is null))
);

/* The per-day cap's count, and nothing else: only copies are in it. */
create index post_video_copied_at_idx on public.post_video (copied_at) where copied_at is not null;

comment on table public.post_video is
  'Our copy of a shown short video''s file in the public bucket (post-videos/<file>.mp4), one row per post. play_url null: tried, not copied, and why says why.';

/* 0073's rule for every table in `public`: row security on, our four roles let through. */
alter table public.post_video enable row level security;
create policy insidor_roles on public.post_video for all
  to insidor_app, insidor_people, insidor_service, insidor_internal using (true) with check (true);

/* The service role writes through 0001's default privileges; the app role reads by this grant alone. */
grant select on public.post_video to insidor_app;
