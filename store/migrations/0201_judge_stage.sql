-- 0201_judge_stage.sql
--
-- WHERE OUR OWN JUDGE IS ON ITS WAY TO REPLACING THE LIVE ONE, AND EVERY STEP IT TOOK.
--
-- The owner, 2026-11-28: "Do all the stages and have that working now … I want you to handle it all
-- from now on." Our judge model (the coin model's `memeable` target, reports/model-judge-plan.md) has
-- been scored in shadow beside the live judge since 13 Nov. Its scoreboard cannot tell how much junk
-- its OWN picks carry, because the owner only ever sees the live judge's passes. So the steps are
-- data, not code: this row says which step For You is on, the projector and the runner read it every
-- pass, and the nightly gate (tools/judge-gate.ts) moves it by the plan's bars without anyone asking.
--
--   shadow   scored and stored, nothing shown (as before)
--   sample   For You's safety-net route lets in the posts the judge said no to whose memeable score
--            is at least `bar` and that the kind question has answered (no news, ads, sport held
--            kinds): a few an hour, each one the owner's ordinary scrolling labels
--
-- One row (`id` 1). `judge_stage_change` keeps every move and every nightly check, with the facts it
-- was decided on, so a step can always be explained and undone.
--
-- What breaks if changed carelessly: the bar. Read as "would add" instead of the score, the memeable
-- fit's own bar (about 0.5, matched to the live judge's volume) would let in thousands of posts a day.

create table internal.judge_stage (
  id    smallint    primary key default 1 check (id = 1),
  stage text        not null check (stage in ('shadow', 'sample')),
  bar   real        check (bar is null or (bar > 0 and bar <= 1)),
  since timestamptz not null default now(),
  why   text        not null check (length(why) > 0),
  check (stage = 'shadow' or bar is not null)
);

create table internal.judge_stage_change (
  at    timestamptz not null default now(),
  stage text        not null,
  bar   real,
  moved boolean     not null,
  why   text        not null check (length(why) > 0),
  facts jsonb       not null default '{}'::jsonb
);
create index judge_stage_change_at_idx on internal.judge_stage_change (at desc);

insert into internal.judge_stage (stage, bar, why)
values ('sample', 0.95, 'the owner, 2026-11-28: do all the stages; the first is a sample of its own picks at 0.95, about 1.7 an hour');
insert into internal.judge_stage_change (stage, bar, moved, why)
values ('sample', 0.95, true, 'the owner, 2026-11-28: do all the stages; the first is a sample of its own picks at 0.95, about 1.7 an hour');

comment on table internal.judge_stage is
  'Which step of replacing the live judge with our own model For You is on (one row). Read by the projector and the runner each pass; moved only by tools/judge-gate.ts and the owner.';
comment on table internal.judge_stage_change is
  'Every move of internal.judge_stage and every nightly check of the gate, with the facts it was decided on.';
