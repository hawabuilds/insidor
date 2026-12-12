/**
 * The token page's About read: links merged in the owner's order, one per kind and never twice,
 * an outage said as a reason rather than a number, and a coin we do not hold refused. Every push we
 * sent about the coin rides along with its post, and that post is in the coin's posts, marked.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { ABOUT_SQL, ALERTS, ALERTS_SQL, alertPostOf, alertsOf, COIN_STORY_SQL, coinAbout, LINK_FACES_SQL, linkKind, linkLabel, mergeLinks, POSTS_SQL, SAME_ALERT_MS, withAlertedPosts, withLinkFaces, withoutRefusedWords } from './coin-about.ts';
import type { Logger } from './log.ts';
import { ASSET_SQL } from './market.ts';
import type { Row } from './queries.ts';

const SILENT: Logger = { info: () => {}, error: () => {} } as unknown as Logger;
const MINT = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';

test('★ the market\'s links first; a launch link only fills a missing kind, and the same link never twice', () => {
  const links = mergeLinks(
    [{ kind: 'x', url: 'https://twitter.com/Coin' }, { kind: 'website', url: 'https://coin.example' }, { kind: 'discord', url: 'https://discord.gg/x' }],
    ['https://x.com/coin', 'https://t.me/coinchat', 'https://other.example', null],
  );
  assert.deepEqual(links.map((l) => [l.kind, l.label]), [['x', '@Coin'], ['telegram', 't.me/coinchat'], ['website', 'coin.example']]);
});

test('a TikTok link is its own kind, plain http is dropped, and a link naming a vendor is never sent', () => {
  assert.equal(linkKind('https://www.tiktok.com/@coin'), 'tiktok');
  assert.equal(linkKind('http://coin.example'), null);
  assert.equal(linkLabel('tiktok', 'https://www.tiktok.com/@coin'), '@coin');
  assert.deepEqual(mergeLinks([], ['https://pumpportal.fun/coin']), []);
});

function deps(answers: Record<string, readonly Row[]>, profile: () => Promise<null>, holders: (() => Promise<number | null>) | null) {
  return {
    db: { query: async (sql: string) => answers[sql] ?? [] },
    log: SILENT,
    profile,
    holders,
  };
}

test('★ a source that failed is a dash with its reason, never a zero; a coin not held is refused', async () => {
  const held = { [ASSET_SQL]: [{ chain: 'solana', address: MINT }], [ABOUT_SQL]: [{ creator: 'Creator1111', minted_at: new Date(1_000), social_link: 'https://x.com/coin', website: null, chat_link: null }], [POSTS_SQL]: [] };
  const r = await coinAbout(`solana:${MINT}`, deps(held, async () => { throw new Error('down'); }, async () => null));
  assert.ok(r);
  const body = JSON.parse(r.body);
  assert.deepEqual(body.volume24hUsd, { v: null, why: 'unreadable' });
  assert.deepEqual(body.holders, { v: null, why: 'not_reported' });
  assert.equal(body.creator, 'Creator1111');
  assert.deepEqual(body.launchedAt, { at: 1_000 });
  assert.deepEqual(body.links.map((l: { kind: string }) => l.kind), ['x']);

  assert.equal(await coinAbout(`solana:${MINT}`, deps({}, async () => null, null)), null);
});

test('each post carries its views as its card read them; a count that is missing stays missing', async () => {
  const post = (id: string, reach: unknown) => ({ item_id: id, payload: { sourceLabel: 'X', excerpt: 'post', reach }, own: true, links_post: true, same_picture: null, launched_after_ms: null, story_title: null });
  const held = { [ASSET_SQL]: [{ chain: 'solana', address: MINT }], [POSTS_SQL]: [post('x:1', { v: 751_000 }), post('x:2', { v: null, why: 'unreadable' }), post('x:3', undefined)] };
  const r = await coinAbout(`solana:${MINT}`, deps(held, async () => null, null));
  assert.ok(r);
  assert.deepEqual(JSON.parse(r.body).posts.map((p: { views: unknown }) => p.views), [{ v: 751_000 }, { v: null, why: 'not_reported' }, { v: null, why: 'not_reported' }]);
});

test('the narrative whose coin this is rides along by id, and none is null, never a guess', async () => {
  const held = { [ASSET_SQL]: [{ chain: 'solana', address: MINT }] };
  const named = await coinAbout(`solana:${MINT}`, deps({ ...held, [COIN_STORY_SQL]: [{ story_id: 'n-x:1' }] }, async () => null, null));
  assert.equal(JSON.parse(named?.body ?? '{}').storyId, 'n-x:1');
  const none = await coinAbout(`solana:${MINT}`, deps(held, async () => null, null));
  assert.equal(JSON.parse(none?.body ?? '{}').storyId, null);
});

test('★ a post whose PvP this coin is in carries the race on its evidence, for the token page\'s line', async () => {
  const race = [{ address: 'KJI', ticker: 'KJI', marketCapUsd: { v: 51_000 } }, { address: MINT, ticker: 'KIJ', marketCapUsd: { v: 12_000 } }];
  const post = { item_id: 'x:1', payload: { sourceLabel: 'X', excerpt: 'post', coins: { kind: 'matched', coin: { address: 'KJI' }, evidence: { picked: true, racingCoins: race } } }, own: false, links_post: null, same_picture: null, launched_after_ms: null, story_title: null };
  const r = await coinAbout(`solana:${MINT}`, deps({ [ASSET_SQL]: [{ chain: 'solana', address: MINT }], [POSTS_SQL]: [post] }, async () => null, null));
  assert.deepEqual(JSON.parse(r?.body ?? '{}').posts[0].evidence.racingCoins, race);
});

test('★ the post the coin links is on its page, first and marked linked, though it never made a feed ($Donkey, 2026-11-04)', async () => {
  const { linkedPostOf, withLinkedPost } = await import('./coin-about.ts');
  const linked = linkedPostOf({ item_id: 'x:2117989886926164261', body: 'JUST IN: Over $900,000,000,000 added https://t.co/abc', media: [{ uri: 'https://pbs.twimg.com/media/a.jpg', kind: 'image' }], posted_at: '2026-11-04T14:38:34Z', first_seen_at: '2026-11-04T14:39:40Z', reach: 265059, handle: 'WatcherGuru' });
  assert.ok(linked !== null);
  assert.equal(linked['permalink'], 'https://x.com/WatcherGuru/status/2117989886926164261');
  assert.equal(linked['excerpt'], 'JUST IN: Over $900,000,000,000 added', 'a trailing short link is not words');
  assert.deepEqual(linked['views'], { v: 265059 });
  assert.equal((linked['evidence'] as { linksPost: boolean }).linksPost, true);
  const shrek = { postId: 'x:1', evidence: { linksPost: false }, views: { v: 633952 } };
  assert.deepEqual(withLinkedPost([shrek], linked).map((p) => p['postId']), ['x:2117989886926164261', 'x:1']);
  /* A feed card of the linked post keeps its card, marked linked, and is not listed twice. */
  const card = { postId: 'x:2117989886926164261', excerpt: 'card words', evidence: { linksPost: false, samePicture: true } };
  const out = withLinkedPost([shrek, card], linked);
  assert.deepEqual(out.map((p) => p['postId']), ['x:2117989886926164261', 'x:1']);
  assert.equal(out[0]?.['excerpt'], 'card words');
  assert.deepEqual(out[0]?.['evidence'], { linksPost: true, samePicture: true });
  assert.equal(linkedPostOf(undefined), null);
  assert.deepEqual(withLinkedPost([shrek], null), [shrek]);
});

