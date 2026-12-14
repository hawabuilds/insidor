-- 0233_invite_code_longtail.sql
--
-- A PARTNER INVITE CODE FOR THE LONG TAIL HACKATHON JUDGES: LONGTAIL (Superteam × CoinGecko, Trading
-- track, submitted 2026-12-14). The submission links insidor.app/i/LONGTAIL so a judge can sign in and
-- use the live app without waiting on the waitlist; the front door reads "Superteam × CoinGecko
-- invited you". It works up to 200 times, like ENCODE. A code has no end date of its own: it stays
-- open until it is closed, and closing it once results are out (22 Dec) is
-- `update people.invite_code set closed_at = now() where code = 'LONGTAIL'` (0188). Everyone who
-- joined with it keeps access.
--
-- Why its own code and not one already out: sign-ups are counted by the code they came in on
-- (people.invite_redemption), so the judges' visits can be told apart from the other hackathons'.
--
-- Why a migration and not the owner's "partner" action: the code then exists in every database this
-- repository builds, and the record of when and why it was added sits beside the other partner codes.
--
-- What breaks if changed carelessly: `on conflict do nothing`. If the code was already made by hand,
-- this leaves that row, its label and its use count alone rather than failing the migration.

insert into people.invite_code (code, kind, partner_label, max_uses)
values ('LONGTAIL', 'partner', 'Superteam × CoinGecko', 200)
on conflict (code) do nothing;
