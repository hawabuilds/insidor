/**
 * AN APP'S OWN SCREENSHOT TAKES THE APP'S COIN, IN THE RUNNER (Policy.runnerLink.appScreenshot, policy.v312; 0226).
 *
 * The case (the owner, 2026-12-10, on @patronatoUSA's TwoStrangers chat at 74K views): "all posts that have an image
 * that look like this should have the coin $two matched to it — its people taking screenshots from the app should
 * look like this, not random imessage chats". $TWO was made for the TwoStrangers website and ran to $2.3M; the posts
 * spreading it are screenshots of chats on it, each a new chat, so no link, name or copied picture ties any of them.
 *
 * One step, run inside the one-coin pass (work/one-coin.ts) so it writes picks in turn with every other rule:
 *
 *   near     the posts of the last `windowMs` whose first picture our own picture model places near the app's
 *            reference screenshots (store `nearPictures`), not yet checked — "a chat screenshot", no more: on 10 Dec a
 *            dark-mode DM scored 0.79 and a TwoStrangers chat 0.73 against one reference
 *   colour   each picture fetched once, small, and its colours counted (`colourShares`): the app's cream page and its
 *            mustard bubbles. Every TwoStrangers screenshot of 3-10 Dec was 66-93% page and 1-16% bubble; every other
 *            chat app 4% page or less. This is what tells the app from "random imessage chats".
 *   not this a picture as alike as `notSimilarity` to one of the app's `notReferences` is a copy of the app, not the
 *            app (policy.v316: a copycat coin's landing page, drawn in the app's colours, scored 0.796 to the mean
 *            while the weakest real screenshot scored 0.803). It is recorded as no match without being fetched
 *   record   every reading, matched or not (0226), so a picture is never fetched twice
 *   hold     each matched post (and each post sharing its picture) takes the app's coin as its pick, marked
 *            `app_screenshot`, and keeps it for `holdMs`: the one-coin rule, the narrative's coin and the hand-over
 *            pass over a pick so marked (runner-handover.ts `heldByRunner`). Never over the owner's call on the post.
 *
 * No push: the coin was pushed once by its own story, and a hundred screenshots are not a hundred coinings.
 *
 * ★ THE COLOUR-FIRST LANE (`appColourLane`, policy.v314), on its own timer. `near` sees only pictures that have a
 * vector, and the embedder takes about one post picture in eight (judged and narrative posts): on 9-11 Dec it had
 * embedded 23 of the 113 screenshots found. So every new post picture with no vector is fetched small and its
 * colours counted; only a picture in some app's page AND accent colours is sent to our own picture model (the
 * process's one embed port, the space every reader reads) and its vector stored. `near` finds it on the next pass and
 * the same two bars decide — the colours never tie a post alone. Its own timer because it reads every new picture,
 * about a thousand an hour, and the one-coin pass must not wait on that.
 *
 * ★ AN UNREADABLE PICTURE IS NO MATCH. A picture that cannot be fetched or decoded is recorded with no reading and
 * not matched — and not asked for again. "Looks like the app" is a fact read off the picture, never assumed.
 *
 * What breaks if changed carelessly: the picture size. The bars were measured on the 680-pixel "small" copy scaled
 * to 96×96; a full-size copy measures the same shares (they are shares), but the fetch is ten times the bytes for
 * every chat screenshot of the day.
 */

import type { AppColour, Policy } from '@insidor/contracts/policy.ts';
import type { AppScreenshotCheck, NearPicture, PickWrite, StoredPick, UnembeddedPicture } from '@insidor/store';
import sharp from 'sharp';

import { errorText, type Logger } from '../log.ts';
import { isRaster } from './picture-hash.ts';

/** The evidence word on a pick this step wrote; its value is the app's name. */
export const APP_SCREENSHOT = 'app_screenshot';

/**
 * The evidence word on a pick that follows an app's one narrative (policy.v316; one-coin.ts `withNarrativeCoins`): its
 * value is the app's name. Not `APP_SCREENSHOT`: that word holds a post from every rule, and a post that merely sits
 * in the narrative must give the coin back when it leaves.
 */
export const APP_NARRATIVE = 'app_narrative';

/** An app as its narrative's coin needs it. */
export interface AppCoin {
  readonly name: string;
  readonly address: string;
}