test('★ a post selling a coin (cashtag, address, CA) is not on its page; the post the coin links is, whatever it says (2026-11-04)', async () => {
  const post = (id: string, excerpt: string, links: boolean) => ({ item_id: id, payload: { sourceLabel: 'X', excerpt, reach: { v: 1 } }, own: true, links_post: links, same_picture: null, launched_after_ms: null, story_title: null });
  const held = { [ASSET_SQL]: [{ chain: 'solana', address: MINT }], [POSTS_SQL]: [
    post('x:1', 'Happy Shrek Washing Day', false),
    post('x:2', '$DONKEY is sending, get in', false),
    post('x:3', 'CA: G8Lf8uthQp5YHoswQZDRdeRxaWiUqnNFNoZ45y68pump', false),
    post('x:4', 'JUST IN: Over $900,000,000,000 added', false),
    post('x:5', '$DONKEY launched for this', true),
  ] };
  const r = await coinAbout(`solana:${MINT}`, deps(held, async () => null, null));
  assert.ok(r);
  assert.deepEqual(JSON.parse(r.body).posts.map((p: { postId: string }) => p.postId), ['x:1', 'x:4', 'x:5'], 'a dollar amount is not a cashtag');
});

test('★ an X link to an account we hold carries its picture; other links and unknown accounts are left as they were', async () => {
  const asked: unknown[][] = [];
  const db = {
    query: async (sql: string, params: unknown[]) => {
      asked.push(params);
      return sql === LINK_FACES_SQL ? [{ handle: 'punch_on_sol', platform: 'x', picture_url: 'https://pbs.example/p.jpg', picture_copy: 'abc' }] : [];
    },
  };
  const links = await withLinkFaces(
    [
      { kind: 'x', url: 'https://x.com/Punch_on_sol', label: '@Punch_on_sol' },
      { kind: 'telegram', url: 'https://t.me/punch', label: 't.me/punch' },
      { kind: 'tiktok', url: 'https://www.tiktok.com/@nobody', label: '@nobody' },
    ],
    db as never,
  );
  assert.deepEqual(asked, [[['punch_on_sol', 'nobody'], ['x:', 'tiktok:']]]);
  assert.equal(links[0]!.authorPictureUrl, 'https://pbs.example/p.jpg');
  assert.equal(links[0]!.authorPictureFile, 'abc');
  assert.equal('authorPictureUrl' in links[1]!, false);
  assert.equal('authorPictureUrl' in links[2]!, false);
});

