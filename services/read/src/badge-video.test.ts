/**
 * The badge's video socket (badge-video.ts) end to end over a real socket, with the decoder
 * replaced: the palette arrives before the first frame, each frame is packed 4-bit under 4 KB, a
 * post without a playable file is told so, and a closed socket stops the decoder.
 */

import { strict as assert } from 'node:assert';
import { EventEmitter } from 'node:events';
import { createServer, type Server } from 'node:http';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';

import { acceptKey, CARD_SHARP_H, CARD_SHARP_W, createBadgeVideo, FULL_H, FULL_W, pack, palette, ROWS_A_MESSAGE, SHARP_H, SHARP_W, VIDEO_H, VIDEO_W } from './badge-video.ts';
import { CARD_VIDEO_OWN_SQL } from './card-video.ts';
import type { Db } from './queries.ts';

const media = (url: string) => [{ kind: 'video', uri: 'https://pbs.twimg.com/p.jpg', playUri: url, durationMs: 5000 }];

function fakeDecoder(frames: number) {
  const made: { args: readonly string[]; killed: boolean }[] = [];
  const decode = (args: readonly string[]) => {
    const child = new EventEmitter() as EventEmitter & { stdout: PassThrough; stderr: PassThrough; kill: () => boolean };
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    const rec = { args, killed: false };
    made.push(rec);
    child.kill = () => ((rec.killed = true), true);
    setTimeout(() => {
      const full = args.some((a) => a.includes(`scale=${FULL_W}:`));
      const sharp = args.some((a) => a.includes(`scale=${SHARP_W}:`));
      const card = args.some((a) => a.includes(`scale=${CARD_SHARP_W}:`));
      for (let i = 0; i < frames; i++) child.stdout.write(Buffer.alloc((card ? CARD_SHARP_W * CARD_SHARP_H : sharp ? SHARP_W * SHARP_H : full ? FULL_W * FULL_H : VIDEO_W * VIDEO_H) * 3, i * 40));
      /* "Finished" only once every frame has been read, as a real decoder's exit follows its output. */
      if (frames > 0) {
        child.stdout.on('end', () => setImmediate(() => child.emit('close', 0)));
        child.stdout.end();
      }
    }, 10);
    return child as never;
  };
  return { decode, made };
}

async function serve(db: Db, decode: ReturnType<typeof fakeDecoder>['decode']): Promise<{ server: Server; port: number }> {
  const video = createBadgeVideo({ db, log: { info: () => undefined, error: () => undefined }, decode, fps: 8 });
  const server = createServer();
  server.on('upgrade', (req, socket) => {
    if (!video.upgrade(req, socket)) socket.destroy();
  });
  await new Promise<void>((r) => server.listen(0, r));
  return { server, port: (server.address() as { port: number }).port };
}

