import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import type { GateClient } from '@insidor/gate-kit';
import { inMemoryMeter } from '@insidor/meter';

import { fromGate, tiktokGatePlatform } from './gate.ts';

const AT = Date.parse('2026-12-06T02:00:00Z');
const HOUR = 3_600_000;
const budget = { capUsd: 10, spentUsd: 0, maxCalls: null, deadline: (AT + 60_000) as never };

/* A search result as the vendor sent it on 2026-12-06 (links shortened). */
const video = (id: string, ageH: number, views: number, extra: Record<string, unknown> = {}) => ({
  id,
  title: 'Spicy kitten 😂 #funny #cat #catsoftiktok',
  url: `https://www.tiktok.com/@lovepet342/video/${id}`,
  duration_sec: 12,
  created_at: new Date(AT - ageH * HOUR).toISOString(),
  author: { id: '7343555689092826158', handle: 'lovepet342', nickname: 'Love Pet', avatar_url: 'https://p16.example/avatar.jpeg' },
  metrics: { views, likes: 5, comments: 1, shares: 2, saves: 3, downloads: 0 },
  cover_url: 'https://p19.example/cover.jpeg',
  origin_cover_url: null,
  play_url: 'https://v19.example/play',
  images: null,
  music: { id: '7715436791649618719', title: 'original sound' },
  ...extra,
});

interface Asked {
  readonly endpoint: string;
  readonly params: Readonly<Record<string, string | number>>;
}

function fakeGate(answer: (a: Asked) => Record<string, unknown> | null | Error): { gate: GateClient; asked: Asked[] } {
  const asked: Asked[] = [];
  return {
    asked,
    gate: {
      async get(endpoint, _path, params) {
        asked.push({ endpoint, params });
        const got = answer({ endpoint, params });
        if (got instanceof Error) throw got;
        return got === null ? null : { data: got, costUsd: 0.001 };
      },
    },
  };
}

const adapterOf = (gate: GateClient, cap = 10) =>
  tiktokGatePlatform({ gate, meter: inMemoryMeter({ dailyCapUsd: cap, softStop: 1, now: () => AT }), now: () => AT as never });

test('a gateway video becomes the same Item the scraper path makes: id, time, author, counts, tags, sound', () => {
  const adapter = adapterOf(fakeGate(() => null).gate);
  const item = adapter.toItem(video('7715016854908996895', 2, 100_000), AT as never);
  assert.equal(item.sourceItemId, '7715016854908996895');
  assert.equal(item.postedAt, AT - 2 * HOUR);
  assert.equal(item.counters.reach?.value, 100_000);
  assert.equal(item.counters.retention?.value, 3);
  assert.ok(item.formatIds.includes('tiktok:sound:7715436791649618719'));
  assert.ok(item.fingerprints.some((f) => f.kind === 'entitySpan'));
  assert.equal(item.media[0]?.uri, 'https://p19.example/cover.jpeg');
});

test('★ the video\'s signed file link rides on the post as the link our copy is made from, never as a file a page plays', async () => {
  const signed = 'https://v19.example/024262a15e5b8502bc8b7c88a0c193ea/6b16d883/video/tos/a/b/?mime_type=video_mp4';
  const { gate } = fakeGate(({ params }) => (params.url === '77' ? video('v1c044g50000dc8t1q7og65tan6k4fug', 1, 5_000, { play_url: signed }) : { items: [video('1', 300, 10, { play_url: signed })] }));
  const adapter = adapterOf(gate);
  const found = await adapter.discover({ mode: 'keyword', term: 'cat', sinceMs: null, untilMs: null, limit: 20, cursor: null }, budget);
  assert.deepEqual(found.value.items[0]?.media, [{ kind: 'image', uri: 'https://p19.example/cover.jpeg', width: null, height: null, durationMs: 12_000, fileUri: signed }]);
  const page = await adapter.discover({ mode: 'account', term: '@lovepet342', sinceMs: null, untilMs: null, limit: 20, cursor: null }, budget);
  assert.equal(page.value.items[0]?.media[0]?.fileUri, signed, 'a creator\'s page carries it too');
  const reread = await adapter.lookup!(['77'], budget);
  assert.equal(reread.value.items[0]?.media[0]?.fileUri, signed, 'a by-id read brings a fresh one');
  assert.equal(found.value.items[0]?.media[0]?.playUri, undefined, 'a signed link is not a file a page may be handed');
});