/** The narratives the apps name as their own (policy.v316), each with its app: that narrative's coin is the app's. */
export function appNarrativeCoins(policy: Policy): ReadonlyMap<string, AppCoin> {
  const A = policy.runnerLink.appScreenshot;
  if (!A.on) return new Map();
  return new Map(A.apps.flatMap((a) => (a.narrative === null ? [] : [[a.narrative.id, { name: a.name, address: a.address }] as const])));
}

/** The side the colours are counted at: enough for a share of a page and its bubbles, cheap to decode. */
const SIDE = 96;
/** The largest picture fetched (a "small" copy is a few hundred kilobytes). */
const MAX_BYTES = 8 * 1024 * 1024;
/** Pictures fetched at once. */
const IN_FLIGHT = 6;

export interface AppScreenshotDeps {
  readonly nearPictures: (app: string, space: string, references: readonly string[], sinceMs: number, minSimilarity: number, limit: number, notReferences: readonly string[]) => Promise<readonly NearPicture[]>;
  readonly record: (checks: readonly AppScreenshotCheck[]) => Promise<void>;
  readonly matchedPosts: (app: string, sinceMs: number) => Promise<readonly string[]>;
  readonly fetch: typeof fetch;
}

/** What the one-coin pass lends the step: the stored picks, the owner's calls and the write. */
export interface AppScreenshotRun extends AppScreenshotDeps {
  readonly picks: (itemIds: readonly string[]) => Promise<ReadonlyMap<string, StoredPick>>;
  readonly ownerCalled: (itemIds: readonly string[]) => Promise<ReadonlySet<string>>;
  readonly writePicks: (picks: readonly PickWrite[], previous: ReadonlyMap<string, StoredPick>) => Promise<number>;
  readonly policy: Policy;
  readonly log: Logger;
  readonly now: () => number;
}

export interface AppScreenshotState {
  at: number;
  /** Whether a pass has read the long first look-back since this process began. */
  lookedBack: boolean;
}

export const newAppScreenshotState = (): AppScreenshotState => ({ at: 0, lookedBack: false });

/** Whether a stored pick is held by this step. */
export const heldAsAppScreenshot = (p: StoredPick | undefined): boolean => p?.outcome === 'picked' && typeof p.evidence[APP_SCREENSHOT] === 'string';

const within = (v: number, [lo, hi]: readonly [number, number]): boolean => v >= lo && v <= hi;
const isColour = (c: AppColour, r: number, g: number, b: number): boolean =>
  within(r, c.r) && within(g, c.g) && within(b, c.b) && within(r - b, c.rMinusB) && within(r - g, c.rMinusG);

/** The shares of a picture in the two colours, 0 to 1; null when the bytes are not a picture the library reads. */
export async function colourShares(bytes: Uint8Array, background: AppColour, accent: AppColour): Promise<{ readonly background: number; readonly accent: number } | null> {
  if (bytes.length === 0 || bytes.length > MAX_BYTES || !isRaster(bytes)) return null;
  try {
    const px = await sharp(bytes, { animated: false, limitInputPixels: 64_000_000 }).flatten({ background: '#ffffff' }).resize(SIDE, SIDE, { fit: 'fill' }).removeAlpha().raw().toBuffer();
    let bg = 0;
    let ac = 0;
    const n = px.length / 3;
    for (let i = 0; i < px.length; i += 3) {
      const r = px[i]!;
      const g = px[i + 1]!;
      const b = px[i + 2]!;
      if (isColour(background, r, g, b)) bg++;
      if (isColour(accent, r, g, b)) ac++;
    }
    return n === 0 ? null : { background: bg / n, accent: ac / n };
  } catch {
    return null;
  }
}

/** The small copy of a picture where the host serves one (its media host's `name=small`), else the address as given. */
export function smallCopy(uri: string): string {
  const m = /^(https:\/\/pbs\.twimg\.com\/media\/[^.?]+)\.(jpg|jpeg|png|webp)(?:\?.*)?$/i.exec(uri);
  return m === null ? uri : `${m[1]}?format=${m[2]!.toLowerCase()}&name=small`;
}

