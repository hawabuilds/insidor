-- 0220_trade_fill.sql
--
-- A CONFIRMED BUY OR SELL CARRIES WHAT LANDED, NOT WHAT WAS QUOTED (the owner, 2026-12-10: "make sure
-- these are always accurate").
--
-- ── WHY ──────────────────────────────────────────────────────────────────
--
-- 0062 stored the quote before slippage and never the fill. On the owner's $TWO trade the record said
-- the buy got 282.39M coins and the sell 10.4525 SOL; the chain says 276.24M coins and 10.3399 SOL. The
-- share card, the Portfolio's average cost, the trade history and the activity feed all read
-- in_amount/out_amount, so all of them showed a sale 0.11 SOL better than it was.
--
-- ── WHAT IS ADDED ────────────────────────────────────────────────────────
--
-- quoted_in_amount, quoted_out_amount   the quote, kept as it was, so slippage stays measurable.
-- filled_at                             when the fill replaced it. Null: in_amount/out_amount are still
--                                       the quote (a row from before this, or a fill that could not be
--                                       read).
-- record_trade_filled(id, signature, changes)
--                                       called by the trade service after it records a trade confirmed,
--                                       with what the landed transaction moved per owner (the adapter's
--                                       readLanded). It picks the row's own wallet and coin out of that,
--                                       and only for a confirmed buy or sell whose signs make sense (a buy
--                                       spends SOL and gains coins, a sell the reverse) moves the quote to
--                                       quoted_* and writes the fill into in_amount/out_amount. Every
--                                       reader is then right with no change to any of them.
--
-- The SOL side is what left or reached the wallet: its own account plus the SOL in coin accounts it owns
-- (wrapped SOL, and the rent a first buy puts into the coin account it opens, which stays the person's).
-- The network fee is counted. On $TWO that is 0.27501 SOL spent and 10.33988 received.
--
-- What breaks if changed carelessly: filling a row that is not `confirmed` (a failed transaction still
-- moves its fee, which would read as a buy of zero coins); filling twice (the second call would move the
-- fill into quoted_*); trusting the change set's own wallet or coin instead of the row's, which would
-- let one call rewrite another person's trade.

alter table public.trade
  add column quoted_in_amount  numeric,
  add column quoted_out_amount numeric,
  add column filled_at         timestamptz;

comment on column public.trade.in_amount is
  'Base units in: SOL (lamports) on a buy, coins on a sell. The landed amount once filled_at is set, else the quote.';
comment on column public.trade.out_amount is
  'Base units out: coins on a buy, SOL (lamports) on a sell. The landed amount once filled_at is set, else the quote.';
comment on column public.trade.quoted_in_amount is 'The quote''s in_amount, kept when the fill replaced it (0220).';
comment on column public.trade.quoted_out_amount is 'The quote''s out_amount, kept when the fill replaced it (0220).';
comment on column public.trade.filled_at is 'When in_amount/out_amount became what landed on chain. Null: they are the quote.';

create function public.record_trade_filled(p_id text, p_signature text, p_changes jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  t    public.trade%rowtype;
  sol  text;
  coin numeric := 0;
  seen boolean := false;
  e    jsonb;
begin
  if p_id !~ '^[0-9a-f]{64}$' or p_signature !~ '^[1-9A-HJ-NP-Za-km-z]{64,90}$' then return; end if;
  if jsonb_typeof(p_changes) is distinct from 'object'
     or jsonb_typeof(p_changes -> 'lamports') is distinct from 'object'
     or jsonb_typeof(p_changes -> 'tokens') is distinct from 'array' then return; end if;

  select * into t from public.trade
   where id = p_id and signature = p_signature and status = 'confirmed' and filled_at is null
     and kind in ('buy', 'sell') and mint is not null;
  if not found then return; end if;

  sol := p_changes -> 'lamports' ->> t.wallet;
  if sol is null or sol !~ '^-?[0-9]{1,30}$' then return; end if;
  for e in select value from jsonb_array_elements(p_changes -> 'tokens') loop
    if e ->> 'owner' = t.wallet and e ->> 'mint' = t.mint and (e ->> 'change') ~ '^-?[0-9]{1,40}$' then
      coin := coin + (e ->> 'change')::numeric;
      seen := true;
    end if;
  end loop;
  if not seen then return; end if;

  if t.kind = 'buy' and sol::numeric < 0 and coin > 0 then
    update public.trade
       set quoted_in_amount = in_amount, quoted_out_amount = out_amount,
           in_amount = -sol::numeric, out_amount = coin, filled_at = now()
     where id = p_id and filled_at is null;
  elsif t.kind = 'sell' and coin < 0 and sol::numeric > 0 then
    update public.trade
       set quoted_in_amount = in_amount, quoted_out_amount = out_amount,
           in_amount = -coin, out_amount = sol::numeric, filled_at = now()
     where id = p_id and filled_at is null;
  end if;
end;
$$;

revoke all on function public.record_trade_filled(text, text, jsonb) from public;
grant execute on function public.record_trade_filled(text, text, jsonb) to insidor_app;
