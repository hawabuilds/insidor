/**
 * An app's one narrative (work/app-narrative.ts), through the very functions the narratives pass reads the owner's
 * calls with: a tied post is a standing add into where the app's narrative leads now; any call of the owner's on
 * the post is newer and stands; a narrative that is mostly the app's screenshots is merged in and one a screenshot
 * strayed into is not; the title is the app's whatever a model proposes; and a failed read never drops the rows.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { DEFAULT_POLICY, type Policy } from '@insidor/contracts/policy.ts';
import { foldNarrativeCalls, ownerAdds, removedPosts, type NarrativeState } from '@insidor/core';
import type { AppNarrativeShare, NarrativeCallRecord, NarrativePass } from '@insidor/store';

import type { Logger } from '../log.ts';
import { APP_TITLE_MODEL, appAddRows, appMerges, appNarrative, type AppNarrativeDeps, type AppPosts } from './app-narrative.ts';

const quiet: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined, child: () => quiet } as unknown as Logger;
const APP = DEFAULT_POLICY.runnerLink.appScreenshot.apps[0]!;
const N = APP.narrative!.id;
const MAKER = APP.narrative!.posts[0]!;
const open = (...ids: string[]): Map<string, NarrativeState> => new Map(ids.map((id) => [id, { state: 'open', mergedInto: null }] as const));
const call = (id: number, atMs: number, verdict: NarrativeCallRecord['verdict'], narrativeId: string, otherId: string | null, members: readonly string[] = []): NarrativeCallRecord => ({ id, atMs, narrativeId, verdict, otherId, coin: null, members, otherMembers: [] });
const posts = (ids: readonly string[]): AppPosts => ({ app: APP.name, narrativeId: N, title: 'TwoStrangers', mergeShare: 0.5, posts: ids, tied: ids });

test('★ a tied post is a standing add into where the app\'s narrative leads now, and the owner\'s own call on the post always stands over it', () => {
  const rows = appAddRows([posts(['x:b', 'x:a', 'x:a'])]);
  assert.deepEqual(rows.map((r) => [r.id, r.atMs, r.verdict, r.narrativeId, r.otherId]), [[-1, 0, 'add_post', N, 'x:a'], [-2, 0, 'add_post', N, 'x:b']]);
  assert.deepEqual(ownerAdds(rows, open(N)), [{ itemId: 'x:a', into: N }, { itemId: 'x:b', into: N }]);
  /* He merged the app's narrative into another: the posts follow it there. */
  const merged = new Map<string, NarrativeState>([[N, { state: 'merged', mergedInto: 'n-his' }], ['n-his', { state: 'open', mergedInto: null }]]);
  assert.deepEqual(ownerAdds(rows, merged).map((a) => a.into), ['n-his', 'n-his']);
  /* He hid it ("Not a narrative" leaves it gone): nothing is added anywhere. */
  assert.deepEqual(ownerAdds(rows, new Map([[N, { state: 'gone', mergedInto: null }]])), []);
  /* His "Remove this post", made at any time, is newer than the rule's row: the post is not added back, and stays removed. */
  const removed = [...rows, call(7, 1_000, 'remove_post', N, 'x:a', ['x:a', 'x:b'])];
  assert.deepEqual(ownerAdds(removed, open(N)), [{ itemId: 'x:b', into: N }]);
  assert.ok(removedPosts(removed, open(N)).get('x:a')?.has(N));
  assert.ok(!foldNarrativeCalls(removed).added.has('x:a') && foldNarrativeCalls(removed).added.get('x:b') === N);
  /* His "Add a post" of it to another narrative: it is that narrative's. */
  const elsewhere = [...rows, call(8, 1_000, 'add_post', 'n-other', 'x:b')];
  assert.deepEqual(ownerAdds(elsewhere, open(N, 'n-other')), [{ itemId: 'x:a', into: N }, { itemId: 'x:b', into: 'n-other' }]);
});

test('★ a narrative that is mostly the app\'s screenshots is merged into the app\'s; one a screenshot strayed into only gives it up', () => {
  /* 11 Dec: three narratives of one screenshot each; one screenshot among five Messi posts; one among three about a dentist. */
  const shares: AppNarrativeShare[] = [
    { narrativeId: N, posts: 2, matched: 1 },
    { narrativeId: 'n-single', posts: 1, matched: 1 },
    { narrativeId: 'n-half', posts: 4, matched: 2 },
    { narrativeId: 'n-messi', posts: 5, matched: 1 },
    { narrativeId: 'n-dentist', posts: 3, matched: 1 },
    { narrativeId: 'n-his', posts: 1, matched: 1 },
  ];
  assert.deepEqual(appMerges(shares, N, 0.5, new Set(['n-his'])), [{ from: 'n-single', into: N }, { from: 'n-half', into: N }]);
});

function harness(over: Partial<Omit<AppNarrativeDeps, 'states'>> & { readonly own?: readonly NarrativeCallRecord[]; readonly leads?: Map<string, NarrativeState> } = {}) {
  const titles: unknown[][] = [];
  const state = { held: ['x:shot'] as readonly string[], fail: false };
  const states = over.leads ?? open(N);
  const deps: AppNarrativeDeps = {
    policy: DEFAULT_POLICY,
    held: async () => {
      if (state.fail) throw new Error('read failed');
      return state.held;
    },
    alsoHeld: () => ['x:repost'],
    mostlyApp: async () => [],
    states: async (ids) => ids.flatMap((id) => { const s = states.get(id); return s === undefined ? [] : [{ id, ...s }]; }),
    log: quiet,
    ...over,
  };
  const inner = {
    calls: async (): Promise<readonly NarrativeCallRecord[]> => over.own ?? [],
    setTitle: async (...a: unknown[]): Promise<void> => { titles.push(a); },
    other: 'kept',
  };
  const one = appNarrative(deps);
  return { one, repo: one.over(inner), inner, titles, state };
}

