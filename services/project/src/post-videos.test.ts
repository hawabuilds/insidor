/**
 * The post-video copier with a stand-in database and storage: a shown short video is copied once
 * under its post's name, a video too long or a link already dead is recorded and never fetched, a
 * post that got no copy waits for a new link AND the wait, what dies first goes first, the
 * per-pass and per-day caps and the pass's time hold, and switched off, with no store or before
 * migration 0214 nothing is fetched and nothing is thrown.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';
import { fileLinkExpiresAtMs } from '@insidor/platform-tiktok/file-link.ts';

import {
  COPIED_TODAY_SQL,
  planVideos,
  postVideoFile,
  postVideoPass,
  RECORD_SKIPPED_SQL,
  RECORD_VIDEO_SQL,
  SHOWN_VIDEOS_SQL,
  videoCopier,
  type CopyOutcome,
  passing,
  type PostVideoDeps,
  type ShownVideoRow,
} from './post-videos.ts';

const P = DEFAULT_POLICY.postVideos;
const NOW = Date.parse('2026-12-06T16:10:00Z');
const HOUR = 3_600_000;

/** A link shaped as the source signs them: `/<32 hex signature>/<8 hex: the second it dies>/video/…`. */
const signed = (id: string, diesAtMs: number, sig = 'a') => `https://v19.example/${sig.repeat(32).slice(0, 32)}/${Math.floor(diesAtMs / 1000).toString(16).padStart(8, '0')}/video/tos/${id}/?mime_type=video_mp4`;
/* Two the gateway sent on 2026-12-06 (queries shortened): a search's dies at 16:02:11 the next day, a by-id read's at 22:05:02 the same day. */
const SEARCH = 'https://v19.tiktokcdn.com/024262a15e5b8502bc8b7c88a0c193ea/6b16d883/video/tos/alisg/tos-alisg-pve-0037c001/o02qFeWrGGVqLjfR95IHRbQneFwI6KvA9fGh4A/?a=1233&mime_type=video_mp4';
const BY_ID = 'https://v16m.tiktokcdn-us.com/685bf9254dbc0d59bbf69f43b409de54/6b15dc0e/video/tos/useast2a/tos-useast2a-ve-68c810-euttp/ocERDEgAQAoga6EIIBfRSkFDNnsUgFf34uAk5Z/?a=1233&mime_type=video_mp4';

const row = (id: string, link: string, over: Partial<ShownVideoRow> = {}): ShownVideoRow => ({ item_id: `tiktok:${id}`, surface: 1, link, duration_ms: 30_000, tried_link: null, tried_at: null, why: null, ...over });
const plan = (rows: readonly ShownVideoRow[], now = NOW) => planVideos(rows, now, P, fileLinkExpiresAtMs);

test('★ the name is the post\'s, whatever link it came with: 32 hex characters', () => {
  assert.match(postVideoFile('tiktok:7715016854908996895'), /^[0-9a-f]{32}$/);
  assert.equal(postVideoFile('tiktok:1'), postVideoFile('tiktok:1'));
  assert.notEqual(postVideoFile('tiktok:1'), postVideoFile('tiktok:2'));
});

test('★ the real links: both load at 16:10 on the day they were read; by 22:05 the by-id one is recorded expired and not fetched', () => {
  const rows = [row('search', SEARCH), row('byid', BY_ID)];
  const fresh = plan(rows);
  assert.deepEqual(fresh.due.map((d) => d.itemId), ['tiktok:byid', 'tiktok:search'], 'the one that dies first goes first');
  assert.deepEqual(fresh.skipped, []);
  const late = plan(rows, Date.parse('2026-12-06T22:04:30Z'));
  assert.deepEqual(late.due.map((d) => d.itemId), ['tiktok:search']);
  assert.deepEqual(late.skipped, [{ itemId: 'tiktok:byid', link: BY_ID, why: 'expired' }], 'inside the margin is already too late');
  const nextDay = plan(rows, Date.parse('2026-12-07T16:03:00Z'));
  assert.deepEqual([nextDay.due.length, nextDay.skipped.length], [0, 2]);
});

test('★ a video longer than the cap is recorded as too long and never fetched, dead link or live', () => {
  const p = plan([row('long', signed('long', NOW + HOUR), { duration_ms: P.maxDurationMs + 1 }), row('edge', signed('edge', NOW + HOUR), { duration_ms: P.maxDurationMs }), row('longdead', signed('longdead', NOW - HOUR), { duration_ms: 1_277_000 })]);
  assert.deepEqual(p.due.map((d) => d.itemId), ['tiktok:edge'], 'the cap itself is allowed');
  assert.deepEqual(p.skipped.map((s) => [s.itemId, s.why]), [['tiktok:long', 'too-long'], ['tiktok:longdead', 'too-long']]);
});

