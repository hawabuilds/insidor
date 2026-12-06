/**
 * For You's variety rule (variety.ts): one topic takes at most a few cards in any run of twenty,
 * the strongest of it keeps the places, the order is never changed, and a topic is joined by a
 * story, a normalised name or alike meaning — not by a story alone, which launch-day posts lacked.
 */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { mentionLinks, shortVideoGroup, topicName, topicsOf, withVariety, type TopicFacts, type VarietyCard } from './variety.ts';

test('names normalise: GTA6, GTA VI, gta-6 and GTAVI are one topic; other names stay apart', () => {
  for (const n of ['GTA6', 'GTA VI', 'gta-6', 'GTAVI', 'Gta 6']) assert.equal(topicName(n), 'GTA6', n);
  assert.equal(topicName('ROADSTER'), 'ROADSTER');
  assert.equal(topicName('Justice'), 'JUSTICE');
  assert.equal(topicName('  '), null);
  assert.equal(topicName(null), null);
  assert.notEqual(topicName('GTA5'), topicName('GTA6'));
});

const card = (id: string, at: number, views: number | null): VarietyCard => ({ id, at, views });
const check = (list: readonly VarietyCard[], topic: ReadonlyMap<string, string>, per: number, win: number) => {
  for (let i = 0; i < list.length; i += 1) {
    const counts = new Map<string, number>();
    for (const c of list.slice(i, i + win)) counts.set(topic.get(c.id) ?? c.id, (counts.get(topic.get(c.id) ?? c.id) ?? 0) + 1);
    for (const n of counts.values()) assert.ok(n <= per, `window at ${i} holds ${n}`);
  }
};

test('★ at most three of one topic in any twenty consecutive cards; the order is unchanged', () => {
  /* 30 cards newest first: 22 about one game, 8 about other things. */
  const cards = Array.from({ length: 30 }, (_, i) => card(i % 4 === 0 ? `other${i}` : `game${i}`, 1000 - i, 100 + i));
  const topic = new Map(cards.map((c) => [c.id, c.id.startsWith('game') ? 'game' : c.id] as const));
  const out = withVariety(cards, [{ groupOf: topic, perWindow: 3, window: 20 }]);
  check(out, topic, 3, 20);
  /* Every other post keeps its place, and the list is still newest first. */
  for (const c of cards.filter((c) => !c.id.startsWith('game'))) assert.ok(out.includes(c), c.id);
  assert.deepEqual(out, [...out].sort((a, b) => b.at - a.at));
});

test('★ the strongest posts of a crowded topic keep the places, not merely the newest', () => {
  const cards = [card('g1', 10, 5), card('g2', 9, 50_000), card('g3', 8, 10), card('g4', 7, 900_000), card('g5', 6, 3), card('g6', 5, 70_000)];
  const topic = new Map(cards.map((c) => [c.id, 'game'] as const));
  assert.deepEqual(withVariety(cards, [{ groupOf: topic, perWindow: 3, window: 20 }]).map((c) => c.id), ['g2', 'g4', 'g6']);
});

test('a post whose views we have not read is last in line for a crowded topic', () => {
  const cards = [card('a', 3, null), card('b', 2, 1), card('c', 1, 2)];
  const topic = new Map(cards.map((c) => [c.id, 't'] as const));
  assert.deepEqual(withVariety(cards, [{ groupOf: topic, perWindow: 2, window: 20 }]).map((c) => c.id), ['b', 'c']);
});

test('a small topic and lone posts are never touched', () => {
  const cards = [card('a', 3, 1), card('b', 2, 1), card('c', 1, 1)];
  assert.deepEqual(withVariety(cards, [{ groupOf: new Map(), perWindow: 3, window: 20 }]), cards);
});

