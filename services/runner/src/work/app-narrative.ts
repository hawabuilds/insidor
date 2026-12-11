/**
 * AN APP'S ONE NARRATIVE (Policy.runnerLink.appScreenshot.apps[].narrative, policy.v316).
 *
 * The case (the owner, 2026-12-11): "all two strangers stuff in one narrative pls". The app-screenshot step
 * (work/app-screenshot.ts) had tied 114 posts to $TWO by their picture, and 108 of them were in no narrative at
 * all: each screenshot is a new chat, so the regroup, which groups by what posts say and show, saw 114 unrelated
 * conversations. Three more were narratives of one post, and two sat among posts about something else.
 *
 * ★ THE RULE SPEAKS THROUGH THE OWNER'S OWN DOOR. "This post belongs in that narrative, and stays" is exactly what
 * the owner's "Add a post" says, and every step already honours it: the regroup pins the post there, the write moves
 * it from wherever it was, the gate that keeps reviewed-out posts out never holds it, and the review neither junks
 * it nor calls it an outlier, nor hides or merges away the narrative it was added to (core group/narrative-keep.ts
 * `ownerAdds`; work/narratives.ts; work/narrative-review.ts). So this file adds nothing to those steps. It stands in
 * front of the narrative repo they read and puts the app's posts among the owner's calls as standing adds — in
 * memory only: nothing is written to his feedback, and a merge made here is marked `same_subject`, never `owner`.
 *
 * ★ THE OWNER'S WORD IS ALWAYS NEWER. Each standing row is dated before every call he ever made (time 0), and the
 * steps take the newest call naming a post. So his "Remove this post" of a screenshot, his "Add a post" of it
 * elsewhere, his "Split" and his "Not a narrative" all stand over the rule, whenever he made them; a narrative he
 * called on is never merged away here; and a title he typed is never replaced (the store's write refuses).
 *
 *   over        the repo as the pass and the review read it: `calls` with the apps' rows before his, and `setTitle`
 *               on an app's narrative writing the app's title whatever the titler or the review proposed
 *   withMerges  the pass about to be written, with each narrative that is mostly the app's screenshots merged into
 *               the app's (by the store's own merge, so its link still opens the survivor), and the titles to hold
 *
 * The posts are read from the step's own record (store `held`: the table alone, cheap enough for every pass) and
 * from what the one-coin pass last found sharing those pictures (`alsoHeld`, in memory: that read joins the posts
 * and runs every ten minutes there; asking it again here would double it).
 *
 * What breaks if changed carelessly: dropping the rows when their read fails. A pass or a review that runs without
 * them sees 114 posts nobody vouched for, most of them judged "no", and the review takes them out — the rows are
 * what keeps them. A failed read reuses the last list; with no list yet it fails the pass, which tries again.
 */

import type { Policy } from '@insidor/contracts/policy.ts';
import type { AppNarrativeShare, NarrativeCallRecord, NarrativePass, PgNarrativeRepo } from '@insidor/store';

import { errorText, type Logger } from '../log.ts';

/** `title_model` on a title this rule holds: the app's own name, not a model's reading of its posts. */
export const APP_TITLE_MODEL = 'app-screenshot';

/** How many merges one narrative may be followed through to where it leads now; past it, it leads nowhere. */
const MAX_HOPS = 8;

/** One app's narrative and the posts that belong in it. */
export interface AppPosts {
  readonly app: string;
  readonly narrativeId: string;
  readonly title: string;
  readonly mergeShare: number;
  /** Every post the rule places there: the tied screenshots and the app's own listed posts. */
  readonly posts: readonly string[];
  /** The tied screenshots alone: what a narrative is measured against to be called the app's. */
  readonly tied: readonly string[];
}

export interface AppNarrativeDeps {
  readonly policy: Policy;
  /** Every post whose picture matched the app (store `PgAppScreenshotRepo.held`). */
  readonly held: (app: string) => Promise<readonly string[]>;
  /** The posts the one-coin pass last found sharing a matched picture; empty until its first pass. */
  readonly alsoHeld: (app: string) => readonly string[];
  readonly mostlyApp: (posts: readonly string[]) => Promise<readonly AppNarrativeShare[]>;
  readonly states: (ids: readonly string[]) => Promise<readonly { readonly id: string; readonly state: 'open' | 'merged' | 'gone'; readonly mergedInto: string | null }[]>;
  readonly log: Logger;
}

/**
 * The apps' posts as standing "Add a post" rows, dated before every call of the owner's (time 0, ids below zero), so
 * the newest call naming a post is his whenever he made one. Pure.
 */
export function appAddRows(apps: readonly AppPosts[]): NarrativeCallRecord[] {
  const out: NarrativeCallRecord[] = [];
  for (const a of apps) {
    for (const itemId of [...new Set(a.posts)].sort()) {
      out.push({ id: -(out.length + 1), atMs: 0, narrativeId: a.narrativeId, verdict: 'add_post', otherId: itemId, coin: null, members: [], otherMembers: [] });
    }
  }
  return out;
}