test('a link naming no account (x.com/i/…) is never looked up', async () => {
  let asked = 0;
  const links = await withLinkFaces([{ kind: 'x', url: 'https://x.com/i/communities/1', label: 'x.com' }], { query: async () => (asked++, []) } as never);
  assert.equal(asked, 0);
  assert.equal(links.length, 1);
});

/* $Grokia's real pushes (2026-12-12): first picked on @MemeGCR's post on 17 Nov at $42.5K, then a comeback push on
   @genyrational's post on 12 Dec at $36.9K. The comeback's first rows went to profiles with no phone (16:59:34), its
   first phone at 16:59:44; the first listed notification (0172) is that comeback, unpushed rows and all. */
const GROKIA = '4htgg1WaAis8nui7d5PrHiou6YyNykzzA35yA53Vpump';
const FIRST_AT = Date.parse('2026-11-17T13:09:30.992Z');
const COMEBACK_AT = Date.parse('2026-12-12T16:59:44.635Z');
const GCR = { item_id: 'x:2122673688374116796', body: 'CLAUDIA WENT TO 12M LAST NIGHT\n\n@XFreeze MADE HIS OWN VERISON CALLED GROKIA\n\nHE HAS A WALLET ON HIS WEBSITE SENDING HIM SPCX FEES\n\nhttps://t.co/C3CpV1Jc1B https://t.co/yU9H1Jxq7v', media: [{ uri: 'https://pbs.twimg.com/media/HXVAPI9W4AEDk9h.png', kind: 'image', width: 867, height: 743 }], posted_at: '2026-11-17T12:50:19Z', first_seen_at: '2026-11-17T12:51:00Z', handle: 'MemeGCR', display_name: 'GCR (Saylor Arc)', picture_url: 'https://pbs.twimg.com/profile_images/1946796581346308097/cl_qlMjQ_400x400.jpg', picture_copy: null, reach: null, reach_at: null, shown: true };
const GENY = { item_id: 'x:2131779275099357313', body: "WE'RE RUNNING ROBLOX MEMES\n\nTHE 'MAN' FACE IS LITERALLY THE BIGGEST MEME IN ROBLOX\n\n$Man https://t.co/dp87OYcTsi", media: [{ uri: 'https://pbs.twimg.com/media/HZWZ82YW4AAzCI9.jpg', kind: 'image', width: 1363, height: 630 }], posted_at: '2026-12-12T15:52:40Z', first_seen_at: '2026-12-12T15:54:48Z', handle: 'genyrational', display_name: 'hubz', picture_url: 'https://pbs.twimg.com/profile_images/2124280797637058561/KwY0acmQ_400x400.jpg', picture_copy: 'geny.jpg', reach: 120, reach_at: 1797090888361, shown: true };
const GROKIA_ROWS = [
  { ...GCR, at_ms: FIRST_AT + 0.24, mc_usd: 42467, pushed: true },
  { ...GENY, at_ms: COMEBACK_AT, mc_usd: 36885.082393286, pushed: true },
  { ...GENY, at_ms: Date.parse('2026-12-12T16:59:34.620Z'), mc_usd: 36885.082393286, pushed: false },
];

