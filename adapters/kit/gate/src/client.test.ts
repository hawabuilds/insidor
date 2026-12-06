import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { isNotCharged, isOutOfCredit } from '@insidor/vendor-kit';

import { gateClient, lastGateBalance } from './client.ts';

const answer = (status: number, body: unknown): typeof globalThis.fetch =>
  (async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })) as typeof globalThis.fetch;

test('no key is no client: the source is dormant, never half-built', () => {
  assert.equal(gateClient({ apiKey: '  ', fetch: answer(200, {}), now: () => 0 }), null);
});

test('a success hands back the data and the cost, and remembers the balance', async () => {
  const seen: string[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    seen.push(url, String((init.headers as Record<string, string>)['authorization']));
    return new Response(JSON.stringify({ ok: true, meta: { cost_usd: 0.001, balance_usd: 9.5 }, data: { items: [{ id: '1' }] } }), { status: 200 });
  }) as unknown as typeof globalThis.fetch;
  const c = gateClient({ apiKey: 'k', fetch, now: () => 42 })!;
  const got = await c.get('tiktok.search', '/v1/tiktok/search/videos', { keywords: 'cat meme', count: 30 });
  assert.deepEqual(got, { data: { items: [{ id: '1' }] }, costUsd: 0.001 });
  assert.equal(seen[0], 'https://api.agentapigate.ai/v1/tiktok/search/videos?keywords=cat+meme&count=30');
  assert.equal(seen[1], 'Bearer k');
  assert.deepEqual(lastGateBalance(), { usd: 9.5, at: 42 });
});

test('an empty account is a billing refusal, not an outage', async () => {
  const c = gateClient({ apiKey: 'k', fetch: answer(402, { ok: false }), now: () => 0 })!;
  await assert.rejects(c.get('tiktok.video', '/v1/tiktok/video/detail', { url: '1' }), (e) => isOutOfCredit(e));
});

test('a failed call is never booked as spent: only a 200 is billed', async () => {
  const c = gateClient({ apiKey: 'k', fetch: answer(503, {}), now: () => 0 })!;
  await assert.rejects(c.get('tiktok.video', '/v1/tiktok/video/detail', { url: '1' }), (e) => isNotCharged(e));
  const notOk = gateClient({ apiKey: 'k', fetch: answer(200, { ok: false }), now: () => 0 })!;
  await assert.rejects(notOk.get('tiktok.video', '/v1/tiktok/video/detail', { url: '1' }), (e) => isNotCharged(e));
});

test('a thing that does not exist is null, not an error', async () => {
  const c = gateClient({ apiKey: 'k', fetch: answer(404, { ok: false }), now: () => 0 })!;
  assert.equal(await c.get('tiktok.video', '/v1/tiktok/video/detail', { url: '1' }), null);
});
