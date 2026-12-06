/**
 * The short-video copier on the real schema (0214 public.post_video, services/project post-videos.ts):
 * a post's signed file link survives the item write and is replaced by the next sighting's; only
 * shown posts of the copied source with a link and a length are taken up; a copy, a miss, a dead
 * link and a too-long video are each one row with what happened; a miss is fetched again only with
 * a new link after the wait, and the copy then replaces it; and the table refuses any address but
 * the one shape the app can play. PGlite, real migrations, a stand-in for the fetch and the store.
 */

import { strict as assert } from 'node:assert';
import { before, test } from 'node:test';

import type { Item, MediaRef, Millis } from '@insidor/contracts';
import { authorKey, itemId, sourceId } from '@insidor/contracts/ids.ts';
import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';
import { COPIED_TODAY_SQL, postVideoFile, postVideoPass, RECORD_VIDEO_SQL, type CopyOutcome, type PostVideoDeps } from '@insidor/project/src/post-videos.ts';
import { PgItemRepo } from '@insidor/store';
import type { Db } from '@insidor/store';

import { migratedDb } from './db.ts';

const NOW = Date.now();
const HOUR = 3_600_000;
const P = DEFAULT_POLICY.postVideos;
const short = sourceId('tiktok');
const text = sourceId('x');
let db: Db;

/** A link as the short-video source signs it: the second path segment is the second it dies, in hex. */
const signed = (name: string, diesAtMs: number) => `https://v19.example/${'0123456789abcdef'.repeat(2)}/${Math.floor(diesAtMs / 1000).toString(16).padStart(8, '0')}/video/tos/${name}/?mime_type=video_mp4`;
const diesAt = (link: string): number | null => {
  const m = /^\/[0-9a-f]{32}\/([0-9a-f]{8})\//.exec(new URL(link).pathname);
  return m?.[1] === undefined ? null : Number.parseInt(m[1], 16) * 1000;
};

function post(source: typeof short, n: number, media: MediaRef): Item {
  return {
    itemId: itemId(source, `${n}`), source, sourceItemId: `${n}`, origin: 'observed', authorKey: authorKey(source, `a${n}`),
    postedAt: (NOW - HOUR) as Millis, firstSeenAt: (NOW - HOUR) as Millis, lang: 'en', text: `post ${n}`,
    media: [media], counters: {}, fingerprints: [], rebroadcastOf: null, reproductionOf: null, formatIds: [], rawRef: `${source}/${n}`,
  };
}
const cover = (n: number, durationMs: number | null, fileUri?: string): MediaRef => ({ kind: 'image', uri: `https://p16.example/cover-${n}.jpeg`, width: null, height: null, durationMs, ...(fileUri === undefined ? {} : { fileUri }) });

const LINK = {
  fyp: signed('fyp', NOW + 20 * HOUR),
  scroll: signed('scroll', NOW + 5 * HOUR),
  dead: signed('dead', NOW - HOUR),
  long: signed('long', NOW + 20 * HOUR),
};

const rowsOf = () => db.query<{ item_id: string; play_url: string | null; bytes: number | null; tried_link: string; why: string | null; copied: boolean }>(
  `select item_id, play_url, bytes, tried_link, why, copied_at is not null as copied from public.post_video order by item_id`, [],
);

function pass(outcome: (itemFile: string) => CopyOutcome, nowMs = NOW) {
  const fetched: string[] = [];
  const deps: PostVideoDeps = {
    db, policy: P, nowMs, elapsedMs: () => 0, sources: [short], expiresAtMs: diesAt, log: () => {},
    copy: async (file, link) => {
      fetched.push(link);
      return outcome(file);
    },
  };
  return { run: () => postVideoPass(deps), fetched };
}
const stored = (file: string): CopyOutcome => ({ ok: true, playUrl: `https://pub-x.r2.dev/post-videos/${file}.mp4`, bytes: 2_191_606 });

