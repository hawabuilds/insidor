/**
 * The badge's full-resolution pictures (badge-still.ts) over a real socket: colours named first,
 * strips that each fit the badge's 4 KB and cover every row, our own copy only.
 */

import { strict as assert } from 'node:assert';
import { createServer } from 'node:http';
import { test } from 'node:test';

import { createBadgeStill, rowsPerMessage, STILL_CHARS, STILL_SIZES, toStill } from './badge-still.ts';

async function noisePng(): Promise<ArrayBuffer> {
  const { default: sharp } = await import('sharp');
  const raw = Buffer.from(Array.from({ length: 540 * 300 * 3 }, (_, i) => (i * 7919 + (i % 540) * 13) % 256));
  const png = await sharp(raw, { raw: { width: 540, height: 300, channels: 3 } }).png().toBuffer();
  return png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength) as ArrayBuffer;
}

async function collect(fetched: string[], query: string, sheetOk = true): Promise<unknown[]> {
  const png = await noisePng();
  const still = createBadgeStill({
    base: 'https://b',
    log: { info: () => undefined, error: () => undefined },
    fetch: async (u) => (fetched.push(u), { ok: sheetOk || !u.includes('/sheet/'), arrayBuffer: async () => png }),
  });
  const server = createServer();
  server.on('upgrade', (req, socket) => {
    if (!still.upgrade(req, socket)) socket.destroy();
  });
  await new Promise<void>((r) => server.listen(0, r));
  const port = (server.address() as { port: number }).port;
  const got: unknown[] = [];
  await new Promise<void>((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/badge/still?${query}`);
    ws.onmessage = (m) => got.push(String(m.data).length > 4096 ? { tooBig: true } : JSON.parse(String(m.data)));
    ws.onclose = () => resolve();
  });
  server.close();
  return got;
}

test('the colour characters are printable and never need escaping or mean see-through', () => {
  assert.ok(STILL_CHARS.length >= 90);
  assert.ok(!/["\\.\s]/.test(STILL_CHARS));
  assert.equal(JSON.stringify(STILL_CHARS), `"${STILL_CHARS}"`);
});

test('a full-screen picture comes as colours, then strips under 4 KB covering every row, then the end', async () => {
  const fetched: string[] = [];
  const got = await collect(fetched, `pic=${'a'.repeat(32)}&size=full`);
  assert.ok(!got.some((m) => (m as { tooBig?: boolean }).tooBig), 'no message over 4 KB');
  const head = got[0] as { w: number; h: number; chars: Record<string, number> };
  assert.deepEqual([head.w, head.h], [STILL_SIZES.full.w, STILL_SIZES.full.h]);
  assert.ok(Object.keys(head.chars).length <= 90 && Object.keys(head.chars).length > 16);
  const strips = got.slice(1, -1) as { y: number; rows: string[] }[];
  assert.equal(strips.reduce((n, s) => n + s.rows.length, 0), 216);
  assert.ok(strips.every((s) => s.rows.every((r) => r.length === 320 && [...r].every((c) => c in head.chars))));
  assert.deepEqual(got[got.length - 1], { end: true });
  assert.deepEqual(fetched, [`https://b/post-pics/sheet/${'a'.repeat(32)}`], 'the large copy');
});

test('the card size, the small copy when there is no large one, and a bad name is refused unread', async () => {
  const fetched: string[] = [];
  const got = await collect(fetched, `pic=${'b'.repeat(32)}&size=card`, false);
  assert.deepEqual([(got[0] as { w: number }).w, (got[0] as { h: number }).h], [300, 120]);
  assert.deepEqual(fetched, [`https://b/post-pics/sheet/${'b'.repeat(32)}`, `https://b/post-pics/${'b'.repeat(32)}`]);
  const none: string[] = [];
  assert.deepEqual(await collect(none, 'pic=../x&size=full'), [{ end: true, why: 'bad_pic' }]);
  assert.equal(none.length, 0);
});

test('rows a message carries keep it under 4 KB at both widths', () => {
  for (const w of [320, 300]) assert.ok(JSON.stringify({ y: 999, rows: Array(rowsPerMessage(w)).fill('x'.repeat(w)) }).length < 4000);
  const s = toStill(new Uint8Array([255, 0, 0, 0, 0, 255]), 2, 1, 2);
  assert.equal(s.rows[0]!.length, 2);
  assert.equal(Object.keys(s.chars).length, 2);
});
