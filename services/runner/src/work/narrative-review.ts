/**
 * THE NARRATIVE REVIEW PASS (Policy.narrative.review, policy.v278): after each narratives pass, the shown
 * narratives with posts never read are read whole — For You's junk rules first, then the review model —
 * and then the reviewed narratives of one character and one event are merged.
 *
 * The owner, 2026-11-30: narratives "not ripping the characters correctly", "multiple narratives for
 * something that should be one", "it should be by character and event", and "has [For You's] logic been
 * applied to narratives too?" — it had not: the junk bar, the repeat "Not a meme" hold and the promotion
 * rule kept posts off For You and let them into narratives.
 *
 * One pass, in order, for each due narrative (newest post first, at most `perPass`):
 *   1. the junk rules over its posts never read: a post over the junk fit's For You bar, by an account or
 *      with a judge name on the owner's repeat list, or a copy (promotion) of a bigger post the narrative
 *      already holds, leaves the narrative and every other (store `outsOf` gives the grouping a `*`), as on
 *      For You. Never a post the owner added or called a meme.
 *   2. the review (core group/narrative-review.ts): anchors and unread posts with their pictures; outliers
 *      leave; the character, event and title are written, the title onto the narrative unless the owner
 *      typed one; news, or too few posts left, hides it (the projector drops its page).
 *   3. the merge: the narratives reviewed this pass against every reviewed narrative sharing a distinctive
 *      word of their characters; the model's yes moves the newer into the older, with its verdicts.
 *
 * ★ A NO-ANSWER IS NOT A VERDICT. A failed or unusable reply writes nothing for those posts: they are read
 * again on a later pass (a narrative that keeps failing is skipped for the process's next hour). A host
 * error stops the pass: the next pass tries again.
 *
 * ★ BOUNDED BY MONEY AND TIME: each kind of question stops at its `perDay` (counted from the spend ledger,
 * so a restart does not reset it) and its `perPass`. Nothing here runs inside the grouping's transaction;
 * a merge is its own short transaction (the caller's `merge`).
 *
 * What breaks if changed carelessly: the order of writes. Verdicts are written before posts are released,
 * so a crash in between leaves a post marked out but still listed (the next pass's grouping keeps it out
 * and the projector lists it until released) — never released with no record, which the next grouping
 * pass would put straight back.
 */

import type { Millis } from '@insidor/contracts';
import type { Policy } from '@insidor/contracts/policy.ts';
import type { Meter } from '@insidor/contracts/ports/meter.ts';
import type { NarrativeReviewPort, NarrativeSide, ReviewPost } from '@insidor/contracts/ports/narrative-review.ts';
import { forYouJunkBar, junkProbability, mergeCandidates, postPicture, promotionOf, repeatMatch, reviewBatch, reviewHidden, reviewVerdicts, underJunkBar } from '@insidor/core';
import type { AppliedJunkFit, HeldOutTableRow, NarrativeCallRecord, NarrativePostRow, PgNarrativeRepo, PgNarrativeReviewRepo, PostOutReason, PostVector, PostVerdict } from '@insidor/store';
import { BudgetRefused } from '@insidor/vendor-kit';

import { errorText, type Logger } from '../log.ts';

/** The source whose posts are held to the short-video bars (as services/project rising.ts). */
const SHORT_VIDEO_SOURCE = 'tiktok';
/** The model id written on a verdict the junk rules alone gave (no model read it). */
const JUNK_MODEL = 'narrative-review:junk-rules';
/** A narrative whose review came back unusable is not asked again for this long. */
const RETRY_AFTER_MS = 3_600_000;
const OWNER_TITLE_MODEL = 'owner';

export interface NarrativeReviewDeps {
  readonly reviews: Pick<PgNarrativeReviewRepo, 'migrated' | 'due' | 'verdicts' | 'write' | 'writeVerdicts' | 'setHidden' | 'subjects' | 'askedPairs' | 'writeMergeAnswer' | 'reach' | 'runnerLinked' | 'promotionFacts' | 'ownerRepeat' | 'callsToday'>;
  readonly narratives: Pick<PgNarrativeRepo, 'standingRows' | 'pictureUris' | 'calls' | 'release' | 'setTitle'>;
  /** The applied junk fit and its held-out table, and post vectors in its space (store junk-filter.ts); null: the junk bar is not used. */
  readonly junk: { latestAppliedTable(): Promise<{ readonly fit: AppliedJunkFit; readonly table: readonly HeldOutTableRow[] } | null>; vectors(ids: readonly string[], space: string): Promise<ReadonlyMap<string, PostVector>> } | null;
  /** Moves `from`'s posts into `into` as a same-subject merge, in one transaction, with its verdicts; false when not written. */
  readonly merge: (from: string, into: string) => Promise<boolean>;
  readonly port: NarrativeReviewPort | null;
  readonly meter: Meter;
  readonly mode: 'dry' | 'live';
  readonly policy: Policy;
  readonly log: Logger;
  readonly now: () => Millis;
}

