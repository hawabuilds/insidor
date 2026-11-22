-- 0180_flow_matched_posts.sql
--
-- THE MATCHING HEALTH BAR COUNTS POSTS THAT GOT A COIN, NOT COIN-TO-POST TIES. internal.flow_counts
-- (0155) is replaced with the same signature and the same windows; only the 'matching' row changes,
-- from count(*) to count(distinct item_id). 'names' is untouched.
--
-- ── WHY ──────────────────────────────────────────────────────────────────
--
-- A tie is one coin matched to one post. How many there are swings with how many coins LAUNCH, not
-- with whether the matcher works: on 18 Nov 09–12 UTC a wave of launches made 12,647 ties (2,159
-- coins) against 1,763 two days before, and that became the usual. The same hours on 19 Nov made a
-- normal 5,494, under half of it, and the owner got "Coins are not being matched to posts" while the
-- matcher was running and posts were getting coins at the normal pace (303 against 243 and 444).
--
-- Replayed every five minutes from 24 Oct to 19 Nov with the alarm's own rule (under half the larger
-- of the same hours one and two days before, held 30 minutes): ties raised 28 alarms, posts raise 3
-- (31 Oct 03:10, 2 Nov 08:55 at 94 against 208, 2 Nov 23:50), each a fall to under half.
--
-- What this gives up: the 30 Oct namer outage took matched posts only to ~62–70% of usual (ties to
-- ~40–55%), so this bar does not fire for it. The names bar does, at ~10% of its usual, and that is
-- the bar that outage belongs to. A higher line to catch it here (0.65) brings back 28 alarms.
--
-- HOW IT IS APPLIED: create or replace of a function only, no table touched, no lock held past the
-- transaction. The grant and comment are restated so the function reads the same from this file.
--
-- What breaks if changed carelessly: counting by updated_at instead of found_at would count the
-- matcher re-touching old ties, not new output (found_at is kept from the first tie, one-coin.ts).

create or replace function internal.flow_counts(p_now timestamptz, p_hours integer)
returns table (step text, recent integer, day_before integer, two_days_before integer)
language sql
stable
security definer
set search_path = internal
as $$
  with w as (select make_interval(hours => p_hours) as span)
  select 'names',
         (select count(*)::integer from internal.name_guess, w where guessed_at > p_now - w.span and guessed_at <= p_now),
         (select count(*)::integer from internal.name_guess, w where guessed_at > p_now - interval '24 hours' - w.span and guessed_at <= p_now - interval '24 hours'),
         (select count(*)::integer from internal.name_guess, w where guessed_at > p_now - interval '48 hours' - w.span and guessed_at <= p_now - interval '48 hours')
  union all
  select 'matching',
         (select count(distinct item_id)::integer from internal.one_coin_candidate, w where found_at > p_now - w.span and found_at <= p_now),
         (select count(distinct item_id)::integer from internal.one_coin_candidate, w where found_at > p_now - interval '24 hours' - w.span and found_at <= p_now - interval '24 hours'),
         (select count(distinct item_id)::integer from internal.one_coin_candidate, w where found_at > p_now - interval '48 hours' - w.span and found_at <= p_now - interval '48 hours');
$$;

revoke all on function internal.flow_counts(timestamptz, integer) from public;
grant execute on function internal.flow_counts(timestamptz, integer) to insidor_people;

comment on function internal.flow_counts(timestamptz, integer) is
  'Name guesses, and posts given a coin, in the last N hours and the same window 24 h and 48 h before. For the owner''s health alarm (services/notify health-alarm.ts).';
