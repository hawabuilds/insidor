-- 0224_push_story_root.sql
--
-- THE POST A COIN PUSH SHOWS, AND THE NARRATIVES THAT PUSH ONLY ONCE (policy.v310, Policy.notify.launch.story; the
-- owner, 2026-12-10: "the post sends a notification about should be the post That started that narrative … not the
-- promotional post").
--
-- ── WHY ──────────────────────────────────────────────────────────────────
--
-- A coin push showed the post the coin was matched to, which is often a promotion: $BOB linked @lilbruhfish's quote
-- of @sw3pe's quote of @gus__souza18's original, and the match landed on @sw3pe. Notify (services/notify launch.ts)
-- now walks back to where the story began, and holds a one-subject narrative to one coin push. It runs as
-- insidor_people, which is granted neither the reply graph (internal.post_reply) nor the narrative picks, and should
-- not be: it needs the chain's few posts and one flag per narrative. So, as 0207, two `security definer` reads:
--
-- public.push_story_chain(items)      for each post of `items` (at most 1,000): itself (hop 0) and each post it
--                                     quotes or answers, back up to 6 steps, with the words, the author's handle,
--                                     when we first had it and its For You picture. Notify picks the oldest step
--                                     that is not the coin's own promotion (the words carry its address, $ticker
--                                     or a launch link) — that rule lives in code, beside its tests.
-- public.push_story_narratives(items) for each post of `items`: the open narratives it belongs to, whether the runner
--                                     chose one coin for the whole narrative (narrative_coin_pick evidence
--                                     `narrativeWide`, core match/narrative-coin.ts), and the narrative's first post.
--
-- A notify still on the old code never calls either, so this can be applied before the deploy.
--
-- What breaks if changed carelessly: the walk's edge. Past direct quotes and replies (a quote's quote IS walked, one
-- step at a time, as $BOB needs), never across a narrative: the narrative's first post is read separately and is
-- shown only when it is older than the chain's start.

create function public.push_story_chain(items text[])
returns table (item_id text, hop int, member_id text, body text, handle text, first_seen_at timestamptz, thumb_url text)
language sql stable security definer set search_path = pg_catalog, public, internal as $$
  with recursive chain(item_id, hop, member_id) as (
    select x.item_id, 0, x.item_id from unnest(items[1:1000]) as x(item_id)
    union all
    select c.item_id, c.hop + 1, coalesce(i.reproduction_of, r.reply_to)
      from chain c
      join public.item i on i.item_id = c.member_id
      left join internal.post_reply r on r.item_id = c.member_id
     where c.hop < 6 and coalesce(i.reproduction_of, r.reply_to) is not null and coalesce(i.reproduction_of, r.reply_to) <> c.member_id
  )
  select c.item_id, c.hop, c.member_id, i.body, a.handle, i.first_seen_at, f.payload ->> 'thumbUrl'
    from chain c
    join public.item i on i.item_id = c.member_id
    left join public.author a on a.author_key = i.author_key
    left join public.feed_post f on f.feed_id = 'fyp' and f.item_id = c.member_id and f.withdrawn_at is null
$$;

create function public.push_story_narratives(items text[])
returns table (item_id text, narrative_id text, wide boolean, first_item_id text, first_seen_at timestamptz)
language sql stable security definer set search_path = pg_catalog, public, internal as $$
  select m.item_id, m.narrative_id, coalesce(k.outcome = 'picked' and (k.evidence ->> 'narrativeWide') = 'true', false), fp.item_id, fp.first_seen_at
    from internal.narrative_member m
    join internal.narrative n on n.narrative_id = m.narrative_id and n.state = 'open'
    left join internal.narrative_coin_pick k on k.narrative_id = m.narrative_id
    cross join lateral (
      select i.item_id, i.first_seen_at from internal.narrative_member mm join public.item i on i.item_id = mm.item_id
       where mm.narrative_id = m.narrative_id order by i.first_seen_at, i.item_id limit 1
    ) fp
   where m.item_id = any(items[1:1000])
$$;

revoke all on function public.push_story_chain(text[]) from public;
revoke all on function public.push_story_narratives(text[]) from public;
grant execute on function public.push_story_chain(text[]) to insidor_people;
grant execute on function public.push_story_narratives(text[]) to insidor_people;

comment on function public.push_story_chain(text[]) is
  'Per post: itself and each post it quotes or answers, up to 6 steps back, for the coin push to show where the story started (0224).';
comment on function public.push_story_narratives(text[]) is
  'Per post: its open narratives, whether one coin was chosen for the whole narrative, and the narrative''s first post (0224).';
