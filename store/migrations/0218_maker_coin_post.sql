-- 0218_maker_coin_post.sql
--
-- THE MAKER'S OWN POST OF A COIN'S ADDRESS, KEPT AS THAT COIN'S POST (the owner, 2026-12-09, after $TWO:
-- "the one he posted the ca saying he launched should be the tagged post").
--
-- ── WHY ──────────────────────────────────────────────────────────────────
--
-- The maker push (services/runner work/maker-coin.ts) fires when the person behind a viral post writes a
-- coin's address in their own words. @imadvay's "Made A … Token For My Website TwoStrangers … This Is The
-- Coin Address Which i am claiming fees from: 7jHGjf…pump" was pushed at 12:40 UTC, and the token page
-- showed no post: $TWO's launch links only his profile, and his viral "chat with one random stranger" post
-- already belongs to the nine coins that linked it before he picked one. The push knew the post and
-- dropped it.
--
-- ── WHAT IS ADDED ────────────────────────────────────────────────────────
--
-- internal.maker_coin_post   one row per coin the maker push sent: the post that carries its address.
--                            The first push wins; a later post naming the same coin does not move it.
-- public.maker_coin_post     the read service's window on it (asset key, item id), for the token page's
--                            linked post when the coin's launch links none (services/read coin-about.ts).
--                            Runs as its owner, as 0171's views do: the read role is never granted internal.
--
-- ★ NOT internal.coin_post_link. Every reader of that table takes a row as "this coin was made from this
-- post" — the one-coin pick, narrative ties, the coin-first route, lead times, the learned words. A maker's
-- address post is the coin's claim, not the meme it was made from, and must not move any of those.
--
-- What breaks if changed carelessly: the key. One post per coin; letting a second push replace the first
-- would let any later shill of the address take the maker's place.

create table internal.maker_coin_post (
  asset_key  text        primary key,
  address    text        not null,
  item_id    text        not null check (length(item_id) between 1 and 80),
  pushed_at  timestamptz not null
);

comment on table internal.maker_coin_post is
  'The post in which a viral post''s maker wrote this coin''s address, as the maker push sent it (0218). First push wins.';

create view public.maker_coin_post as
select asset_key, item_id from internal.maker_coin_post;

comment on view public.maker_coin_post is
  'A coin''s maker address post (0218), for the token page when the coin''s launch links no post. Runs as its owner.';

grant select on public.maker_coin_post to insidor_app;