export interface NarrativeReviewResult {
  readonly skipped: string | null;
  readonly reviewed: number;
  readonly postsRead: number;
  readonly outliers: number;
  readonly junk: Readonly<Record<'junk_bar' | 'owner_repeat' | 'promotion', number>>;
  readonly hidden: number;
  readonly asked: number;
  readonly merged: number;
  readonly usd: number;
  /** The narratives this pass looked at (the sweep skips them on its next pass), and those it hid, with why. */
  readonly seen: readonly string[];
  readonly hiddenNow: readonly { readonly id: string; readonly reason: string; readonly junk: Readonly<Record<string, number>> }[];
}

const budgetOf = (meter: Meter, at: Millis, timeoutMs: number) => {
  const line = meter.line();
  return { capUsd: line.capUsd, spentUsd: line.spentUsd, maxCalls: null, deadline: (at + timeoutMs) as Millis };
};

/** The process's narrative reviewer: holds which narratives came back unusable, so they are not paid for every pass. */
export function narrativeReviewer(deps: NarrativeReviewDeps) {
  const failedAt = new Map<string, number>();

  /**
   * One pass. The live runner calls it bare; the one-off sweep (tools/narrative-review.ts) reads every age,
   * only paged narratives, more a pass, skipping what it already did, and `junkOnly` applies For You's junk
   * rules alone — no model, no money.
   */
  async function pass(options: { readonly everyAge?: boolean; readonly perPass?: number; readonly pagedOnly?: boolean; readonly junkOnly?: boolean; readonly skip?: readonly string[] } = {}): Promise<NarrativeReviewResult> {
    const p = deps.policy;
    const r = p.narrative.review;
    const result = { skipped: null as string | null, reviewed: 0, postsRead: 0, outliers: 0, junk: { junk_bar: 0, owner_repeat: 0, promotion: 0 }, hidden: 0, asked: 0, merged: 0, usd: 0, seen: [] as string[], hiddenNow: [] as { id: string; reason: string; junk: Record<string, number> }[] };
    const port = deps.port;
    if (!r.on) return { ...result, skipped: 'switched off (Policy.narrative.review.on)' };
    if (port === null && options.junkOnly !== true) return { ...result, skipped: 'no review model' };
    if (!(await deps.reviews.migrated())) return { ...result, skipped: '0203 not applied' };
    const nowMs = deps.now();
    for (const [id, at] of failedAt) if (nowMs - at >= RETRY_AFTER_MS) failedAt.delete(id);

    const model = port?.id ?? JUNK_MODEL;
    let reviewsLeft = port === null ? 0 : r.perDay - (await deps.reviews.callsToday(port.vendor, port.reviewEndpoint, nowMs));
    let mergesLeft = port === null ? 0 : r.merge.perDay - (await deps.reviews.callsToday(port.vendor, port.sameEndpoint, nowMs));
    const callRows = await deps.narratives.calls();
    const ownerCalled = new Set(callRows.flatMap((c) => [c.narrativeId, ...(c.otherId !== null && (c.verdict === 'merge' || c.verdict === 'split') ? [c.otherId] : [])]));
    const ownerAdded = addedByOwner(callRows);
    const hold = r.junk.ownerRepeat && p.judge.ownerRepeat.on ? await deps.reviews.ownerRepeat() : { accounts: new Map<string, number>(), names: new Map<string, number>() };
    const applied = r.junk.junkBar && p.rising.junkBar.on && deps.junk !== null ? await deps.junk.latestAppliedTable().catch(() => null) : null;
    const bar = applied === null ? null : forYouJunkBar(applied.table, p);

    const due = await deps.reviews.due(options.everyAge === true ? null : nowMs - r.lookbackMs, options.perPass ?? r.perPass, [...failedAt.keys(), ...(options.skip ?? [])], options.pagedOnly === true);
    const reviewedNow: string[] = [];
    for (const n of due) {
      if (options.junkOnly !== true && reviewsLeft <= 0) {
        result.skipped = `reviews at the day's cap (${r.perDay})`;
        break;
      }
      const verdicts = await deps.reviews.verdicts([n.id]);
      const read = new Set(verdicts.map((v) => v.itemId));
      const readIn = new Set(verdicts.filter((v) => v.verdict === 'in').map((v) => v.itemId));
      const rows = new Map((await deps.narratives.standingRows(n.members)).map((x) => [x.itemId, x] as const));
      const kept = new Set(n.members.filter((m) => ownerAdded.has(m) || rows.get(m)?.ownerCall === 'meme'));
      const unread = n.members.filter((m) => !read.has(m));

      /* 1. For You's junk rules over the posts never read. */
      const junkOut = await junkOf(unread.filter((m) => !kept.has(m)), new Set(n.members), rows, hold, applied, bar);
      const junkVerdicts: PostVerdict[] = [...junkOut].map(([itemId, reason]) => ({ narrativeId: n.id, itemId, verdict: 'out', reason }));
      for (const reason of junkOut.values()) result.junk[reason as 'junk_bar' | 'owner_repeat' | 'promotion'] += 1;
      result.seen.push(n.id);
      if (options.junkOnly === true || port === null) {
        await writeOuts(n.id, junkVerdicts, model);
        const remaining = n.members.length - hiding(junkOut) - verdicts.filter((v) => v.verdict === 'out' && v.reason !== 'promotion').length;
        if (hiding(junkOut) > 0 && remaining < p.narrative.minPosts && !(await spared(n.id, n.titleModel, n.members, ownerCalled))) {
          if (deps.mode === 'live') await deps.reviews.setHidden(n.id, 'too_few', model);
          result.hidden += 1;
          result.hiddenNow.push({ id: n.id, reason: 'too_few', junk: tally(junkOut) });
        }
        continue;
      }

      /* 2. The review. */
      const reach = await deps.reviews.reach(n.members);
      const left = n.members.filter((m) => !junkOut.has(m));
      const batch = reviewBatch(left.map((itemId) => ({ itemId, reach: reach.get(itemId) ?? null })), readIn, new Set([...read, ...junkOut.keys()]), p);
      if (batch.fresh.length === 0) {
        await writeOuts(n.id, junkVerdicts, port.id);
        const remaining = n.members.length - hiding(junkOut) - verdicts.filter((v) => v.verdict === 'out' && v.reason !== 'promotion').length;
        if (hiding(junkOut) > 0 && remaining < p.narrative.minPosts && !(await spared(n.id, n.titleModel, n.members, ownerCalled))) {
          if (deps.mode === 'live') await deps.reviews.setHidden(n.id, 'too_few', port.id);
          result.hidden += 1;
          result.hiddenNow.push({ id: n.id, reason: 'too_few', junk: tally(junkOut) });
        }
        continue;
      }
      const sent = [...batch.anchors, ...batch.fresh];
      const pictures = await deps.narratives.pictureUris(sent, p.group.image.space);
      const refOf = new Map<string, string>(sent.map((id, i) => [`P${i + 1}`, id] as const));
      const posts: ReviewPost[] = sent.map((id, i) => ({ ref: `P${i + 1}`, text: (rows.get(id)?.body ?? '').slice(0, r.maxChars), pictureUri: pictures.get(id) ?? postPicture(rows.get(id)?.media) }));
      let answer;
      try {
        const got = await port.review(posts, budgetOf(deps.meter, deps.now(), p.judge.timeoutMs));
        result.usd += got.spend.usd;
        answer = got.value;
      } catch (e) {
        if (e instanceof BudgetRefused) {
          result.skipped = 'the money line is spent for today';
          break;
        }
        deps.log.warn('narrative review not asked this pass; the narratives wait for the next', { narrative: n.id, err: errorText(e) });
        result.skipped = 'the review model did not answer';
        break;
      }
      reviewsLeft -= 1;
      if (answer === null) {
        failedAt.set(n.id, nowMs);
        await writeOuts(n.id, junkVerdicts, port.id);
        continue;
      }
      const outliers = new Set(answer.outliers.flatMap((ref) => { const id = refOf.get(ref); return id === undefined ? [] : [id]; }));
      const v = reviewVerdicts(batch.fresh, batch.anchors, outliers, kept);
      const outBefore = verdicts.filter((x) => x.verdict === 'out' && x.reason !== 'promotion').length;
      const remaining = n.members.length - hiding(junkOut) - v.out.length - outBefore;
      const found = answer.character !== null || answer.event !== null;
      const wouldHide = reviewHidden({ kind: answer.kind, remaining, found, spared: false }, p);
      const hidden = wouldHide === null ? null : reviewHidden({ kind: answer.kind, remaining, found, spared: await spared(n.id, n.titleModel, n.members, ownerCalled) }, p);
      const all: PostVerdict[] = [
        ...junkVerdicts,
        ...v.in.map((itemId): PostVerdict => ({ narrativeId: n.id, itemId, verdict: 'in', reason: null })),
        ...v.out.map((itemId): PostVerdict => ({ narrativeId: n.id, itemId, verdict: 'out', reason: 'outlier' })),
      ];
      if (deps.mode === 'live') {
        await deps.reviews.write({ narrativeId: n.id, character: answer.character, event: answer.event, title: answer.title, kind: answer.kind, hidden, postsRead: batch.fresh.length, model: port.id }, all);
        const gone = [...junkOut.keys(), ...v.out];
        if (gone.length > 0) await deps.narratives.release(n.id, gone);
        if (answer.title !== null && n.titleModel !== OWNER_TITLE_MODEL) await deps.narratives.setTitle(n.id, answer.title, Math.max(remaining, 1), port.id);
      }
      result.reviewed += 1;
      result.postsRead += batch.fresh.length;
      result.outliers += v.out.length;
      if (hidden !== null) {
        result.hidden += 1;
        result.hiddenNow.push({ id: n.id, reason: hidden, junk: tally(junkOut) });
      }
      if (hidden === null && found) reviewedNow.push(n.id);
      deps.log.info('narrative read whole', { narrative: n.id, character: answer.character, event: answer.event, title: answer.title, kind: answer.kind, read: batch.fresh.length, anchors: batch.anchors.length, out: v.out.length, junk: junkOut.size, hidden });
    }

    /* 3. The merge: this pass's reviewed narratives against every reviewed one of the same character word. */
    if (port !== null && r.merge.on && reviewedNow.length > 0 && mergesLeft > 0 && result.skipped !== 'the review model did not answer') {
      const subjects = await deps.reviews.subjects(nowMs - r.merge.lookbackMs);
      const asked = await deps.reviews.askedPairs(reviewedNow);
      const pairs = mergeCandidates(reviewedNow, subjects, asked, ownerCalled, p);
      const byId = new Map(subjects.map((s) => [s.id, s] as const));
      const gone = new Set<string>();
      for (const pair of pairs) {
        if (mergesLeft <= 0) break;
        if (gone.has(pair.from) || gone.has(pair.into)) continue;
        const a = byId.get(pair.from);
        const b = byId.get(pair.into);
        if (a === undefined || b === undefined) continue;
        let answer;
        try {
          const got = await port.same(await sideOf(a), await sideOf(b), budgetOf(deps.meter, deps.now(), p.judge.timeoutMs));
          result.usd += got.spend.usd;
          answer = got.value;
        } catch (e) {
          if (!(e instanceof BudgetRefused)) deps.log.warn('same-narrative question not asked; the pair waits for the next pass', { from: pair.from, into: pair.into, err: errorText(e) });
          break;
        }
        mergesLeft -= 1;
        result.asked += 1;
        if (answer === null) continue;
        const merged = answer === 'yes' && deps.mode === 'live' ? await deps.merge(pair.from, pair.into) : false;
        if (deps.mode === 'live') await deps.reviews.writeMergeAnswer(pair.from, pair.into, answer, merged, port.id);
        if (merged) {
          gone.add(pair.from);
          result.merged += 1;
        }
        deps.log.info('two narratives compared by character and event', { from: pair.from, into: pair.into, fromTitle: a.title, intoTitle: b.title, shared: pair.shared, answer, merged });
      }
    }
    deps.log.info('narratives reviewed', { ...result, usd: Math.round(result.usd * 1e5) / 1e5 });
    return result;
  }

  /** A narrative is spared hiding while the owner called on it or typed its title, or one of its posts carries a coin that ran. */
  async function spared(id: string, titleModel: string | null, members: readonly string[], ownerCalled: ReadonlySet<string>): Promise<boolean> {
    if (ownerCalled.has(id) || titleModel === OWNER_TITLE_MODEL) return true;
    return (await deps.reviews.runnerLinked(members, deps.policy.judge.ownerRepeat.runnerPeakUsd)).size > 0;
  }

  async function writeOuts(narrativeId: string, verdicts: readonly PostVerdict[], model: string): Promise<void> {
    if (verdicts.length === 0 || deps.mode !== 'live') return;
    await deps.reviews.writeVerdicts(verdicts, model);
    await deps.narratives.release(narrativeId, verdicts.map((v) => v.itemId));
  }

  /** Which of these posts For You's junk rules stop, and by which rule. A missing input stops nothing. */
  async function junkOf(
    ids: readonly string[],
    members: ReadonlySet<string>,
    rows: ReadonlyMap<string, NarrativePostRow>,
    hold: { readonly accounts: ReadonlyMap<string, number>; readonly names: ReadonlyMap<string, number> },
    applied: { readonly fit: AppliedJunkFit } | null,
    bar: number | null,
  ): Promise<ReadonlyMap<string, PostOutReason>> {
    const p = deps.policy;
    const r = p.narrative.review.junk;
    const out = new Map<string, PostOutReason>();
    if (ids.length === 0) return out;
    for (const id of ids) {
      const row = rows.get(id);
      if (row === undefined || hold.accounts.size + hold.names.size === 0) continue;
      if (repeatMatch({ authorKey: row.authorKey ?? `${row.source}:`, name: row.proposedName }, hold) !== null) out.set(id, 'owner_repeat');
    }
    if (r.promotion && p.rising.promotion.on) {
      try {
        const facts = await deps.reviews.promotionFacts(ids.filter((id) => !out.has(id)));
        for (const f of facts.posts) {
          const ownReach = p.rising.fypMinReach * (f.source === SHORT_VIDEO_SOURCE ? p.rising.shortVideoReachScale : 1);
          /* ★ Only a copy whose original is in this same narrative: there it is the same post counted twice. A copy
             of an original the narrative does not hold is how the meme spread, and For You's rule hands its
             attention to the original — which a narrative can only do by keeping the copy (measured 30 Nov: of
             2,876 copies on the tab, 1,591 had their original in no narrative; dropping those would have
             hidden 261 narratives such as Mochimochi the Seal). */
          const original = promotionOf(f, (x) => facts.originals.get(x), { ownReach });
          if (original !== null && members.has(original.itemId)) out.set(f.itemId, 'promotion');
        }
      } catch (e) {
        deps.log.warn('promotion facts unread; no post is called a promotion this pass', { err: errorText(e) });
      }
    }
    if (applied !== null && bar !== null && deps.junk !== null) {
      try {
        const left = ids.filter((id) => !out.has(id));
        const vectors = await deps.junk.vectors(left, applied.fit.space);
        for (const id of left) {
          const v = vectors.get(id);
          if (!underJunkBar(v === undefined ? null : junkProbability(v.values, applied.fit.space, applied.fit), bar)) out.set(id, 'junk_bar');
        }
      } catch (e) {
        deps.log.warn('junk vectors unread; no post is held by the junk bar this pass', { err: errorText(e) });
      }
    }
    return out;
  }

  /** One side of the merge question: what its review said and its most viewed posts, with their pictures. */
  async function sideOf(s: { readonly id: string; readonly character: string | null; readonly event: string | null; readonly title: string | null; readonly members: readonly string[] }): Promise<NarrativeSide> {
    const p = deps.policy;
    const reach = await deps.reviews.reach(s.members);
    const top = [...s.members].sort((a, b) => (reach.get(b) ?? -1) - (reach.get(a) ?? -1) || a.localeCompare(b)).slice(0, p.narrative.review.merge.postsEach);
    const rows = new Map((await deps.narratives.standingRows(top)).map((x) => [x.itemId, x] as const));
    const pictures = await deps.narratives.pictureUris(top, p.group.image.space);
    return {
      character: s.character,
      event: s.event,
      title: s.title,
      posts: top.map((id, i) => ({ ref: `P${i + 1}`, text: (rows.get(id)?.body ?? '').slice(0, p.narrative.review.maxChars), pictureUri: pictures.get(id) ?? postPicture(rows.get(id)?.media) })),
    };
  }

  return { pass };
}

/**
 * ★ How many of the junk rules' outs count toward hiding a narrative: every one but a promotion. A copy of a post
 * the narrative holds is the same post counted twice; taking it out leaves the original listed, and a meme of one
 * original and its copies ("Meme Dog Sundae Dies", 30 Nov) keeps its page.
 */
const hiding = (m: ReadonlyMap<string, string>): number => [...m.values()].filter((r) => r !== 'promotion').length;

const tally = (m: ReadonlyMap<string, string>): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const v of m.values()) out[v] = (out[v] ?? 0) + 1;
  return out;
};

/** The posts the owner put into a narrative himself ("Add a post", his newest call on each). */
function addedByOwner(rows: readonly NarrativeCallRecord[]): ReadonlySet<string> {
  const newest = new Map<string, NarrativeCallRecord>();
  for (const r of [...rows].sort((x, y) => x.atMs - y.atMs || x.id - y.id)) if ((r.verdict === 'add_post' || r.verdict === 'remove_post') && r.otherId !== null) newest.set(r.otherId, r);
  return new Set([...newest].filter(([, r]) => r.verdict === 'add_post').map(([id]) => id));
}

export type NarrativeReviewer = ReturnType<typeof narrativeReviewer>;
