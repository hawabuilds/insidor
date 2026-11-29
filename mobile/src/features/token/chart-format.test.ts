/**
 * The token chart's labels (chart-format.ts). The cap axis: three significant digits, so a coin moving
 * in a narrow band does not label every line alike, and an ordinary chart reads as it did.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { axisCap } from './chart-format.ts';

test('★ the cap axis tells a narrow band\'s lines apart (TRENCHER, 24 Nov) and reads as before on an ordinary chart', () => {
  assert.deepEqual([2440, 2460, 2480, 2500].map(axisCap), ['2.44K', '2.46K', '2.48K', '2.5K']);
  assert.equal(axisCap(38_700), '38.7K');
  assert.equal(axisCap(152_300), '152K');
  assert.equal(axisCap(1_500_000), '1.5M');
  assert.equal(axisCap(999_600), '1M');
  assert.equal(axisCap(0), '0');
  assert.equal(axisCap(512), '512');
});
