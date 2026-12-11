-- 0226_app_screenshot.sql
--
-- EVERY PICTURE CHECKED FOR AN APP'S OWN SCREENSHOT, AND WHAT IT SHOWED (policy.v312, Policy.runnerLink.appScreenshot;
-- the owner, 2026-12-10, on @patronatoUSA's TwoStrangers chat: "all posts that have an image that look like this
-- should have the coin $two matched to it … not random imessage chats").
--
-- ── WHY ──────────────────────────────────────────────────────────────────
--
-- A coin made for an app (TwoStrangers, $TWO) is the coin of every post that shares a screenshot of that app, and no
-- link, name or copied picture ties them: each screenshot is a new chat. The runner (services/runner
-- work/app-screenshot.ts) takes the posts whose picture our own picture model places near the app's reference
-- screenshots, fetches each picture once, and reads the app's own colours off it — the cream page and the mustard
-- bubbles of TwoStrangers, which an iMessage, WhatsApp, Instagram or Discord chat never has. A match makes the app's
-- coin the post's coin. One row per picture and app, whatever it showed:
--
--   uri               the post's picture (the first, as the picture model embedded it)
--   app               the app's name in the policy list ('TwoStrangers')
--   item_id           the post it was read for
--   similarity        the picture model's similarity to the app's reference screenshots
--   background_share  the share of the picture in the app's page colour, 0 to 1; null when it could not be read
--   accent_share      the share in the app's accent colour (its own bubbles), 0 to 1; null likewise
--   matched           both shares over the app's bars
--
-- A picture that could not be fetched is recorded with null shares and not matched, and is not fetched again: an
-- unknown is never a match, and a dead link would otherwise be asked for every pass.
-- Never shown: the card shows the coin, not this reading. Not pruned: a few hundred rows a day, kept as training data.
--
-- What breaks if changed carelessly: the key. One row per picture and app is what keeps a picture from being fetched
-- every pass; keyed by post instead, every repost of a screenshot would fetch it again.

create table internal.app_screenshot (
  uri               text        not null check (length(uri) between 1 and 2000),
  app               text        not null check (length(app) between 1 and 100),
  item_id           text        not null,
  similarity        double precision not null,
  background_share  double precision check (background_share between 0 and 1),
  accent_share      double precision check (accent_share between 0 and 1),
  matched           boolean     not null,
  checked_at        timestamptz not null default now(),
  primary key (uri, app)
);

create index app_screenshot_matched_idx on internal.app_screenshot (app, checked_at desc) where matched;

comment on table internal.app_screenshot is
  'Each post picture checked for an app''s own screenshot (0226, policy.v312, Policy.runnerLink.appScreenshot): the picture model''s similarity to the app''s references and the shares of the app''s page and accent colours. A match makes the app''s coin the post''s coin. One row per picture and app.';
