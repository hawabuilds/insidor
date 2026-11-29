-- 0202_invite_code_dev3pack.sql
--
-- A PARTNER INVITE CODE FOR THE DEV3PACK HACKATHON JUDGES: DEV3PACK (the owner's call, 2026-11-29).
-- The submission links insidor.app/i/DEV3PACK so a judge can sign in and use the live app without
-- waiting on the waitlist. Like the other partner codes (HAWA, MERCURY, QAALII) it works up to 1000
-- times and the front door shows its name; closing it after judging is
-- `update people.invite_code set closed_at = now() where code = 'DEV3PACK'` (0188).
--
-- Why a migration and not the owner's "partner" action: the code then exists in every database this
-- repository builds, and the record of when and why it was added sits beside the other partner codes.
--
-- What breaks if changed carelessly: `on conflict do nothing`. If the code was already made by hand,
-- this leaves that row, its label and its use count alone rather than failing the migration.

insert into people.invite_code (code, kind, partner_label, max_uses)
values ('DEV3PACK', 'partner', 'Dev3pack', 1000)
on conflict (code) do nothing;