before(async () => {
  db = await migratedDb();
  await new PgItemRepo(db).upsert([
    post(short, 1, cover(1, 12_000, LINK.fyp)),
    post(short, 2, cover(2, 61_000, LINK.scroll)),
    post(short, 3, cover(3, 30_000, LINK.dead)),
    post(short, 4, cover(4, 342_000, LINK.long)),
    /* Never taken up: stored before the link was kept; no length; withdrawn; marked adult; not shown; another source. */
    post(short, 5, cover(5, 9_000)),
    post(short, 6, cover(6, null, signed('nolength', NOW + 20 * HOUR))),
    post(short, 7, cover(7, 9_000, signed('withdrawn', NOW + 20 * HOUR))),
    post(short, 8, cover(8, 9_000, signed('adult', NOW + 20 * HOUR))),
    post(short, 9, cover(9, 9_000, signed('unshown', NOW + 20 * HOUR))),
    post(text, 10, cover(10, 9_000, signed('other-source', NOW + 20 * HOUR))),
  ]);
  await db.query(`insert into public.rising_view (feed_id, tick) values ('fyp', 1)`, []);
  await db.query(`insert into public.rising_row (feed_id, item_id, position, payload) values ('fyp', 'tiktok:1', 0, '{}'::jsonb), ('fyp', 'x:10', 1, '{}'::jsonb)`, []);
  /* On the scroll too: a post on two surfaces is one post, at its more urgent one. */
  await db.query(
    `insert into public.feed_post (feed_id, item_id, first_shown_at, last_shown_at, withdrawn_at)
     values ('fyp', 'tiktok:1', now(), now(), null), ('fyp', 'tiktok:2', now(), now(), null), ('popular', 'tiktok:4', now(), now(), null),
            ('fyp', 'tiktok:5', now(), now(), null), ('fyp', 'tiktok:6', now(), now(), null), ('fyp', 'tiktok:7', now(), now(), now()), ('fyp', 'tiktok:8', now(), now(), null)`,
    [],
  );
  await db.query(`insert into public.story_view (story_id, payload) values ('st_1', $1::jsonb), ('st_2', '{"id":"st_2"}'::jsonb)`, [JSON.stringify({ id: 'st_1', evidence: [{ evidenceId: 'tiktok:3' }, { evidenceId: 'tiktok:2' }, { excerpt: 'no id' }] })]);
  await db.query(`insert into internal.adult_post (item_id, judge_id, prompt_id, confidence) values ('tiktok:8', 'owner', 'owner', 1)`, []);
});

test('★ the signed link survives the item write and read, beside the cover and never as a file to play', async () => {
  const got = (await new PgItemRepo(db).byIds([itemId(short, '1'), itemId(short, '5')]));
  assert.deepEqual(got.get(itemId(short, '1'))?.media, [{ kind: 'image', uri: 'https://p16.example/cover-1.jpeg', width: null, height: null, durationMs: 12_000, fileUri: LINK.fyp }]);
  assert.equal(got.get(itemId(short, '1'))?.media[0]?.playUri, undefined);
  assert.equal('fileUri' in (got.get(itemId(short, '5'))?.media[0] ?? {}), false);
});

test('★ one pass: the shown, linked, timed posts of the copied source are taken up — For You first — and each is one row saying what happened', async () => {
  const { run, fetched } = pass((file) => (file === postVideoFile('tiktok:2') ? { ok: false, why: 'http-403' } : stored(file)));
  const got = await run();
  assert.deepEqual(fetched, [LINK.fyp, LINK.scroll]);
  assert.deepEqual(got, { tried: 2, copied: 1, bytes: 2_191_606, failed: { 'http-403': 1 }, skipped: { expired: 1, 'too-long': 1 }, waiting: 0, left: 0, today: 1 });
  assert.deepEqual(await rowsOf(), [
    { item_id: 'tiktok:1', play_url: `https://pub-x.r2.dev/post-videos/${postVideoFile('tiktok:1')}.mp4`, bytes: 2_191_606, tried_link: LINK.fyp, why: null, copied: true },
    { item_id: 'tiktok:2', play_url: null, bytes: null, tried_link: LINK.scroll, why: 'http-403', copied: false },
    { item_id: 'tiktok:3', play_url: null, bytes: null, tried_link: LINK.dead, why: 'expired', copied: false },
    { item_id: 'tiktok:4', play_url: null, bytes: null, tried_link: LINK.long, why: 'too-long', copied: false },
  ]);
  assert.equal((await db.query<{ n: number }>(COPIED_TODAY_SQL, []))[0]?.n, 1, 'the day counts copies, not tries');
});

test('★ the next pass fetches nothing and rewrites nothing: a copy is done, and a miss waits for a new link', async () => {
  await db.query(`update public.post_video set tried_at = tried_at - interval '1 minute'`, []);
  const marks = await db.query<{ item_id: string; tried_at: Date }>(`select item_id, tried_at from public.post_video order by item_id`, []);
  const { run, fetched } = pass(stored);
  const got = await run();
  assert.deepEqual([fetched, got?.tried, got?.skipped, got?.waiting], [[], 0, {}, 3]);
  assert.deepEqual(await db.query(`select item_id, tried_at from public.post_video order by item_id`, []), marks);
});