test('★ every push about the coin is an alert with its post and poster, oldest first; the unpushed first notice of a pushed post is not a second one ($Grokia)', () => {
  const alerts = alertsOf(GROKIA_ROWS, GROKIA);
  assert.deepEqual(alerts.map((a) => [a.at, a.marketCapUsd, a.postId]), [
    [FIRST_AT, 42467, 'x:2122673688374116796'],
    [COMEBACK_AT, 36885.082393286, 'x:2131779275099357313'],
  ]);
  const post = alerts[1]!.post!;
  assert.equal(post['authorLabel'], '@genyrational');
  assert.equal(post['authorName'], 'hubz');
  assert.equal(post['authorPictureFile'], 'geny.jpg');
  assert.equal(post['permalink'], 'https://x.com/genyrational/status/2131779275099357313');
  assert.equal(post['excerpt'], "WE'RE RUNNING ROBLOX MEMES\n\nTHE 'MAN' FACE IS LITERALLY THE BIGGEST MEME IN ROBLOX\n\n$Man", 'whole words, the trailing short link dropped');
  assert.equal(post['thumbUrl'], 'https://pbs.twimg.com/media/HZWZ82YW4AAzCI9.jpg');
  assert.deepEqual(post['thumbSize'], { width: 1363, height: 630 });
  assert.deepEqual(post['postedAt'], { at: Date.parse('2026-12-12T15:52:40Z') });
  assert.deepEqual(alerts[0]!.post!['views'], { v: null, why: 'not_reported' }, 'a count we never read stays missing');
});

test('the first listed notice stands as an alert only when no push was about its post; a cap that is not a number is none', () => {
  const only = alertsOf([{ ...GENY, at_ms: COMEBACK_AT, mc_usd: null, pushed: false }], GROKIA);
  assert.deepEqual(only.map((a) => [a.postId, a.marketCapUsd]), [['x:2131779275099357313', null]]);
  assert.deepEqual(alertsOf([{ at_ms: COMEBACK_AT, mc_usd: 1, item_id: null, pushed: false }], GROKIA), [], 'an unpushed notice with no post says nothing');
  assert.deepEqual(alertsOf([], GROKIA), []);
});

test('★ a comeback push today\'s rule would not send loses its pin; the first push and a fitting comeback keep theirs ($Grokia\'s Roblox post, 0229)', () => {
  const sent = [
    { ...GCR, at_ms: FIRST_AT, mc_usd: 42467, pushed: true, comeback: false },
    /* @genyrational posted 21 times in the day up to the Roblox post: over policy.v320's 8. */
    { ...GENY, at_ms: COMEBACK_AT, mc_usd: 36885, pushed: true, comeback: true, author_posts: 21, symbol: 'Grokia' },
    /* The first listed notification (0172) is that same comeback, unpushed: it must not bring the pin back. */
    { ...GENY, at_ms: Date.parse('2026-12-12T16:59:34.620Z'), mc_usd: 36885, pushed: false, comeback: false },
  ];
  assert.deepEqual(alertsOf(sent, GROKIA).map((a) => a.postId), ['x:2122673688374116796']);
  const quiet = { ...GENY, body: 'grokia is back', at_ms: COMEBACK_AT, mc_usd: 36885, pushed: true, comeback: true, author_posts: 3, symbol: 'Grokia' };
  assert.equal(alertsOf([quiet], GROKIA).length, 1, 'a quiet account posting about nothing else keeps its comeback');
  assert.equal(alertsOf([{ ...quiet, body: 'grokia and $Man' }], GROKIA).length, 0, 'a post naming another coin is not this coin\'s comeback');
  assert.equal(alertsOf([{ ...quiet, author_posts: null }], GROKIA).length, 0, 'a count we could not read does not vouch for the push');
});

