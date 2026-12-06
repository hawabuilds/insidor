/**
 * The logo hold's copy in the archive (logo-hold-archive.ts): restored only where the container has no
 * file, sent only after a frame and at most once in its interval, and never able to fail a frame.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

import { holdKey, keepLogoHold, restoreLogoHold, type HoldArchive } from './logo-hold-archive.ts';

const HOLD = JSON.stringify({ version: 'dct64-1', hours: [[493_000, '3/abc', 1, [['M', 1, 2, 3]], 1]] });

function archive(stored: Map<string, Uint8Array>, calls: string[], fail = false): HoldArchive {
  return {
    get: async (p) => { calls.push(`get:${p}`); if (fail) throw new Error('R2 down'); return stored.get(p) ?? null; },
    put: async (p, b) => { calls.push(`put:${p}`); if (fail) throw new Error('R2 down'); stored.set(p, b); },
  };
}

const fresh = (): string => join(mkdtempSync(join(tmpdir(), 'logo-hold-')), 'insidor-logo-hours-0123456789abcdef.json');

test('★ a container with no hold file takes the archive\'s copy; one with a file keeps its own and asks nothing', async () => {
  const file = fresh();
  const stored = new Map([[holdKey(file), new Uint8Array(gzipSync(HOLD))]]);
  const calls: string[] = [];
  assert.equal(await restoreLogoHold(file, archive(stored, calls), () => {}), 'restored');
  assert.equal(readFileSync(file, 'utf8'), HOLD);
  assert.equal(await restoreLogoHold(file, archive(stored, calls), () => {}), 'kept');
  assert.deepEqual(calls, ['get:state/insidor-logo-hours-0123456789abcdef.json.gz']);
});

test('★ no copy, a damaged copy or an unreachable archive: no file is written and the frame goes on', async () => {
  for (const [stored, fail] of [[new Map<string, Uint8Array>(), false], [null, false], [new Map<string, Uint8Array>(), true]] as const) {
    const file = fresh();
    const s = stored ?? new Map([[holdKey(file), new Uint8Array(gzipSync('{"version":'))]]);
    const said: string[] = [];
    assert.equal(await restoreLogoHold(file, archive(s, [], fail), (m) => said.push(m)), 'none');
    assert.equal(existsSync(file), false);
  }
  assert.equal(await restoreLogoHold(fresh(), null, () => {}), 'none');
});

test('★ a frame sends the hold at most once an interval, and a failed send is said, not thrown', async () => {
  const file = fresh();
  writeFileSync(file, HOLD);
  const stored = new Map<string, Uint8Array>();
  const calls: string[] = [];
  const every = 2 * 60 * 60_000;
  assert.equal(await keepLogoHold(file, archive(stored, calls), 1_000_000, () => {}, every), true);
  assert.equal(await keepLogoHold(file, archive(stored, calls), 1_000_000 + every - 1, () => {}, every), false);
  assert.equal(await keepLogoHold(file, archive(stored, calls), 1_000_000 + every, () => {}, every), true);
  assert.deepEqual(calls, ['put:state/insidor-logo-hours-0123456789abcdef.json.gz', 'put:state/insidor-logo-hours-0123456789abcdef.json.gz']);

  const other = fresh();
  writeFileSync(other, HOLD);
  const said: string[] = [];
  assert.equal(await keepLogoHold(other, archive(new Map(), [], true), 0, (m) => said.push(m)), false);
  assert.match(said[0] ?? '', /not kept/);
  /* The failed send left no marker: the next frame tries again. */
  assert.equal(await keepLogoHold(other, archive(new Map(), []), 1, () => {}), true);
});

test('the copy sent is the one a later container restores', async () => {
  const file = fresh();
  writeFileSync(file, HOLD);
  const stored = new Map<string, Uint8Array>();
  await keepLogoHold(file, archive(stored, []), 0, () => {});
  const next = join(mkdtempSync(join(tmpdir(), 'logo-hold-')), 'insidor-logo-hours-0123456789abcdef.json');
  assert.equal(await restoreLogoHold(next, archive(stored, []), () => {}), 'restored');
  assert.equal(readFileSync(next, 'utf8'), HOLD);
});

test('★ a restored container sends its own copy after its first full frame, not two hours later', async () => {
  const file = fresh();
  const stored = new Map([[holdKey(file), new Uint8Array(gzipSync(HOLD))]]);
  const calls: string[] = [];
  assert.equal(await restoreLogoHold(file, archive(stored, calls), () => {}), 'restored');
  assert.equal(await keepLogoHold(file, archive(stored, calls), Date.now(), () => {}), true);
  assert.deepEqual(calls.map((c) => c.split(':')[0]), ['get', 'put']);
});
