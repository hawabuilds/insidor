-- 0197_post_thread.sql
--
-- WHICH THREAD A REPLY WAS POSTED IN: the first post of the conversation a reply answers, as its
-- source told us, so a coin whose link names a reply can be followed to the post the reply is about.
--
-- ── WHY ──────────────────────────────────────────────────────────────────
--
-- 25 Nov 2026, $JaoJiu (2UyrvgCR…): @khaokheowzoo posted the baby pygmy hippo's first steps at 06:36:59
-- and we held it 21 s later; the judge called it a meme (0.85) at 06:41:10. The coin that ran launched
-- at 06:41:32 and its metadata named a @grok reply two levels down that thread ("The zoo calls her
-- เจ้าจิ๋ว (Jao Jiu …)"), not the zoo's post. The coin-link step follows a coin's named post one hop
-- by re-share, quote or link (core match/coin-origin.ts) and a reply is none of those, so the coin was
-- tied to the reply, a post For You never shows, and never to the zoo's post: no pick on the zoo's post,
-- no coin-first admission, no push. It reached the Tape at 09:02 at $210k, 141 minutes after launch.
-- Over the 7 days to 25 Nov, 6,721 of 93,898 coin links (7%) named a post that opens with an @reply.
--
-- The source sends the thread's first post on every post it returns (twitterapi.io `conversationId`;
-- checked on the @grok reply: it names 2125478838293651888, the zoo's post), so this costs no read.
--
-- internal.post_thread  one row per reply whose source named its thread: the thread's first post.
--                       A post with no row is not a reply, or was stored before this migration:
--                       unknown, never "the post is its own thread". Its own table rather than a
--                       public.item column, as 0118's post_reference, so a runner deployed before
--                       this migration keeps storing posts.
--
-- Internal only: which post a coin's link is followed to is our reasoning, never shown.
--
-- What breaks if changed carelessly: the key. A row is written only for a reply (thread_of differs
-- from the post itself); a row pointing a post at itself would make the coin-link step follow nothing
-- and look like a reply that was checked.

create table internal.post_thread (
  item_id    text primary key check (length(item_id) between 1 and 200),
  thread_of  text not null check (length(thread_of) between 1 and 200 and thread_of <> item_id),
  read_at    timestamptz not null
);

comment on table internal.post_thread is
  'For a reply: the first post of the thread it was posted in, as its source last told us. No row: not a reply, or never told. Internal; never shown.';