/**
 * The narratives to merge into the app's: open ones, other than it, at least `mergeShare` of whose posts are the
 * app's screenshots — and none the owner called on or this pass already retires. Pure.
 */
export function appMerges(shares: readonly AppNarrativeShare[], into: string, mergeShare: number, spared: ReadonlySet<string>): { readonly from: string; readonly into: string }[] {
  return shares
    .filter((s) => s.narrativeId !== into && !spared.has(s.narrativeId) && s.posts > 0 && s.matched / s.posts >= mergeShare)
    .map((s) => ({ from: s.narrativeId, into }));
}

export function appNarrative(deps: AppNarrativeDeps) {
  const A = deps.policy.runnerLink.appScreenshot;
  const named = A.on ? A.apps.flatMap((a) => (a.narrative === null ? [] : [{ app: a.name, ...a.narrative }])) : [];
  let known: readonly AppPosts[] | null = null;
  let ownerCalled: ReadonlySet<string> = new Set();
  /* The narratives whose title is the app's: the ones the policy names, and where each leads now. */
  const titleOf = new Map<string, string>(named.map((n) => [n.id, n.title] as const));

  async function read(): Promise<readonly AppPosts[]> {
    try {
      known = await Promise.all(named.map(async (n): Promise<AppPosts> => {
        const tied = [...new Set([...(await deps.held(n.app)), ...deps.alsoHeld(n.app)])];
        return { app: n.app, narrativeId: n.id, title: n.title, mergeShare: n.mergeShare, posts: [...new Set([...tied, ...n.posts])], tied };
      }));
    } catch (e) {
      if (known === null) throw e;
      deps.log.warn('app narrative: its posts not read this pass; the last list stands', { err: errorText(e) });
    }
    return known;
  }

  /** Where a narrative leads now, or null when it leads nowhere open. */
  async function survivor(id: string): Promise<string | null> {
    let at: string | null = id;
    for (let hop = 0; at !== null && hop < MAX_HOPS; hop += 1) {
      const [s] = await deps.states([at]);
      if (s === undefined) return null;
      if (s.state === 'open') return s.id;
      if (s.state !== 'merged') return null;
      at = s.mergedInto;
    }
    return null;
  }

  return {
    over<T extends Pick<PgNarrativeRepo, 'calls' | 'setTitle'>>(inner: T): T {
      if (named.length === 0) return inner;
      return new Proxy(inner, {
        get(target, key) {
          if (key === 'calls') {
            return async (): Promise<readonly NarrativeCallRecord[]> => {
              const own = await target.calls();
              ownerCalled = new Set(own.flatMap((c) => [c.narrativeId, ...(c.otherId !== null && (c.verdict === 'merge' || c.verdict === 'split') ? [c.otherId] : [])]));
              return [...appAddRows(await read()), ...own];
            };
          }
          if (key === 'setTitle') {
            return async (id: string, title: string, posts: number, model: string): Promise<void> => {
              const held = titleOf.get(id);
              await (held === undefined ? target.setTitle(id, title, posts, model) : target.setTitle(id, held, posts, APP_TITLE_MODEL));
            };
          }
          const v: unknown = Reflect.get(target, key);
          return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
        },
      });
    },

    async withMerges(pass: NarrativePass): Promise<{ readonly pass: NarrativePass; readonly titles: readonly { readonly id: string; readonly title: string }[] }> {
      if (named.length === 0 || known === null) return { pass, titles: [] };
      const retiring = new Set(pass.retired.map((r) => r.id));
      const merges: { from: string; into: string }[] = [];
      const titles: { id: string; title: string }[] = [];
      for (const a of known) {
        const into = await survivor(a.narrativeId);
        if (into === null) continue;
        titleOf.set(into, a.title);
        titles.push({ id: into, title: a.title });
        const spared = new Set([...ownerCalled, ...retiring, ...merges.map((m) => m.from)]);
        merges.push(...appMerges(await deps.mostlyApp(a.tied), into, a.mergeShare, spared));
      }
      const joining = (pass.added ?? []).filter((x) => titles.some((t) => t.id === x.into));
      if (joining.length > 0 || merges.length > 0) deps.log.info('app narrative: posts joining', { narratives: titles.map((t) => t.id), posts: joining.length, joining: joining.map((x) => x.itemId), merged: merges.map((m) => m.from) });
      if (merges.length === 0) return { pass, titles };
      return { pass: { ...pass, retired: [...pass.retired, ...merges.map((m) => ({ id: m.from, into: m.into, by: 'same_subject' as const }))] }, titles };
    },
  };
}

export type AppNarrative = ReturnType<typeof appNarrative>;
