-- 0189_invite_codes_mercury_qaalii.sql
--
-- TWO NEW PARTNER INVITE CODES: MERCURY and QAALII (the owner's call, 2026-11-23). Like the other
-- partner codes the owner made (HAWA, ATHOS, WASIM, METEORA) each works up to 1000 times and the
-- front door shows its name. They are stored upper case, as 0120 requires; since 0187 a person may
-- type them in any case.
--
-- Why a migration and not the owner's "partner" action: the codes then exist in every database
-- this repository builds, test and live alike, and the record of when and why they were added sits
-- beside the ones that closed QAALE and BREAKPOINT (0188).
--
-- What breaks if changed carelessly: `on conflict do nothing`. If either code was already made by
-- hand, this leaves that row, its label and its use count alone rather than failing the migration
-- or resetting anyone's count.

insert into people.invite_code (code, kind, partner_label, max_uses)
values ('MERCURY', 'partner', 'Mercury', 1000),
       ('QAALII', 'partner', 'Qaalii', 1000)
on conflict (code) do nothing;
