-- 0187_invite_code_any_case.sql
--
-- AN INVITE CODE WORKS IN ANY CASE: `people.redeem_invite` cleans the code it is given the same
-- way codes are stored (upper case, no spaces or dashes) before looking it up, so "mercury",
-- "Mercury" and "MERCURY" are one code.
--
-- Why here and not only in services/social: `codeOf` there already cleans what a person types,
-- but the function is the one place a code is spent, and it matched `code = p_code` exactly. Any
-- caller that skipped `codeOf` (a script, an owner tool, a future route) would call a lower-case
-- code unknown. Cleaning inside the function makes the database itself case-blind; the stored
-- codes stay upper case (0120's CHECK), so nothing about existing rows changes.
--
-- What breaks if changed carelessly: the redemption row and the use count are written against the
-- row the lock found (`c.code`), not the raw argument. Writing `p_code` would insert a lower-case
-- code that the foreign key to invite_code rejects, and the person would be let in with no record
-- of which code brought them.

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
