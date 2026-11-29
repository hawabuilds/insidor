/** A post that joined on the same character takes its narrative's link and picture coins, as older coins, and nothing else. */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import type { CandidateRow } from '@insidor/store';

import { inheritCharacterCoins } from './character-coins.ts';

const HELLO = '2Lw9FQA1iAwg5Wo1NTh8GTs3zmVQc7XHGBbexqZgqtWJ';
const row = (itemId: string, address: string, ties: string[], launchedAtMs: number | null = 1_000): CandidateRow => ({ itemId, address, path: 'launch', evidence: { ties }, launchedAtMs, foundAtMs: 1_000 });

function setup(rows: CandidateRow[], members: Record<string, string[]>) {
  const written: CandidateRow[] = [];
  const watched: { addresses: readonly string[]; reason: string; until: number }[] = [];
  const deps = {
    coins: {
      candidatesOf: async (ids: readonly string[]) => rows.filter((r) => ids.includes(r.itemId)),
      upsertCandidates: async (given: readonly CandidateRow[]) => (written.push(...given), given.length),
      watch: async (addresses: readonly string[], reason: string, _now: number, until: number) => (watched.push({ addresses, reason, until }), true),
    },
    members: async (ids: readonly string[]) => new Map(ids.map((id) => [id, members[id] ?? []] as const)),
    postPictures: async (ids: readonly string[]) => new Map(ids.map((id) => [id, `post:${id}`] as const)),
    coinPictures: async (addresses: readonly string[]) => new Map(addresses.filter((a) => a !== 'nologo').map((a) => [a, `coin:${a}`] as const)),
    ask: async (_post: string, coin: string) => (coin === 'coin:otherchar' ? ('no' as const) : ('yes' as const)),
    watchMs: 3_600_000,
  };
  return { deps, written, watched };
}

test('★ the $hello case: SWIMMER joins the Meme Man narrative and takes $hello, tied there by link and picture, as an older coin', async () => {
  const s = setup([row('zzz', HELLO, ['link', 'picture']), row('anchor', 'MEMEcopy', ['name_text'])], { 'n-mememan': ['anchor', 'zzz', 'swimmer'] });
  const n = await inheritCharacterCoins(s.deps, [{ itemId: 'swimmer', narrativeId: 'n-mememan' }], 5_000);
  assert.equal(n, 1);
  assert.deepEqual(s.written, [{ itemId: 'swimmer', address: HELLO, path: 'existing', evidence: { ties: ['character', 'existing'], narrative: 'n-mememan', from: 'zzz', fromTies: ['link', 'picture'] }, launchedAtMs: 1_000, foundAtMs: 5_000 }]);
  assert.deepEqual(s.watched, [{ addresses: [HELLO], reason: 'character', until: 5_000 + 3_600_000 }]);
});

test('★ a name tie is never taken: a big narrative\'s same-name copies stay its own posts\'', async () => {
  const s = setup([row('a', 'copy1', ['name_judge', 'existing']), row('b', 'copy2', ['name_text'])], { n: ['a', 'b', 'x'] });
  assert.equal(await inheritCharacterCoins(s.deps, [{ itemId: 'x', narrativeId: 'n' }], 5_000), 0);
  assert.equal(s.written.length, 0);
  assert.equal(s.watched.length, 0);
});

test('one row a coin a post, however many posts tie it; the joined post\'s own rows are not copied to itself', async () => {
  const s = setup([row('a', HELLO, ['link']), row('b', HELLO, ['picture']), row('x', 'own', ['link'])], { n: ['a', 'b', 'x'] });
  await inheritCharacterCoins(s.deps, [{ itemId: 'x', narrativeId: 'n' }], 5_000);
  assert.deepEqual(s.written.map((w) => w.address), [HELLO]);
});

test('★ a coin whose own picture the model says is another character is not handed over; one with no readable picture only on a picture tie', async () => {
  const s = setup([row('a', HELLO, ['link']), row('a', 'otherchar', ['picture']), row('a', 'nologo', ['link']), row('b', 'nologo2', ['link', 'picture'])], { n: ['a', 'b', 'x'] });
  s.deps.coinPictures = async (addresses: readonly string[]) => new Map(addresses.filter((a) => !a.startsWith('nologo')).map((a) => [a, `coin:${a}`] as const));
  await inheritCharacterCoins(s.deps, [{ itemId: 'x', narrativeId: 'n' }], 5_000);
  assert.deepEqual(s.written.map((w) => w.address), [HELLO, 'nologo2']);
});
