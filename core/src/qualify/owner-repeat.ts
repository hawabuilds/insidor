/**
 * THE NAMES AND ACCOUNTS THE OWNER KEEPS TURNING DOWN: which of them are held, and whether a post is
 * one of them (Policy.judge.ownerRepeat; the owner, 2026-11-22: "make sure you never pick up those type
 * of posts again … be more specific: the type of account … or the particular character or name").
 *
 * A topic is too wide to hold: every one of the owner's topics also carried a meme kept or a coin that ran
 * (reports/not-a-meme-types-2026-11-22.md). One named subject or one account is narrow enough: built
 * from the owner's taps before a date and scored on the taps after, names held no later meme at all.
 *
 *   A NAME is held when posts the judge named that way got `minRejects` or more "Not a meme" taps and
 *   none of them was kept — no "Is a meme", no gold, missed or coined label — it has `minNameLength`
 *   letters or digits, and it is not one of `genericNames` (a kind of thing a new animal or person can
 *   carry: dog, panda, Josh …).
 *   AN ACCOUNT is held on the same count, with nothing of it ever kept — or, with
 *   `accountRejectsPerSave` set (policy.v253), while its taps are that many times its saves: a news
 *   account the owner turned down 48 times is not spared for good by one post on the meme list.
 *
 * What this file does NOT decide: the coins. A name whose coin ran is never held; an account is spared
 * while any coin was ever linked to it (v250) or, from v253, while its runner posts and kept posts are
 * more than one save per `accountRejectsPerSave` taps (`accountHeld`). Counting runner posts needs the
 * database and is the caller's (services/project owner-repeat.ts), which passes the spared in as `spared`.
 *
 * Its own file because the projector, the runner's viral queue and the tests must spell a name the same
 * way: `repeatName` is the one spelling, and the viral queue's SQL mirrors it (store 0183 says so).
 *
 * What breaks if changed carelessly: `repeatName`. It keeps a–z and 0–9 of the lower-cased name and
 * nothing else, exactly as the SQL `regexp_replace(lower(name), '[^a-z0-9]', '', 'g')` does. Widen it to
 * other alphabets here alone and the viral queue stops seeing the holds the projector files.
 */

import type { Policy } from '@insidor/contracts/policy.ts';

/** One labelled post, as the list is built from it. */
export interface RepeatLabel {
  /** The post's account ('<source>:<id>'), or null when the post is no longer held. */
  readonly authorKey: string | null;
  /** The judge's name for the post's subject, as it proposed it; null when it named none. */
  readonly name: string | null;
  /** `not`: the owner's newest call is "Not a meme". `meme`: the owner kept it, listed it gold or missed, or it was coined. */
  readonly label: 'not' | 'meme';
}

/** What is held, and on how many taps each. */
export interface RepeatHold {
  readonly accounts: ReadonlyMap<string, number>;
  readonly names: ReadonlyMap<string, number>;
}

/** The one spelling of a name: lower-case a–z and 0–9 only (see the header). */
export const repeatName = (name: string | null | undefined): string => (name ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Counts of "not" labels for keys that were never labelled "meme". */
function onlyRejected(labels: readonly RepeatLabel[], keyOf: (l: RepeatLabel) => string | null): Map<string, number> {
  const not = new Map<string, number>();
  const kept = new Set<string>();
  for (const l of labels) {
    const k = keyOf(l);
    if (k === null || k === '') continue;
    if (l.label === 'meme') kept.add(k);
    else not.set(k, (not.get(k) ?? 0) + 1);
  }
  for (const k of kept) not.delete(k);
  return not;
}

/** Each account's "not" taps and its kept posts (the "meme" labels), for the v253 account count. */
export function accountTallies(labels: readonly RepeatLabel[]): Map<string, { readonly rejects: number; readonly kept: number }> {
  const out = new Map<string, { rejects: number; kept: number }>();
  for (const l of labels) {
    if (l.authorKey === null || l.authorKey === '') continue;
    const t = out.get(l.authorKey) ?? { rejects: 0, kept: 0 };
    if (l.label === 'meme') t.kept += 1;
    else t.rejects += 1;
    out.set(l.authorKey, t);
  }
  return out;
}

/**
 * Whether an account is held on its taps, its kept posts and its runner posts (posts with a linked coin
 * that peaked at `runnerPeakUsd`). With `accountRejectsPerSave` null: never kept and never coined (v250);
 * `runnerPosts` then counts any linked coin.
 */
export function accountHeld(t: { readonly rejects: number; readonly kept: number }, runnerPosts: number, p: Policy): boolean {
  const r = p.judge.ownerRepeat;
  if (t.rejects < r.minRejects) return false;
  if (r.accountRejectsPerSave === null) return t.kept === 0 && runnerPosts === 0;
  return t.rejects >= r.accountRejectsPerSave * (t.kept + runnerPosts);
}

/**
 * The accounts and names that would be held from these labels, before the coin checks. Each with the
 * number of "Not a meme" taps that put it there.
 */
export function repeatCandidates(labels: readonly RepeatLabel[], p: Policy): RepeatHold {
  const r = p.judge.ownerRepeat;
  const generic = new Set(r.genericNames.map(repeatName));
  const atLeast = (m: Map<string, number>): Map<string, number> => new Map([...m].filter(([, n]) => n >= r.minRejects));
  const accounts = new Map([...accountTallies(labels)].filter(([, t]) => accountHeld(t, 0, p)).map(([k, t]) => [k, t.rejects] as const));
  const names = new Map([...atLeast(onlyRejected(labels, (l) => repeatName(l.name)))].filter(([k]) => k.length >= r.minNameLength && !generic.has(k)));
  return { accounts, names };
}

/** The candidates less the accounts and names a coin speaks for (`spared`, the caller's coin checks). */
export function withoutSpared(hold: RepeatHold, spared: { readonly accounts: ReadonlySet<string>; readonly names: ReadonlySet<string> }): RepeatHold {
  return {
    accounts: new Map([...hold.accounts].filter(([k]) => !spared.accounts.has(k))),
    names: new Map([...hold.names].filter(([k]) => !spared.names.has(k))),
  };
}

/** Whether a post is held by the list: by its account first, then by the name the judge gave it. */
export function repeatMatch(post: { readonly authorKey: string; readonly name: string | null }, hold: { readonly accounts: ReadonlySet<string> | ReadonlyMap<string, number>; readonly names: ReadonlySet<string> | ReadonlyMap<string, number> }): 'account' | 'name' | null {
  if (hold.accounts.has(post.authorKey)) return 'account';
  const n = repeatName(post.name);
  return n !== '' && hold.names.has(n) ? 'name' : null;
}
