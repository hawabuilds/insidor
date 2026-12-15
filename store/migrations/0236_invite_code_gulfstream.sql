-- 0236_invite_code_gulfstream.sql
--
-- A PARTNER INVITE CODE FOR THE GULFSTREAM RESIDENCY (Superteam USA, Miami) APPLICATION: GULFSTREAM.
-- The application links insidor.app/i/GULFSTREAM so a reviewer can sign in and use the live app
-- without waiting on the waitlist; the front door reads "Gulfstream Residency invited you". It works
-- up to 50 times. A code has no end date of its own: closing it is
-- `update people.invite_code set closed_at = now() where code = 'GULFSTREAM'` (0188). Everyone who
-- joined with it keeps access.
--
-- Why its own code and not LONGTAIL: sign-ups are counted by the code they came in on
-- (people.invite_redemption), so the residency's visits can be told apart from the hackathon judges'.
--
-- What breaks if changed carelessly: `on conflict do nothing`. If the code was already made by hand,
-- this leaves that row, its label and its use count alone rather than failing the migration.

insert into people.invite_code (code, kind, partner_label, max_uses)
values ('GULFSTREAM', 'partner', 'Gulfstream Residency', 50)
on conflict (code) do nothing;
