/**
 * SOL THIS PHONE JUST MOVED BETWEEN TWO OF THE PERSON'S WALLETS, SHOWN AT ONCE (the owner, 2026-11-28: after a withdrawal
 * from the pot "portfolio value doesn't auto-update. I need it updating instantly").
 *
 * When a deposit into the pot or a withdrawal from it is taken by the network, its amount is noted here against both
 * wallets: minus on the one it left, plus on the one it reached. The Wallet and the Pot add it to what they show at once,
 * and read both wallets again, asking the read service past its kept answer (`fresh`), at 2, 6, 15 and 35 seconds.
 *
 * ★ A NOTE IS DROPPED THE MOMENT A READ SHOWS THE MOVE, never later: each screen reports the balance it read
 * (`reportBalance`), and a note goes as soon as that balance differs from the one before the move, so the move is never
 * counted twice. A note no read has confirmed in a minute is dropped too, so a move that failed on chain is not shown
 * for long. Only moves this phone made are noted; nothing is guessed about anyone else's.
 *
 * What breaks if changed carelessly: dropping notes on time alone would add the move twice for every read that lands
 * before the time is up; never dropping them would keep a failed move on screen.
 */

import { useSyncExternalStore } from 'react';

interface Note {
  readonly address: string;
  readonly delta: number;
  /** The wallet's balance as last read before the move; null when none was read. */
  readonly baseline: number | null;
  readonly at: number;
}

/** Reads again after a move at these times; the last is past the read service's kept answer anyway. */
const RE_READ_MS = [2_000, 6_000, 15_000, 35_000] as const;
/** A note older than this is dropped, confirmed or not. */
const NOTE_FOR_MS = 60_000;
/** A fresh read is asked for this long after a move. */
const FRESH_FOR_MS = 40_000;

let notes: Note[] = [];
const lastRead = new Map<string, number>();
let version = 0;
const listeners = new Set<() => void>();
const bump = () => {
  version += 1;
  for (const l of listeners) l();
};
/** A later bump that never holds a process open (tests run in Node; on the phone it is an ordinary timer). */
const later = (ms: number) => {
  const t = setTimeout(bump, ms) as unknown as { unref?: () => void };
  t.unref?.();
};

/** SOL moved from one wallet to another and the network took it. */
export function noteMove(from: string, to: string, lamports: number): void {
  const at = Date.now();
  notes = [
    ...notes,
    { address: from, delta: -lamports, baseline: lastRead.get(from) ?? null, at },
    { address: to, delta: lamports, baseline: lastRead.get(to) ?? null, at },
  ];
  bump();
  for (const ms of RE_READ_MS) later(ms);
  later(NOTE_FOR_MS + 1);
}

/** A screen read this wallet's SOL: notes the read already shows are dropped. */
export function reportBalance(address: string, lamports: number): void {
  lastRead.set(address, lamports);
  const before = notes.length;
  notes = notes.filter((n) => n.address !== address || (n.baseline !== null && n.baseline === lamports));
  if (notes.length !== before) bump();
}

/** What to add to this wallet's last read: moves made from this phone that no read has shown yet. */
export function pendingDelta(address: string, now = Date.now()): number {
  return notes.reduce((sum, n) => (n.address === address && now - n.at < NOTE_FOR_MS ? sum + n.delta : sum), 0);
}

/** Whether the next read of this wallet should go past the read service's kept answer. */
export function freshWanted(address: string, now = Date.now()): boolean {
  return notes.some((n) => n.address === address && now - n.at < FRESH_FOR_MS);
}

/** Changes on every note and every re-read time after one: a screen reloads its wallets when it changes. */
export function useMoves(): number {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => version,
    () => version,
  );
}

/** For tests: forget everything. */
export function resetMoves(): void {
  notes = [];
  lastRead.clear();
  version = 0;
}
