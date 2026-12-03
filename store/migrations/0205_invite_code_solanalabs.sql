-- 0205_invite_code_solanalabs.sql
--
-- A PARTNER INVITE CODE FOR THE SOLANA LABS INCUBATOR: SOLANALABS (the owner's call, 2026-12-03, the day
-- before the Cohort 6 application closes). The application links insidor.app/i/SOLANALABS so a reviewer
-- can sign in and use the live app without waiting on the waitlist. Like the other partner codes (HAWA,
-- MERCURY, DEV3PACK) it works up to 1000 times and the front door shows its name; closing it once the
-- review is over is `update people.invite_code set closed_at = now() where code = 'SOLANALABS'` (0188).
--
-- Why its own code and not one already out: sign-ups are counted by the code they came in on
-- (people.invite_redemption), so the reviewers' visits can be told apart from the trading groups' and
-- the hackathons'.
--
-- Why a migration and not the owner's "partner" action: the code then exists in every database this
-- repository builds, and the record of when and why it was added sits beside the other partner codes.
--
-- What breaks if changed carelessly: `on conflict do nothing`. If the code was already made by hand,
-- this leaves that row, its label and its use count alone rather than failing the migration.

insert into people.invite_code (code, kind, partner_label, max_uses)
values ('SOLANALABS', 'partner', 'Solana Labs', 1000)
on conflict (code) do nothing;
