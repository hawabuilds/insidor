-- 0225_model_push.sql
--
-- A POST OUR OWN MODEL RATES MEMEABLE, PUSHED WHEN ITS COIN LAUNCHES (policy.v311, Policy.notify.launch.modelPush;
-- the owner, 2026-12-10: "lets do the whole plan without the filter").
--
-- ── WHY ──────────────────────────────────────────────────────────────────
--
-- The judge said no to the posts behind $Jesus, $QEPE, $POLYBEAR, $GRILLBILL, $BOB and $PQC; our own model, scoring
-- in shadow, rated each memeable at 0.85 or more before its coin ran. Notify now pushes such a post once a coin tied
-- to it launches after we held it (services/notify launch.ts). It reads three internal tables it never needed before,
-- granted here read-only: the model's scores, the judge's answers (only a judge-no post is the model's to push; a
-- judge-yes post is For You's and pushed as ever) and the coins' links to posts.
--
-- And it records each such push in internal.model_push, so the projector keeps the post on For You for
-- `modelPush.fypForMs` (services/project running-picks.ts): the push opens a post that is in the feed, not one the
-- judge kept out of it.
--
--   item_id      the post pushed
--   address      the coin pushed with it
--   probability  the model's memeable score the push stood on
--   pushed_at    when notify queued it
--
-- Not pruned: a few rows a day, and the owner's rule is that training data is never deleted.
--
-- What breaks if changed carelessly: the key. One row per post is the projector's one post, one coin; a second coin
-- for the same post never reaches it, because the push spends the post (rule 1) and the story.

grant select on internal.coin_model_score to insidor_people;
grant select on internal.post_judgement to insidor_people;
grant select on internal.coin_post_link to insidor_people;

create table internal.model_push (
  item_id      text        primary key,
  address      text        not null check (length(address) between 1 and 200),
  probability  double precision not null check (probability >= 0 and probability <= 1),
  pushed_at    timestamptz not null default now()
);

create index model_push_pushed_idx on internal.model_push (pushed_at desc);

comment on table internal.model_push is
  'A judge-no post pushed on our own model''s memeable score with the coin that launched for it (0225, policy.v311, Policy.notify.launch.modelPush). Written by notify, read by the projector to keep the post on For You.';

grant select, insert on internal.model_push to insidor_people;
