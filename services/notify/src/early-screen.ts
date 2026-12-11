/**
 * THE EARLY PICK'S PUSH, SCREENED AS EVERY OTHER COIN PUSH IS (push-screens.ts), at the one deliverer.
 *
 * The early pick (services/runner work/early-pick.ts, Policy.oneCoin.early) is decided in the runner and queues its
 * `coin_launched` for everyone straight into people.alert_queue. Every other coin push is screened where it is made
 * (launch.ts, comeback-push.ts, pvp-race-push.ts); this one never was. And it says the cap of a market reading up to
 * `oneCoin.early.readingWithinMs` (eight minutes) old. So a coin that had already crashed went to every phone at its
 * old price: $CHILLBORN (11 Dec 14:04, "$14.4K", at $1.6K since 14:03 when its 25-wallet bundle sold out) and $ASTRA
 * (11 Dec 21:00, "$19K", at $1.6K since 20:58 when its creator sold 42 SOL) — the owner: "obvious scams".
 *
 * Here, once per coin, before anything is claimed: the chart must be live (`chainDown`), the screens must pass
 * (`screenPush`, the same function and policy as the launch push), and the cap said is our own trades' when fresh,
 * which must be at least `launch.minPushCapUsd` as the launch push's must. A coin that fails is dropped unclaimed:
 * nobody's phone gets it, nothing is listed, and the launch push may still take the coin later through its own
 * screens and young hold. Replayed on the 32 early-pick pushes of 6-11 Dec: refuses 8 (7 already under half their
 * pushed cap, and $HOT's 40-85 SOL creator), none of which ran; keeps $WADDLE, $PURRBED, $IMFINE, $Orion, $NEBULA,
 * $s/acc, $MESSYLOIS and $Smug.
 *
 * Why at the deliverer and not in the runner: the screens and their reads (store 0196-0206, granted to the notify
 * role) live here, and a second copy in the runner would drift from the one the owner's replays judged.
 *
 * ★ ONE VERDICT PER COIN. One early pick is ~145 queue rows, which can span delivery passes. The verdict is kept for
 * `KEEP_MS` so every person gets the same answer; a later price never splits one push into some sent, some not.
 *
 * What breaks if changed carelessly: claiming before screening (a refused coin would be spent for everyone and the
 * launch push could never send it), or sending when the chart is down (the screens judge nothing then, the outage
 * rule of policy.v282).
 */

import type { NotifyPolicy } from '@insidor/contracts/policy.ts';

import type { Db, EarlyScreen, EarlyVerdict } from './deliver.ts';
import { chainDown, newestCandleMs, NO_FACTS, screenFacts, screenPush, type ScreenRefusal } from './push-screens.ts';

/** How long a coin's verdict stands: longer than one early pick's rows take to deliver, shorter than a second pick of it. */
const KEEP_MS = 600_000;

/** The verdict on one coin, from its facts: pure, for the tests. */
export function earlyVerdict(down: boolean, refused: ScreenRefusal | null, capUsd: number | null, minPushCapUsd: number): EarlyVerdict {
  if (down) return { kind: 'drop', why: 'chart_down' };
  if (refused !== null) return { kind: 'drop', why: refused };
  if (capUsd !== null && capUsd < minPushCapUsd) return { kind: 'drop', why: 'under_floor' };
  return { kind: 'send', capUsd };
}

/** The screen the deliverer asks, reading the same facts as the launch push, one verdict per coin for `KEEP_MS`. */
export function earlyScreen(db: Db, policy: NotifyPolicy, now: () => number, log?: (msg: string, f: Record<string, unknown>) => void): EarlyScreen {
  const kept = new Map<string, { readonly atMs: number; readonly verdict: EarlyVerdict }>();
  return async (address, cardCapUsd) => {
    const nowMs = now();
    for (const [a, k] of kept) if (nowMs - k.atMs > KEEP_MS) kept.delete(a);
    const hit = kept.get(address);
    if (hit !== undefined) return hit.verdict;
    const L = policy.launch;
    const down = chainDown(await newestCandleMs(db, log), nowMs, L.screens.outageHold);
    const facts = down ? NO_FACTS : ((await screenFacts(db, [address], nowMs, L.screens, log)).get(address) ?? NO_FACTS);
    const screen = down ? { refused: null, capUsd: cardCapUsd } : screenPush(facts, cardCapUsd, nowMs, L.screens);
    const verdict = earlyVerdict(down, screen.refused, screen.capUsd, L.minPushCapUsd);
    kept.set(address, { atMs: nowMs, verdict });
    log?.(verdict.kind === 'send' ? 'early pick push screened: sent' : 'early pick push screened out', {
      address,
      why: verdict.kind === 'drop' ? verdict.why : null,
      cardCapUsd,
      capUsd: verdict.kind === 'send' ? verdict.capUsd : null,
      tradeCapUsd: facts.tradeCapUsd,
      lastTradeCapUsd: facts.lastTradeCapUsd,
    });
    return verdict;
  };
}
