-- 0176_calls_board_kept.sql
--
-- THE CALLS BOARD SURVIVES A RESTART (the owner, 2026-11-14: "Leaderboard is down").
--
-- ── WHY ──────────────────────────────────────────────────────────────────
--
-- The read service (services/read calls.ts) works the board out in memory, one coin at a time, and
-- answers "counting" until its first pass is done. Measured on the minute (0174), that pass takes
-- about six and a half minutes for 818 calls, and its three-connection pool is shared with every
-- phone's reads, so it cannot simply run wider. Every deploy left the board as loading rows for that
-- long: three deploys in an hour read as an outage.
--
-- ── WHAT IS ADDED ────────────────────────────────────────────────────────
--
-- internal.calls_board          one row: the last finished board's measured calls, as the service
--                               keeps them in memory, and when it was saved
-- public.save_calls_board()     how the read service saves it after each pass; the read role writes
--                               nothing else, so this one function runs as its owner
-- public.calls_board_kept       the saved board, for the read role to start from
--
-- A restarted service answers from the saved board at once and measures again behind it; each call
-- keeps the time it was last read, so the usual schedule decides what is read first.
--
-- What breaks if changed carelessly: the single row. The board is a whole; two rows would let a
-- restart start from a half of one pass and a half of another.

create table internal.calls_board (
  id       smallint    primary key check (id = 1),
  rows     jsonb       not null,
  saved_at timestamptz not null
);

comment on table internal.calls_board is
  'The calls board''s last finished pass, as services/read calls.ts keeps it in memory (0176), so a restart answers at once.';

create function public.save_calls_board(board jsonb) returns void
  language sql security definer set search_path = pg_catalog, internal as $$
  insert into internal.calls_board (id, rows, saved_at) values (1, board, clock_timestamp())
  on conflict (id) do update set rows = excluded.rows, saved_at = excluded.saved_at
$$;

revoke all on function public.save_calls_board(jsonb) from public;
grant execute on function public.save_calls_board(jsonb) to insidor_app;

create view public.calls_board_kept as
select rows, saved_at from internal.calls_board where id = 1;

comment on view public.calls_board_kept is
  'The calls board''s last saved pass (0176), for the read service to start from. Runs as its owner.';

grant select on public.calls_board_kept to insidor_app;