test('★ one account takes at most two places on the list: its most-viewed keep them, the next post fills in', () => {
  /* 62 cards newest first: a news account posts six times among them, everyone else once. */
  const mario = new Set(['m0', 'm8', 'm16', 'm24', 'm32', 'm40']);
  const cards = Array.from({ length: 62 }, (_, i) => card(mario.has(`m${i}`) ? `m${i}` : `o${i}`, 1000 - i, mario.has(`m${i}`) ? 1_000 * (i + 1) : 50));
  const account = new Map(cards.map((c) => [c.id, c.id.startsWith('m') ? 'x:mario' : `x:${c.id}`] as const));
  const out = withVariety(cards, [{ groupOf: account, perWindow: 2, window: 60 }]);
  /* His two most-viewed stay, in place; the other four go and nobody else does. */
  assert.deepEqual(out.filter((c) => c.id.startsWith('m')).map((c) => c.id), ['m32', 'm40']);
  assert.equal(out.length, 58);
  /* Cut to the list's sixty, the posts below the old cut move up into the freed places. */
  assert.ok(out.slice(0, 60).some((c) => c.id === 'o60') && out.slice(0, 60).some((c) => c.id === 'o61'));
  assert.deepEqual(out, [...out].sort((a, b) => b.at - a.at));
});

test('★ the account limit is a rolling window: a post far below the account\'s others does not block a new one', () => {
  const cards = Array.from({ length: 80 }, (_, i) => card(i === 0 || i === 70 || i === 75 ? `m${i}` : `o${i}`, 1000 - i, i === 0 ? 10 : i >= 70 ? 1_000_000 : 50));
  const account = new Map(cards.map((c) => [c.id, c.id.startsWith('m') ? 'x:mario' : `x:${c.id}`] as const));
  const out = withVariety(cards, [{ groupOf: account, perWindow: 2, window: 60 }]);
  /* m0 is the weakest, but m70 and m75 are over sixty cards below it: all three keep a place. */
  assert.deepEqual(out.filter((c) => c.id.startsWith('m')).map((c) => c.id), ['m0', 'm70', 'm75']);
});

test('★ topic and account are checked together: a card stays only when it fits both', () => {
  const cards = [card('a1', 9, 900), card('a2', 8, 800), card('a3', 7, 700), card('b1', 6, 600), card('b2', 5, 500)];
  const topic = new Map(cards.map((c) => [c.id, c.id === 'b2' ? 'gta' : c.id === 'a3' ? 'gta' : c.id] as const));
  const account = new Map(cards.map((c) => [c.id, c.id.startsWith('a') ? 'x:a' : `x:${c.id}`] as const));
  const out = withVariety(cards, [
    { groupOf: topic, perWindow: 1, window: 20 },
    { groupOf: account, perWindow: 2, window: 60 },
  ]);
  /* a3 is over its account's two; with it gone, b2 is the topic's only card and stays. */
  assert.deepEqual(out.map((c) => c.id), ['a1', 'a2', 'b1', 'b2']);
});

test('no rules: every card, as given', () => {
  const cards = [card('a', 3, 1), card('b', 2, 1)];
  assert.deepEqual(withVariety(cards, []), cards);
});

test('★ topics join by story, by normalised name, or by alike meaning, transitively', () => {
  const facts = new Map<string, TopicFacts>([
    ['trailer', { storyId: null, name: 'GTA6' }],
    ['roman', { storyId: null, name: 'GTAVI' }],
    ['music', { storyId: null, name: 'JUSTICE' }],
    ['music2', { storyId: null, name: 'Justice' }],
    ['inStory', { storyId: 's1', name: 'CAT' }],
    ['inStory2', { storyId: 's1', name: 'KITTEN' }],
    ['car', { storyId: null, name: 'ROADSTER' }],
    ['nameless', { storyId: null, name: null }],
  ]);
  const ids = [...facts.keys()];
  /* The music post is alike in meaning to a trailer post; nothing links the car or the nameless post. */
  const topics = topicsOf(ids, facts, [['music', 'trailer']]);
  const t = (id: string) => topics.get(id);
  assert.equal(t('roman'), t('trailer'));
  assert.equal(t('music'), t('trailer'));
  assert.equal(t('music2'), t('trailer'));
  assert.equal(t('inStory'), t('inStory2'));
  assert.notEqual(t('inStory'), t('trailer'));
  assert.notEqual(t('car'), t('trailer'));
  assert.notEqual(t('nameless'), t('car'));
});

