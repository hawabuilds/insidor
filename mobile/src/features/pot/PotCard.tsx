/**
 * THE WALLET TAB'S WALLET | POT SWITCH (design A, the owner, 2026-11-28), in the middle of the tab's top bar.
 * It flips which half of the tab is shown, in place (features/portfolio wallet-or-pot.ts), so the bar and its
 * buttons never move between the two. A green dot on Pot while auto-buy is on. Drawn only when
 * the alert service says this person may have a pot (shared/pot.ts `allowed`); for everyone else it
 * renders nothing at all.
 *
 * Its own file so the Portfolio screen gains one line, and the rule "nothing pot-related unless
 * allowed" lives in one place for the switch.
 *
 * What breaks if changed carelessly: reading the config is what makes the switch appear; it is read
 * once per app start (shared/pot.ts `loadConfig`), so a switch that read it on every render would ask
 * the alert service for it on every Portfolio repaint.
 */

import { useEffect } from 'react';

import { usePot } from '../../shared/pot.ts';
import { showHalf, useHalf } from '../portfolio/wallet-or-pot.ts';
import s from './pot.module.css';

export function PotCard() {
  const store = usePot();
  const half = useHalf();
  useEffect(() => {
    void store.loadConfig();
  }, [store]);
  if (!store.allowed()) return null;
  const on = store.read()?.pot?.isOn === true;
  /* ★ Flips the half of the Wallet tab in place (wallet-or-pot.ts): no page change, so the top bar never moves. */
  return (
    <div className={s['walletSwitch']}>
      <div className={s['switch']} role="group" aria-label="Wallet or pot">
        <button type="button" aria-pressed={half === 'wallet'} className={half === 'wallet' ? s['switchOn'] : ''} onClick={() => showHalf('wallet')}>Wallet</button>
        <button type="button" aria-pressed={half === 'pot'} className={half === 'pot' ? s['switchOn'] : ''} onClick={() => showHalf('pot')}>{on ? <i className={s['live']} /> : null}Pot</button>
      </div>
    </div>
  );
}