test('★ the pass and the review read the app\'s posts before the owner\'s calls: the screenshots, the reposts sharing them and the app\'s own post', async () => {
  const his = call(3, 5_000, 'add_post', 'n-other', 'x:z');
  const h = harness({ own: [his] });
  const rows = await h.repo.calls();
  assert.deepEqual(rows.map((r) => [r.narrativeId, r.otherId, r.atMs]), [[N, MAKER, 0], [N, 'x:repost', 0], [N, 'x:shot', 0], ['n-other', 'x:z', 5_000]]);
  assert.equal(h.repo.other, 'kept', 'everything else of the repo is the repo\'s own');
  /* A failed read keeps the last list: a pass without the rows would let the review take the posts out. */
  h.state.fail = true;
  assert.equal((await h.repo.calls()).length, 4);
  /* With no list yet, the pass fails and tries again rather than run without them. */
  const cold = harness();
  cold.state.fail = true;
  await assert.rejects(cold.repo.calls());
});

test('★ the app\'s narrative keeps the app\'s name whatever a model proposes; any other narrative is titled as before', async () => {
  const h = harness();
  await h.repo.setTitle(N, 'TwoStrangers Chat App Screenshots', 40, 'narrative-review:some-model');
  await h.repo.setTitle('n-other', 'Something Else', 3, 'some-model');
  assert.deepEqual(h.titles, [[N, 'TwoStrangers', 40, APP_TITLE_MODEL], ['n-other', 'Something Else', 3, 'some-model']]);
});

test('★ the write carries the merges as the same subject, never over the owner\'s call or a merge the pass already makes, and the title to hold', async () => {
  const shares: AppNarrativeShare[] = [{ narrativeId: 'n-single', posts: 1, matched: 1 }, { narrativeId: 'n-his', posts: 1, matched: 1 }, { narrativeId: 'n-going', posts: 1, matched: 1 }, { narrativeId: 'n-messi', posts: 5, matched: 1 }];
  const asked: string[][] = [];
  const h = harness({ own: [call(1, 9, 'rename', 'n-his', null)], mostlyApp: async (p) => (asked.push([...p]), shares) });
  const pass: NarrativePass = { narratives: [], retired: [{ id: 'n-going', into: 'n-elsewhere', by: 'same_story' }], added: [{ itemId: 'x:shot', into: N }] };
  /* Before the pass has read the calls there is no list: the pass is written as it is. */
  assert.deepEqual(await h.one.withMerges(pass), { pass, titles: [] });
  await h.repo.calls();
  const out = await h.one.withMerges(pass);
  assert.deepEqual(asked, [['x:shot', 'x:repost']], 'measured against the screenshots alone, not the app\'s own listed post');
  assert.deepEqual(out.pass.retired, [{ id: 'n-going', into: 'n-elsewhere', by: 'same_story' }, { id: 'n-single', into: N, by: 'same_subject' }]);
  assert.deepEqual(out.titles, [{ id: N, title: 'TwoStrangers' }]);
  assert.deepEqual(out.pass.added, pass.added);
});

test('where the owner merged the app\'s narrative away, the merges and the title follow it; where he hid it, nothing is done', async () => {
  const moved = harness({ leads: new Map<string, NarrativeState>([[N, { state: 'merged', mergedInto: 'n-his' }], ['n-his', { state: 'open', mergedInto: null }]]), mostlyApp: async () => [{ narrativeId: 'n-single', posts: 1, matched: 1 }] });
  await moved.repo.calls();
  const out = await moved.one.withMerges({ narratives: [], retired: [] });
  assert.deepEqual([out.pass.retired, out.titles], [[{ id: 'n-single', into: 'n-his', by: 'same_subject' }], [{ id: 'n-his', title: 'TwoStrangers' }]]);
  await moved.repo.setTitle('n-his', 'A Model Title', 9, 'm');
  assert.deepEqual(moved.titles, [['n-his', 'TwoStrangers', 9, APP_TITLE_MODEL]]);
  const hidden = harness({ leads: new Map<string, NarrativeState>([[N, { state: 'gone', mergedInto: null }]]), mostlyApp: async () => [{ narrativeId: 'n-single', posts: 1, matched: 1 }] });
  await hidden.repo.calls();
  assert.deepEqual(await hidden.one.withMerges({ narratives: [], retired: [] }), { pass: { narratives: [], retired: [] }, titles: [] });
});

test('an app with no narrative of its own changes nothing: the repo is handed back as it is', async () => {
  const policy: Policy = { ...DEFAULT_POLICY, runnerLink: { ...DEFAULT_POLICY.runnerLink, appScreenshot: { ...DEFAULT_POLICY.runnerLink.appScreenshot, apps: [{ ...APP, narrative: null }] } } };
  const h = harness({ policy });
  assert.equal(h.repo, h.inner);
  assert.deepEqual(await h.repo.calls(), []);
});
