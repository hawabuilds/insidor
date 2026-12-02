-- 0204_post_reply.sql
--
-- WHICH POST A REPLY ANSWERS: the post itself and its account, as its source told us, so the feed card
-- can draw the post a reply answers above it, as the source draws a reply under its parent.
--
-- ── WHY ──────────────────────────────────────────────────────────────────
--
-- The owner, 2 Dec 2026, tapping "Not a meme" on For You: "@pinfushaku @ngnchiikawa まぁそういうこともあるわな",
-- "@senshi_real @eggyisonline 961,378 minutes", "@HassanRonaNhi @starwars It's happening". Replies shown
-- alone read as nonsense; each is a line under a post the card did not show. 19 of the 747 posts that
-- joined For You in the two days to 2 Dec were replies (40 of 2,648 over 7 days).
--
-- 0197's internal.post_thread names the thread's FIRST post, which is the post a reply answers only when
-- it answers that post directly. $JaoJiu's @grok reply answered @bruceflips's reply two levels down the
-- zoo's thread; drawn above it, the zoo's post would have been called the post @grok answered, which is
-- not what happened. The source sends the post a reply answers (`inReplyToId`) and its account
-- (`inReplyToUserId`) on every reply it returns, beside the thread's first post, so this costs no read.
--
-- internal.post_reply  one row per reply whose source named the post it answers, with that post's
--                      account when named (its picture is drawn beside "Replying to @…"). A reply with
--                      no row here was stored before this migration, or its source did not say:
--                      unknown, never "it answers its thread's first post". Its own table rather than
--                      a column on 0197's, for 0197's reason: a runner deployed before this migration
--                      keeps storing posts, and no DDL touches a table another writer is using.
--
-- Internal: the read is the projector's. What reaches the card is the post above and its account, facts
-- about the source, never these ids.
--
-- What breaks if changed carelessly: the key and the self check. A row pointing a post at itself would
-- draw the reply above itself.

create table internal.post_reply (
  item_id          text primary key check (length(item_id) between 1 and 200),
  reply_to         text not null check (length(reply_to) between 1 and 200 and reply_to <> item_id),
  reply_to_author  text check (reply_to_author is null or length(reply_to_author) between 1 and 200),
  read_at          timestamptz not null
);

comment on table internal.post_reply is
  'For a reply: the post it answers and that post''s account, as its source last told us. No row: not a reply, or never told. Internal.';