const MENTIONS = { minNamed: 2, minLength: 4, maxWords: 3 };

test('★ a post named for its joke joins the topic its words name (GTA VI launch weekend, 2026-11-22)', () => {
  /* Real cards from that frame: two named GTA6, the rest named for their joke, words saying the game. */
  const facts = new Map<string, TopicFacts>([
    ['ratings', { storyId: null, name: 'GTA6', words: "Player ratings for 'Grand Theft Auto 6' on consoles GTA VI" }],
    ['parkour', { storyId: null, name: 'GTA6', words: 'Parkour finally works. GTA 5 (2013) vs GTA 6 (2026) Parkour' }],
    ['dog', { storyId: null, name: 'POLICE DOG', words: 'Un perro policía fue descubierto en GTA VI. Police Dog' }],
    ['npc', { storyId: null, name: 'SIMULATION', words: "GTA 6'da bir NPC, aslında bir video oyununun içinde It's A Simulation" }],
    ['lucia', { storyId: null, name: 'LUCIA', words: 'GTA 6da Jason’ın sevgilisi Lucia GTA 6 Lucia' }],
    ['tag', { storyId: null, name: 'MAP', words: 'نسخة الطباعة للخريطة #GTA6 GTA 6 Map' }],
    ['tiger', { storyId: null, name: 'TIGER', words: 'If tigers are so dangerous, explain this Tiger' }],
    ['bigfoot1', { storyId: null, name: 'BIGFOOT', words: 'Trump administration releases files on Bigfoot' }],
  ]);
  const ids = [...facts.keys()];
  const topics = topicsOf(ids, facts, [], mentionLinks(ids, facts, MENTIONS));
  const game = topics.get('ratings');
  for (const id of ['parkour', 'dog', 'npc', 'lucia', 'tag']) assert.equal(topics.get(id), game, id);
  assert.notEqual(topics.get('tiger'), game);
  assert.notEqual(topics.get('bigfoot1'), game);
});

test('a name only one post carries is no topic; a short name joins nothing', () => {
  const facts = new Map<string, TopicFacts>([
    ['zelda', { storyId: null, name: 'LINK', words: 'Link from Zelda congratulates the game' }],
    ['bio', { storyId: null, name: 'CAT', words: 'link in bio' }],
    ['ai1', { storyId: null, name: 'AI', words: 'AI news' }],
    ['ai2', { storyId: null, name: 'AI', words: 'AI again' }],
    ['ai3', { storyId: null, name: 'ROBOT', words: 'an AI robot' }],
  ]);
  assert.deepEqual(mentionLinks([...facts.keys()], facts, MENTIONS), []);
});

test('a post naming two big topics joins only the most-named one, so it never fuses them', () => {
  const facts = new Map<string, TopicFacts>([
    ['g1', { storyId: null, name: 'GTA6', words: '' }],
    ['g2', { storyId: null, name: 'GTA6', words: '' }],
    ['g3', { storyId: null, name: 'GTA6', words: '' }],
    ['b1', { storyId: null, name: 'BIGFOOT', words: '' }],
    ['b2', { storyId: null, name: 'BIGFOOT', words: '' }],
    ['both', { storyId: null, name: 'TRUMP', words: 'Bigfoot plays GTA 6' }],
  ]);
  const ids = [...facts.keys()];
  const topics = topicsOf(ids, facts, [], mentionLinks(ids, facts, MENTIONS));
  assert.equal(topics.get('both'), topics.get('g1'));
  assert.notEqual(topics.get('b1'), topics.get('g1'));
});