test('a link that does not say when it dies is tried, last; a post with no length or no https link is not a video to copy', () => {
  const p = plan([
    row('plain', 'https://files.example/a/b.bin'),
    row('signed', signed('s', NOW + 20 * HOUR)),
    row('nolength', signed('n', NOW + HOUR), { duration_ms: null }),
    row('http', 'http://v19.example/x'),
    /* As the database hands a double precision back on some drivers. */
    row('text', signed('t', NOW + 2 * HOUR), { duration_ms: '12000' }),
  ]);
  assert.deepEqual(p.due.map((d) => d.itemId), ['tiktok:text', 'tiktok:signed', 'tiktok:plain']);
  assert.equal(p.due[2]?.expiresAtMs, null);
  assert.deepEqual([p.skipped.length, p.waiting], [0, 0]);
});

test('★ For You and Popular first, then the scroll, then the narratives; within each, what dies soonest', () => {
  const p = plan([
    row('story', signed('a', NOW + HOUR), { surface: 2 }),
    row('scroll-late', signed('b', NOW + 20 * HOUR), { surface: 1 }),
    row('scroll-soon', signed('c', NOW + 2 * HOUR), { surface: 1 }),
    row('fyp', signed('d', NOW + 23 * HOUR), { surface: 0 }),
  ]);
  assert.deepEqual(p.due.map((d) => d.itemId.slice(7)), ['fyp', 'scroll-soon', 'scroll-late', 'story']);
});

test('★ a post that got no copy is fetched again only with a new link AND after the wait', () => {
  const old = signed('v', NOW + HOUR, 'a');
  const fresh = signed('v', NOW + 20 * HOUR, 'b');
  const tried = (link: string, agoMs: number, why: string) => plan([row('v', link, { tried_link: old, tried_at: new Date(NOW - agoMs), why })]);
  assert.deepEqual([tried(old, 60_000, 'http-403').due.length, tried(old, 60_000, 'http-403').waiting], [0, 1], 'the same link, a minute on');
  assert.deepEqual([tried(old, P.retryAfterMs * 3, 'http-403').due.length, tried(old, P.retryAfterMs * 3, 'not-video').waiting], [0, 1], 'a link the host refused, or that was no video, is never fetched twice, however long ago');
  assert.deepEqual([tried(fresh, P.retryAfterMs - 1, 'too-big').due.length, tried(fresh, P.retryAfterMs - 1, 'too-big').waiting], [0, 1], 'a new link inside the wait: a search finding the post again must not refetch it');
  assert.equal(tried(fresh, P.retryAfterMs, 'too-big').due.length, 1, 'a new link after the wait');
  assert.equal(tried(fresh, P.retryAfterMs, 'store-500').due[0]?.link, fresh);
});

test('★ a failure that says nothing about the file is tried again soon with the same link, a few times, and a post of pictures never', () => {
  const link = signed('v', NOW + 20 * HOUR, 'a');
  const after = (why: string, agoMs: number, tries = 1, tried = link) => plan([row('v', link, { tried_link: tried, tried_at: new Date(NOW - agoMs), why, tries })]);
  for (const why of ['store-503', 'store-failed', 'timeout', 'unreachable', 'http-502', 'http-429', 'failed']) {
    assert.equal(passing(why), true, why);
    assert.deepEqual([after(why, P.retrySoonAfterMs - 1).due.length, after(why, P.retrySoonAfterMs - 1).waiting], [0, 1], `${why}: not the very next pass`);
    assert.equal(after(why, P.retrySoonAfterMs).due[0]?.link, link, `${why}: the same link, still good, is taken up again`);
  }
  for (const why of ['http-403', 'http-404', 'not-video', 'too-big', 'too-long', 'expired']) assert.equal(passing(why), false, why);
  assert.equal(after('timeout', HOUR, P.sameLinkTries - 1).due.length, 1);
  assert.deepEqual([after('timeout', HOUR, P.sameLinkTries).due.length, after('timeout', HOUR, P.sameLinkTries).waiting], [0, 1], 'a file that never comes stops taking a place in the pass');
  /* A new link after a passing failure waits the short wait, not six hours. */
  const other = signed('v', NOW + HOUR, 'b');
  assert.equal(after('store-503', P.retrySoonAfterMs, 1, other).due.length, 1);
  assert.equal(after('store-503', P.retrySoonAfterMs - 1, 1, other).waiting, 1);
  /* Length 0 is a post of pictures: its "file" would be its sound. */
  assert.deepEqual(plan([row('pics', link, { duration_ms: 0 })]), { due: [], skipped: [], waiting: 0 });
});

