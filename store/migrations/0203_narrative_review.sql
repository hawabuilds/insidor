-- 0203_narrative_review.sql
--
-- EACH NARRATIVE READ WHOLE: WHAT IT IS ABOUT, WHICH OF ITS POSTS ARE NOT, AND WHICH TWO ARE ONE.
--
-- ── WHY ──────────────────────────────────────────────────────────────────
--
-- The owner, 2026-11-30: narratives "not ripping the characters correctly", "multiple narratives for
-- something that should be one", and "it should be by character and event". The grouping links posts two
-- at a time and never reads a narrative's posts together, so Pan Baobao the fat leopard came out as three
-- narratives, one of them mostly unrelated snow leopards and a footballer. From policy.v278
-- (Policy.narrative.review, services/runner work/narrative-review.ts) a model reads each narrative's posts
-- together once and every later pass reads what it said from here.
--
-- ── WHAT CHANGES ─────────────────────────────────────────────────────────
--
-- internal.narrative_review        one row a narrative: its character and event, the title the review
--                                  wrote, whether it is a meme or news, and whether it is hidden from the
--                                  tab and why. The projector reads `hidden` every frame.
-- internal.narrative_post_review   one row a post read for a narrative: in or out, and why. An `out` row
--                                  keeps the post from ever being grouped into that narrative again; an
--                                  out for a junk rule (`junk_bar`, `owner_repeat`, `promotion`) keeps it
--                                  out of every narrative. A merge moves the rows with the posts.
-- internal.narrative_merge_check   each pair of narratives asked "the same character and the same event?",
--                                  once, `a` < `b`, with the answer.
--
-- Nothing is written to internal.narrative itself: no DDL on the table the projector holds for minutes,
-- and a review's merge is written as merged_by 'same_subject' with its own row here to tell it apart.
--
-- What breaks if changed carelessly: the out rows. They are the only thing that stops the next grouping
-- pass putting an outlier straight back; dropped, every narrative regrows its junk within minutes.

create table internal.narrative_review (
  narrative_id  text        primary key check (length(narrative_id) between 1 and 200),
  character     text        check (character is null or length(character) between 1 and 300),
  event         text        check (event is null or length(event) between 1 and 300),
  title         text        check (title is null or length(title) between 1 and 120),
  kind          text        check (kind is null or kind in ('meme', 'news')),
  hidden        boolean     not null default false,
  hidden_reason text        check (hidden_reason is null or hidden_reason in ('news', 'too_few')),
  posts_read    integer     not null default 0 check (posts_read >= 0),
  model         text        not null check (length(model) between 1 and 200),
  reviewed_at   timestamptz not null default now(),
  check (hidden = (hidden_reason is not null))
);
create index narrative_review_hidden_idx on internal.narrative_review (narrative_id) where hidden;
create index narrative_review_at_idx on internal.narrative_review (reviewed_at desc);

create table internal.narrative_post_review (
  narrative_id text        not null check (length(narrative_id) between 1 and 200),
  item_id      text        not null check (length(item_id) between 1 and 300),
  verdict      text        not null check (verdict in ('in', 'out')),
  reason       text        check (reason is null or reason in ('outlier', 'junk_bar', 'owner_repeat', 'promotion')),
  model        text        not null check (length(model) between 1 and 200),
  reviewed_at  timestamptz not null default now(),
  primary key (narrative_id, item_id),
  check ((verdict = 'out') = (reason is not null))
);
create index narrative_post_review_item_idx on internal.narrative_post_review (item_id) where verdict = 'out';

create table internal.narrative_merge_check (
  a          text        not null check (length(a) between 1 and 200),
  b          text        not null check (length(b) between 1 and 200),
  answer     text        not null check (answer in ('yes', 'no', 'unsure')),
  merged     boolean     not null default false,
  model      text        not null check (length(model) between 1 and 200),
  checked_at timestamptz not null default now(),
  primary key (a, b),
  check (a < b)
);
create index narrative_merge_check_at_idx on internal.narrative_merge_check (checked_at desc);

comment on table internal.narrative_review is
  'Policy.narrative.review (0203): a narrative read whole by the review model: its character, event, title, meme or news, and whether the tab hides it.';
comment on table internal.narrative_post_review is
  'Policy.narrative.review (0203): each post read for a narrative, in or out and why; an out is never grouped into that narrative again, a junk out into none.';
comment on table internal.narrative_merge_check is
  'Policy.narrative.review.merge (0203): each pair of narratives asked whether they are the same character and the same event, once.';