test('★ a meme of its own stays its own: two posts named SIMULATION that say "GTA 6" keep their own share; a lone joke folds into GTA', () => {
  const facts = new Map<string, TopicFacts>([
    ['g1', { storyId: null, name: 'GTA6', words: '' }],
    ['g2', { storyId: null, name: 'GTA6', words: '' }],
    ['g3', { storyId: null, name: 'GTA6', words: '' }],
    ['npcTr', { storyId: null, name: 'SIMULATION', words: "GTA 6'da bir NPC" }],
    ['npcEs', { storyId: null, name: 'SIMULATION', words: 'En GTA VI, hay un NPC consciente' }],
    ['dog', { storyId: null, name: 'POLICE DOG', words: 'Un perro policía en GTA VI' }],
    ['story', { storyId: 'nar-lucia', name: 'LUCIATERMINATOR', words: 'Lucia in GTA 6' }],
    ['story2', { storyId: 'nar-lucia', name: 'LUCIA', words: '' }],
  ]);
  const ids = [...facts.keys()];
  const topics = topicsOf(ids, facts, [], mentionLinks(ids, facts, MENTIONS));
  assert.equal(topics.get('npcTr'), topics.get('npcEs'));
  assert.notEqual(topics.get('npcTr'), topics.get('g1'));
  assert.equal(topics.get('dog'), topics.get('g1'));
  assert.equal(topics.get('story'), topics.get('story2'), 'the narrative decides');
  assert.notEqual(topics.get('story'), topics.get('g1'));
});

test('the same picture keeps a template together even when one repost says the bigger name', () => {
  const facts = new Map<string, TopicFacts>([
    ['g1', { storyId: null, name: 'GTA6', words: '' }],
    ['g2', { storyId: null, name: 'GTA6', words: '' }],
    ['catEs', { storyId: null, name: 'CHEGO', words: 'Soy estudiante de derecho' }],
    ['catFr', { storyId: null, name: 'CATTIE', words: 'Je suis étudiant, je joue à GTA 6' }],
  ]);
  const ids = [...facts.keys()];
  const topics = topicsOf(ids, facts, [['catEs', 'catFr']], mentionLinks(ids, facts, MENTIONS));
  assert.equal(topics.get('catFr'), topics.get('catEs'));
  assert.notEqual(topics.get('catFr'), topics.get('g1'));
});

test('a post whose own name is the bigger topic stays in it when it also mentions a smaller one', () => {
  const facts = new Map<string, TopicFacts>([
    ['g1', { storyId: null, name: 'GTA6', words: '' }],
    ['g2', { storyId: null, name: 'GTA6', words: '' }],
    ['g3', { storyId: null, name: 'GTA6', words: 'Bigfoot found in the game' }],
    ['b1', { storyId: null, name: 'BIGFOOT', words: '' }],
    ['b2', { storyId: null, name: 'BIGFOOT', words: '' }],
  ]);
  const ids = [...facts.keys()];
  const topics = topicsOf(ids, facts, [], mentionLinks(ids, facts, MENTIONS));
  assert.equal(topics.get('g3'), topics.get('g1'));
});

test('★ short videos with no coin: at most one in five, the coined ones and the text source never held back', () => {
  const posts = [
    { id: 'x1', source: 'x', coinKind: 'none' },
    { id: 't1', source: 'tiktok', coinKind: 'none' },
    { id: 't2', source: 'tiktok', coinKind: 'pending' },
    { id: 'i1', source: 'instagram', coinKind: null },
    { id: 't3', source: 'tiktok', coinKind: 'matched' },
    { id: 'x2', source: 'x', coinKind: 'none' },
    { id: 'x3', source: 'x', coinKind: 'none' },
    { id: 'x4', source: 'x', coinKind: 'none' },
    { id: 't4', source: 'tiktok', coinKind: 'none' },
  ];
  const group = shortVideoGroup(posts);
  assert.deepEqual([...group.keys()], ['t1', 't2', 'i1', 't4']);
  const views: Record<string, number> = { t1: 900, t2: 800, i1: 700, t4: 100 };
  const cards: VarietyCard[] = posts.map((p, i) => ({ id: p.id, views: views[p.id] ?? 10, at: 1_000 - i }));
  const kept = withVariety(cards, [{ groupOf: group, perWindow: 1, window: 5 }]).map((c) => c.id);
  assert.deepEqual(kept, ['x1', 't1', 't3', 'x2', 'x3', 'x4', 't4'], 'the strongest uncoined video stays; the two close behind it wait; the coined one is shown');
});