test('★ the wait counts fetches only: a post recorded expired or too long is taken up with its first new link at once', () => {
  const dead = signed('v', NOW - HOUR, 'a');
  const fresh = signed('v', NOW + 5 * HOUR, 'b');
  const minuteAgo = new Date(NOW - 60_000);
  assert.equal(plan([row('v', fresh, { tried_link: dead, tried_at: minuteAgo, why: 'expired' })]).due.length, 1, 'a by-id re-read brought a six-hour link: waiting six would lose it');
  assert.deepEqual([plan([row('v', dead, { tried_link: dead, tried_at: minuteAgo, why: 'expired' })]).skipped.length, plan([row('v', dead, { tried_link: dead, tried_at: minuteAgo, why: 'expired' })]).waiting], [0, 1], 'the dead link itself is recorded once, not every pass');
  const long = { duration_ms: 600_000 };
  assert.equal(plan([row('v', fresh, { ...long, tried_link: fresh, tried_at: minuteAgo, why: 'too-long' })]).waiting, 1);
  assert.deepEqual(plan([row('v', fresh, { ...long, tried_link: dead, tried_at: minuteAgo, why: 'too-long' })]).skipped.map((s) => s.why), ['too-long'], 'still too long under a new link: recorded against it, still not fetched');
});

interface Recorded {
  readonly tries: unknown[][];
  readonly skips: unknown[][];
  readonly fetched: string[];
  readonly logs: string[];
  readonly asked: unknown[][];
}

function deps(rows: ShownVideoRow[], over: Partial<PostVideoDeps> = {}, opts: { migrated?: boolean; today?: number; outcome?: (file: string, link: string) => CopyOutcome } = {}) {
  const r: Recorded = { tries: [], skips: [], fetched: [], logs: [], asked: [] };
  const d: PostVideoDeps = {
    db: {
      query: async (sql: string, params?: readonly unknown[]) => {
        if (sql.includes('to_regclass')) return [{ ok: opts.migrated ?? true }] as never[];
        if (sql === SHOWN_VIDEOS_SQL) {
          r.asked.push([...(params ?? [])]);
          return rows as never[];
        }
        if (sql === COPIED_TODAY_SQL) return [{ n: opts.today ?? 0 }] as never[];
        if (sql === RECORD_VIDEO_SQL) r.tries.push([...(params ?? [])]);
        if (sql === RECORD_SKIPPED_SQL) r.skips.push([...(params ?? [])]);
        return [] as never[];
      },
    },
    policy: P,
    nowMs: NOW,
    elapsedMs: () => 0,
    sources: ['tiktok'],
    expiresAtMs: fileLinkExpiresAtMs,
    copy: async (file, link) => {
      r.fetched.push(file);
      return opts.outcome?.(file, link) ?? { ok: true, playUrl: `https://pub-x.r2.dev/post-videos/${file}.mp4`, bytes: 1_000 };
    },
    log: (msg) => void r.logs.push(msg),
    ...over,
  };
  return { d, r };
}

test('★ a due video is copied and recorded with its public address and size; a dead link and a long video recorded with why, not fetched', async () => {
  const fresh = signed('f', NOW + HOUR);
  const dead = signed('o', NOW - HOUR);
  const long = signed('l', NOW + HOUR);
  const { d, r } = deps([row('f', fresh), row('o', dead), row('l', long, { duration_ms: 400_000 })]);
  const got = await postVideoPass(d);
  const file = postVideoFile('tiktok:f');
  assert.deepEqual(got, { tried: 1, copied: 1, bytes: 1_000, failed: {}, skipped: { expired: 1, 'too-long': 1 }, waiting: 0, left: 0, today: 1 });
  assert.deepEqual(r.fetched, [file]);
  assert.deepEqual(r.tries, [['tiktok:f', `https://pub-x.r2.dev/post-videos/${file}.mp4`, 1_000, fresh, null]]);
  assert.deepEqual(r.skips, [[['tiktok:o', 'tiktok:l'], [dead, long], ['expired', 'too-long']]]);
  assert.deepEqual(r.asked, [[['tiktok']]], 'only the copied sources\' posts are looked at');
});