test('a file link that is missing or not https is not kept; the sound\'s own link is never read as the video\'s', () => {
  const adapter = adapterOf(fakeGate(() => null).gate);
  for (const play_url of [null, undefined, '', 'http://v19.example/play', 42]) {
    const entry = adapter.toItem(video('7715016854908996895', 2, 1, { play_url }), AT as never).media[0];
    assert.ok(entry !== undefined && !('fileUri' in entry), `kept ${String(play_url)}`);
  }
  const soundOnly = adapter.toItem(video('7715016854908996895', 2, 1, { play_url: null, music: { id: '1', play_url: 'https://sf16.example/obj/sound' } }), AT as never);
  assert.ok(soundOnly.media[0] !== undefined && !('fileUri' in soundOnly.media[0]));
});

test('a search result without a numeric id is not kept: we could never read it again', () => {
  assert.equal(fromGate(video('v12044gd0000dc8s2ivog65s4tp3nd3g', 1, 10)), null);
});

test('page 2 is read only after a page 1 that had a young, fast video', async () => {
  const { gate, asked } = fakeGate(({ params }) => {
    if (params.keywords === 'cat') return { items: params.cursor === undefined ? [video('1', 3, 60_000), video('2', 300, 9e6)] : [video('3', 5, 50_000)] };
    return { items: [video('4', 300, 9e6), video('5', 30, 1_000)] };
  });
  const got = await adapterOf(gate).discover({ mode: 'keyword', term: 'cat', terms: ['cat', 'dog'], sinceMs: null, untilMs: null, limit: 20, cursor: null }, budget);
  assert.deepEqual(asked.map((a) => `${a.params.keywords}:${a.params.cursor ?? 0}:${a.params.count}`), ['cat:0:30', 'cat:30:30', 'dog:0:30']);
  assert.deepEqual(got.value.items.map((i) => i.sourceItemId).sort(), ['1', '2', '3', '4', '5']);
  assert.equal(Math.round(got.spend.usd * 1000), 3);
});

test('a re-read is keyed by the id asked, not the id spelling the vendor answers with', async () => {
  const { gate } = fakeGate(({ params }) => (params.url === '77' ? video('v1c044g50000dc8t1q7og65tan6k4fug', 1, 5_000) : null));
  const adapter = adapterOf(gate);
  const read = await adapter.observe(['77', '88', 'not-an-id'], budget);
  assert.deepEqual([...read.value.keys()], ['77']);
  assert.equal(read.value.get('77')?.reach?.value, 5_000);
  const looked = await adapter.lookup!(['77'], budget);
  assert.equal(looked.value.items[0]?.sourceItemId, '77');
});

test('a refusal halfway keeps the pages already paid for; a refusal at the start is the caller\'s', async () => {
  let n = 0;
  const { gate } = fakeGate(() => (n++ === 0 ? { items: [video('1', 300, 10)] } : new Error('down')));
  const got = await adapterOf(gate).discover({ mode: 'keyword', term: 'a', terms: ['a', 'b'], sinceMs: null, untilMs: null, limit: 20, cursor: null }, budget);
  assert.deepEqual(got.value.items.map((i) => i.sourceItemId), ['1']);
  const down = fakeGate(() => new Error('down'));
  await assert.rejects(adapterOf(down.gate).discover({ mode: 'keyword', term: 'a', sinceMs: null, untilMs: null, limit: 20, cursor: null }, budget));
});

test('the line binds: a day spent is a refused call, never a call made anyway', async () => {
  const { gate, asked } = fakeGate(() => ({ items: [] }));
  await assert.rejects(adapterOf(gate, 0).discover({ mode: 'keyword', term: 'a', sinceMs: null, untilMs: null, limit: 20, cursor: null }, budget));
  assert.equal(asked.length, 0);
});

test('the quote is every word\'s second page: never below the bill', () => {
  const adapter = adapterOf(fakeGate(() => null).gate);
  const q = adapter.estimate({ kind: 'discover', query: { mode: 'keyword', term: 'a', terms: ['a', 'b', 'c'], sinceMs: null, untilMs: null, limit: 20, cursor: null } });
  assert.equal(Math.round(q.usd * 1000), 6);
  assert.equal(Math.round(adapter.estimate({ kind: 'observe', sourceItemIds: ['1', '1', '2', 'x'] }).usd * 1000), 2);
});

test('the rising search words come back as words, ranked, one call whatever the regions', async () => {
  const { gate, asked } = fakeGate(() => ({ count: 2, keywords: [{ rank: 1, keyword: 'Woolady TikTok Meme', type: '2' }, { rank: 2, keyword: ' ', type: null }] }));
  const got = await adapterOf(gate).trendWords!({ regions: ['US', 'GB'], perRegion: 50 }, budget);
  assert.equal(asked.length, 1);
  assert.deepEqual(got.value.map((w) => [w.value, w.rank]), [['Woolady TikTok Meme', 1]]);
});
