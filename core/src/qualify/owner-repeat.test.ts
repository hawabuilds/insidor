/** The names and accounts the owner keeps turning down: which are held, and which posts they hold. */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';

import { heldKind, OWNER_REPEAT } from './kinds.ts';
import { accountHeld, repeatCandidates, repeatMatch, repeatName, withoutSpared, type RepeatLabel } from './owner-repeat.ts';
import { viralEligible } from './viral.ts';

const P = DEFAULT_POLICY;
const not = (authorKey: string | null, name: string | null): RepeatLabel => ({ authorKey, name, label: 'not' });
const meme = (authorKey: string | null, name: string | null): RepeatLabel => ({ authorKey, name, label: 'meme' });

test('a name is spelled one way: lower-case a–z and 0–9, as the viral queue spells it in SQL', () => {
  assert.equal(repeatName('FLAVIO'), 'flavio');
  assert.equal(repeatName('Pope Leo'), 'popeleo');
  assert.equal(repeatName('Atatürk'), 'atatrk', 'a letter outside a–z is dropped, as regexp_replace drops it');
  assert.equal(repeatName(null), '');
});

test('★ three "Not a meme" taps hold a name; two do not', () => {
  const three = repeatCandidates([not('x:1', 'FLAVIO'), not('x:2', 'Flavio'), not('x:3', 'flavio')], P);
  assert.equal(three.names.get('flavio'), 3);
  const two = repeatCandidates([not('x:1', 'FLAVIO'), not('x:2', 'FLAVIO')], P);
  assert.equal(two.names.has('flavio'), false);
});

test('★ one kept post spares the name or the account for good', () => {
  const labels = [not('x:a', 'CHIIKAWA'), not('x:a', 'CHIIKAWA'), not('x:a', 'CHIIKAWA'), meme('x:b', 'Chiikawa'), meme('x:a', 'OTHER THING')];
  const r = repeatCandidates(labels, P);
  assert.equal(r.names.has('chiikawa'), false, 'an "Is a meme", a gold or a coined post of the name');
  assert.equal(r.accounts.has('x:a'), false, 'the account had a meme too');
});

test('★ a generic word or a short name is never held, however often it is turned down', () => {
  const labels = ['DOG', 'DOG', 'DOG', 'Josh', 'Josh', 'Josh', 'AI', 'AI', 'AI'].map((n, i) => not(`x:${i}`, n));
  const r = repeatCandidates(labels, P);
  assert.deepEqual([...r.names.keys()], [], 'dog and Josh are generic; AI is under three letters');
});

test('an account is held on its own count, whatever its posts were named', () => {
  const r = repeatCandidates([not('x:ohio', 'A'), not('x:ohio', 'B'), not('x:ohio', null)], P);
  assert.equal(r.accounts.get('x:ohio'), 3);
});

test('★ the coin checks spare what a coin speaks for', () => {
  const r = repeatCandidates(['SPONGEBOB', 'SPONGEBOB', 'SPONGEBOB', 'GEHLEE', 'GEHLEE', 'GEHLEE'].map((n) => not('x:z', n)), P);
  const left = withoutSpared(r, { accounts: new Set(['x:z']), names: new Set(['spongebob']) });
  assert.deepEqual([...left.names.keys()], ['gehlee']);
  assert.equal(left.accounts.size, 0);
});

test('a post is matched by its account, then by its name', () => {
  const hold = { accounts: new Set(['x:ohio']), names: new Set(['gehlee']) };
  assert.equal(repeatMatch({ authorKey: 'x:ohio', name: null }, hold), 'account');
  assert.equal(repeatMatch({ authorKey: 'x:else', name: 'GEHLEE' }, hold), 'name');
  assert.equal(repeatMatch({ authorKey: 'x:else', name: 'Fiona' }, hold), null);
  assert.equal(repeatMatch({ authorKey: 'x:else', name: '' }, hold), null);
});

test('★ the live policy holds OWNER_REPEAT and the viral exception may lift it', () => {
  assert.equal(heldKind(OWNER_REPEAT, P.judge.heldKinds), OWNER_REPEAT);
  assert.equal(viralEligible(true, OWNER_REPEAT, P), true, 'a held post that goes huge and fast is still asked');
});

test('★ v253: an account turned down by the dozen is held despite one kept post (the owner: "too much mario nawfal")', () => {
  const nawfal = [...Array.from({ length: 48 }, () => not('x:nawfal', null)), meme('x:nawfal', null)];
  assert.equal(repeatCandidates(nawfal, P).accounts.get('x:nawfal'), 48, '48 taps against one keep: held');
  const v250 = { ...P, judge: { ...P.judge, ownerRepeat: { ...P.judge.ownerRepeat, accountRejectsPerSave: null } } };
  assert.equal(repeatCandidates(nawfal, v250).accounts.has('x:nawfal'), false, 'null: one keep spares it for good, as v250');
  const nine = [...Array.from({ length: 9 }, () => not('x:few', null)), meme('x:few', null)];
  assert.equal(repeatCandidates(nine, P).accounts.has('x:few'), false, 'nine taps against one keep: spared');
});

test('★ v253: an account\'s runner posts spare it like kept posts; any linked coin no longer does', () => {
  const t = { rejects: 48, kept: 1 };
  assert.equal(accountHeld(t, 1, P), true, '48 taps against two saves (one keep, one runner post)');
  assert.equal(accountHeld(t, 3, P), true, 'four saves: still one per twelve taps');
  assert.equal(accountHeld(t, 5, P), false, 'five runner posts and a keep: one save per eight taps, spared');
  assert.equal(accountHeld({ rejects: 3, kept: 0 }, 1, P), false, 'three taps and a runner post (@KobeissiLetter): spared');
  assert.equal(accountHeld({ rejects: 14, kept: 0 }, 0, P), true, 'coined by bots, none ran (@Rainmaker1973): held');
  assert.equal(accountHeld({ rejects: 2, kept: 0 }, 0, P), false, 'under `minRejects`: never');
});