test('★ a try that made no copy is recorded with the link and why, and no address', async () => {
  const link = signed('h', NOW + HOUR);
  const { d, r } = deps([row('h', link)], {}, { outcome: () => ({ ok: false, why: 'http-403' }) });
  const got = await postVideoPass(d);
  assert.deepEqual([got?.tried, got?.copied, got?.failed, got?.today], [1, 0, { 'http-403': 1 }, 0]);
  assert.deepEqual(r.tries, [['tiktok:h', null, null, link, 'http-403']]);
});

test('★ the per-pass and per-day caps hold, and the day counts copies only', async () => {
  const many = Array.from({ length: 20 }, (_, i) => row(`m${String(i).padStart(2, '0')}`, signed(`m${i}`, NOW + HOUR + i * 1_000)));
  const perPass = await postVideoPass(deps(many).d);
  assert.deepEqual([perPass?.copied, perPass?.left, perPass?.today], [P.perPass, 20 - P.perPass, P.perPass]);
  const nearDay = await postVideoPass(deps(many, {}, { today: P.perDay - 1 }).d);
  assert.deepEqual([nearDay?.copied, nearDay?.today], [1, P.perDay]);
  const full = deps(many, {}, { today: P.perDay });
  assert.equal((await postVideoPass(full.d))?.copied, 0);
  assert.deepEqual(full.r.fetched, []);
});

test('★ the first round always starts; after it a file is started only while a whole try still fits in the pass', async () => {
  const many = Array.from({ length: 4 }, (_, i) => row(`m${i}`, signed(`m${i}`, NOW + HOUR + i * 1_000)));
  /* The reads before the first fetch took longer than the whole pass: the first round still runs, and only it. */
  const slow = deps(many, { elapsedMs: () => P.budgetMs + 60_000 });
  const got = await postVideoPass(slow.d);
  assert.deepEqual([got?.tried, got?.left], [P.concurrency, 4 - P.concurrency]);
  const fits = deps(many, { elapsedMs: () => P.budgetMs - P.tryTimeoutMs });
  assert.equal((await postVideoPass(fits.d))?.tried, 4);
  const tooLate = deps(many, { elapsedMs: () => P.budgetMs - P.tryTimeoutMs + 1 });
  assert.equal((await postVideoPass(tooLate.d))?.tried, P.concurrency);
});

