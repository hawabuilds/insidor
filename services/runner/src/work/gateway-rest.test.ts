import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { gatewayRest, isRateLimit, PICTURE_GATEWAY, pictureGateway, throughGateways } from './gateway-rest.ts';

test('★ a gateway that answered 429 rests, then is asked again; the others are untouched', () => {
  let t = 1_000;
  const r = gatewayRest(60_000, () => t);
  assert.ok(r.usable('a') && r.usable('b'));
  r.rest('a');
  assert.equal(r.usable('a'), false, 'resting');
  assert.ok(r.usable('b'), 'another gateway is not rested by it');
  t += 59_999;
  assert.equal(r.usable('a'), false);
  t += 1;
  assert.ok(r.usable('a'), 'asked again once the rest is over');
});

test('only the limit rests a gateway: a 404 or a timeout is one coin\'s, not the gateway\'s', () => {
  assert.ok(isRateLimit({ status: 429 }));
  assert.equal(isRateLimit({ status: 404 }), false);
  assert.equal(isRateLimit(new Error('timeout')), false);
  assert.equal(isRateLimit(null), false);
});

const status = (n: number) => Object.assign(new Error(`responded ${n}`), { status: n });

test('★ $DUO, 26 Nov: the launchpad gateway\'s 403 while the public one rests is a 429, never the coin\'s failure', async () => {
  const r = gatewayRest(60_000, () => 0);
  r.rest('public');
  await assert.rejects(
    throughGateways(['pump', 'public'], r, async (g) => {
      if (g === 'pump') throw status(403);
      throw new Error('a resting gateway is never asked');
    }),
    (e: unknown) => isRateLimit(e) && /public is resting after a 429; the others: responded 403/.test((e as Error).message),
  );
});

test('a 429 answered during the read rests that gateway and makes the read a 429 too', async () => {
  const r = gatewayRest(60_000, () => 0);
  await assert.rejects(
    throughGateways(['pump', 'public'], r, async (g) => {
      throw status(g === 'pump' ? 403 : 429);
    }),
    (e: unknown) => isRateLimit(e),
  );
  assert.equal(r.usable('public'), false, 'rested');
  assert.ok(r.usable('pump'), "the launchpad's 403 is 'not held here', never a rest");
});

test('every gateway asked and none limited: the last one\'s own failure, counted as a try', async () => {
  const r = gatewayRest(60_000, () => 0);
  await assert.rejects(
    throughGateways(['pump', 'public'], r, async (g) => {
      throw status(g === 'pump' ? 403 : 404);
    }),
    (e: unknown) => !isRateLimit(e) && (e as { status?: number }).status === 404,
  );
});

test('the first gateway that answers wins, and a resting one is skipped without being asked', async () => {
  const r = gatewayRest(60_000, () => 0);
  r.rest('pump');
  const asked: string[] = [];
  const got = await throughGateways(['pump', 'public'], r, async (g) => {
    asked.push(g);
    return g;
  });
  assert.equal(got, 'public');
  assert.deepEqual(asked, ['public']);
});

test('a picture link stays where the picture readers look: the launchpad gateway\'s own, else Pinata\'s public one', () => {
  const g = ['https://pump.mypinata.cloud', 'https://ipfs.filebase.io', 'https://4everland.io', 'https://gateway.pinata.cloud'];
  assert.equal(pictureGateway(g, 'https://pump.mypinata.cloud'), 'https://pump.mypinata.cloud');
  assert.equal(pictureGateway(g, 'https://ipfs.filebase.io'), PICTURE_GATEWAY);
  assert.equal(pictureGateway(g, 'https://4everland.io'), PICTURE_GATEWAY);
  assert.equal(pictureGateway(g, 'https://gateway.pinata.cloud'), PICTURE_GATEWAY);
  assert.equal(pictureGateway(['https://my.gateway'], 'https://my.gateway'), 'https://my.gateway', 'METADATA_GATEWAY alone is its own');
});
