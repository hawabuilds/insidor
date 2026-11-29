/**
 * The crash screen's Reload forgets the service worker's kept page by name (reload-newest.ts); if
 * public/sw.js renamed its shell cache or key, the kept page would survive and Reload would bring
 * back the old build. This reads both files and holds them to each other.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const sw = readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8');
const mine = readFileSync(new URL('./reload-newest.ts', import.meta.url), 'utf8');

test("Reload forgets the worker's kept page under the worker's own cache name and key", () => {
  const cache = /const CACHE = '([^']+)'/.exec(sw)?.[1];
  const key = /const SHELL_KEY = '([^']+)'/.exec(sw)?.[1];
  const prefix = /const SHELL_PREFIX = '([^']+)'/.exec(mine)?.[1];
  const myKey = /const SHELL_KEY = '([^']+)'/.exec(mine)?.[1];
  assert.ok(cache !== undefined && prefix !== undefined && cache.startsWith(prefix), `sw.js CACHE ${cache} must start with ${prefix}`);
  assert.equal(myKey, key);
});