test('never more files in flight than the policy allows, and every try is given the policy\'s time', async () => {
  const many = Array.from({ length: 4 }, (_, i) => row(`m${i}`, signed(`m${i}`, NOW + HOUR + i * 1_000)));
  let inFlight = 0;
  let most = 0;
  const times: number[] = [];
  const { d } = deps(many, {
    copy: async (file, _link, timeoutMs) => {
      times.push(timeoutMs);
      inFlight += 1;
      most = Math.max(most, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight -= 1;
      return { ok: true, playUrl: `https://pub-x.r2.dev/post-videos/${file}.mp4`, bytes: 10 };
    },
  });
  assert.equal((await postVideoPass(d))?.copied, 4);
  assert.equal(most, P.concurrency);
  assert.deepEqual(times, [P.tryTimeoutMs, P.tryTimeoutMs, P.tryTimeoutMs, P.tryTimeoutMs]);
});

test('once our own store refuses, no further file is started this pass: the rest keep their one try', async () => {
  const many = Array.from({ length: 4 }, (_, i) => row(`m${i}`, signed(`m${i}`, NOW + HOUR + i * 1_000)));
  const { d, r } = deps(many, { policy: { ...P, concurrency: 1 } }, { outcome: () => ({ ok: false, why: 'store-503' }) });
  const got = await postVideoPass(d);
  assert.deepEqual([got?.tried, got?.failed, got?.left], [1, { 'store-503': 1 }, 3]);
  assert.equal(r.tries.length, 1);
});

test('★ switched off, with no store, or before migration 0214: nothing fetched, nothing recorded, one line saying which, nothing thrown', async () => {
  const one = [row('a', signed('a', NOW + HOUR))];
  const off = deps(one, { policy: { ...P, on: false } });
  const noStore = deps(one, { copy: null });
  const before = deps(one, {}, { migrated: false });
  for (const [c, line] of [[off, /switched off/], [noStore, /R2 is not configured/], [before, /migration 0214/]] as const) {
    assert.equal(await postVideoPass(c.d), null, 'no count of nothing for the job to print');
    assert.deepEqual([c.r.fetched, c.r.tries, c.r.skips], [[], [], []]);
    assert.equal(c.r.logs.length, 1);
    assert.match(c.r.logs[0] ?? '', line);
  }
});

test('★ a database that fails, a try that throws and a record that fails never throw into the job', async () => {
  const one = [row('a', signed('a', NOW + HOUR)), row('b', signed('b', NOW + 2 * HOUR))];
  const down = deps(one, { db: { query: async () => Promise.reject(new Error('connection terminated')) } });
  assert.equal((await postVideoPass(down.d))?.tried, 0);
  assert.match(down.r.logs[0] ?? '', /pass failed/);
  const gone = deps(one, { db: { query: async () => Promise.reject(Object.assign(new Error('relation "public.post_video" does not exist'), { code: '42P01' })) } });
  assert.equal(await postVideoPass(gone.d), null);
  assert.match(gone.r.logs[0] ?? '', /migration 0214/);
  const throws = deps(one, {
    copy: async () => {
      throw new Error('boom');
    },
  });
  const got = await postVideoPass(throws.d);
  assert.deepEqual([got?.tried, got?.copied, got?.failed], [2, 0, { failed: 2 }]);
  assert.deepEqual(throws.r.tries.map((t) => t[4]), ['failed', 'failed']);
  /* The record fails after the copy: the pass ends, having let the other file in flight finish. */
  let finished = 0;
  const base = deps(one);
  const unrecorded = await postVideoPass({
    ...base.d,
    db: { query: async (sql: string, params?: readonly unknown[]) => (sql === RECORD_VIDEO_SQL ? Promise.reject(new Error('write failed')) : base.d.db.query(sql, params)) },
    copy: async (file) => {
      await new Promise((r) => setTimeout(r, file === postVideoFile('tiktok:a') ? 1 : 10));
      finished += 1;
      return { ok: true, playUrl: `https://pub-x.r2.dev/post-videos/${file}.mp4`, bytes: 10 };
    },
  });
  assert.equal(finished, 2);
  assert.equal(unrecorded?.tried, 2);
  assert.match(base.r.logs.at(-1) ?? '', /pass failed/);
});

test('★ one try shares one time limit: the fetch takes what it needs, the store gets the rest, and each miss has its own word', async () => {
  let clock = 0;
  const seen: unknown[] = [];
  const bytes = new Uint8Array(40);
  const store = (fetchMs: number, put: () => Promise<string>, download: { ok: true; bytes: Uint8Array } | { ok: false; why: 'http-403' } = { ok: true, bytes }) => ({
    download: async (link: string, limits: { maxBytes: number; timeoutMs: number }) => {
      seen.push(['download', link, limits]);
      clock += fetchMs;
      return download;
    },
    put: async (file: string, b: Uint8Array, timeoutMs: number) => {
      seen.push(['put', file, b.byteLength, timeoutMs]);
      return put();
    },
  });
  const ok = await videoCopier(store(6_000, async () => 'https://pub-x.r2.dev/post-videos/f.mp4'), 99, () => clock)('f', 'https://v.example/a', 20_000);
  assert.deepEqual(ok, { ok: true, playUrl: 'https://pub-x.r2.dev/post-videos/f.mp4', bytes: 40 });
  assert.deepEqual(seen, [['download', 'https://v.example/a', { maxBytes: 99, timeoutMs: 20_000 }], ['put', 'f', 40, 14_000]]);
  seen.length = 0;
  assert.deepEqual(await videoCopier(store(1, async () => 'x', { ok: false, why: 'http-403' }), 99, () => clock)('f', 'https://v.example/a', 20_000), { ok: false, why: 'http-403' });
  assert.equal(seen.length, 1, 'a file that did not arrive is not stored');
  seen.length = 0;
  assert.deepEqual(await videoCopier(store(19_000, async () => 'x'), 99, () => clock)('f', 'https://v.example/a', 20_000), { ok: false, why: 'timeout' });
  assert.equal(seen.length, 1, 'with a second left the store is not asked: it could only fail, and as its own fault');
  const refuse = (e: Error) => videoCopier(store(1, async () => Promise.reject(e)), 99, () => clock)('f', 'https://v.example/a', 20_000);
  assert.deepEqual(await refuse(Object.assign(new Error('responded 503'), { status: 503 })), { ok: false, why: 'store-503' });
  assert.deepEqual(await refuse(new Error('request failed: timeout')), { ok: false, why: 'store-failed' });
});
