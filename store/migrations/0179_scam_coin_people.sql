-- 0179_scam_coin_people.sql
--
-- THE PUSHES READ THE SCAM LIST TOO (0178; the owner, 2026-11-18: "we dont want scam coins displayed
-- anywhere on the app"). A push names a coin as surely as a screen shows one. The notify service reads
-- as insidor_people, which 0178 did not grant: its coin gate (services/notify coin-gate.ts) refuses a
-- marked coin before any push goes out, and a gate that cannot read the list fails its pass rather than
-- reading "nothing is marked".
--
-- What breaks if changed carelessly: revoking this. The coin pushes stop altogether (by design: an
-- unreadable list is never an empty one).

grant select on public.scam_coin to insidor_people;
