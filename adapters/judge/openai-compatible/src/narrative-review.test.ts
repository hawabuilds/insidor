import assert from 'node:assert/strict';
import { test } from 'node:test';

import { chatBodyFromMessages, decodeNarrativeReview, decodeSameNarrative } from './questions.ts';

const reply = (text: string, stop = 'end_turn') => ({ stop_reason: stop, content: [{ type: 'text', text }] });

test('a review reply: only refs the call sent count, "none" is no character', () => {
  const a = decodeNarrativeReview(reply('{"character":"none","event":"zoo gives up","title":"Zoo Gives Up","kind":"meme","outliers":["p2","P9","P2"]}'), new Set(['P1', 'P2']));
  assert.deepEqual(a, { character: null, event: 'zoo gives up', title: 'Zoo Gives Up', kind: 'meme', outliers: ['P2'] });
});

test('a cut-off or shapeless review reply is no answer, never an empty list of outliers', () => {
  assert.equal(decodeNarrativeReview(reply('{"character":"x","kind":"meme","outliers":[]', 'length'), new Set(['P1'])), null);
  assert.equal(decodeNarrativeReview(reply('{"character":"x","kind":"funny","outliers":[]}'), new Set(['P1'])), null);
  assert.equal(decodeNarrativeReview(reply('{"character":"x","kind":"meme"}'), new Set(['P1'])), null);
});

test('the pair answer', () => {
  assert.equal(decodeSameNarrative(reply('{"a":"Pan Baobao diet","b":"Pan Baobao diet","answer":"yes"}')), 'yes');
  assert.equal(decodeSameNarrative(reply('{"answer":"maybe"}')), null);
});

test('low detail only where asked: every other question\'s body is unchanged', () => {
  const body = { max_tokens: 10, messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'url', url: 'https://p/1.jpg' } }] }] };
  const plain = chatBodyFromMessages(body, { model: 'm', vision: true, providers: [], schemaName: 's' }) as { messages: { content: { image_url: object }[] }[] };
  const low = chatBodyFromMessages(body, { model: 'm', vision: true, providers: [], schemaName: 's', detail: 'low' }) as { messages: { content: { image_url: object }[] }[] };
  assert.deepEqual(plain.messages[0]?.content[0]?.image_url, { url: 'https://p/1.jpg' });
  assert.deepEqual(low.messages[0]?.content[0]?.image_url, { url: 'https://p/1.jpg', detail: 'low' });
});

test('a title longer than the policy keeps is dropped, never cut', () => {
  const long = decodeNarrativeReview(reply('{"character":"Pan Baobao","event":"diet","title":"Chinese Zoo Officially Stops The Fat Leopard Diet","kind":"meme","outliers":[]}'), new Set(['P1']), 32);
  assert.equal(long?.title, null);
  const short = decodeNarrativeReview(reply('{"character":"Pan Baobao","event":"diet","title":"Pan Baobao Quits Dieting","kind":"meme","outliers":[]}'), new Set(['P1']), 32);
  assert.equal(short?.title, 'Pan Baobao Quits Dieting');
});
