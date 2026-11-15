/**
 * The badge's one open connection (badge-live.ts) over a real socket: each ask answered with its
 * tags, every message under the badge's 4 KB, a still in tagged strips, a video stopped on ask.
 */

import { strict as assert } from 'node:assert';
import { createServer } from 'node:http';
import { test } from 'node:test';

import { createBadgeLive, liveRowsPerMessage, readFrames } from './badge-live.ts';
import { toStill } from './badge-still.ts';

const feedReply = { posts: [{ id: 'x:1', authorLabel: '@a', sourceLabel: 'X', excerpt: 'hello', coins: { kind: 'none' } }], next: null };

async function live(asks: object[], until: (got: Record<string, unknown>[]) => boolean = () => false) {
  let stopped = 0;
  const prepared: string[] = [];
  const rgb = new Uint8Array(320 * 216 * 3).map((_, i) => (i * 37) % 256);
  const svc = createBadgeLive({
    ask: async (p) => (p.startsWith('/rising') ? { status: 200, body: JSON.stringify(feedReply) } : { status: 404, body: '{}' }),
    pics: async (k, i) => ({ status: 200, body: JSON.stringify({ w: 1, h: 1, pal: { A: 1 }, rows: ['A'], k, i }) }),
    still: async (_f, s) => (s === 'full' ? toStill(rgb, 320, 216) : null),
    video: (_i, _s, sink, _done) => {
      sink.text({ w: 75, h: 30, fps: 8, pal: [1] });
      sink.binary(Buffer.alloc(1125));
      return () => { stopped++; };
    },
    prepare: (i, s) => {
      prepared.push(`${i}:${s}`);
      return {
        postId: i,
        size: s,
        attach: (sink) => { sink.text({ w: 80, h: 54, fps: 8, pal: [2], prepared: true }); },
        stop: () => { stopped++; },
      };
    },
    log: { info: () => undefined, error: () => undefined },
  });
  const server = createServer();
  server.on('upgrade', (req, socket) => {
    if (!svc.upgrade(req, socket)) socket.destroy();
  });
  await new Promise<void>((r) => server.listen(0, r));
  const ws = new WebSocket(`ws://127.0.0.1:${(server.address() as { port: number }).port}/badge/live`);
  ws.binaryType = 'arraybuffer';
  const got: unknown[] = [];
  let biggest = 0;
  ws.onmessage = (m) => {
    const n = typeof m.data === 'string' ? m.data.length : (m.data as ArrayBuffer).byteLength;
    biggest = Math.max(biggest, n);
    got.push(typeof m.data === 'string' ? JSON.parse(m.data) : { binary: n });
  };
  await new Promise((r) => (ws.onopen = r));
  for (const a of asks) ws.send(JSON.stringify(a));
  /* Until the answers the test needs have come (or 5 s), never a fixed wait that a busy machine outruns. */
  for (let waited = 0; waited < 5000 && !until(got as Record<string, unknown>[]); waited += 20) await new Promise((r) => setTimeout(r, 20));
  await new Promise((r) => setTimeout(r, 50));
  ws.close();
  await new Promise((r) => setTimeout(r, 50));
  server.close();
  return { got: got as Record<string, unknown>[], biggest, stopped: () => stopped, prepared };
}

test('each ask is answered with its own tags', async () => {
  const { got } = await live([{ t: 'feed', c: '0' }, { t: 'pic', k: 'face', i: 'f'.repeat(32) }], (g) => g.some((m) => m['t'] === 'feed') && g.some((m) => m['t'] === 'pic'));
  const feed = got.find((m) => m['t'] === 'feed')!;
  assert.equal(feed['c'], '0');
  assert.equal(((feed['d'] as { posts: { by: string }[] }).posts[0]!).by, '@a');
  const pic = got.find((m) => m['t'] === 'pic')!;
  assert.deepEqual([pic['k'], pic['i']], ['face', 'f'.repeat(32)]);
});

test('a still comes as its colours, tagged strips covering every row under 4 KB each, then its end', async () => {
  const { got, biggest } = await live([{ t: 'still', i: 'a'.repeat(32), s: 'full' }, { t: 'still', i: 'b'.repeat(32), s: 'card' }], (g) => g.filter((m) => m['t'] === 'se').length === 2);
  assert.ok(biggest < 4000, `${biggest} bytes`);
  const strips = got.filter((m) => m['t'] === 'sr' && m['i'] === 'a'.repeat(32));
  assert.equal(strips.reduce((n, m) => n + (m['rows'] as string[]).length, 0), 216);
  assert.deepEqual(got.find((m) => m['t'] === 'se' && m['i'] === 'a'.repeat(32)), { t: 'se', i: 'a'.repeat(32), s: 'full', ok: true });
  assert.deepEqual(got.find((m) => m['t'] === 'se' && m['i'] === 'b'.repeat(32)), { t: 'se', i: 'b'.repeat(32), s: 'card', ok: false }, 'no copy: said so');
  assert.equal(liveRowsPerMessage(320), 11);
});

test('a video plays tagged, a second one stops the first, and stop or closing stops it', async () => {
  const { got, stopped } = await live([{ t: 'video', i: 'x:1', s: 'card' }, { t: 'video', i: 'x:2', s: 'card' }, { t: 'stop' }], (g) => g.filter((m) => m['t'] === 'v').length >= 2);
  assert.ok(got.some((m) => m['t'] === 'v' && m['i'] === 'x:1'));
  assert.ok(got.some((m) => m['binary'] === 1125));
  assert.equal(stopped(), 2);
});

test('client frames are read whole, across chunk edges, and an oversized frame is refused', () => {
  const mask = [1, 2, 3, 4];
  const payload = Buffer.from('{"t":"stop"}');
  const f = Buffer.concat([Buffer.from([0x81, 0x80 | payload.length, ...mask]), Buffer.from(payload.map((b, i) => b ^ mask[i % 4]!))]);
  const two = Buffer.concat([f, f.subarray(0, 5)]);
  const r = readFrames(two);
  assert.equal(r.frames.length, 1);
  assert.equal(r.frames[0]!.data.toString(), '{"t":"stop"}');
  assert.equal(r.rest.length, 5);
  assert.equal(readFrames(Buffer.from([0x81, 0xff])).bad, true);
});

test('a prepared video plays from its first frame when the same post is asked for at the same size', async () => {
  const { got, prepared } = await live([{ t: 'prep', i: 'x:9' }, { t: 'prep', i: 'x:9' }, { t: 'video', i: 'x:9', s: 'sharp' }], (g) => g.some((m) => m['t'] === 'v'));
  assert.deepEqual(prepared, ['x:9:sharp'], 'one decode (sharp, the default), however often the card asks');
  const v = got.find((m) => m['t'] === 'v')!;
  assert.equal(v['prepared'], true, 'the prepared frames, not a fresh decode');
  assert.equal(v['i'], 'x:9');
});