async function fetchBytes(uri: string, fetchFn: typeof fetch, timeoutMs: number): Promise<Uint8Array | null> {
  if (!/^https:\/\//i.test(uri)) return null;
  try {
    const r = await fetchFn(smallCopy(uri), { signal: AbortSignal.timeout(timeoutMs), redirect: 'follow' });
    if (!r.ok) return null;
    if (Number(r.headers.get('content-length') ?? '0') > MAX_BYTES) return null;
    return new Uint8Array(await r.arrayBuffer());
  } catch {
    return null;
  }
}

/** Whether a near picture is one of the app's "not this" pages: at least `notSimilarity` alike to the nearest of them. */
export const isNotThis = (p: NearPicture, notSimilarity: number): boolean => p.notSimilarity !== null && p.notSimilarity >= notSimilarity;

/** One pass: check the new pictures near each app, record them, and hold the app's coin on every matched post. Returns the picks written. */
export async function appScreenshotPass(run: AppScreenshotRun, state: AppScreenshotState): Promise<number> {
  const A = run.policy.runnerLink.appScreenshot;
  const now = run.now();
  if (!A.on || A.apps.length === 0 || now - state.at < A.everyMs) return 0;
  state.at = now;
  const sinceMs = now - (state.lookedBack ? A.windowMs : A.firstLookbackMs);
  let written = 0;
  let failed = false;
  let full = false;
  for (const app of A.apps) {
    try {
      const found = await run.nearPictures(app.name, run.policy.group.image.space, app.references, sinceMs, app.minSimilarity, A.maxPerPass, app.notReferences);
      if (found.length >= A.maxPerPass) full = true;
      /* A copy of the app's page (`notReferences`): no match, written with no colours read — it was never fetched. */
      const notThis = found.filter((p) => isNotThis(p, app.notSimilarity));
      const near = found.filter((p) => !isNotThis(p, app.notSimilarity));
      const checks: AppScreenshotCheck[] = notThis.map((p) => ({ uri: p.uri, app: app.name, itemId: p.itemId, similarity: p.similarity, backgroundShare: null, accentShare: null, matched: false }));
      for (let i = 0; i < near.length; i += IN_FLIGHT) {
        const batch = near.slice(i, i + IN_FLIGHT);
        const read = await Promise.all(batch.map(async (p) => {
          const bytes = await fetchBytes(p.uri, run.fetch, A.fetchTimeoutMs);
          return bytes === null ? null : colourShares(bytes, app.background, app.accent);
        }));
        batch.forEach((p, k) => {
          const s = read[k] ?? null;
          checks.push({
            uri: p.uri,
            app: app.name,
            itemId: p.itemId,
            similarity: p.similarity,
            backgroundShare: s?.background ?? null,
            accentShare: s?.accent ?? null,
            matched: s !== null && s.background >= app.minBackgroundShare && s.accent >= app.minAccentShare,
          });
        });
      }
      await run.record(checks);
      const ids = await run.matchedPosts(app.name, now - A.holdMs);
      if (ids.length === 0) {
        if (checks.length > 0) run.log.info('app screenshot pass', { app: app.name, checked: checks.length, matched: 0, held: 0 });
        continue;
      }
      const [previous, called] = await Promise.all([run.picks(ids), run.ownerCalled(ids)]);
      const writes: PickWrite[] = ids.flatMap((id) => {
        const prev = previous.get(id);
        if (called.has(id)) return [];
        if (prev?.outcome === 'picked' && prev.address === app.address && prev.evidence[APP_SCREENSHOT] === app.name) return [];
        return [{
          subjectId: id,
          address: app.address,
          outcome: 'picked' as const,
          decidedAtMs: now,
          evidence: { mode: run.policy.oneCoin.mode, reason: APP_SCREENSHOT, [APP_SCREENSHOT]: app.name, handedOverFrom: prev?.outcome === 'picked' ? prev.address : null, ties: [APP_SCREENSHOT], standings: [] },
          basis: null,
        }];
      });
      if (writes.length > 0) {
        await run.writePicks(writes, previous);
        written += writes.length;
      }
      run.log.info('app screenshot pass', { app: app.name, checked: checks.length, matched: checks.filter((c) => c.matched).length, notThis: notThis.length, unread: checks.filter((c) => c.backgroundShare === null).length - notThis.length, held: ids.length, written: writes.length });
    } catch (e) {
      failed = true;
      run.log.error('app screenshot pass failed; trying again next time', { app: app.name, err: errorText(e) });
    }
  }
  /* The long first look-back is read again until a pass finds less than a full batch and none failed: the checked
     pictures drop out of it, so a backlog of more than `maxPerPass` is worked through pass by pass, and a restart's
     backfill is never lost to one error. */
  if (!failed && !full) state.lookedBack = true;
  return written;
}

/** What the colour-first lane reads and writes. `embed` is the process's picture port; `store` writes its vector. */
export interface AppColourLaneDeps {
  readonly unembedded: (space: string, afterMs: number, afterItemId: string, limit: number) => Promise<readonly UnembeddedPicture[]>;
  /** One vector per address, in order; null for a picture the model could not read. */
  readonly embed: (uris: readonly string[]) => Promise<readonly (Float32Array | null)[]>;
  readonly store: (itemId: string, uri: string, values: Float32Array) => Promise<void>;
  readonly fetch: typeof fetch;
  readonly policy: Policy;
  readonly log: Logger;
  readonly now: () => number;
}

/** The lane's cursor: the last post read, by first-seen time and then id. Null until the process's first run. */
export interface AppColourLaneState {
  afterMs: number | null;
  afterItemId: string;
}

export const newAppColourLaneState = (): AppColourLaneState => ({ afterMs: null, afterItemId: '' });

/**
 * One run of the colour-first lane: read the colours of the next new pictures with no vector, embed those in an app's
 * colours. The cursor moves past every picture read, unreadable ones included (an unreadable picture is no match, as
 * in the step); when the model fails, it stops before the first picture that passed, so that picture is read again.
 */
export async function appColourLane(run: AppColourLaneDeps, state: AppColourLaneState): Promise<{ readonly read: number; readonly passed: number; readonly embedded: number; readonly unread: number }> {
  const A = run.policy.runnerLink.appScreenshot;
  const C = A.colourFirst;
  const none = { read: 0, passed: 0, embedded: 0, unread: 0 };
  if (!A.on || !C.on || A.apps.length === 0) return none;
  const now = run.now();
  if (state.afterMs === null) {
    state.afterMs = now - C.firstLookbackMs;
    state.afterItemId = '';
  }
  const rows = await run.unembedded(run.policy.group.image.space, state.afterMs, state.afterItemId, C.maxPerPass);
  if (rows.length === 0) return none;
  const passed: UnembeddedPicture[] = [];
  let unread = 0;
  for (let i = 0; i < rows.length; i += C.inFlight) {
    const batch = rows.slice(i, i + C.inFlight);
    const read = await Promise.all(batch.map(async (p) => {
      const bytes = await fetchBytes(p.uri, run.fetch, A.fetchTimeoutMs);
      if (bytes === null) return null;
      const shares = await Promise.all(A.apps.map((app) => colourShares(bytes, app.background, app.accent)));
      if (shares.every((s) => s === null)) return null;
      return A.apps.some((app, k) => { const s = shares[k]; return s != null && s.background >= app.minBackgroundShare && s.accent >= app.minAccentShare; });
    }));
    batch.forEach((p, k) => {
      if (read[k] === null) unread += 1;
      else if (read[k] === true) passed.push(p);
    });
  }
  let embedded = 0;
  let last = rows[rows.length - 1]!;
  if (passed.length > 0) {
    try {
      const vectors = await run.embed(passed.map((p) => p.uri));
      for (const [k, p] of passed.entries()) {
        const v = vectors[k];
        if (v == null) continue;
        await run.store(p.itemId, p.uri, v);
        embedded += 1;
      }
    } catch (e) {
      const first = rows.indexOf(passed[0]!);
      run.log.warn('app screenshot colour lane: the picture model failed; these pictures are read again next run', { passed: passed.length, err: errorText(e) });
      if (first === 0) return { read: rows.length, passed: passed.length, embedded: 0, unread };
      last = rows[first - 1]!;
    }
  }
  state.afterMs = last.firstSeenAtMs;
  state.afterItemId = last.itemId;
  run.log.info('app screenshot colour lane', { read: rows.length, passed: passed.length, embedded, unread, behindMin: Math.round((now - last.firstSeenAtMs) / 60_000) });
  return { read: rows.length, passed: passed.length, embedded, unread };
}
