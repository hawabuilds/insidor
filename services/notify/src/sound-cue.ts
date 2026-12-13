/**
 * WHICH SOUND A COIN ALERT PLAYS ON THE OWNER'S LAPTOP: one word per alert, read from the facts the alert was
 * written with, sent on each row of GET /alerts as `cue`. The web app (web/src/session/alertSounds.ts) plays the
 * owner's chosen clip for it; nobody else hears anything (the owner, 2026-12-13: "since it's just me").
 *
 * Its own file because the facts that tell the alerts apart are spread over the pushes that write them
 * (launch.ts, pvp-race-push.ts, comeback-push.ts, the runner's key-people, maker-coin and early-pick), and the
 * phone app and the web app must never each guess them from the title's words.
 *
 * ★ THE SOUND SAYS WHAT HAPPENED, SO SHE NEVER LEARNS A CODE. The owner picked each clip for its words: "there he
 * is" for a new coin, "it's getting closer" for a rival catching up, "there's a new king" when it passed, "guess
 * who's back" for a comeback, "Mine!" for the poster's own coin, and a key person's sound only for Elon Musk and
 * Donald Trump; every other key account is silent, as are rising posts and everything that is not a coin alert.
 *
 * ★ WHOSE: the owner's two accounts, by wallet: Policy.owner.wallets (@hawabuilds) plus `SOUND_WALLETS` (@hawa, the
 * account her laptop is signed in as, which is not an owner account for alarms or calls and has no X handle, so it
 * was silent on the first try). Never the X-handle owner check.
 *
 * What breaks if changed carelessly: the order. A PvP switch also carries the coin's post author, and a maker's
 * coin can come from Elon's post; the more specific fact wins, so it is checked first.
 */

import { ownerIds } from './alarm.ts';
import type { Db } from './deliver.ts';

export type SoundCue = 'new' | 'headsup' | 'switch' | 'comeback' | 'elon' | 'trump' | 'maker';

const ELON = new Set(['@elonmusk']);
const TRUMP = new Set(['@realdonaldtrump', '@potus']);

const handle = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? (v.startsWith('@') ? v : `@${v}`).toLowerCase() : null);

/** The handles behind an alert: its post's author, and for a key wake every key post it names. */
function whoPosted(f: Readonly<Record<string, unknown>>): string[] {
  const posts = Array.isArray(f['posts']) ? (f['posts'] as unknown[]) : [];
  const by = posts.map((p) => (typeof p === 'object' && p !== null ? handle((p as Record<string, unknown>)['by']) : null));
  return [handle(f['author']), ...by].filter((h): h is string => h !== null);
}

/** The cue for one alert row, or null for silence. */
export function soundCue(kind: string, f: Readonly<Record<string, unknown>>): SoundCue | null {
  if (kind !== 'coin_launched' && kind !== 'coin_picked') return null;
  if (f['correction'] !== undefined) return null;
  if (f['pvpSwitch'] !== undefined) return 'switch';
  if (f['pvpHeadsUp'] !== undefined || f['pvp'] !== undefined) return 'headsup';
  if (f['makerPost'] !== undefined) return 'maker';
  if (f['comeback'] !== undefined) return 'comeback';
  const who = whoPosted(f);
  if (who.some((h) => ELON.has(h))) return 'elon';
  if (who.some((h) => TRUMP.has(h))) return 'trump';
  /* Every other key account, and a key wake: silent, as the owner asked. */
  if (f['keyPerson'] === true || f['what'] === 'key-wake') return null;
  return 'new';
}

/** The owner's @hawa account: hers, but not on the owner list (no Pot, alarms or calls). Sounds only. */
const SOUND_WALLETS: readonly string[] = ['CSYt9sY1nDqH5ag83U9YhmnT3XUvdu9rpNnFo9B9btKe'];
const OWNERS_KEEP_MS = 600_000;
let owners: { readonly atMs: number; readonly ids: ReadonlySet<string> } | null = null;

/** Whether this person is one of the owner's accounts (read at most every ten minutes). */
export async function isOwnerAccount(db: Db, wallets: readonly string[], userId: string, nowMs: number): Promise<boolean> {
  if (owners === null || nowMs - owners.atMs > OWNERS_KEEP_MS) {
    try {
      owners = { atMs: nowMs, ids: new Set(await ownerIds(db, [...wallets, ...SOUND_WALLETS])) };
    } catch {
      return owners?.ids.has(userId) ?? false;
    }
  }
  return owners.ids.has(userId);
}
