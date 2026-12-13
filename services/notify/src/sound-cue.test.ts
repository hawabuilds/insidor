import assert from 'node:assert/strict';
import { test } from 'node:test';

import { soundCue } from './sound-cue.ts';

test('each coin alert gets the sound the owner picked for it', () => {
  assert.equal(soundCue('coin_launched', { symbol: 'MISO', what: 'early-pick', author: '@0interestrates' }), 'new');
  assert.equal(soundCue('coin_picked', { symbol: 'MISO', author: '@OpenAI' }), 'new');
  assert.equal(soundCue('coin_launched', { pvpHeadsUp: true, author: '@ichikawa_zoo' }), 'headsup');
  assert.equal(soundCue('coin_launched', { pvp: 2 }), 'headsup');
  assert.equal(soundCue('coin_launched', { pvpSwitch: true, author: '@XFreeze' }), 'switch');
  assert.equal(soundCue('coin_launched', { comeback: true, author: '@replicant1998' }), 'comeback');
  assert.equal(soundCue('coin_launched', { makerPost: 'x:1', author: '@use_heartbeat' }), 'maker');
});

test('a key person sounds only for Elon and Trump', () => {
  assert.equal(soundCue('coin_launched', { keyPerson: true, author: '@elonmusk' }), 'elon');
  assert.equal(soundCue('coin_launched', { keyPerson: true, author: '@realDonaldTrump' }), 'trump');
  assert.equal(soundCue('coin_launched', { keyPerson: true, author: '@rajgokal' }), null);
  assert.equal(soundCue('coin_launched', { what: 'key-wake', posts: [{ by: '@rajgokal' }] }), null);
  assert.equal(soundCue('coin_launched', { what: 'key-wake', posts: [{ by: '@someone' }, { by: '@elonmusk' }] }), 'elon');
  assert.equal(soundCue('coin_launched', { author: 'elonmusk' }), 'elon');
});

test('the more specific fact wins over who posted', () => {
  assert.equal(soundCue('coin_launched', { pvpSwitch: true, author: '@elonmusk' }), 'switch');
  assert.equal(soundCue('coin_launched', { makerPost: 'x:1', author: '@elonmusk' }), 'maker');
});

test('everything that is not a coin alert is silent', () => {
  for (const kind of ['rising_post', 'blowing_up', 'fyp_coin', 'fyp_proven', 'story_post', 'follow', 'outage']) assert.equal(soundCue(kind, { author: '@elonmusk' }), null);
  assert.equal(soundCue('coin_launched', { correction: true, wrongAddress: 'x' }), null);
});
