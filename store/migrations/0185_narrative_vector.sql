-- 0185_narrative_vector.sql
--
-- EACH NARRATIVE'S OWN MEANING, KEPT FOR GOOD: THE SUM OF ITS POSTS' WORDS-AND-PICTURE VECTORS.
--
-- ── WHY ──────────────────────────────────────────────────────────────────
--
-- The owner, 2026-11-22: "there shouldn't be a cut-off for a post entering a particular narrative".
-- A new story whose posts carry an older narrative's name (the judge's name for its posts) joins it,
-- and two narratives of one name merge — but only when their posts' average vectors confirm it
-- (core group/narrative-same.ts): across weeks a name alone is often another subject (Fritz the hippo
-- and Fritz the cat, Bibi the hippo and Bibi the cat, three Gus). The post vectors that confirm it are
-- deleted after three days (store repo/post-embeddings.ts, ~1 GB a month unpruned), so a narrative
-- quiet for a week had nothing left to be compared by, and the rule looked back only seven days.
-- One vector a narrative — not one a post — keeps its meaning at about 6 KB each.
--
-- ── WHAT IS ADDED ────────────────────────────────────────────────────────
--
-- internal.narrative_vector   one row a narrative and post space: `sum` the sum of the unit vectors
--                             of the posts counted, `posts` how many. A sum, not an average, so the
--                             runner adds a pass's new posts and a merge adds the merged one's sum
--                             (store repo/narratives.ts `save`) without the posts' own vectors. Filled
--                             once for the narratives made before it by tools/narrative-vectors.ts.
--                             `updated_at` lets the runner re-read only what changed.
--
-- What breaks if changed carelessly: the sum. A post counted twice weighs twice; the runner counts a
-- post only in the pass that adds it. A post the owner removes is not taken back out (its vector is
-- gone by then): the sum drifts by one post, which a mean over many does not notice.

create table internal.narrative_vector (
  narrative_id  text not null references internal.narrative (narrative_id) on delete cascade,
  space         text not null check (length(space) > 0),
  sum           vector not null,
  posts         integer not null check (posts > 0),
  updated_at    timestamptz not null default now(),
  primary key (narrative_id, space)
);

create index narrative_vector_updated_idx on internal.narrative_vector (updated_at);

comment on table internal.narrative_vector is
  'Each narrative''s summed post vectors (0185): its meaning kept for good, for the same-subject rule at any age (policy narrative.same).';

grant select, insert, update on internal.narrative_vector to insidor_internal;
