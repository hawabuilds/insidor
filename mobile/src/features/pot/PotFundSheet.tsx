/**
 * ADD FUNDS AND WITHDRAW for the pot: an ordinary SOL send, built unsigned and simulated by the
 * trade service (`POST /transfer`, as SendSheet.tsx does), and signed on the phone only if the
 * simulation passed. Adding is signed by the person's main wallet into the pot; withdrawing is
 * signed BY THE POT, by name (the wallet port's `signAndSendTransactionFrom`), back to the main
 * wallet and nowhere else: the sheet has no "to" box.
 *
 * Its own file because both directions are one form with one outcome line, and keeping the
 * destination fixed in code is the point: a typed address here would turn the pot's withdrawal
 * into a send to anyone.
 *
 * ★ "WITHDRAW ALL" KEEPS 0.001 SOL. A signature costs about 0.000005 SOL, and the network refuses
 * a send that leaves a wallet below its rent floor, so the whole balance cannot be sent; the sheet
 * says so rather than failing at the network. (pot-format.ts KEEP_FOR_FEES_LAMPORTS.)
 *
 * What breaks if changed carelessly: the `wallet` of the transfer must be the wallet that signs.
 * A withdrawal built from the main wallet but signed by the pot (or the reverse) fails at the
 * network after the person approved it.
 */

import { useState } from 'react';

import { buildTransfer } from '../../shared/api/index.ts';
import { noteMove } from '../../shared/money-moves.ts';
import { useWallet } from '../../shared/wallet.tsx';
import { Sheet, SheetBody, SheetFoot, SheetHead } from '../../shared/ui/Sheet.tsx';
import { confirmBuilt, fromBase64, type ConfirmOutcome } from '../trade/order-flow.ts';
import { depositWrapLamports, KEEP_FOR_FEES_LAMPORTS, lamportsOf, solOf, withdrawAllLamports } from './pot-format.ts';
import s from './pot.module.css';

/** Quick amounts for adding, in lamports: the pot's own buy sizes are small. */
const ADD_CHOICES = [50_000_000, 100_000_000, 250_000_000] as const;

export function PotFundSheet({ direction, potAddress, potLamports, potNative = null, onClose, onMoved }: {
  readonly direction: 'add' | 'withdraw';
  readonly potAddress: string;
  /** The pot's SOL as last read, for "Withdraw all"; null when it could not be read. */
  readonly potLamports: number | null;
  /** The pot's plain SOL, which pays network fees; a deposit tops it up to FEE_RESERVE_LAMPORTS before wrapping the rest. */
  readonly potNative?: number | null;
  readonly onClose: () => void;
  /** A move was sent: which way and how much, so the pot can say it is on its way before the balance is read again. */
  readonly onMoved: (moved: { readonly direction: 'add' | 'withdraw'; readonly lamports: number }) => void;
}) {
  const { wallet, state } = useWallet();
  const [text, setText] = useState('');
  const [outcome, setOutcome] = useState<ConfirmOutcome | 'working' | null>(null);
  if (state.kind !== 'connected' || wallet === null) return null;
  const main = state.account;
  const adding = direction === 'add';
  const signFromPot = wallet.signAndSendTransactionFrom;
  const lamports = lamportsOf(text);
  const all = potLamports === null ? null : withdrawAllLamports(potLamports);

  const move = async (amount: number) => {
    setOutcome('working');
    try {
      /* ★ A deposit arrives wrapped, but for what tops the pot's plain SOL up to the fee reserve (pot-format.ts
         depositWrapLamports): every pot trade pays with wrapped SOL, and the pot's signer may not wrap (its limits cannot
         allow that step alone), so the deposit does it under your own one signature. A withdrawal unwraps first, so all
         of it comes back. None of this is shown: the pot is one balance in dollars. */
      const built = () => buildTransfer(adding
        ? { wallet: main, to: potAddress, mint: null, amount: String(amount), wrap: String(depositWrapLamports(amount, potNative)) }
        : { wallet: potAddress, to: main, mint: null, amount: String(amount), unwrap: true });
      const signAndSend = adding ? (p: Uint8Array) => wallet.signAndSendTransaction(p) : (p: Uint8Array) => (signFromPot === undefined ? Promise.resolve({ kind: 'unavailable' as const }) : signFromPot.call(wallet, potAddress, p));
      const done = await confirmBuilt(built, { signAndSend, decode: fromBase64 });
      setOutcome(done);
      if (done.kind === 'sent') {
        /* ★ Both wallets show the move at once and read again past the kept answer (shared/money-moves.ts). */
        noteMove(adding ? main : potAddress, adding ? potAddress : main, amount);
        onMoved({ direction, lamports: amount });
      }
    } catch {
      setOutcome({ kind: 'failed' });
    }
  };

  const title = adding ? 'Add funds' : 'Withdraw';
  return (
    <Sheet label={title} onClose={onClose} fit>
      <SheetHead title={title} />
      <SheetBody>
        {outcome !== null && outcome !== 'working' ? (
          <p className={s['sheetLine']}>
            {outcome.kind === 'sent' ? <a href={`https://solscan.io/tx/${outcome.ref}`} target="_blank" rel="noopener noreferrer">{adding ? 'Sent to your pot.' : 'Sent to your wallet.'} See the transaction</a>
              : outcome.kind === 'blocked' ? `Nothing was signed. ${outcome.why}`
              : outcome.kind === 'refused' ? 'You declined. Nothing was sent.'
              : outcome.kind === 'not-sent' ? outcome.why
              : outcome.kind === 'unavailable' ? "This wallet can't sign for the pot here. Nothing was sent."
              : 'Something went wrong signing. Nothing was sent.'}
          </p>
        ) : (
          <>
            <p className={s['sheetLine']}>{adding ? 'SOL moves from your Insidor wallet into the pot. The pot buys from it.' : 'SOL moves from the pot back to your Insidor wallet.'}</p>
            <div className={s['inline']}>
              <input className={s['input']} inputMode="decimal" autoComplete="off" placeholder="0.1" aria-label="Amount in SOL" value={text} onChange={(e) => setText(e.target.value)} />
              <span className={s['unit']}>SOL</span>
            </div>
            <div className={s['chips']} style={{ marginTop: 12 }}>
              {adding
                ? ADD_CHOICES.map((c) => <button key={c} type="button" className={`${s['chip']} ${lamports === c ? s['chipOn'] : ''}`} onClick={() => setText(solOf(c))}>{solOf(c)}</button>)
                : all !== null ? <button type="button" className={`${s['chip']} ${lamports === all ? s['chipOn'] : ''}`} onClick={() => setText(solOf(all))}>Withdraw all</button> : null}
            </div>
            {!adding ? <p className={s['note']}>Withdraw all keeps {solOf(KEEP_FOR_FEES_LAMPORTS)} SOL in the pot for the network fee. Coins the pot holds stay in it.</p> : null}
            {outcome === 'working' ? <p className={s['note']}>Checking the transfer, then asking your wallet to sign.</p> : null}
          </>
        )}
      </SheetBody>
      <SheetFoot>
        {outcome === null && lamports !== null && lamports > 0 ? (
          <button type="button" className={s['primary']} onClick={() => void move(lamports)}>{adding ? `Add ${solOf(lamports)} SOL` : `Withdraw ${solOf(lamports)} SOL`}</button>
        ) : outcome !== null && outcome !== 'working' ? (
          <button type="button" className={s['secondary']} onClick={onClose}>Done</button>
        ) : null}
      </SheetFoot>
    </Sheet>
  );
}
