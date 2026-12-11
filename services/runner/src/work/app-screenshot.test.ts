import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';
import type { AppScreenshotCheck, PickWrite, StoredPick } from '@insidor/store';
import sharp from 'sharp';

import { APP_SCREENSHOT, appColourLane, appScreenshotPass, colourShares, heldAsAppScreenshot, isNotThis, newAppColourLaneState, newAppScreenshotState, smallCopy, type AppColourLaneDeps, type AppScreenshotRun } from './app-screenshot.ts';
import { heldByRunner } from './runner-handover.ts';

const APP = DEFAULT_POLICY.runnerLink.appScreenshot.apps[0]!;
const silent = { info: () => {}, warn: () => {}, error: () => {}, child: () => silent } as unknown as AppScreenshotRun['log'];

/** A picture painted in blocks of the given colours, each a share of its rows. */
async function painted(blocks: readonly { readonly rgb: readonly [number, number, number]; readonly share: number }[]): Promise<Uint8Array> {
  const W = 120;
  const H = 200;
  const px = Buffer.alloc(W * H * 3);
  let row = 0;
  for (const b of blocks) {
    const rows = Math.round(b.share * H);
    for (let y = row; y < Math.min(H, row + rows); y++) for (let x = 0; x < W; x++) px.set(b.rgb, (y * W + x) * 3);
    row += rows;
  }
  return new Uint8Array(await sharp(px, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer());
}

const CREAM: [number, number, number] = [252, 246, 234];
const MUSTARD: [number, number, number] = [244, 196, 82];
const IMESSAGE_BLUE: [number, number, number] = [10, 132, 255];
const WHITE: [number, number, number] = [255, 255, 255];
const GREY: [number, number, number] = [233, 233, 235];

test('★ a TwoStrangers chat is its cream page and mustard bubbles; an iMessage chat is neither', async () => {
  const two = await colourShares(await painted([{ rgb: CREAM, share: 0.8 }, { rgb: MUSTARD, share: 0.1 }, { rgb: WHITE, share: 0.1 }]), APP.background, APP.accent);
  assert.ok(two !== null && two.background >= APP.minBackgroundShare && two.accent >= APP.minAccentShare, JSON.stringify(two));
  const imessage = await colourShares(await painted([{ rgb: WHITE, share: 0.7 }, { rgb: IMESSAGE_BLUE, share: 0.15 }, { rgb: GREY, share: 0.15 }]), APP.background, APP.accent);
  assert.ok(imessage !== null && imessage.background < APP.minBackgroundShare && imessage.accent < APP.minAccentShare, JSON.stringify(imessage));
  /* A cream page with no bubble of the app's colour (a quoted post on a cream card) is not the app. */
  const card = await colourShares(await painted([{ rgb: CREAM, share: 0.9 }, { rgb: GREY, share: 0.1 }]), APP.background, APP.accent);
  assert.ok(card !== null && card.accent < APP.minAccentShare);
});

test('bytes that are not a picture have no reading, never a match', async () => {
  assert.equal(await colourShares(new TextEncoder().encode('<svg></svg>'), APP.background, APP.accent), null);
  assert.equal(await colourShares(new Uint8Array(), APP.background, APP.accent), null);
});

test('the small copy is asked for on the media host, anything else as given', () => {
  assert.equal(smallCopy('https://pbs.twimg.com/media/HZMfrjGXgAA0Vr1.jpg'), 'https://pbs.twimg.com/media/HZMfrjGXgAA0Vr1?format=jpg&name=small');
  assert.equal(smallCopy('https://pbs.twimg.com/media/AbC.png?name=orig'), 'https://pbs.twimg.com/media/AbC?format=png&name=small');
  assert.equal(smallCopy('https://example.org/a.jpg'), 'https://example.org/a.jpg');
});

function harness(over: Partial<AppScreenshotRun> & { readonly pictures: Record<string, Uint8Array | null>; readonly prev?: Map<string, StoredPick>; readonly called?: Set<string>; readonly notSimilar?: Record<string, number> }) {
  const recorded: AppScreenshotCheck[] = [];
  const writes: PickWrite[] = [];
  const asked: number[] = [];
  let now = 10_000_000_000;
  const run: AppScreenshotRun = {
    nearPictures: async (_app, _space, _refs, sinceMs) => {
      asked.push(sinceMs);
      return Object.keys(over.pictures).filter((u) => !recorded.some((c) => c.uri === u)).map((uri) => ({ itemId: `x:${Object.keys(over.pictures).indexOf(uri) + 1}`, uri, similarity: 0.8, notSimilarity: over.notSimilar?.[uri] ?? null }));
    },
    record: async (c) => { recorded.push(...c); },
    matchedPosts: async () => recorded.filter((c) => c.matched).map((c) => c.itemId),
    fetch: (async (u: string) => {
      const key = Object.keys(over.pictures).find((k) => smallCopy(k) === u);
      const b = key === undefined ? null : over.pictures[key];
      return b === null || b === undefined ? new Response(null, { status: 404 }) : new Response(b, { status: 200 });
    }) as unknown as typeof fetch,
    picks: async (ids) => new Map([...(over.prev ?? new Map())].filter(([k]) => ids.includes(k))),
    ownerCalled: async () => over.called ?? new Set(),
    writePicks: async (p) => { writes.push(...p); return p.length; },
    policy: DEFAULT_POLICY,
    log: silent,
    now: () => now,
    ...over,
  };
  return { run, recorded, writes, asked, tick: (ms: number) => { now += ms; } };
}

test('★ a screenshot of the app takes the app coin, held from the one-coin rule; a chat of another app and an unreadable picture take nothing', async () => {
  const two = await painted([{ rgb: CREAM, share: 0.8 }, { rgb: MUSTARD, share: 0.1 }, { rgb: WHITE, share: 0.1 }]);
  const other = await painted([{ rgb: WHITE, share: 0.7 }, { rgb: IMESSAGE_BLUE, share: 0.3 }]);
  const h = harness({ pictures: { 'https://pbs.twimg.com/media/A.jpg': two, 'https://pbs.twimg.com/media/B.jpg': other, 'https://pbs.twimg.com/media/C.jpg': null } });
  const state = newAppScreenshotState();
  assert.equal(await appScreenshotPass(h.run, state), 1);
  assert.deepEqual(h.recorded.map((c) => [c.uri.slice(-5), c.matched, c.backgroundShare === null]), [['A.jpg', true, false], ['B.jpg', false, false], ['C.jpg', false, true]]);
  assert.equal(h.writes.length, 1);
  const w = h.writes[0]!;
  assert.equal(w.subjectId, 'x:1');
  assert.equal(w.address, APP.address);
  assert.equal(w.evidence[APP_SCREENSHOT], APP.name);
  const stored: StoredPick = { subjectId: w.subjectId, address: w.address, outcome: 'picked', decidedAtMs: w.decidedAtMs, evidence: w.evidence };
  assert.ok(heldAsAppScreenshot(stored) && heldByRunner(stored), 'the one-coin rule and the narrative coin pass it over');
  /* The first pass looks back a week; the next, after everyMs, only the window. */
  const A = DEFAULT_POLICY.runnerLink.appScreenshot;
  assert.equal(await appScreenshotPass(h.run, state), 0, 'within everyMs: nothing');
  h.tick(A.everyMs);
  await appScreenshotPass(h.run, state);
  assert.equal(h.asked[1]! - h.asked[0]!, A.firstLookbackMs - A.windowMs + A.everyMs);
});

test('★ a copy of the app\'s page in the app\'s own colours is recorded as no match and never fetched; a real screenshot beside it is tied', async () => {
  const two = await painted([{ rgb: CREAM, share: 0.8 }, { rgb: MUSTARD, share: 0.1 }, { rgb: WHITE, share: 0.1 }]);
  const fetched: string[] = [];
  const pictures = { 'https://pbs.twimg.com/media/COPY.jpg': two, 'https://pbs.twimg.com/media/REAL.jpg': two };
  const h = harness({ pictures, notSimilar: { 'https://pbs.twimg.com/media/COPY.jpg': APP.notSimilarity, 'https://pbs.twimg.com/media/REAL.jpg': APP.notSimilarity - 0.01 } });
  const inner = h.run.fetch;
  const run: AppScreenshotRun = { ...h.run, fetch: (async (u: string) => { fetched.push(u); return inner(u); }) as unknown as typeof fetch };
  assert.equal(await appScreenshotPass(run, newAppScreenshotState()), 1);
  assert.deepEqual(h.recorded.map((c) => [c.uri.slice(-8), c.matched, c.backgroundShare === null]), [['COPY.jpg', false, true], ['REAL.jpg', true, false]]);
  assert.deepEqual(fetched, [smallCopy('https://pbs.twimg.com/media/REAL.jpg')]);
  assert.deepEqual(h.writes.map((w) => w.subjectId), ['x:2']);
  assert.ok(isNotThis({ itemId: 'x', uri: 'u', similarity: 0.9, notSimilarity: 0.85 }, 0.85) && !isNotThis({ itemId: 'x', uri: 'u', similarity: 0.9, notSimilarity: null }, 0.85), 'no "not this" page embedded leaves nothing out');
});

test('the owner\'s call on a post stands, and a post already holding the app coin is not written again', async () => {
  const two = await painted([{ rgb: CREAM, share: 0.8 }, { rgb: MUSTARD, share: 0.1 }, { rgb: WHITE, share: 0.1 }]);
  const called = harness({ pictures: { 'https://pbs.twimg.com/media/A.jpg': two }, called: new Set(['x:1']) });
  assert.equal(await appScreenshotPass(called.run, newAppScreenshotState()), 0);
  const prev = new Map<string, StoredPick>([['x:1', { subjectId: 'x:1', address: APP.address, outcome: 'picked', decidedAtMs: 1, evidence: { [APP_SCREENSHOT]: APP.name } }]]);
  const held = harness({ pictures: { 'https://pbs.twimg.com/media/A.jpg': two }, prev });
  assert.equal(await appScreenshotPass(held.run, newAppScreenshotState()), 0);
  /* A post holding another coin (a copycat "two") takes the app's coin, and the coin it held is kept on the pick. */
  const copy = new Map<string, StoredPick>([['x:1', { subjectId: 'x:1', address: 'COPYCAT', outcome: 'picked', decidedAtMs: 1, evidence: {} }]]);
  const over = harness({ pictures: { 'https://pbs.twimg.com/media/A.jpg': two }, prev: copy });
  assert.equal(await appScreenshotPass(over.run, newAppScreenshotState()), 1);
  assert.equal(over.writes[0]!.evidence['handedOverFrom'], 'COPYCAT');
});

test('off: nothing is read', async () => {
  const h = harness({ pictures: {}, policy: { ...DEFAULT_POLICY, runnerLink: { ...DEFAULT_POLICY.runnerLink, appScreenshot: { ...DEFAULT_POLICY.runnerLink.appScreenshot, on: false } } } });
  assert.equal(await appScreenshotPass(h.run, newAppScreenshotState()), 0);
  assert.equal(h.asked.length, 0);
});

function lane(pictures: Record<string, Uint8Array | null>, over: Partial<AppColourLaneDeps> = {}) {
  const asked: { afterMs: number; afterItemId: string }[] = [];
  const embedded: string[][] = [];
  const stored: string[] = [];
  const now = 10_000_000_000;
  const rows = Object.keys(pictures).map((uri, i) => ({ itemId: `x:${i + 1}`, uri, firstSeenAtMs: now - 1000 + i }));
  const deps: AppColourLaneDeps = {
    unembedded: async (_space, afterMs, afterItemId, limit) => {
      asked.push({ afterMs, afterItemId });
      return rows.filter((r) => r.firstSeenAtMs > afterMs || (r.firstSeenAtMs === afterMs && r.itemId > afterItemId)).slice(0, limit);
    },
    embed: async (uris) => { embedded.push([...uris]); return uris.map(() => new Float32Array([1, 0])); },
    store: async (_id, uri) => { stored.push(uri); },
    fetch: (async (u: string) => {
      const key = Object.keys(pictures).find((k) => smallCopy(k) === u);
      const b = key === undefined ? null : pictures[key];
      return b === null || b === undefined ? new Response(null, { status: 404 }) : new Response(b, { status: 200 });
    }) as unknown as typeof fetch,
    policy: DEFAULT_POLICY,
    log: silent,
    now: () => now,
    ...over,
  };
  return { deps, asked, embedded, stored, now };
}

test('★ colour first: of the new pictures with no vector, only those in the app\'s colours are sent to the picture model', async () => {
  const two = await painted([{ rgb: CREAM, share: 0.8 }, { rgb: MUSTARD, share: 0.1 }, { rgb: WHITE, share: 0.1 }]);
  const imessage = await painted([{ rgb: WHITE, share: 0.7 }, { rgb: IMESSAGE_BLUE, share: 0.15 }, { rgb: GREY, share: 0.15 }]);
  const L = lane({ 'https://pbs.twimg.com/media/A.jpg': two, 'https://pbs.twimg.com/media/B.jpg': imessage, 'https://pbs.twimg.com/media/C.jpg': null });
  const state = newAppColourLaneState();
  const r = await appColourLane(L.deps, state);
  assert.deepEqual(r, { read: 3, passed: 1, embedded: 1, unread: 1 });
  assert.deepEqual(L.embedded, [['https://pbs.twimg.com/media/A.jpg']], 'one call, the one picture in the colours');
  assert.deepEqual(L.stored, ['https://pbs.twimg.com/media/A.jpg']);
  assert.equal(L.asked[0]!.afterMs, L.now - DEFAULT_POLICY.runnerLink.appScreenshot.colourFirst.firstLookbackMs, 'a first run looks back');
  /* The cursor moved past all three, the unreadable one included: the next run reads nothing again. */
  assert.deepEqual(await appColourLane(L.deps, state), { read: 0, passed: 0, embedded: 0, unread: 0 });
  assert.deepEqual(L.asked[1], { afterMs: L.now - 1000 + 2, afterItemId: 'x:3' });
});

test('colour first: when the picture model fails, the cursor stops before the first picture that passed', async () => {
  const two = await painted([{ rgb: CREAM, share: 0.8 }, { rgb: MUSTARD, share: 0.1 }, { rgb: WHITE, share: 0.1 }]);
  const imessage = await painted([{ rgb: WHITE, share: 0.7 }, { rgb: IMESSAGE_BLUE, share: 0.15 }, { rgb: GREY, share: 0.15 }]);
  let fail = true;
  const L = lane({ 'https://pbs.twimg.com/media/B.jpg': imessage, 'https://pbs.twimg.com/media/A.jpg': two }, {
    embed: async (uris) => { if (fail) throw new Error('down'); return uris.map(() => new Float32Array([1])); },
  });
  const state = newAppColourLaneState();
  assert.equal((await appColourLane(L.deps, state)).embedded, 0);
  assert.deepEqual([state.afterMs, state.afterItemId], [L.now - 1000, 'x:1'], 'past the iMessage chat, not past the screenshot');
  fail = false;
  assert.equal((await appColourLane(L.deps, state)).embedded, 1);
});

test('colour first: off, nothing is read', async () => {
  const L = lane({}, { policy: { ...DEFAULT_POLICY, runnerLink: { ...DEFAULT_POLICY.runnerLink, appScreenshot: { ...DEFAULT_POLICY.runnerLink.appScreenshot, colourFirst: { ...DEFAULT_POLICY.runnerLink.appScreenshot.colourFirst, on: false } } } } });
  await appColourLane(L.deps, newAppColourLaneState());
  assert.equal(L.asked.length, 0);
});
