-- 0186_picture_character.sql
--
-- WHICH MEME CHARACTER A POST'S PICTURE SHOWS, AS THE CHARACTER MODEL SAW IT — KEPT, READ BY NOTHING.
--
-- ── WHY ──────────────────────────────────────────────────────────────────
--
-- The owner missed three CJ ("Ah shit, here we go again") posts behind $SHIT on 2026-11-14: the judge
-- read the words, the picture vectors encode the scene, and nothing in the system knew the man in the
-- picture was CJ. A character model was trained on the owner's Mac (insidor-train, the judge's "who is
-- this" answers on 40,000 of our own post pictures) and runs beside the live picture model in our
-- embedding service (services/embed /characters). Before any decision reads it, it runs LOG-ONLY:
-- every picture the runner embeds is also named here, so its answers can be compared with the judge's
-- names and the owner's calls on live posts, not only on a test set.
--
-- ── WHAT IS ADDED ────────────────────────────────────────────────────────
--
-- internal.picture_character   one row a post picture and model: the model's best class (`name`,
--                              "none" included) and its probability, and the runner-up so a near
--                              miss is visible. `model` is the start of the model file's SHA-256: names
--                              from two trainings are never read as one model's.
--
-- What breaks if changed carelessly: nothing reads this table yet, on purpose. A decision that starts
-- reading it must say which `model` it trusts and from what probability — a name at 0.5 is wrong about
-- one time in fifteen on our held-out pictures (2026-11-23), and "none" is the common answer.

create table internal.picture_character (
  item_id     text not null,
  uri         text not null check (length(uri) > 0),
  model       text not null check (length(model) > 0),
  name        text not null check (length(name) > 0),
  p           real not null check (p >= 0 and p <= 1),
  second      text not null,
  second_p    real not null check (second_p >= 0 and second_p <= 1),
  named_at    timestamptz not null,
  primary key (item_id, uri, model)
);

create index picture_character_named_idx on internal.picture_character (named_at);

comment on table internal.picture_character is
  'Which meme character each post picture shows per the log-only character model (0186). Read by nothing yet.';

grant select, insert on internal.picture_character to insidor_internal;