test('★ a push the owner corrected shows her post and keeps its pin; the old post\'s notice beside it is not a second pin ($Grokia, 0230)', () => {
  const ELON_RT = { ...GENY, item_id: 'x:2131795542099575056', body: 'RT @SXSIcom: six models got in a room and wrote a song about the others', handle: 'elonmusk', display_name: 'Elon Musk' };
  const alerts = alertsOf([
    { ...GCR, at_ms: FIRST_AT, mc_usd: 42467, pushed: true, comeback: false, fixed: false },
    { ...ELON_RT, at_ms: COMEBACK_AT, mc_usd: 36885, pushed: true, comeback: true, fixed: true, author_posts: 80, symbol: 'Grokia' },
    { ...GENY, at_ms: Date.parse('2026-12-12T16:59:34.620Z'), mc_usd: 36885, pushed: false, comeback: false, fixed: false },
  ], GROKIA);
  assert.deepEqual(alerts.map((a) => a.postId), ['x:2122673688374116796', 'x:2131795542099575056']);
});

test('★ one post pushed twice within the hour is one alert; the same post pushed again days later is its own', () => {
  const twice = alertsOf([
    { ...GCR, at_ms: FIRST_AT, mc_usd: 42467, pushed: true },
    { ...GCR, at_ms: FIRST_AT + 53_000, mc_usd: 43000, pushed: true },
    { ...GCR, at_ms: FIRST_AT + SAME_ALERT_MS * 30, mc_usd: 9000, pushed: true },
  ], GROKIA);
  assert.deepEqual(twice.map((a) => [a.at - FIRST_AT, a.marketCapUsd]), [[0, 42467], [SAME_ALERT_MS * 30, 9000]]);
});

test('★ a pushed post naming a vendor the app refuses loses that link, never the reply; adult or missing posts are none', () => {
  assert.equal(withoutRefusedWords('GROKIA IS BACK\n\nchart: https://dexscreener.com/solana/abc go'), 'GROKIA IS BACK\n\nchart: go');
  const p = alertPostOf({ ...GENY, body: 'look https://dexscreener.com/solana/x\nsend it' });
  assert.equal(p?.['excerpt'], 'look\nsend it');
  assert.equal(alertPostOf({ ...GENY, display_name: 'helius fan' }), null, 'a refused word outside the words drops the post');
  assert.equal(alertPostOf({ ...GENY, shown: false }), null);
  assert.equal(alertPostOf({ item_id: 'x:9', body: null, media: null }), null);
});

test('★ an alerted post is in the coin\'s posts and marked with its latest alert, kept though it sells the coin (design C)', async () => {
  const card = (id: string, excerpt: string) => ({ item_id: id, payload: { sourceLabel: 'X', excerpt, reach: { v: 1 } }, own: true, links_post: false, same_picture: null, launched_after_ms: null, story_title: null });
  const held = {
    [ASSET_SQL]: [{ chain: 'solana', address: GROKIA }],
    [POSTS_SQL]: [card('x:1', 'Needs to be sol paired'), card('x:2131779275099357313', "THE 'MAN' FACE $Man"), card('x:3', '$GROKIA is sending')],
    [ALERTS_SQL]: GROKIA_ROWS,
  };
  const r = await coinAbout(`solana:${GROKIA}`, deps(held, async () => null, null));
  const body = JSON.parse(r?.body ?? '{}');
  assert.deepEqual(body.posts.map((p: { postId: string; alerted?: { at: number; marketCapUsd: number } }) => [p.postId, p.alerted?.at ?? null]), [
    ['x:1', null],
    ['x:2131779275099357313', COMEBACK_AT],
    ['x:2122673688374116796', FIRST_AT],
  ], 'the comeback post keeps its card though it names $Man; the first push\'s post is added; a plain shill stays out');
  assert.equal(body.posts[1].excerpt, "THE 'MAN' FACE $Man");
  assert.deepEqual(body.alerts.map((a: { at: number }) => a.at), [FIRST_AT, COMEBACK_AT]);
  assert.equal(body.alerts[0].post.authorLabel, '@MemeGCR');
});

