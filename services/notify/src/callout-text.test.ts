/**
 * The callout's words: numbers said rounded down and only ours, the banned words and shapes refused on the
 * OUTPUT, the length, the topics never called out, and the plain template as the fallback.
 */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { checkText, composeText, numbersIn, plainText, roundDown, sensitiveTopic, type CalloutFacts } from './callout-text.ts';

const F: CalloutFacts = {
  symbol: 'BATCAT',
  author: '@Rainmaker1973',
  excerpt: 'Kitty hanging from a branch, 2 paws only',
  link: 'x.com/i/status/2132256755824366017',
  views: 311_402,
  postAgeMinutes: 42,
  coinAgeMinutes: 5.4,
  volume1hUsd: 142_300,
  fromCapUsd: null,
  fromMinutesAgo: null,
  capNowUsd: null,
};
const LINK = `\n${F.link}`;

test('numbers are said rounded down', () => {
  assert.equal(roundDown(311_402), '311K');
  assert.equal(roundDown(1_299_999), '1.2M');
  assert.equal(roundDown(847), '840');
  assert.equal(roundDown(9.9), '9');
  assert.deepEqual(numbersIn('@Rainmaker1973 has 311K and 1.2m, $42K x.com/i/status/123'), [311_000, 1_200_000, 42_000]);
});

test('a line with our numbers, rounded down, passes', () => {
  assert.equal(checkText(`@Rainmaker1973 posted a hanging kitty video, 311K on it already${LINK}`, F, 140), null);
  assert.equal(checkText(`hanging kitty video going around, 300K saw it in 42 min${LINK}`, F, 140), null);
  /* A number from the post's own words is fine. */
  assert.equal(checkText(`kitty hanging on with 2 paws only, @Rainmaker1973 has the clip${LINK}`, F, 140), null);
});

test('an invented or rounded-up number is refused', () => {
  assert.match(checkText(`hanging kitty video, 500K saw it already${LINK}`, F, 140) ?? '', /not ours/);
  assert.match(checkText(`hanging kitty video, 312K saw it already${LINK}`, F, 140) ?? '', /not ours/);
  assert.match(checkText(`hanging kitty video, $150K traded this hour lol${LINK}`, F, 140) ?? '', /not ours/);
});

test('banned words, multiples, emoji, a trailing number and length are refused on the output', () => {
  for (const bad of ['insidor bot alert: kitty video is going around', 'kitty video is the next gem on the timeline', 'kitty video could do 10x from here honestly', 'kitty video going around 🚀 big one', 'kitty video going around, views at 311K']) {
    assert.notEqual(checkText(bad + LINK, F, 140), null, bad);
  }
  assert.equal(checkText(`${'a very long line about a kitty '.repeat(5)}${LINK}`, F, 140), 'length');
  assert.equal(checkText(`kitty video going around today${'\nx.com/i/status/1'}`, F, 140), 'link');
});

test('a line that opens like a recent one is refused', () => {
  assert.match(checkText(`@Rainmaker1973 posted a kitty video${LINK}`, F, 140, ['@Rainmaker1973 posted a dog video']) ?? '', /opening/);
});

test('the plain template always passes its own check', () => {
  const t = plainText(F, 140);
  assert.ok(t !== null);
  assert.equal(checkText(t, F, 140), null, t);
  assert.ok(t.endsWith(LINK));
  const long = plainText({ ...F, excerpt: 'word '.repeat(80), views: null }, 140);
  assert.ok(long !== null && long.length <= 140);
  const conf = plainText({ ...F, fromCapUsd: 31_250, fromMinutesAgo: 37, capNowUsd: 64_000 }, 140);
  assert.ok(conf !== null && conf.includes('was $31K 37 min ago'), conf ?? '');
  assert.equal(checkText(conf, { ...F, fromCapUsd: 31_250, fromMinutesAgo: 37, capNowUsd: 64_000 }, 140), null);
});

test('death, violence and politics are never called out', () => {
  assert.ok(sensitiveTopic('The zoo monkey died this morning'));
  assert.ok(sensitiveTopic('Trump posts a new picture'));
  assert.ok(!sensitiveTopic('Kitty hanging from a branch'));
});

const answering = (content: string) =>
  (async () => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 })) as unknown as typeof globalThis.fetch;
const deps = (content: string) => ({ apiKey: 'k', model: 'm', fetch: answering(content), timeoutMs: 1_000 });

test('a good rewrite is used, with our link on its own line', async () => {
  const c = await composeText(F, [], 140, deps('hanging kitty clip from @Rainmaker1973, 311K saw it'));
  assert.deepEqual(c, { text: `hanging kitty clip from @Rainmaker1973, 311K saw it${LINK}`, source: 'rewrite', why: null });
});

test('a rewrite with an invented number falls back to the plain template', async () => {
  const c = await composeText(F, [], 140, deps('hanging kitty clip, 2M people saw it'));
  assert.ok(c !== null && c !== 'skip');
  assert.equal(c.source, 'plain');
  assert.match(c.why ?? '', /not ours/);
});

test('SKIP from the model, or a sensitive post, is not called out', async () => {
  assert.equal(await composeText(F, [], 140, deps('SKIP')), 'skip');
  assert.equal(await composeText({ ...F, excerpt: 'the monkey died' }, [], 140, deps('anything')), 'skip');
});

test('no model key: the plain template', async () => {
  const c = await composeText(F, [], 140, null);
  assert.ok(c !== null && c !== 'skip' && c.source === 'plain');
});

test("an original's views are said as the original's, rounded down, and pass the check", () => {
  const f = { symbol: 'TWO', author: '@imadvay', excerpt: 'made a token for my website twostrangers', link: 'x.com/i/status/2130635853492084908', views: 281_913_921, viewsOfOriginal: true, originalAuthor: '@imadvay', postAgeMinutes: 31, coinAgeMinutes: 30, volume1hUsd: null, fromCapUsd: null, fromMinutesAgo: null, capNowUsd: null };
  const t = plainText(f, 140);
  assert.ok(t !== null && t.includes('281.9M views on the original'), String(t));
  assert.equal(checkText(t!, f, 140), null);
  const other = plainText({ ...f, originalAuthor: '@someone' }, 140);
  assert.ok(other !== null && other.includes("281.9M views on @someone's original"), String(other));
  assert.equal(checkText(other!, { ...f, originalAuthor: '@someone' }, 140), null);
});
