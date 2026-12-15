import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { capIds, coinCapsReply, MAX_IDS } from './coin-caps.ts';

const A = 'FerryHorn1111111111111111111111111111111pump';
const B = 'D7KYCJxjrWrhJwrhMsK3wdotukFjQmAi5TuYbXaPpump';

test('ids: Solana addresses only, no repeats, at most MAX_IDS', () => {
  assert.deepEqual(capIds(`${A},${B},${A}`), [A, B]);
  assert.equal(capIds(null), null);
  assert.equal(capIds(''), null);
  assert.equal(capIds(`${A},not an address`), null, 'one bad id refuses the ask, so no text reaches the source');
  const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  const many = Array.from({ length: MAX_IDS + 1 }, (_, i) => `${A.slice(0, 42)}${B58[Math.floor(i / B58.length)]}${B58[i % B58.length]}`);
  assert.equal(new Set(many).size, MAX_IDS + 1);
  assert.equal(capIds(many.join(',')), null, 'one more than a screen shows is refused');
  assert.equal(capIds(many.slice(0, MAX_IDS).join(','))?.length, MAX_IDS);
});

test('★ a coin the source does not price is left out, never 0; each cap says when it was read', async () => {
  const r = await coinCapsReply(`${A},${B}`, async () => new Map([[A, { usd: 3604.69, atMs: 1_000 }], [B, { usd: 0, atMs: 1_000 }]]));
  assert.equal(r.status, 200);
  assert.deepEqual(JSON.parse(r.body), { caps: { [A]: { usd: 3604.69, atMs: 1_000 } } });
});

test('an outage names no coin', async () => {
  const r = await coinCapsReply(A, async () => { throw new Error('down'); });
  assert.equal(r.status, 503);
  assert.equal((await coinCapsReply('x', async () => new Map())).status, 400);
});

test('★ a cap CoinGecko drew says so (`by: market`); one the backup drew says nothing', async () => {
  const r = await coinCapsReply(`${A},${B}`, async () => new Map([[A, { usd: 5_000, atMs: 2_000, by: 'market' as const }], [B, { usd: 7_000, atMs: 1_000 }]]));
  assert.deepEqual(JSON.parse(r.body), { caps: { [A]: { usd: 5_000, atMs: 2_000, by: 'market' }, [B]: { usd: 7_000, atMs: 1_000 } } });
});
