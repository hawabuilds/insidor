/**
 * The short-video copies: one mp4 at the one path the read service and the app can play, only
 * under a name the copier made, only bytes that begin as an mp4 does, never past the cap or the
 * time limit, and a refusal that is always a reason and never a throw.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { isMp4, postVideoStore, VideoRefused, type VideoLimits } from './post-video.ts';
import { readR2Config } from './r2.ts';

const HEX32 = 'a'.repeat(32);
const r2 = readR2Config({ R2_ACCOUNT_ID: HEX32, R2_ACCESS_KEY_ID: 'b'.repeat(32), R2_SECRET_ACCESS_KEY: 'c'.repeat(64), R2_PUBLIC_BASE: 'https://pub-x.r2.dev/' })!;
const FILE = '0123456789abcdef0123456789abcdef';
const LIMITS: VideoLimits = { maxBytes: 64, timeoutMs: 1_000 };

/** The first bytes of every file the source sent on 2026-12-06: a 32-byte `ftyp` box, then the rest. */
const mp4 = (size = 40): Uint8Array => {
  const b = new Uint8Array(size);
  b.set([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
  return b;
};
/* Twelve bytes: what the store reads before it decides (the `ftyp` box's name and its brand). */
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 0x01]);

/** A host that answers with these chunks, stating the size or not. */
function host(chunks: readonly Uint8Array[], opts: { status?: number; length?: number | null | undefined; onCancel?: () => void } = {}) {
  const calls: { url: string; init: RequestInit }[] = [];
  const total = chunks.reduce((n, c) => n + c.byteLength, 0);
  const fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    let i = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        const next = chunks[i++];
        if (next === undefined) c.close();
        else c.enqueue(next);
      },
      cancel() {
        opts.onCancel?.();
      },
    });
    const length = opts.length === undefined ? total : opts.length;
    return new Response(body, { status: opts.status ?? 200, headers: length === null ? {} : { 'content-length': String(length) } });
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}

test('★ an mp4 is read whole, in however many pieces it arrives, with the size stated or not', async () => {
  const file = mp4(40);
  for (const length of [undefined, null] as const) {
    const whole = await postVideoStore({ r2, fetch: host([file], { length }).fetch }).download('https://v.example/a', LIMITS);
    assert.deepEqual(whole, { ok: true, bytes: file });
    const pieces = await postVideoStore({ r2, fetch: host([file.subarray(0, 3), file.subarray(3, 9), file.subarray(9)], { length }).fetch }).download('https://v.example/a', LIMITS);
    assert.deepEqual(pieces, { ok: true, bytes: file });
  }
});

test('★ anything that does not begin as an mp4 is dropped at its first bytes: a picture, an error page, a file too short to say', async () => {
  let cancelled = 0;
  const picture = host([JPEG, new Uint8Array(30)], { onCancel: () => (cancelled += 1) });
  assert.deepEqual(await postVideoStore({ r2, fetch: picture.fetch }).download('https://v.example/a', LIMITS), { ok: false, why: 'not-video' });
  assert.equal(cancelled, 1, 'the rest of the body is not read');
  const page = host([new TextEncoder().encode('<html>Access Denied</html>')]);
  assert.deepEqual(await postVideoStore({ r2, fetch: page.fetch }).download('https://v.example/a', LIMITS), { ok: false, why: 'not-video' });
  assert.deepEqual(await postVideoStore({ r2, fetch: host([mp4(40).subarray(0, 6)]).fetch }).download('https://v.example/a', LIMITS), { ok: false, why: 'not-video' });
  assert.deepEqual(await postVideoStore({ r2, fetch: host([]).fetch }).download('https://v.example/a', LIMITS), { ok: false, why: 'empty' });
  assert.equal(isMp4(mp4()), true);
  assert.equal(isMp4(JPEG), false);
  /* The source's sound files are mp4 too, under a sound's brand: never a post's video. */
  const sound = mp4(40);
  sound.set([0x4d, 0x34, 0x41, 0x20], 8);
  assert.equal(isMp4(sound), false);
  assert.deepEqual(await postVideoStore({ r2, fetch: host([sound]).fetch }).download('https://v.example/a', LIMITS), { ok: false, why: 'not-video' });
});

