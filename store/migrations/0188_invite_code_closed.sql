-- 0188_invite_code_closed.sql
--
-- AN INVITE CODE CAN BE TURNED OFF WITHOUT BEING DELETED: `closed_at` on people.invite_code. A
-- closed code lets no one new in; `people.redeem_invite` answers 'closed' for it. The code's row,
-- its use count and every person who joined with it are kept exactly as they were: their
-- member_access and invite_redemption rows are not touched, so nobody loses access and the
-- owner's numbers still say who came in through it.
--
-- Why a column and not `max_uses = uses`: that would make a turned-off code read "used up" on
-- the front door and in the owner's list, which is a different fact. A code the owner closed and
-- a code that ran out are told apart. Why not delete: invite_redemption references the code, and
-- the record of who joined through it is the point of keeping it.
--
-- This migration closes QAALE and BREAKPOINT (the owner's call, 2026-11-23). Reopening one is
-- `update people.invite_code set closed_at = null where code = '…'`.
--
-- What breaks if changed carelessly: the closed check sits after the member check and before the
-- use count, inside the locked read. Moving it before the member check would tell someone already
-- in that their code is closed; moving it outside the lock would let a redemption racing the close
-- slip through.

alter table people.invite_code add column closed_at timestamptz;

create or replace function people.redeem_invite(p_code text, p_user text) returns text
language plpgsql as $$
declare
  c people.invite_code%rowtype;
  added integer;
begin
  if exists (select 1 from people.member_access where user_id = p_user) then
    return 'member';
  end if;
  select * into c from people.invite_code
   where code = upper(regexp_replace(coalesce(p_code, ''), '[[:space:]-]', '', 'g'))
     for update;
  if not found then
    return 'unknown';
  end if;
  if c.closed_at is not null then
    return 'closed';
  end if;
  if c.uses >= c.max_uses then
    return 'used_up';
  end if;
  insert into people.member_access (user_id, via) values (p_user, 'code') on conflict (user_id) do nothing;
  get diagnostics added = row_count;
  if added = 0 then
    return 'member';
  end if;
  insert into people.invite_redemption (user_id, code) values (p_user, c.code);
  update people.invite_code set uses = uses + 1 where code = c.code;
  return 'joined';
end;
$$;

update people.invite_code set closed_at = now() where code in ('QAALE', 'BREAKPOINT') and closed_at is null;