test('before 0228 the alerts read fails and the page answers as before: no alerts, no marks', async () => {
  const held = { [ASSET_SQL]: [{ chain: 'solana', address: MINT }] };
  const db = { query: async (sql: string) => { if (sql === ALERTS_SQL) throw new Error('relation "public.coin_alert_push" does not exist'); return (held as Record<string, readonly Row[]>)[sql] ?? []; } };
  const r = await coinAbout(`solana:${MINT}`, { db, log: SILENT, profile: async () => null, holders: null });
  const body = JSON.parse(r?.body ?? '{}');
  assert.deepEqual(body.alerts, []);
  assert.deepEqual(body.posts, []);
  assert.deepEqual(withAlertedPosts([{ postId: 'x:1' }], []), [{ postId: 'x:1' }]);
});

/* @elonmusk's real repost of @SXSIcom's video post and his real quote of @elftasiyim's video post (12 Dec 2026), as
   ALERTS_SQL returns them with the carried post's `o_` columns. They were never alerted: fixtures only. */
const ELON = { handle: 'elonmusk', display_name: 'Elon Musk', picture_url: 'https://pbs.twimg.com/profile_images/2122506092437504001/NSS4RHyZ_400x400.jpg', picture_copy: '33fe337f75254b10523e575335cbdfca', media: [], posted_at: '2026-12-12T16:57:18Z', first_seen_at: '2026-12-12T16:58:12Z', reach: 13435, reach_at: 1797094692681, shown: true, pushed: true, mc_usd: 41100 };
const SXSI_VIDEO = [{ uri: 'https://pbs.twimg.com/amplify_video_thumb/2130921268421832705/img/dbaau2KpObtl1hcH.jpg', kind: 'video', width: 1920, height: 1080, playUri: 'https://video-s.twimg.com/amplify_video/2130921268421832705/vid/avc1/1280x720/hqBp6imBJl8Lb9Cf.mp4?tag=29', durationMs: 207808 }];
const REPOST = {
  ...ELON, at_ms: Date.parse('2026-12-12T16:59:00Z'), item_id: 'x:2131795542099575056', carries: 'repost', o_pointer: 'x:2130922361490940275',
  body: 'RT @SXSIcom: six models got in a room and wrote a song about the others\n\n"I Know About the Others" by @happy__eng\n\nhttps://t.co/0KTlpY2PCS',
  o_item_id: 'x:2130922361490940275', o_body: 'six models got in a room and wrote a song about the others\n\n"I Know About the Others" by @happy__eng\n\nhttps://t.co/0KTlpY2PCS https://t.co/V', o_media: SXSI_VIDEO,
  o_posted_at: '2026-12-10T07:07:36Z', o_first_seen_at: '2026-12-12T16:58:33Z', o_handle: 'SXSIcom', o_display_name: 'SXSI.com', o_reach: 12413, o_reach_at: 1797094713090,
  o_picture_url: 'https://pbs.twimg.com/profile_images/2112745561073897472/gTHVp0ty_400x400.jpg', o_picture_copy: 'd86a0d2b1721e2ad8f9a4a21dd846ded',
};
const QUOTE = {
  ...ELON, at_ms: Date.parse('2026-12-12T17:00:30Z'), item_id: 'x:2131796049769513259', carries: 'quote', o_pointer: 'x:2131590330503844031', body: 'Nothing is sacred to SI 😂', posted_at: '2026-12-12T16:59:19Z',
  o_item_id: 'x:2131590330503844031', o_body: '589 year old Gollum is suing Frodo Baggins over a ring. Unfortunately for both of them Judge Judy has read the paperwork https://t.co/lXGpV5',
  o_media: [{ uri: 'https://pbs.twimg.com/amplify_video_thumb/2131590289936580608/img/lunyvSlZdsoqh9_T.jpg', kind: 'video', width: 720, height: 538, playUri: 'https://video.twimg.com/amplify_video/2131590289936580608/vid/avc1/720x538/tjc-Favki-Fkd3zY.mp4?tag=29', durationMs: 99916 }],
  o_posted_at: '2026-12-12T03:21:52Z', o_first_seen_at: '2026-12-12T17:02:21Z', o_handle: 'elftasiyim', o_display_name: 'Elessar', o_reach: 496020, o_reach_at: 1797098574148,
  o_picture_url: 'https://pbs.twimg.com/profile_images/2125745040123170816/AQafmxhz_400x400.jpg', o_picture_copy: '95a428127b156bf2d620e6da6d36981c',
};
type Carried = { kind: string; held: boolean; post: Record<string, unknown> };

