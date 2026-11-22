-- 0183_owner_repeat_hold.sql
--
-- THE NAMES AND ACCOUNTS THE OWNER KEEPS CALLING "NOT A MEME" (the owner, 2026-11-22: "remove these
-- types of posts … make sure you never pick up those type of posts again … be more specific: the type
-- of account that posted them, or the particular character or name mentioned").
--
-- ── WHY ──────────────────────────────────────────────────────────────────
--
-- The owner's 2,733 "Not a meme" taps, sorted by topic, showed no topic that can be switched off: every one held
-- a meme kept or a coin that ran (reports/not-a-meme-types-2026-11-22.md). Narrower signals did hold
-- up when tested forward in time (lists built from taps before 1, 12 and 17 Nov, scored on the taps
-- after): the subject the judge names (Flavio, Gehlee, Chiikawa, Squidward, Clayface …) caught 5–6% of
-- later non-memes and held no later meme; an account rejected three times that has never had one post
-- coined caught a little more. This table is that list, rebuilt from the owner's taps every half hour by the
-- project schedule (services/project owner-repeat.ts), so a fourth Flavio post is held before the owner sees it
-- and an "Is a meme" tap or a coin that runs takes a name off at the next rebuild.
--
-- ── WHAT CHANGES ─────────────────────────────────────────────────────────
--
-- internal.owner_repeat_hold   one row per held account (`author_key`) or name (lower-case letters and
--                              digits only, the judge's proposed name read the same way), with how many
--                              of the owner's "not a meme" taps put it there and when the list was built.
-- The projector files a post that matches as the held kind OWNER_REPEAT (core kinds.ts); the runner's
-- viral queue reads the same rows, so a held post that goes huge and fast is still asked the viral
-- question and can be lifted.
--
-- What breaks if changed carelessly: the name spelling. The projector reads a name in TypeScript and the
-- viral queue in SQL; both keep only a–z and 0–9 of the lower-cased name. Store a name any other way and
-- one reader holds a post the other lets through.

create table internal.owner_repeat_hold (
  kind        text not null check (kind in ('account', 'name')),
  value       text not null check (length(value) between 1 and 200),
  rejects     integer not null check (rejects > 0),
  built_at    timestamptz not null default now(),
  primary key (kind, value)
);

comment on table internal.owner_repeat_hold is
  'Accounts and names the owner called "not a meme" again and again (0183), rebuilt every half hour from the owner''s taps; a matching post is held as OWNER_REPEAT.';

grant select on internal.owner_repeat_hold to insidor_internal;
