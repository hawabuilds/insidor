-- 0207_push_story_first_shown.sql
--
-- WHEN THE STORY A POST BELONGS TO FIRST REACHED FOR YOU, FOR PUSH RULE 2 (the owner, 2026-12-04, of $Jesus: "okay do
-- it"; Policy.notify.launch.storyTiming, services/notify launch.ts).
--
-- ── WHY ──────────────────────────────────────────────────────────────────
--
-- Rule 2 pushes a coin only if it launched after we had its post on For You ("we had it first"). $Jesus was picked on
-- a reply to the viral reply "@AdamMayer so did Jesus"; that post reached For You at 04:08 on 4 Dec, after the coin
-- launched at 00:33, so it was refused. But the story — the viral reply and the posts quoting or answering it — had
-- been on For You since 11:39 on 3 Dec: we did have it first. One story is the original post plus every post quoting
-- it or replying to it; its For You time is the earliest of theirs. Replayed 27 Nov to 4 Dec over 463 picks, For You
-- showings only: of the picked posts themselves on For You (the only ones the push reads), $Jesus is added and $FSD
-- (already pushed another way) passes too; nothing else changes.
--
-- ── WHAT IS ADDED ────────────────────────────────────────────────────────
--
-- public.push_story_first_shown(items)   for each post of `items` (at most 1,000): the earliest For You first-shown
--                                        time among its story — the post it quotes or answers (or itself), and every
--                                        post quoting or answering that one. No row: no member was ever on For You.
-- internal.post_reply (reply_to)         an index, so "the replies to this post" is a lookup, not a scan.
--
-- A `security definer` read, as 0206's: notify runs as insidor_people, which is not granted internal.post_reply and
-- should not be — it needs one timestamp per post, not the reply graph. A notify still on the old code never calls it,
-- so this can be applied before the deploy.
--
-- What breaks if changed carelessly: the grant (revoked, the caller falls back to each post's own time, which is rule
-- 2 as before v293); and the story's edge. Widened past direct quotes and replies (quotes of quotes, the narrative), a
-- coin launched days after some loosely related post was shown would pass rule 2 — the replay measured only this edge.

create index if not exists post_reply_reply_to_idx on internal.post_reply (reply_to);

create function public.push_story_first_shown(items text[])
returns table (item_id text, first_shown_at timestamptz)
language sql stable security definer set search_path = pg_catalog, public, internal as $$
  with mine as (
    select x.item_id, coalesce(i.reproduction_of, r.reply_to, x.item_id) as origin
      from unnest(items[1:1000]) as x(item_id)
      left join public.item i on i.item_id = x.item_id
      left join internal.post_reply r on r.item_id = x.item_id
  ), members as (
    select m.item_id, m.origin as member from mine m
    union
    select m.item_id, q.item_id from mine m join public.item q on q.reproduction_of = m.origin
    union
    select m.item_id, p.item_id from mine m join internal.post_reply p on p.reply_to = m.origin
  )
  select b.item_id, min(f.first_shown_at)
    from members b
    join public.feed_post f on f.feed_id = 'fyp' and f.item_id = b.member
   group by b.item_id
$$;

revoke all on function public.push_story_first_shown(text[]) from public;
grant execute on function public.push_story_first_shown(text[]) to insidor_people;

comment on function public.push_story_first_shown(text[]) is
  'Per post: the earliest For You first-shown time of its story (the original it quotes or answers, and every quote or reply of that original) (0207), for push rule 2.';
