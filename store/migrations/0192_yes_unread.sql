-- 0192_yes_unread.sql
--
-- HOW MANY YOUNG "YES" POSTS STILL HOLD ONLY THEIR FIRST VIEW READING, for the owner's health alarm
-- (services/notify health-alarm.ts, 2026-11-24).
--
-- A post the judge says yes to can only join For You on a reading that shows it clearing the views
-- bar, so it must be read again soon after it is found (the runner's TRACK puts such posts first,
-- track-gate.ts `judgedYesUnshown`). From at least 20 Nov a bug in how TRACK counted its per-pass
-- reads left most of them on their one first reading for hours: 35–86% of the yeses posted 30–90
-- minutes before each sample, and on 23 Nov the post behind $JIMMY (~12x) never reached For You.
-- Every other health bar stayed green: judging ran, the namer and the matcher produced. This
-- function is the bar that would have seen it.
--
-- Counts, as of `p_now`: the posts posted 30 to 90 minutes before it that a lane found at least 20
-- minutes before it, whose newest non-kind answer is a coinable yes at the policy's confidence bar
-- (0.70; 0.75 on a video frame, contracts policy.ts `qualify.minJudgeConfidence`), whose kind is
-- not one For You holds back (policy.ts `judge.heldKinds`, less OWNER_REPEAT, which is worked out
-- elsewhere), and that are not on For You; and of those, how many have at most one view reading.
-- Left out, because TRACK rightly does not chase them yet or at all, or asked and got nothing: a
-- yes on For You (read there), a held kind (never shown), a post found under 20 minutes ago (a post
-- found an hour after it was posted has not had its turn), and a post the source left out of an
-- answered re-read (0131 internal.post_unreturned: deleted, protected or hidden, so no reading can
-- come). Measured the afternoon of the fix, these were all but a handful of what a looser count
-- still called stuck; a whole failed re-read call is not an unreturned post and still counts.
--
-- Security definer, like 0152's functions: the alert service's role reads no internal table.
--
-- What breaks if changed carelessly: the confidence bars and held kinds here must follow the policy's. Looser, the
-- alarm counts posts TRACK rightly does not chase; stricter, it misses the ones it should.

create or replace function internal.yes_unread(p_now timestamptz)
returns table (yeses integer, one_reading integer)
language sql
stable
security definer
set search_path = internal
as $$
  with y as (
    select distinct on (j.item_id) j.item_id, j.coinable, j.confidence, j.looked_at
      from internal.post_judgement j
      join public.item i on i.item_id = j.item_id
     where j.judged_at > p_now - interval '3 hours'
       and j.prompt_id not like 'post-kind%'
       and i.origin = 'observed'
       and i.posted_at between p_now - interval '90 minutes' and p_now - interval '30 minutes'
     order by j.item_id, j.judged_at desc, j.id desc
  )
  select count(*)::integer,
         count(*) filter (where (select count(*) from public.observation o where o.item_id = y.item_id and o.kind = 'reach') <= 1)::integer
    from y
   where y.coinable
     and y.confidence >= case when y.looked_at = 'videoFrame' then 0.75 else 0.7 end
     and (select min(f.found_at) from internal.item_found_by f where f.item_id = y.item_id) <= p_now - interval '20 minutes'
     and coalesce((select upper(trim(k.proposed_name)) from internal.post_judgement k
                    where k.item_id = y.item_id and k.prompt_id like 'post-kind%'
                    order by k.judged_at desc, k.id desc limit 1), '') not in ('ADULT', 'SPORT', 'POLITICS', 'PLUSH', 'MASCOT', 'REALITY_TV')
     and not exists (select 1 from public.feed_post p where p.item_id = y.item_id and p.feed_id = 'fyp')
     and not exists (select 1 from internal.post_unreturned u where u.item_id = y.item_id and u.last_at <= p_now);
$$;

revoke all on function internal.yes_unread(timestamptz) from public;
grant execute on function internal.yes_unread(timestamptz) to insidor_people;

comment on function internal.yes_unread(timestamptz) is
  'Young judged-yes posts not on For You, and how many hold only one view reading. For the owner''s health alarm (services/notify health-alarm.ts).';