test('★ a file over the cap is refused: by its stated size before a byte is read, by the count when the size is not stated', async () => {
  let cancelled = 0;
  const stated = host([mp4(65)], { onCancel: () => (cancelled += 1) });
  assert.deepEqual(await postVideoStore({ r2, fetch: stated.fetch }).download('https://v.example/a', LIMITS), { ok: false, why: 'too-big' });
  assert.equal(cancelled, 1);
  const unstated = host([mp4(40), new Uint8Array(40)], { length: null });
  assert.deepEqual(await postVideoStore({ r2, fetch: unstated.fetch }).download('https://v.example/a', LIMITS), { ok: false, why: 'too-big' });
  const exact = host([mp4(64)]);
  assert.equal((await postVideoStore({ r2, fetch: exact.fetch }).download('https://v.example/a', LIMITS)).ok, true, 'the cap itself is allowed');
});

test('the host\'s refusal, a dead host and a slow one are each their own reason, and none is thrown', async () => {
  assert.deepEqual(await postVideoStore({ r2, fetch: host([mp4()], { status: 403 }).fetch }).download('https://v.example/a', LIMITS), { ok: false, why: 'http-403' });
  const dead = (async () => {
    throw new TypeError('fetch failed');
  }) as typeof globalThis.fetch;
  assert.deepEqual(await postVideoStore({ r2, fetch: dead }).download('https://v.example/a', LIMITS), { ok: false, why: 'unreachable' });
  /* A body that never finishes: the time limit covers the body, not only the first answer. */
  const slow = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(mp4(16));
        init?.signal?.addEventListener('abort', () => c.error(init.signal?.reason));
      },
    });
    return new Response(body, { status: 200 });
  }) as typeof globalThis.fetch;
  assert.deepEqual(await postVideoStore({ r2, fetch: slow }).download('https://v.example/a', { maxBytes: 64, timeoutMs: 30 }), { ok: false, why: 'timeout' });
});

test('a file cut short of the size the host stated is never the copy', async () => {
  const short = host([mp4(20)], { length: 40 });
  assert.deepEqual(await postVideoStore({ r2, fetch: short.fetch }).download('https://v.example/a', LIMITS), { ok: false, why: 'unreachable' });
});

test('★ the copy is one signed PUT to post-videos/<file>.mp4 as video/mp4, kept a year, and its public address is what comes back', async () => {
  const { fetch, calls } = host([]);
  const store = postVideoStore({ r2, fetch });
  const url = await store.put(FILE, mp4(), 5_000);
  assert.equal(url, `https://pub-x.r2.dev/post-videos/${FILE}.mp4`);
  assert.equal(store.publicUrl(FILE), url);
  assert.match(url, /^https:\/\/[^/]+\/post-videos\/[0-9a-f]{32}\.mp4$/, 'the shape public.post_video.play_url accepts');
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.url, `https://${HEX32}.r2.cloudflarestorage.com/insidor-pics/post-videos/${FILE}.mp4`);
  assert.equal(calls[0]?.init.method, 'PUT');
  const headers = calls[0]?.init.headers as Record<string, string>;
  assert.equal(headers['content-type'], 'video/mp4');
  assert.equal(headers['cache-control'], 'max-age=31536000, immutable');
});

test('a name the copier did not make, or bytes that are not an mp4, are refused and nothing is written', async () => {
  const { fetch, calls } = host([]);
  const store = postVideoStore({ r2, fetch });
  await assert.rejects(store.put('../coin-logos/x', mp4(), 5_000), VideoRefused);
  await assert.rejects(store.put(`${FILE}.mp4`, mp4(), 5_000), VideoRefused);
  await assert.rejects(store.put(FILE, JPEG, 5_000), VideoRefused);
  assert.deepEqual(calls, []);
});

test('a store that does not take the file throws, so no address is ever recorded for a copy that is not there', async () => {
  const store = postVideoStore({ r2, fetch: host([], { status: 500 }).fetch });
  await assert.rejects(store.put(FILE, mp4(), 5_000), /responded 500/);
});
