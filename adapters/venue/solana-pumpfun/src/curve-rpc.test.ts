/**
 * `topHolders` reads the chain's largest accounts as whole tokens, and a failed call throws rather
 * than answering "no holders"; `curveStanding` reads where a coin's curve price stands against where
 * it opened, null where the chain has no curve to ask. Fake fetch; no network.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { PROGRAM_ID } from './curve-account.ts';
import { curveStanding, topHolders } from './curve-rpc.ts';

const answer = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof globalThis.fetch;

test('whole tokens, largest first, as the chain lists them', async () => {
  const fetch = answer({ jsonrpc: '2.0', id: 1, result: { value: [
    { address: 'a', amount: '16019181123456', decimals: 6, uiAmountString: '16019181.123456' },
    { address: 'b', amount: '301080000000', decimals: 6, uiAmountString: '301080' },
    { address: 'c', amount: '0', decimals: 6, uiAmountString: '0' },
  ] } });
  assert.deepEqual(await topHolders({ rpcUrl: 'https://rpc.invalid', fetch, timeoutMs: 1_000 }, 'Mint'), ['16019181', '301080', '0']);
});

test('a refused call throws: unknown is never "no holders"', async () => {
  await assert.rejects(topHolders({ rpcUrl: 'https://rpc.invalid', fetch: answer({}, 429), timeoutMs: 1_000 }, 'Mint'));
});

/** A curve account's bytes: the marker, five little-endian u64s, then `complete`. */
function curveBytes(vToken: bigint, vSol: bigint, rToken: bigint, rSol: bigint, complete = false): string {
  const b = new Uint8Array(166);
  b.set([0x17, 0xb7, 0xf8, 0x37, 0x60, 0xd8, 0xac, 0x60], 0);
  const v = new DataView(b.buffer);
  [vToken, vSol, rToken, rSol, 1_000_000_000_000_000n].forEach((n, i) => v.setBigUint64(8 + i * 8, n, true));
  b[48] = complete ? 1 : 0;
  return Buffer.from(b).toString('base64');
}
const MINT = '4rtPEou58nxnoW2wFiNVXpT1mtGHBuDfpeejJppSpump';
const curveReply = (value: unknown) => answer({ jsonrpc: '2.0', id: 1, result: { value: [value] } });

test('★ $mog (22 Nov): its curve opened at 27 times the usual price and real money had not moved it; one call, by the curve\'s own address', async () => {
  const asked: unknown[] = [];
  const fetch = (async (_url: string, init: { body: string }) => {
    asked.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { value: [{ owner: PROGRAM_ID, data: [curveBytes(1_064_158_589_809_751n, 809_425_398_348n, 784_258_589_809_751n, 11_509_339n), 'base64'] }] } }), { status: 200 });
  }) as unknown as typeof globalThis.fetch;
  const s = await curveStanding({ rpcUrl: 'https://rpc.invalid', fetch, timeoutMs: 1_000 }, MINT);
  assert.equal(Math.round((s?.openedAt ?? 0) * 10) / 10, 26.8);
  assert.equal(Math.round((s?.risen ?? 0) * 100_000) / 100_000, 1.00003);
  assert.equal(asked.length, 1);
  assert.equal((asked[0] as { method: string }).method, 'getMultipleAccounts');
});

test('no curve, a complete curve or another program\'s account is no claim (null); a refused call throws', async () => {
  const cfg = (fetch: typeof globalThis.fetch) => ({ rpcUrl: 'https://rpc.invalid', fetch, timeoutMs: 1_000 });
  assert.equal(await curveStanding(cfg(curveReply(null)), MINT), null);
  assert.equal(await curveStanding(cfg(curveReply({ owner: PROGRAM_ID, data: [curveBytes(0n, 0n, 0n, 0n, true), 'base64'] })), MINT), null);
  assert.equal(await curveStanding(cfg(curveReply({ owner: 'SomeOtherProgram1111111111111111111111111111', data: [curveBytes(1_064_158_589_809_751n, 809_425_398_348n, 784_258_589_809_751n, 11_509_339n), 'base64'] })), MINT), null);
  await assert.rejects(curveStanding(cfg(answer({}, 429)), MINT));
});