function collect(port: number, query: string): Promise<{ texts: unknown[]; frames: number[] }> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/badge/video?${query}`);
    ws.binaryType = 'arraybuffer';
    const texts: unknown[] = [];
    const frames: number[] = [];
    ws.onmessage = (m) => (typeof m.data === 'string' ? texts.push(JSON.parse(m.data)) && (m.data.length <= 4096 || frames.push(-1)) : frames.push((m.data as ArrayBuffer).byteLength));
    ws.onclose = () => resolve({ texts, frames });
  });
}

test('the palette comes first, then one packed frame per decoded frame, then the end', async () => {
  const db: Db = { query: async () => [{ item_id: 'x:1', media: media('https://video.twimg.com/v.mp4') }] };
  const dec = fakeDecoder(3);
  const { server, port } = await serve(db, dec.decode);
  const { texts, frames } = await collect(port, 'post=x:1');
  server.close();
  const first = texts[0] as { w: number; h: number; pal: number[] };
  assert.equal(first.w, VIDEO_W);
  assert.equal(first.pal.length, 16);
  assert.deepEqual(frames, [1125, 1125, 1125], 'two pixels a byte, well under 4 KB');
  assert.deepEqual(texts[texts.length - 1], { end: true });
  assert.ok(dec.made[0]!.args.includes('https://video.twimg.com/v.mp4'));
});

test('size=full sends whole-screen frames, still under 4 KB', async () => {
  const db: Db = { query: async () => [{ item_id: 'x:1', media: media('https://video.twimg.com/v.mp4') }] };
  const { server, port } = await serve(db, fakeDecoder(2).decode);
  const { texts, frames } = await collect(port, 'post=x:1&size=full');
  server.close();
  assert.deepEqual([(texts[0] as { w: number }).w, (texts[0] as { h: number }).h], [FULL_W, FULL_H]);
  assert.deepEqual(frames, [2160, 2160]);
});

test('size=sharp sends each frame as rows of palette letters, every message under 4 KB', async () => {
  const db: Db = { query: async () => [{ item_id: 'x:1', media: media('https://video.twimg.com/v.mp4') }] };
  const { server, port } = await serve(db, fakeDecoder(2).decode);
  const { texts, frames } = await collect(port, 'post=x:1&size=sharp');
  server.close();
  assert.deepEqual(frames, [], 'no binary frames, and no message over 4 KB');
  const head = texts[0] as { w: number; h: number; fps: number; chars: Record<string, number> };
  assert.deepEqual([head.w, head.h, head.fps], [SHARP_W, SHARP_H, 4]);
  assert.ok(Object.keys(head.chars).length <= 90 && Object.keys(head.chars).length >= 1);
  const strips = texts.filter((m) => (m as { rows?: unknown }).rows !== undefined) as { y: number; rows: string[] }[];
  assert.equal(strips.length, 2 * Math.ceil(SHARP_H / ROWS_A_MESSAGE));
  assert.equal(strips.slice(0, Math.ceil(SHARP_H / ROWS_A_MESSAGE)).reduce((n, s) => n + s.rows.length, 0), SHARP_H);
  assert.ok(strips.every((s) => s.rows.every((r) => r.length === SHARP_W && [...r].every((c) => c in head.chars))));
});

test('the badge reads the post\'s own media and never our copy of a video: a database without the copies\' table plays as before', async () => {
  const asked: string[] = [];
  const db: Db = { query: async (sql) => {
    asked.push(sql);
    if (sql.includes('post_video')) throw Object.assign(new Error('missing'), { code: '42P01' });
    return [{ item_id: 'x:1', media: media('https://video.twimg.com/v.mp4') }];
  } };
  const dec = fakeDecoder(1);
  const { server, port } = await serve(db, dec.decode);
  const { frames } = await collect(port, 'post=x:1');
  server.close();
  assert.equal(frames.length, 1);
  assert.deepEqual(asked, [CARD_VIDEO_OWN_SQL]);
});

test('no playable file, a foreign host and a bad id are each told why, and nothing is decoded', async () => {
  const dec = fakeDecoder(1);
  for (const [rows, q, why] of [
    [[{ item_id: 'x:1', media: [] }], 'post=x:1', 'no_video'],
    [[{ item_id: 'x:1', media: media('https://example.com/v.mp4') }], 'post=x:1', 'no_video'],
    [[], 'post=../etc', 'bad_post'],
  ] as const) {
    const { server, port } = await serve({ query: async () => rows as never }, dec.decode);
    const { texts } = await collect(port, q);
    server.close();
    assert.deepEqual(texts, [{ end: true, why }]);
  }
  assert.equal(dec.made.length, 0);
});

test('the handshake key and the colours', () => {
  assert.equal(acceptKey('dGhlIHNhbXBsZSBub25jZQ=='), 's3pPLMBiTxaQ9kYGzzhZRbK+xOo=');
  const rgb = new Uint8Array([255, 0, 0, 0, 0, 255, 255, 0, 0, 0, 0, 255]);
  const pal = palette(rgb, null);
  const packed = pack(rgb, pal);
  assert.equal(packed.length, 2);
  assert.equal(pal[packed[0]! >> 4], 0xff0000);
  assert.equal(pal[packed[0]! & 15], 0x0000ff);
});

test('size=cardsharp plays in the card slot (150 x 60, drawn 2x over its 300 x 120 picture) as palette rows under 4 KB', async () => {
  const db: Db = { query: async () => [{ item_id: 'x:1', media: media('https://video.twimg.com/v.mp4') }] };
  const { server, port } = await serve(db, fakeDecoder(2).decode);
  const { texts, frames } = await collect(port, 'post=x:1&size=cardsharp');
  server.close();
  assert.deepEqual(frames, []);
  const head = texts[0] as { w: number; h: number; chars: Record<string, number> };
  assert.deepEqual([head.w, head.h], [CARD_SHARP_W, CARD_SHARP_H]);
  const strips = texts.filter((m) => (m as { rows?: unknown }).rows !== undefined) as { y: number; rows: string[] }[];
  assert.equal(strips.length, 2 * Math.ceil(CARD_SHARP_H / ROWS_A_MESSAGE));
  assert.ok(strips.every((s) => JSON.stringify(s).length < 4000 && s.rows.every((r) => r.length === CARD_SHARP_W)));
});