test('★ a repost alert is the reposter\'s (the pin\'s face) and carries the original post with its video ($SXSIcom by @elonmusk)', () => {
  const [a] = alertsOf([REPOST], GROKIA);
  assert.equal(a!.post!['authorLabel'], '@elonmusk', 'the pin is the reposter');
  assert.equal(a!.post!['authorPictureFile'], '33fe337f75254b10523e575335cbdfca');
  const c = a!.post!['carries'] as Carried;
  assert.equal(c.kind, 'repost');
  assert.equal(c.held, true);
  assert.equal(c.post['authorLabel'], '@SXSIcom');
  assert.equal(c.post['authorName'], 'SXSI.com');
  assert.equal(c.post['excerpt'], 'six models got in a room and wrote a song about the others\n\n"I Know About the Others" by @happy__eng');
  assert.equal(c.post['thumbUrl'], SXSI_VIDEO[0]!.uri, 'the video\'s poster is the thumb');
  assert.equal(c.post['thumbIsVideo'], true);
  assert.deepEqual(c.post['video'], { playUrl: SXSI_VIDEO[0]!.playUri, loops: false });
});

test('★ a quote alert keeps the quoter\'s words and carries the quoted post, its video playable', () => {
  const [a] = alertsOf([QUOTE], GROKIA);
  assert.equal(a!.post!['excerpt'], 'Nothing is sacred to SI 😂');
  const c = a!.post!['carries'] as Carried;
  assert.equal(c.kind, 'quote');
  assert.equal(c.post['authorLabel'], '@elftasiyim');
  assert.equal(c.post['excerpt'], '589 year old Gollum is suing Frodo Baggins over a ring. Unfortunately for both of them Judge Judy has read the paperwork');
  assert.equal((c.post['video'] as { playUrl: string }).playUrl.endsWith('.mp4?tag=29'), true);
  assert.deepEqual(c.post['thumbSize'], { width: 720, height: 538 });
});

test('a repost whose original we do not hold still names whose words it repeats, with no face; a plain post carries nothing', () => {
  const bare = { ...REPOST, carries: null, o_item_id: null, o_body: null, o_media: null, o_handle: null, o_display_name: null, o_picture_url: null, o_picture_copy: null, o_pointer: null };
  const c = alertsOf([bare], GROKIA)[0]!.post!['carries'] as Carried;
  assert.equal(c.kind, 'repost');
  assert.equal(c.held, false);
  assert.equal(c.post['postId'], null);
  assert.equal(c.post['authorLabel'], '@SXSIcom');
  assert.equal(c.post['authorPictureUrl'], null, 'never a made-up face');
  assert.equal(c.post['excerpt'], 'six models got in a room and wrote a song about the others\n\n"I Know About the Others" by @happy__eng');
  assert.equal(alertsOf([GROKIA_ROWS[1]!], GROKIA)[0]!.post!['carries'], undefined);
  assert.equal(alertPostOf({ ...QUOTE, shown: false }), null, 'an adult original hides the alert\'s post');
});

test('★ under the chart a repost alert lists the original post, marked; a quote lists the quote itself', () => {
  const alerts = alertsOf([REPOST, QUOTE], GROKIA);
  const out = withAlertedPosts([], alerts);
  assert.deepEqual(out.map((p) => [p['postId'], (p['alerted'] as { at: number }).at]), [
    ['x:2130922361490940275', REPOST.at_ms],
    ['x:2131796049769513259', QUOTE.at_ms],
  ]);
  assert.equal(out[1]!['carries'], undefined, 'the listed card is the post alone');
});

test('the alerts read goes through our video copies, and without that table reads as before', () => {
  assert.match(ALERTS.sql, /public\.post_video vc on vc\.item_id = i\.item_id/);
  assert.match(ALERTS.sql, /public\.post_video oc on oc\.item_id = o\.item_id/);
  assert.doesNotMatch(ALERTS.own, /post_video/);
  assert.equal(ALERTS_SQL, ALERTS.sql);
});