test('★ a new sighting replaces the link; the post is fetched again only once the wait has passed too, and the copy replaces the miss', async () => {
  const fresh = signed('scroll-again', NOW + 23 * HOUR);
  await new PgItemRepo(db).upsert([post(short, 2, cover(2, 61_000, fresh))]);
  assert.equal((await new PgItemRepo(db).byIds([itemId(short, '2')])).get(itemId(short, '2'))?.media[0]?.fileUri, fresh);
  const early = pass(stored);
  assert.deepEqual([(await early.run())?.waiting, early.fetched], [3, []], 'a new link a minute after the miss: not yet');
  await db.query(`update public.post_video set tried_at = now() - make_interval(secs => $1) where item_id = 'tiktok:2'`, [P.retryAfterMs / 1000 + 60]);
  const later = pass(stored);
  const got = await later.run();
  assert.deepEqual([later.fetched, got?.copied, got?.today], [[fresh], 1, 2]);
  const [row] = (await rowsOf()).filter((r) => r.item_id === 'tiktok:2');
  assert.deepEqual(row, { item_id: 'tiktok:2', play_url: `https://pub-x.r2.dev/post-videos/${postVideoFile('tiktok:2')}.mp4`, bytes: 2_191_606, tried_link: fresh, why: null, copied: true });
});

test('★ a post recorded expired is taken up with its first live link at once, and a miss recorded after a copy never removes the copy', async () => {
  const fresh = signed('revived', NOW + 6 * HOUR);
  await new PgItemRepo(db).upsert([post(short, 3, cover(3, 30_000, fresh))]);
  const { run, fetched } = pass(stored);
  assert.equal((await run())?.copied, 1);
  assert.deepEqual(fetched, [fresh]);
  await db.query(RECORD_VIDEO_SQL, ['tiktok:3', null, null, signed('later', NOW + 7 * HOUR), 'timeout']);
  const [row] = (await rowsOf()).filter((r) => r.item_id === 'tiktok:3');
  assert.deepEqual([row?.play_url, row?.bytes, row?.why, row?.copied], [`https://pub-x.r2.dev/post-videos/${postVideoFile('tiktok:3')}.mp4`, 2_191_606, null, true]);
});

test('★ what the read side joins: the copy\'s address laid on the post\'s first media entry is an .mp4 beside a numeric length', async () => {
  const [r] = await db.query<{ media: MediaRef[] }>(
    `select jsonb_set(i.media, '{0,playUri}', to_jsonb(v.play_url)) as media from public.item i join public.post_video v on v.item_id = i.item_id where i.item_id = 'tiktok:1' and v.play_url is not null`,
    [],
  );
  assert.match(r?.media[0]?.playUri ?? '', /^https:\/\/[^/]+\/post-videos\/[0-9a-f]{32}\.mp4$/);
  assert.equal(typeof r?.media[0]?.durationMs, 'number');
});

test('★ the table takes only the one address shape the app can play, and a copy always says when', async () => {
  const insert = (playUrl: string | null, copied: boolean) =>
    db.query(`insert into public.post_video (item_id, play_url, tried_link, copied_at) values ($1, $2, 'https://v19.example/x', case when $3::boolean then now() end)`, [`tiktok:c${Math.random()}`, playUrl, copied]);
  const file = 'a'.repeat(32);
  await insert(`https://pub-x.r2.dev/post-videos/${file}.mp4`, true);
  await insert(null, false);
  for (const bad of [`https://pub-x.r2.dev/post-videos/${file}`, `https://pub-x.r2.dev/post-videos/${file}.mp4?x=1`, `http://pub-x.r2.dev/post-videos/${file}.mp4`, `https://pub-x.r2.dev/post-pics/${file}.mp4`, `https://db.example/storage/v1/object/public/b/post-videos/${file}.mp4`, `https://pub-x.r2.dev/post-videos/${'A'.repeat(32)}.mp4`]) {
    await assert.rejects(insert(bad, true), /check constraint/, bad);
  }
  await assert.rejects(insert(`https://pub-x.r2.dev/post-videos/${file}.mp4`, false), /post_video_copied_when/);
  await assert.rejects(insert(null, true), /post_video_copied_when/);
  await assert.rejects(db.query(`insert into public.post_video (item_id, tried_link) values ('tiktok:c', 'ftp://x')`, []), /check constraint/);
});
