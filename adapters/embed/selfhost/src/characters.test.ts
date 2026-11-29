/** The /characters reply (characters.ts): names in order, a 503 is "no model", a wrong shape is refused. */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { VendorShapeError, VendorUnavailable } from '@insidor/vendor-kit';

import { charactersClient, readCharacters } from './characters.ts';

const reply = { model: 'abc123def456', names: [{ name: 'CJ', p: 0.9, second: 'none', secondP: 0.08 }, null] };
const client = (status: number, body: unknown) =>
  charactersClient({ baseUrl: 'http://embed', secret: 's', fetch: (async () => new Response(JSON.stringify(body), { status })) as typeof globalThis.fetch });

test('★ a reply is read in order, a dead picture stays null', async () => {
  assert.deepEqual(await client(200, reply).name(['a', 'b']), reply);
});

test('★ 503 means no character model loaded: null, never an error', async () => {
  assert.equal(await client(503, { error: 'character model not loaded' }).name(['a']), null);
});

test('a reply without its model, or with the wrong count, is refused; a 500 is an outage', async () => {
  assert.throws(() => readCharacters({ names: [null] }, 1), VendorShapeError);
  assert.throws(() => readCharacters(reply, 3), VendorShapeError);
  await assert.rejects(client(500, {}).name(['a']), VendorUnavailable);
});
