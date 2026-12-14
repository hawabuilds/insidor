-- 0231_news_push_read.sql
--
-- LET NOTIFY READ THE COIN-AND-POST ANSWERS, FOR THE OLDER COIN'S NEWS PUSH (policy.v324; the owner, 2026-12-14, after
-- $BROK: a 47K-view news post was picked to the 35-hour-old coin and answered "yes" at ~$49K, nothing was pushed, and it
-- ran to ~$920K). services/notify news-push.ts pushes a fresh coinable post's older coin only on a "yes" in
-- internal.coin_post_check (0151); notify already reads the picks and candidates (0129) and the judge's answers (0225).
--
-- Read-only, as those are: the runner is the only writer of the answers, and a notify bug must not be able to change
-- what a card shows (store repo coin-post-check.ts `refused` drops a coin on "no").
--
-- What breaks if changed carelessly: granting more than select. Without this grant notify's pass reads a permission
-- error and pushes nothing (news-push.ts treats 42501 as "nothing to push"), so deploying the code first is safe.

grant select on internal.coin_post_check to insidor_people;
