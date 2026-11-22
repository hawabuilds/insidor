-- 0184_narrative_same_picture_merge.sql
--
-- A FIFTH KIND OF MERGE: TWO NARRATIVES OF ONE MEME, TOLD BY ITS OWN PICTURE OR VIDEO, WHATEVER THEIR AGE.
--
-- ── WHY ──────────────────────────────────────────────────────────────────
--
-- The owner, 2026-11-22, after the cat in the red striped tie came back as four narratives (16 Oct,
-- 25 Oct, 17 Nov, 21 Nov): "there shouldn't be a cut-off for a post entering a particular narrative".
-- From policy.v252 the runner puts a new post of an old meme into its old narrative (core
-- group/narrative-archive.ts). The narratives already made twice are merged once by
-- tools/narrative-archive.ts, newer into older, on the same rule: the same uploaded video, or the
-- same picture at `narrative.archive.pictureBar`, on at least half the newer one's posts. Like the
-- meme-war fold (0133) that merge must be told apart from the owner's and the regroup's: it is the
-- newest rule, the one most likely to need undoing while it is new, and it must be undoable alone.
--
-- ── WHAT CHANGES ─────────────────────────────────────────────────────────
--
-- internal.narrative.merged_by   gains 'same_picture'. 'owner', 'same_subject', 'same_story' and
--                                'meme_war' are unchanged.
--
-- Nothing else: a post the runner joins to an old narrative is written as the regroup's own adds are.
--
-- What breaks if changed carelessly: the check is dropped and made again whole; a value left out of
-- this copy stops being writable, and the store's save (store repo/narratives.ts) writes a
-- same-picture merge only once this check names 'same_picture'.

alter table internal.narrative drop constraint narrative_merged_by_check;
alter table internal.narrative add constraint narrative_merged_by_check
  check (merged_by is null or merged_by in ('owner', 'same_subject', 'same_story', 'meme_war', 'same_picture'));

comment on column internal.narrative.merged_by is
  'Who merged it: the owner, the regroup''s same-subject rule (0108), its same-story quote rule (0126), the meme-war catch-up (0133) or the one-meme picture sweep (0184); null before 0108 or when open.';
