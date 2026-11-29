/**
 * WHICH HALF OF THE WALLET TAB IS SHOWN: your wallet or your pot (the owner, 2026-11-28: "when I switch between
 * wallet and pot … things are jumping up and down … icons and buttons shouldn't be moving").
 *
 * The pot is a view of the Wallet tab, not a page of its own: the top bar (your picture, the Wallet | Pot switch,
 * the bell and the gear) stays drawn and only what is under it changes, so nothing above the fold moves when the
 * switch is tapped. One small store, so the switch, the tab and the old #/pot link (PotScreen.tsx, which now
 * only selects the pot and opens the tab) agree.
 *
 * What breaks if changed carelessly: kept in memory for the app's life, not per visit, so coming back to the tab
 * shows the half you left; a value kept on the phone across starts would open the pot for someone the server has
 * since stopped allowing one.
 */

import { useSyncExternalStore } from 'react';

export type WalletHalf = 'wallet' | 'pot';

let half: WalletHalf = 'wallet';
const listeners = new Set<() => void>();

export function showHalf(next: WalletHalf): void {
  if (next === half) return;
  half = next;
  for (const l of listeners) l();
}

export function useHalf(): WalletHalf {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => half,
    () => half,
  );
}
