-- 0181_adult_post.sql
--
-- A PORN OR SEXUAL POST IS SHOWN NOWHERE (the owner, 2026-11-19: "make sure porn related content never
-- reaches the app", on a naked man under "Guys I really reeeallly like the new GTA" that sat on For You).
--
-- ── WHY ──────────────────────────────────────────────────────────────────
--
-- The runner's adult question (services/runner work/adult-screen.ts) files an ADULT answer in
-- internal.post_judgement, and the live For You frame and the narratives hold it (core kinds.ts). But
-- most surfaces never read a judgement: the For You scroll, its sorts, search, the post page, the trade
-- card and the pushes read projected copies (feed_post, rising_row, story_post) or the post itself. This
-- table is the one place a post is marked adult, written by the runner the moment the judge names one
-- and by the owner's word, and read by every surface that shows a post: a marked post is left out. One
-- table, as public.scam_coin (0178) is for coins, so a new surface has one thing to read.
--
-- ── WHAT CHANGES ─────────────────────────────────────────────────────────
--
-- internal.adult_post   one row per post: who marked it (`judge_id`: the model, or `owner`), under which
--                       wording, how sure, when.
-- public.adult_post     the read and push services' view of it (item id, when).
-- The example post that started this is seeded, with the nine others the 19 Nov check named ADULT.
--
-- What breaks if changed carelessly: un-marking. A marked post is never un-marked by a later answer (a
-- re-judge that says CLEAN is a second opinion, not proof the picture changed). Only the owner may take a
-- post off, by deleting its row.

create table internal.adult_post (
  item_id    text primary key,
  judge_id   text not null,
  prompt_id  text not null,
  confidence real not null,
  flagged_at timestamptz not null default now()
);

comment on table internal.adult_post is
  'Posts shown nowhere (0181): named ADULT by the adult question, or by the owner. Read by every surface that shows a post.';

grant select, insert, update on internal.adult_post to insidor_internal;

create view public.adult_post as select item_id, flagged_at from internal.adult_post;
comment on view public.adult_post is 'The posts every surface leaves out (0181). Runs as its owner.';
grant select on public.adult_post to insidor_app;
grant select on public.adult_post to insidor_people;

insert into internal.adult_post (item_id, judge_id, prompt_id, confidence) values
  ('x:2123451998356095447', 'owner', 'owner', 1),
  ('x:2123176573725507765', 'judge:openrouter/nvidia/nemotron-3.5-super-vl', 'post-kind@adult-check-2026-11-19', 1),
  ('x:2122631799218356543', 'judge:openrouter/nvidia/nemotron-3.5-super-vl', 'post-kind@adult-check-2026-11-19', 1),
  ('x:2122817714888794262', 'judge:openrouter/nvidia/nemotron-3.5-super-vl', 'post-kind@adult-check-2026-11-19', 1),
  ('x:2122452056791523743', 'judge:openrouter/nvidia/nemotron-3.5-super-vl', 'post-kind@adult-check-2026-11-19', 1),
  ('x:2121060308546654290', 'judge:openrouter/nvidia/nemotron-3.5-super-vl', 'post-kind@adult-check-2026-11-19', 1),
  ('x:2122336281971528077', 'judge:openrouter/nvidia/nemotron-3.5-super-vl', 'post-kind@adult-check-2026-11-19', 1),
  ('x:2121607204138586552', 'judge:openrouter/nvidia/nemotron-3.5-super-vl', 'post-kind@adult-check-2026-11-19', 1),
  ('x:2122528904825160063', 'judge:openrouter/nvidia/nemotron-3.5-super-vl', 'post-kind@adult-check-2026-11-19', 1),
  ('x:2121334168801976531', 'judge:openrouter/nvidia/nemotron-3.5-super-vl', 'post-kind@adult-check-2026-11-19', 1),
  ('x:2120831990362444106', 'judge:openrouter/nvidia/nemotron-3.5-super-vl', 'post-kind@adult-check-2026-11-19', 1)
on conflict (item_id) do nothing;
