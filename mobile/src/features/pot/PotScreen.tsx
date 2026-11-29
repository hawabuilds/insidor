/**
 * THE POT SCREEN (`#/pot`, the owner, 2026-11-28): a second wallet of the person's own that buys
 * every coin Insidor pushes them with a preset amount, and sells by take-profit steps they set
 * ("sell 50% at 1.5x, rest at 3x").
 *
 * ★ ONE PHONE SCREEN, NOT A LONG FORM (the owner, 2026-11-28: "user-friendly and without having to scroll a
 * lot … iPhone friendly"). Top to bottom: the balance with what the pot has made, the On switch with Add
 * funds and Withdraw, the rules as ONE row that opens a sheet to change them, and what it bought as one
 * short row a coin that opens to its details on a tap. Nothing a person checks often is below a fold.
 *
 * The buying and selling are the server's (services/notify, under a signer the person granted on
 * this wallet only); this screen makes the wallet, moves SOL in and out, saves the settings, and
 * reads what happened every 10 seconds while it is on screen and the app is in front.
 *
 * ★ NOTHING UNLESS ALLOWED. The alert service's config says whether this person may have a pot;
 * until it says yes the screen shows one line and no control. A server not set up with a signer
 * says so instead of offering a Create button that cannot work.
 *
 * ★ FACTS, NEVER FILLERS. A coin with no recent trades has no cap now: a dash, with the words, never
 * $0 or 0x. A profit is shown once every coin bought has been sold; before that, the SOL back so far.
 * A buy that was not made says why in the server's plain words.
 *
 * ★ NO DISABLED BUTTON (the screen rule). Settings that cannot be saved say why where the Save
 * button would be; a wallet that cannot sign for the pot shows no Withdraw.
 *
 * What breaks if changed carelessly: the On switch saves the SAVED settings with `isOn` flipped,
 * never the draft being edited, so switching on cannot also save half-typed steps. Amounts are
 * lamports, whole numbers; every choice comes from the server's config, which checks each again.
 */

import { useEffect, useMemo, useRef, useState } from 'react';

import { buildPotOnChain, buildTransfer, fetchPortfolio, fetchPotOnChain } from '../../shared/api/index.ts';
import { confirmBuilt, fromBase64 } from '../trade/order-flow.ts';
import { pendingDelta, reportBalance, useMoves } from '../../shared/money-moves.ts';
import { useLoad, useNow } from '../../shared/hooks.ts';
import { replaceTo } from '../../shared/nav.ts';
import { pot as potStore, usePot, type Pot, type PotChoices, type PotPosition, type PotSettings, type Rung, type RungKind } from '../../shared/pot.ts';
import { hrefFor } from '../../shared/route.ts';
import { useScreenActive } from '../../shared/screen-active.ts';
import { formatDuration } from '../../shared/format/duration.ts';
import { useCopied } from '../../shared/useCopied.ts';
import { useWallet } from '../../shared/wallet.tsx';
import { useToast } from '../../shared/ui/ComingSoon.tsx';
import { CoinLogo } from '../../shared/ui/CoinLogo.tsx';
import { BoltIcon, CheckIcon, LockIcon, ChevronIcon, CloseIcon, CopyIcon, GearIcon, PlusIcon, WalletIcon } from '../../shared/ui/icons.tsx';
import { Sheet, SheetBody, SheetFoot, SheetHead } from '../../shared/ui/Sheet.tsx';
import {
  amountProblem, buyWords, capText, flipRung, isBought, lamportsBack, lamportsOf, resultOf, nextRung,
  profitLamports, rungProblem, rungsSummary, rungValue, sellWords, signedSol, solOf, totalMade, isOpen, madeLine, rungLabel, statusWords, FEE_RESERVE_LAMPORTS, CLOSE_RUNG,
} from './pot-format.ts';
import { showHalf } from '../portfolio/wallet-or-pot.ts';
import { PotFundSheet } from './PotFundSheet.tsx';
import s from './pot.module.css';

const POLL_MS = 10_000;
/** The balance is read every third poll: a wallet read prices every coin it holds. */
const BALANCE_EVERY = 3;
const LAMPORTS = 1_000_000_000;
/** Wrapped SOL's address: the pot keeps part of its SOL in it for coins on a pool. */
const WRAPPED_SOL = 'So11111111111111111111111111111111111111112';
/** Plain SOL above the fee reserve is wrapped once it is at least this much, so a fee's worth of dust never asks for a signature. */
const WRAP_AT_LEAST_LAMPORTS = 10_000_000;
/** A wrap is tried at most this often, so a refused or failed one is not retried on every read. */
const WRAP_TRY_EVERY_MS = 60_000;
/** A coin's price older than this is shown with its age. */
const PRICE_OLD_AFTER_MS = 5 * 60_000;

/** "+1.78", "−0.173": a signed SOL amount at `places` decimals, with a true minus sign. */
const signed = (lamports: number, places: number) => `${lamports >= 0 ? '+' : '−'}${(Math.abs(lamports) / LAMPORTS).toFixed(places)}`;
/** A wallet read's own dollars over its own SOL; null without both. */
function usdPerSolOf(p: { readonly kind: string; readonly totalUsd?: { readonly known: boolean; readonly amount?: number }; readonly totalSol?: { readonly known: boolean; readonly amount?: number } } | null): number | null {
  if (p === null || p.kind !== 'read' || p.totalUsd?.known !== true || p.totalSol?.known !== true) return null;
  const usd = p.totalUsd.amount ?? 0;
  const sol = p.totalSol.amount ?? 0;
  return sol > 0 ? usd / sol : null;
}
/** "$29.07": dollars to the cent. */
const usdText = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** "+$1.78", "−$0.17". */
const signedUsd = (n: number) => `${n >= 0 ? '+' : '−'}${usdText(Math.abs(n))}`;
/** Lamports in dollars at the pot's own rate, or in SOL when no rate is read (never a made-up price). */
const money = (lamports: number, usdPerSol: number | null) => (usdPerSol === null ? `${solOf(lamports)} SOL` : usdText((lamports / LAMPORTS) * usdPerSol));
const signedMoney = (lamports: number, usdPerSol: number | null) => (usdPerSol === null ? `${signed(lamports, 3)} SOL` : signedUsd((lamports / LAMPORTS) * usdPerSol));
/** "$29.07" with its cents quiet, as the Wallet half writes a balance. */
function UsdValue({ usd }: { usd: number }) {
  const t = usdText(usd);
  return <>{t.slice(0, -2)}<span className={s['tail']}>{t.slice(-2)}</span></>;
}
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
const errorWords = (e: unknown, fallback: string) => (e instanceof Error && e.message !== '' ? e.message : fallback);

/** The old #/pot address (a push, a shared link): select the pot half and open the Wallet tab, where the pot lives now. */
export function PotScreen() {
  useEffect(() => {
    showHalf('pot');
    replaceTo({ screen: 'portfolio' });
  }, []);
  return null;
}

/**
 * The pot, as the Wallet tab's second half under its shared top bar (features/portfolio WalletA.tsx): the badge
 * in test mode, the pot itself, and its rules sheet, opened from the auto-buy row.
 */
export function PotPanel() {
  const store = usePot();
  useEffect(() => {
    void store.loadConfig();
  }, [store]);
  const config = store.config();
  const mine = store.read()?.pot ?? null;
  const [rules, setRules] = useState(false);
  if (config === null || !config.allowed) return <div className={s['page']}><div className={s['center']}>{config === null ? 'Reading your pot' : 'The pot is not open to you yet.'}</div></div>;
  return (
    <div className={s['page']}>
      {config.mode === 'dry' ? <p className={s['badge']}>Test mode: nothing is sent</p> : null}
      <PotBody onRules={() => setRules(true)} />
      {rules && mine !== null ? <RulesSheet key={mine.address} mine={mine} choices={config.choices} onClose={() => setRules(false)} /> : null}
    </div>
  );
}

function PotBody({ onRules }: { onRules: () => void }) {
  const store = usePot();
  const config = store.config();
  const read = store.read();
  const active = useScreenActive();
  const [readFailed, setReadFailed] = useState(false);
  const [balanceTick, setBalanceTick] = useState(0);
  /* The same wallet read the overview makes (one key, one cache): its dollars over its SOL is the rate the rows use. */
  const potAddress = read?.pot?.address ?? null;
  const [potWallet] = useLoad(`wallet:${potAddress ?? 'none'}`, (signal) => (potAddress === null ? Promise.resolve(null) : fetchPortfolio(potAddress, '24h', signal)), 'phone');

  /* Read every 10 s while on screen and the app is in front; at once on coming back. */
  useEffect(() => {
    if (!active) return;
    let n = 0;
    const tick = () => {
      if (document.visibilityState !== 'visible') return;
      potStore.refresh().then(() => setReadFailed(false), () => setReadFailed(true));
      n += 1;
      if (n % BALANCE_EVERY === 0) setBalanceTick((t) => t + 1);
    };
    tick();
    const timer = window.setInterval(tick, POLL_MS);
    const onShow = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onShow);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onShow);
    };
  }, [active]);

  if (config === null) return null;
  if (read === null) return <div className={s['center']}>{readFailed ? "Couldn't read your pot just now. Trying again." : 'Reading your pot'}</div>;
  if (read.pot === null) return <EmptyPot />;
  return (
    <>
      <Overview mine={read.pot} positions={read.positions} tick={balanceTick} onMoved={() => setBalanceTick((t) => t + 1)} />
      <AutoRow mine={read.pot} onRules={onRules} />
      <OnChainRow mine={read.pot} perDay={config.perDay} />
      <Positions positions={read.positions} rungs={read.pot.rungs} usdPerSol={usdPerSolOf(potWallet.state === 'ready' ? potWallet.value : null)} />
      {readFailed ? <p className={s['note']}>Couldn't read your pot just now. Showing the last read.</p> : null}
    </>
  );
}

/* ── 1. making the pot ─────────────────────────────────────────────────── */

/**
 * Making the pot, from whichever control is tapped first before there is one (Deposit, the switch, the gear):
 * the wallet makes a second wallet of the person's own and adds our signer with its limits, and the server
 * checks it is theirs. Before the server's signing is set up, each of those says so instead.
 */
function useMakePot(): { readonly working: boolean; run(): Promise<void> } {
  const store = usePot();
  const { wallet } = useWallet();
  const toast = useToast();
  const [working, setWorking] = useState(false);
  const run = async () => {
    const config = store.config();
    if (working || config === null) return;
    if (config.signerId === null || config.limitsId === null) {
      toast("The pot isn't open yet", 'It opens as soon as its signing is switched on.');
      return;
    }
    if (wallet?.createPot === undefined) {
      toast("Your wallet can't make a pot here", 'Sign in with your Insidor wallet.');
      return;
    }
    setWorking(true);
    const made = await wallet.createPot({ signerId: config.signerId, limitsId: config.limitsId });
    if (made.kind !== 'created') {
      setWorking(false);
      if (made.kind === 'refused') toast('No pot made', 'You closed the window.');
      else toast("Couldn't make the pot", 'Try again in a moment.');
      return;
    }
    try {
      await potStore.register(made.account);
      await potStore.refresh().catch(() => undefined);
      toast('Pot made', 'Add SOL to it, then switch auto-buy on.');
    } catch (e) {
      toast("Couldn't set up the pot", errorWords(e, 'Try again in a moment.'));
    }
    setWorking(false);
  };
  return { working, run };
}

/** Before there is a pot: design A whole, at zero. Deposit, the switch and the gear each make the pot first. */
function EmptyPot() {
  const make = useMakePot();
  const [range, setRange] = useState<RangeName>('3d');
  const [tab, setTab] = useState<'open' | 'closed'>('open');
  return (
    <>
      <div className={s['hero']}>
        <span className={s['heroLabel']}>Pot value</span>
        <div className={s['heroValue']}>0.00<span className={s['tail']}>00</span><span className={s['heroUnit']}>SOL</span></div>
        <div className={s['heroRow']}>
          <span className={s['heroNote']}>Nothing bought yet</span>
          <span className={s['ranges']} role="group" aria-label="Range">
            {RANGES.map(([name]) => <button key={name} type="button" aria-pressed={name === range} className={name === range ? s['rangeOn'] : ''} onClick={() => setRange(name)}>{name}</button>)}
          </span>
        </div>
      </div>
      <div className={s['chartEmpty']}>Your pot's first buy starts the line here.</div>

      <div className={s['cashRow']}>
        <span className={s['tile']}><WalletIcon size={18} /></span>
        <span className={s['cashText']}>
          <span>Cash in the pot</span>
          <b>0 SOL</b>
        </span>
        <button type="button" className={s['depositPill']} onClick={() => void make.run()}>{make.working ? 'Making' : 'Deposit'}</button>
      </div>

      <div className={s['autoRow']}>
        <span className={`${s['tile']} ${s['tileBrand']}`}><BoltIcon size={18} /></span>
        <button type="button" className={s['autoText']} onClick={() => void make.run()}>
          <b>Auto-buy every push</b>
          <span>Then sells at the targets you set</span>
        </button>
        <button type="button" className={s['toggle']} role="switch" aria-checked={false} aria-label="Auto-buy every push" onClick={() => void make.run()}><i /></button>
      </div>

      <div className={s['posTitle']}>
        <b>Positions <span>0</span></b>
        <span className={s['tabs']} role="group" aria-label="Positions shown">
          <button type="button" aria-pressed={tab === 'open'} className={tab === 'open' ? s['tabOn'] : ''} onClick={() => setTab('open')}>Open 0</button>
          <button type="button" aria-pressed={tab === 'closed'} className={tab === 'closed' ? s['tabOn'] : ''} onClick={() => setTab('closed')}>Closed 0</button>
        </span>
      </div>
      <p className={s['note']}>{tab === 'open' ? 'Nothing yet. With auto-buy on, the next coin Insidor pushes you is bought here.' : 'Nothing sold yet.'}</p>
    </>
  );
}

/* ── 2. the value, its record, and moving SOL in and out ───────────────── */

const RANGES = [['24h', 86_400_000], ['3d', 259_200_000], ['7d', 604_800_000], ['All', Infinity]] as const;
type RangeName = (typeof RANGES)[number][0];

/** The pot's value: four places, the last two quiet, as the trading apps write a balance. */
function ValueText({ sol }: { sol: number }) {
  const t = sol.toFixed(4);
  return <>{t.slice(0, -2)}<span className={s['tail']}>{t.slice(-2)}</span></>;
}

/** What the pot has made over the range: its own buys and sells (pot-format.ts madeLine), drawn to scale, the last point marked. */
function MadeChart({ points }: { points: readonly (readonly [number, number])[] }) {
  if (points.length < 2) return <div className={s['chartEmpty']}>The line starts with the pot's first buy.</div>;
  const W = 358;
  const H = 112;
  const t0 = points[0]![0];
  const t1 = points[points.length - 1]![0];
  const vs = points.map((p) => p[1]);
  const lo = Math.min(...vs);
  const hi = Math.max(...vs);
  const x = (t: number) => (t1 === t0 ? W - 22 : ((t - t0) / (t1 - t0)) * (W - 22));
  const y = (v: number) => (hi === lo ? H / 2 : H - 8 - ((v - lo) / (hi - lo)) * (H - 16));
  const d = points.map((p, k) => `${k === 0 ? 'M' : 'L'}${x(p[0]).toFixed(1)} ${y(p[1]).toFixed(1)}`).join(' ');
  const last = points[points.length - 1]!;
  const up = last[1] >= points[0]![1];
  return (
    <svg className={s['chart']} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="What the pot has made over time">
      <path d={d} fill="none" stroke={up ? 'var(--up)' : 'var(--down)'} strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      <circle cx={x(last[0])} cy={y(last[1])} r="4" fill={up ? 'var(--up)' : 'var(--down)'} />
    </svg>
  );
}

function Overview({ mine, positions, tick, onMoved }: { mine: Pot; positions: readonly PotPosition[]; tick: number; onMoved: () => void }) {
  const { wallet } = useWallet();
  const { copied, copy } = useCopied();
  const now = useNow();
  const [sheet, setSheet] = useState<'add' | 'withdraw' | null>(null);
  const [range, setRange] = useState<RangeName>('3d');
  const [data, reload] = useLoad(`wallet:${mine.address}`, (signal) => fetchPortfolio(mine.address, '24h', signal), 'phone');
  /* ★ Read again on the 30 s poll's third tick, and on every re-read time after this phone moved SOL in or out (shared/money-moves.ts). */
  const moves = useMoves();
  useEffect(() => {
    if (tick > 0 || moves > 0) reload();
  }, [tick, moves, reload]);
  const portfolio = data.state === 'ready' ? data.value : null;
  /* ★ ONE READ FOR EVERY NUMBER (the owner, 2026-11-28: the cash moved at once but the pot value only after reopening).
     The cash, the value and the dollars all come from the one wallet read, whose holdings carry the pot's wrapped SOL:
     a second read of it from the chain ran ahead of the wallet read, said the move had landed, and the value went back
     to the kept total from before it. */
  const read = portfolio?.kind === 'read' ? portfolio : null;
  const native = read !== null && read.solBalance.known ? Math.round(read.solBalance.amount * LAMPORTS) : null;
  const wrappedHolding = read?.holdings.find((h) => h.address === WRAPPED_SOL) ?? null;
  const wrappedLamports = read === null ? null : wrappedHolding === null ? 0 : Number(wrappedHolding.amount);
  const readLamports = native === null || wrappedLamports === null ? native : native + wrappedLamports;
  useEffect(() => {
    if (readLamports !== null) reportBalance(mine.address, readLamports);
  }, [readLamports, mine.address]);
  /* ★ IN DOLLARS (the owner, 2026-11-28: "they can see the pot value in dollars … they don't need to know the difference").
     The pot's wrapped SOL is priced and counted in the wallet read's total like any coin; the rate is that read's own
     dollars over its own SOL, so no price is added here. With no rate read, amounts stay in SOL, never a guess. */
  const readUsd = read !== null && read.totalUsd.known ? read.totalUsd.amount : null;
  const readSol = read !== null && read.totalSol.known ? read.totalSol.amount : null;
  const usdPerSol = readUsd !== null && readSol !== null && readSol > 0 ? readUsd / readSol : null;
  /* ★ THE POT KEEPS ITS SOL READY TO TRADE (the owner's test buy, 2026-11-28: a pot holding 0.43 SOL plain could not buy, its
     SOL having come in unwrapped). Every pot trade pays with wrapped SOL and the pot's signer may not wrap, so whenever this
     screen reads more plain SOL than the fee reserve, the pot wraps the rest under its own owner's signature, with no window
     (the same signing a withdrawal uses). Once a minute at most, never while a move of this phone's is still settling. */
  const wrapTried = useRef(0);
  const signFromPot = wallet?.signAndSendTransactionFrom;
  useEffect(() => {
    if (native === null || signFromPot === undefined || pendingDelta(mine.address) !== 0) return;
    const spare = native - FEE_RESERVE_LAMPORTS;
    if (spare < WRAP_AT_LEAST_LAMPORTS || Date.now() - wrapTried.current < WRAP_TRY_EVERY_MS) return;
    wrapTried.current = Date.now();
    void (async () => {
      const built = () => buildTransfer({ wallet: mine.address, to: mine.address, mint: null, amount: String(spare), wrap: String(spare) });
      const done = await confirmBuilt(built, { signAndSend: (p: Uint8Array) => signFromPot.call(wallet, mine.address, p), decode: fromBase64 }).catch(() => null);
      if (done?.kind === 'sent') for (const ms of [3_000, 10_000]) window.setTimeout(reload, ms);
    })();
  }, [native, signFromPot, wallet, mine.address, reload]);
  /* A deposit or withdrawal the network took but no read shows yet, added at once to every number alike (shared/money-moves.ts). */
  const delta = pendingDelta(mine.address);
  const moved = delta / LAMPORTS;
  const totalSol = readSol === null ? null : Math.max(0, readSol + moved);
  const totalUsd = readUsd === null || usdPerSol === null ? readUsd : Math.max(0, readUsd + moved * usdPerSol);
  const lamports = readLamports === null ? null : Math.max(0, readLamports + delta);
  const canWithdraw = wallet?.signAndSendTransactionFrom !== undefined;
  const made = totalMade(positions, mine.rungs);
  const putIn = positions.reduce((sum, p) => sum + (isBought(p.outcome) && p.lamportsIn !== null ? p.lamportsIn : 0), 0);
  const line = madeLine(positions, mine.rungs, now);
  const span = RANGES.find((r) => r[0] === range)![1];
  const from = now - span;
  const before = line.filter((p) => p[0] <= from);
  const shown = span === Infinity ? line : [...(before.length > 0 ? [[from, before[before.length - 1]![1]] as const] : []), ...line.filter((p) => p[0] > from)];

  return (
    <>
      <div className={s['hero']}>
        <span className={s['heroLabel']}>Pot value</span>
        <div className={s['heroValue']}>{totalUsd === null ? (totalSol === null ? '—' : <><ValueText sol={totalSol} /><span className={s['heroUnit']}>SOL</span></>) : <UsdValue usd={totalUsd} />}</div>
        <div className={s['heroRow']}>
          {made.buys > 0 ? (
            <span className={s['heroMade']}>
              <b className={made.lamports >= 0 ? s['up'] : s['down']}>{signedMoney(made.lamports, usdPerSol)}</b>
              {putIn > 0 ? <span className={`${s['pctPill']} ${made.lamports >= 0 ? s['pctUp'] : s['pctDown']}`}>{made.lamports >= 0 ? '↑' : '↓'} {Math.abs(Math.round((made.lamports / putIn) * 100))}%</span> : null}
            </span>
          ) : <span className={s['heroNote']}>{data.state === 'failed' ? "Couldn't read the balance" : 'Nothing bought yet'}</span>}
          <span className={s['ranges']} role="group" aria-label="Range">
            {RANGES.map(([name]) => <button key={name} type="button" aria-pressed={name === range} className={name === range ? s['rangeOn'] : ''} onClick={() => setRange(name)}>{name}</button>)}
          </span>
        </div>
      </div>
      <MadeChart points={shown} />

      <div className={s['cashRow']}>
        <span className={s['cashText']}>
          <span>
            Cash in the pot
            <button type="button" className={s['copyAddr']} aria-label={copied ? 'Pot address copied' : 'Copy the pot address'} onClick={() => void copy(mine.address)}>
              {copied ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
            </button>
          </span>
          <b>{lamports === null ? (data.state === 'loading' ? 'Reading' : 'No balance read') : money(lamports, usdPerSol)}</b>
        </span>
        <button type="button" className={s['depositPill']} onClick={() => setSheet('add')}>Deposit</button>
        {canWithdraw ? <button type="button" className={s['withdrawPill']} onClick={() => setSheet('withdraw')}>Withdraw</button> : null}
      </div>

      {sheet === 'add' || sheet === 'withdraw' ? (
        <PotFundSheet
          direction={sheet}
          potAddress={mine.address}
          potLamports={lamports}
          potNative={native}
          onClose={() => setSheet(null)}
          /* The move itself is noted by the sheet (shared/money-moves.ts): shown at once here and on the Wallet, read again past the kept answer. */
          onMoved={() => onMoved()}
        />
      ) : null}
    </>
  );
}

/* ── 3. the settings ───────────────────────────────────────────────────── */

/** A step as it is being typed: the value stays text until it is saved. */
interface EditStep {
  readonly key: number;
  readonly kind: RungKind;
  readonly text: string;
  readonly sellPct: number;
}

let stepKeys = 0;
const toEdit = (r: Rung): EditStep => ({ key: (stepKeys += 1), kind: r.kind, text: String(r.at), sellPct: r.sellPct });
const settingsOf = (p: Pot): PotSettings => ({ isOn: p.isOn, buyLamports: p.buyLamports, maxCapUsd: p.maxCapUsd, slippageBps: p.slippageBps, rungs: p.rungs });

function RulesSheet({ mine, choices, onClose }: { mine: Pot; choices: PotChoices; onClose: () => void }) {
  const toast = useToast();
  const [amountText, setAmountText] = useState(solOf(mine.buyLamports));
  const [cap, setCap] = useState<number | null>(mine.maxCapUsd);
  const [slippage, setSlippage] = useState(mine.slippageBps);
  const [steps, setSteps] = useState<readonly EditStep[]>(() => mine.rungs.map(toEdit));
  const [saving, setSaving] = useState(false);

  const buyLamports = lamportsOf(amountText);
  const rungs: Rung[] | null = useMemo(() => {
    const out: Rung[] = [];
    for (const st of steps) {
      const at = rungValue(st.text, st.kind);
      if (at === null) return null;
      out.push({ kind: st.kind, at, sellPct: st.sellPct });
    }
    return out;
  }, [steps]);
  const problem = amountProblem(buyLamports, choices) ?? (rungs === null ? 'Type a number for each step.' : rungProblem(rungs, choices));
  const draft: PotSettings | null = problem === null && buyLamports !== null && rungs !== null ? { isOn: mine.isOn, buyLamports, maxCapUsd: cap, slippageBps: slippage, rungs } : null;
  const changed = draft === null || JSON.stringify(draft) !== JSON.stringify(settingsOf(mine));

  const save = async () => {
    if (draft === null || saving) return;
    setSaving(true);
    try {
      await potStore.save(draft);
      toast('Pot saved', rungsSummary(draft.rungs));
      onClose();
    } catch (e) {
      toast("Couldn't save the pot", errorWords(e, 'Try again in a moment.'));
    }
    setSaving(false);
  };
  const setStep = (key: number, next: Partial<EditStep>) => setSteps((all) => all.map((st) => (st.key === key ? { ...st, ...next } : st)));
  const flipKind = (st: EditStep, kind: RungKind) => {
    if (st.kind === kind) return;
    const at = rungValue(st.text, st.kind);
    if (at === null) return setStep(st.key, { kind });
    const r = flipRung({ kind: st.kind, at, sellPct: st.sellPct });
    setStep(st.key, { kind: r.kind, text: String(r.at) });
  };

  return (
    <Sheet label="Pot rules" onClose={onClose}>
      <SheetHead title="Pot rules" />
      <SheetBody>
      <div className={s['section']}>Each buy <em>{buyLamports === null ? '' : `${solOf(buyLamports)} SOL`}</em></div>
      <div className={s['group']}>
        <div className={s['pick']}>
          <div className={s['chips']}>
            {choices.amountsLamports.map((c) => (
              <button key={c} type="button" aria-pressed={c === buyLamports} className={`${s['chip']} ${c === buyLamports ? s['chipOn'] : ''}`} onClick={() => setAmountText(solOf(c))}>{solOf(c)}</button>
            ))}
          </div>
          <div className={s['inline']}>
            <input className={s['input']} inputMode="decimal" autoComplete="off" aria-label="SOL each buy" value={amountText} onChange={(e) => setAmountText(e.target.value)} />
            <span className={s['unit']}>SOL</span>
          </div>
          <p className={s['note']}>From {solOf(choices.minLamports)} to {solOf(choices.maxLamports)} SOL a buy.</p>
        </div>
      </div>

      <div className={s['section']}>Buy only below</div>
      <div className={s['group']}>
        <div className={s['pick']}>
          <div className={s['chips']}>
            <button type="button" aria-pressed={cap === null} className={`${s['chip']} ${cap === null ? s['chipOn'] : ''}`} onClick={() => setCap(null)}>No limit</button>
            {choices.capsUsd.map((c) => (
              <button key={c} type="button" aria-pressed={c === cap} className={`${s['chip']} ${c === cap ? s['chipOn'] : ''}`} onClick={() => setCap(c)}>{capText(c)}</button>
            ))}
          </div>
          <p className={s['note']}>A coin already worth more than this when it is pushed is not bought.</p>
        </div>
      </div>

      <div className={s['section']}>Max slippage</div>
      <div className={s['group']}>
        <div className={s['pick']}>
          <div className={s['seg']}>
            {choices.slippagesBps.map((b) => <button key={b} type="button" aria-pressed={b === slippage} className={b === slippage ? s['segOn'] : ''} onClick={() => setSlippage(b)}>{b / 100}%</button>)}
          </div>
          <p className={s['note']}>A buy or sell that would fill worse than this fails instead.</p>
        </div>
      </div>

      <div className={s['section']}>Take profit <em>{steps.length} of {choices.maxRungs}</em></div>
      <div className={s['group']}>
        <div className={s['pick']}>
          {steps.map((st) => (
            <div key={st.key} className={s['rung']}>
              <div className={s['seg']}>
                <button type="button" aria-pressed={st.kind === 'x'} className={st.kind === 'x' ? s['segOn'] : ''} onClick={() => flipKind(st, 'x')}>X</button>
                <button type="button" aria-pressed={st.kind === 'pct'} className={st.kind === 'pct' ? s['segOn'] : ''} onClick={() => flipKind(st, 'pct')}>%</button>
              </div>
              <div className={s['inline']} style={{ marginTop: 0 }}>
                <input className={s['input']} inputMode="decimal" autoComplete="off" aria-label={st.kind === 'x' ? 'Multiple' : 'Gain in percent'} value={st.text} onChange={(e) => setStep(st.key, { text: e.target.value })} />
                <span className={s['unit']}>{st.kind === 'x' ? 'x' : '% gain'}</span>
              </div>
              <button type="button" className={s['remove']} aria-label="Remove this step" onClick={() => setSteps((all) => all.filter((o) => o.key !== st.key))}><CloseIcon size={14} /></button>
              <label className={s['rungSell']}>
                <span>Sell</span>
                <input type="range" min={1} max={100} step={1} value={st.sellPct} onChange={(e) => setStep(st.key, { sellPct: Number(e.target.value) })} />
                <b>{st.sellPct}%</b>
              </label>
            </div>
          ))}
          {steps.length < choices.maxRungs ? (
            <button type="button" className={s['add']} onClick={() => setSteps((all) => [...all, toEdit(nextRung(rungs ?? [], choices))])}><PlusIcon size={14} /> Add a step</button>
          ) : null}
          <p className={s['summary']}>{rungs === null ? 'Type a number for each step.' : rungsSummary(rungs)}</p>
          <p className={s['note']}>X is a multiple of the price the pot paid (2x). % is the gain on it (+60% is 1.6x).</p>
        </div>
      </div>

      </SheetBody>
      <SheetFoot>
        {problem !== null ? <p className={s['problem']}>{problem}</p> : changed && draft !== null ? (
          <button type="button" className={s['primary']} onClick={() => void save()}>{saving ? 'Saving' : 'Save rules'}</button>
        ) : (
          <button type="button" className={s['secondary']} onClick={onClose}>Done</button>
        )}
      </SheetFoot>
    </Sheet>
  );
}

/** Auto-buy: the switch, and the rules in one line that opens them. Saves the SAVED rules with `isOn` flipped (the header). */
function AutoRow({ mine, onRules }: { mine: Pot; onRules: () => void }) {
  const toast = useToast();
  const [switching, setSwitching] = useState(false);
  const flip = async () => {
    if (switching) return;
    setSwitching(true);
    try {
      await potStore.save({ ...settingsOf(mine), isOn: !mine.isOn });
      toast(mine.isOn ? 'Pot off' : 'Pot on', mine.isOn ? 'No more buys until you switch it on.' : `${solOf(mine.buyLamports)} SOL on each push.`);
    } catch (e) {
      toast("Couldn't switch the pot", errorWords(e, 'Try again in a moment.'));
    }
    setSwitching(false);
  };
  return (
    <div className={s['autoRow']}>
      <span className={`${s['tile']} ${s['tileBrand']}`}><BoltIcon size={18} /></span>
      <button type="button" className={s['autoText']} onClick={onRules}>
        <b>Auto-buy every push</b>
        <span>{switching ? 'Saving' : `${solOf(mine.buyLamports)} SOL, ${mine.rungs.length === 0 ? 'no take-profit' : `sell at ${mine.rungs.map(rungLabel).join(' and ')}`}`} ›</span>
      </button>
      <button type="button" className={`${s['toggle']} ${mine.isOn ? s['toggleOn'] : ''}`} role="switch" aria-checked={mine.isOn} aria-label="Auto-buy every push" onClick={() => void flip()}><i /></button>
    </div>
  );
}

/* ── 3b. the rules on Solana ───────────────────────────────────────────── */

/** The app's target in the program's unit: 1.5x is 15000, +60% is 16000 (onchain/programs/insidor-pot). */
const targetBpsOf = (r: Rung) => (r.kind === 'x' ? Math.round(r.at * 10_000) : 10_000 + Math.round(r.at * 100));

/**
 * ★ THE POT'S RULES, LOCKED ON SOLANA (the insidor_pot program). Your main wallet signs once; from then on every
 * pot buy and sell is recorded on chain by the pot wallet, and the chain refuses a record that breaks your rules:
 * a coin bought twice, a buy over your size, a sell under its target. When the rules here change, the row offers
 * to update them there. Shown only when the trade service has the program on.
 */
function OnChainRow({ mine, perDay }: { mine: Pot; perDay: number }) {
  const { wallet, state } = useWallet();
  const toast = useToast();
  const owner = state.kind === 'connected' ? state.account : null;
  const [tick, setTick] = useState(0);
  const [chain] = useLoad(`pot-onchain:${owner ?? 'none'}:${tick}`, (signal) => (owner === null ? Promise.resolve(null) : fetchPotOnChain(owner, signal)), 'phone');
  const [working, setWorking] = useState(false);
  if (owner === null || wallet === null || chain.state !== 'ready' || chain.value === null) return null;
  const onChain = chain.value.pot;
  const rungs = mine.rungs.filter((r) => r.sellPct > 0);
  const same = onChain !== null && onChain.buyLamports === String(mine.buyLamports) && onChain.rungs.length === rungs.length && onChain.rungs.every((r, i) => r.targetBps === targetBpsOf(rungs[i]!) && r.sellPct === Math.round(rungs[i]!.sellPct));
  const lock = async () => {
    if (working) return;
    if (rungs.length === 0) {
      toast('Add a take-profit first', 'The chain holds your sells to their targets, so it needs at least one.');
      return;
    }
    setWorking(true);
    const built = () => buildPotOnChain({ owner, executor: mine.address, buyLamports: String(mine.buyLamports), perDay, rungs });
    const done = await confirmBuilt(built, { signAndSend: (p: Uint8Array) => wallet.signAndSendTransaction(p), decode: fromBase64 }).catch(() => null);
    setWorking(false);
    if (done?.kind === 'sent') {
      toast(onChain === null ? 'Rules locked on Solana' : 'Rules updated on Solana', 'Every pot trade is now recorded on chain.');
      for (const ms of [2_500, 8_000]) window.setTimeout(() => setTick((t) => t + 1), ms);
    } else if (done?.kind === 'blocked') toast("Couldn't lock your rules", done.why);
    else if (done !== null && done.kind !== 'refused') toast("Couldn't lock your rules", 'Try again in a moment.');
  };
  /* Not locked yet: the one card with its Lock button. Locked: a quiet line under the Auto-buy card, never a card of its own
     (the owner, 2026-11-29: a second card in the middle of the Pot looked out of place). */
  if (onChain === null) {
    return (
      <div className={s['autoRow']}>
        <span className={`${s['tile']} ${s['tileBrand']}`}><LockIcon size={18} /></span>
        <span className={s['autoText']}>
          <b>Lock your rules on Solana</b>
          <span>Sign once. The chain then refuses any trade that breaks them.</span>
        </span>
        <button type="button" className={s['lockBtn']} onClick={() => void lock()}>{working ? 'Signing' : 'Lock'}</button>
      </div>
    );
  }
  const recorded = onChain.buys + onChain.sells;
  return (
    <div className={s['chainLine']}>
      <a href={`https://solscan.io/account/${onChain.address}`} target="_blank" rel="noreferrer">
        <LockIcon size={13} />
        <span>{same ? `Locked on Solana${recorded > 0 ? `, ${recorded} ${recorded === 1 ? 'trade' : 'trades'} recorded` : ''}` : 'Your rules changed since you locked them'}</span>
      </a>
      {same ? null : <button type="button" onClick={() => void lock()}>{working ? 'Signing' : 'Update'}</button>}
    </div>
  );
}

/* ── 4. what the pot bought ────────────────────────────────────────────── */

function Positions({ positions, rungs, usdPerSol }: { positions: readonly PotPosition[]; rungs: readonly Rung[]; usdPerSol: number | null }) {
  const now = useNow();
  const [tab, setTab] = useState<'open' | 'closed'>('open');
  const sorted = [...positions].sort((a, b) => b.boughtAt - a.boughtAt);
  const open = sorted.filter((p) => isOpen(p, rungs));
  const closed = sorted.filter((p) => !isOpen(p, rungs));
  const list = tab === 'open' ? open : closed;
  return (
    <>
      <div className={s['posTitle']}>
        <b>Positions <span>{positions.filter((p) => isBought(p.outcome)).length}</span></b>
        <span className={s['tabs']} role="group" aria-label="Positions shown">
          <button type="button" aria-pressed={tab === 'open'} className={tab === 'open' ? s['tabOn'] : ''} onClick={() => setTab('open')}>Open {open.length}</button>
          <button type="button" aria-pressed={tab === 'closed'} className={tab === 'closed' ? s['tabOn'] : ''} onClick={() => setTab('closed')}>Closed {closed.length}</button>
        </span>
      </div>
      {list.length === 0 ? (
        <p className={s['note']}>{tab === 'open' ? (positions.length === 0 ? 'Nothing yet. With auto-buy on, the next coin Insidor pushes you is bought here.' : 'Nothing held right now.') : 'Nothing sold yet.'}</p>
      ) : (
        <div className={s['posList']}>
          {list.map((p) => (isBought(p.outcome) ? <Position key={`${p.mint}:${p.boughtAt}`} p={p} rungs={rungs} now={now} usdPerSol={usdPerSol} /> : <NotBought key={`${p.mint}:${p.boughtAt}`} p={p} now={now} />))}
        </div>
      )}
    </>
  );
}

const coinHref = (mint: string) => hrefFor({ screen: 'token', coinId: `solana:${mint}`, held: true });
const solscan = (tx: string) => `https://solscan.io/tx/${tx}`;

function Position({ p, rungs, now, usdPerSol }: { p: PotPosition; rungs: readonly Rung[]; now: number; usdPerSol: number | null }) {
  const [open, setOpen] = useState(false);
  /* Closing sells everything at once, so it takes two taps: the first asks, the second sells (the app shows no dialogs). */
  const [closing, setClosing] = useState<'idle' | 'ask' | 'selling'>('idle');
  const toast = useToast();
  const close = async () => {
    if (closing === 'idle') {
      setClosing('ask');
      return;
    }
    if (closing === 'selling') return;
    setClosing('selling');
    try {
      await potStore.close(p.mint);
      toast('Position closed', `Sold all your ${p.symbol === null ? 'coin' : `$${p.symbol}`}.`);
    } catch (e) {
      toast("Couldn't close it", errorWords(e, 'Try again in a moment.'));
    }
    setClosing('idle');
  };
  const m = resultOf(p, rungs);
  const soldSteps = new Set(p.sells.filter((x) => x.outcome === 'sold').map((x) => x.rung));
  const back = lamportsBack(p);
  const profit = profitLamports(p);
  /* Each step with the newest sell for it; sells for steps no longer set are listed after. */
  const latest = (i: number) => p.sells.filter((x) => x.rung === i).sort((a, b) => b.at - a.at)[0] ?? null;
  const orphans = p.sells.filter((x) => x.rung >= rungs.length && x.rung !== CLOSE_RUNG);
  const closeSell = p.sells.filter((x) => x.rung === CLOSE_RUNG).sort((a, b) => b.at - a.at)[0] ?? null;
  /* A price from a while ago says so: its age replaces the change in dollars, so an old price never reads as now. */
  const priceAge = p.capAt !== null && now - p.capAt > PRICE_OLD_AFTER_MS ? formatDuration(now - p.capAt) : null;
  return (
    <div className={s['position']}>
      <button type="button" className={s['posHead']} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <CoinLogo address={p.mint} ticker={p.symbol} size={40} small />
        <span className={s['posName']}>
          <b>{p.symbol === null ? short(p.mint) : `$${p.symbol}`}</b>
          <small><span className={s['dots']} aria-label={`${soldSteps.size} of ${rungs.length} sold`}>{rungs.map((_, i) => <i key={i} className={soldSteps.has(i) ? s['dotOn'] : ''} />)}</span><span className={s['status']}>{statusWords(p, rungs)}</span><span className={s['ago']}>{formatDuration(now - p.boughtAt)}</span></small>
        </span>
        <span className={s['posRight']}>
          {m === null || p.lamportsIn === null ? (
            <><b className={s['dash']}>—</b><small>no recent trades</small></>
          ) : (
            <>
              <b>{money(Math.round(m * p.lamportsIn), usdPerSol)}</b>
              <small>
                {priceAge === null ? <span className={m >= 1 ? s['up'] : s['down']}>{signedMoney(Math.round((m - 1) * p.lamportsIn), usdPerSol)}</span> : <span>price {priceAge} ago</span>}
                <span className={`${s['pctPill']} ${m >= 1 ? s['pctUp'] : s['pctDown']}`} title="SOL back, plus what is still held at its price now, for each SOL put in">{m >= 1 ? '↑' : '↓'} {Math.abs(Math.round((m - 1) * 100))}%</span>
              </small>
            </>
          )}
        </span>
      </button>
      {open ? <>
      <div className={s['facts']}>
        <div className={s['fact']}><span>Put in</span><b>{p.lamportsIn === null ? '—' : `${solOf(p.lamportsIn)} SOL`}</b></div>
        <div className={s['fact']}><span>Cap when bought</span><b>{p.entryCapUsd === null ? '—' : capText(p.entryCapUsd)}</b></div>
        <div className={s['fact']}><span>{priceAge === null ? 'Cap now' : `Cap ${priceAge} ago`}</span><b>{p.capUsd === null ? '— no recent trades' : capText(p.capUsd)}</b></div>
        <div className={s['fact']}>
          {profit !== null ? (
            <><span>Profit</span><b className={profit >= 0 ? s['up'] : s['down']}>{signedSol(profit)}</b></>
          ) : (
            <><span>SOL back so far</span><b>{back === null ? '—' : `${solOf(back)} SOL`}</b></>
          )}
        </div>
      </div>
      {rungs.length > 0 || orphans.length > 0 ? (
        <ul className={s['steps']}>
          {rungs.map((r, i) => {
            const w = sellWords(r, latest(i));
            return <li key={i} className={`${s['step']} ${w.tone === 'done' ? s['stepDone'] : w.tone === 'bad' ? s['stepBad'] : ''}`}><i />{w.text}</li>;
          })}
          {orphans.map((x) => <li key={`${x.rung}:${x.at}`} className={`${s['step']} ${x.outcome === 'failed' ? s['stepBad'] : s['stepDone']}`}><i />{x.outcome === 'sold' ? `Sold${x.lamportsOut === null ? '' : ` for ${solOf(x.lamportsOut)} SOL`}` : x.outcome === 'failed' ? `A sell failed${x.why === null ? '' : `: ${x.why}`}` : 'Selling'}</li>)}
        </ul>
      ) : null}
      {closeSell !== null ? (
        <ul className={s['steps']}>
          <li className={`${s['step']} ${closeSell.outcome === 'failed' ? s['stepBad'] : s['stepDone']}`}><i />{closeSell.outcome === 'sold' ? `Closed by you${closeSell.lamportsOut === null ? '' : `, ${solOf(closeSell.lamportsOut)} SOL back`}` : closeSell.outcome === 'failed' ? `Closing failed${closeSell.why === null ? '' : `: ${closeSell.why}`}` : 'Closing'}</li>
        </ul>
      ) : null}
      {isOpen(p, rungs) ? (
        <button type="button" className={`${s['closeBtn']} ${closing === 'ask' ? s['closeAsk'] : ''}`} onClick={() => void close()}>
          {closing === 'selling' ? 'Selling everything' : closing === 'ask' ? 'Tap again to sell everything now' : 'Close position'}
        </button>
      ) : null}
      {p.tx !== null || p.sells.some((x) => x.tx !== null) ? (
        <div className={s['links']}>
          {p.tx !== null ? <a href={solscan(p.tx)} target="_blank" rel="noopener noreferrer">Buy on Solscan</a> : null}
          {p.sells.flatMap((x) => (x.tx === null ? [] : [<a key={x.tx} href={solscan(x.tx)} target="_blank" rel="noopener noreferrer">{x.rung === CLOSE_RUNG ? 'Close' : `Sell ${x.rung + 1}`} on Solscan</a>]))}
        </div>
      ) : null}
      <div className={s['links']}><a href={coinHref(p.mint)}>Open coin</a></div>
      </> : null}
    </div>
  );
}

function NotBought({ p, now }: { p: PotPosition; now: number }) {
  return (
    <a className={s['compact']} href={coinHref(p.mint)} style={{ textDecoration: 'none' }}>
      <CoinLogo address={p.mint} ticker={p.symbol} size={24} small />
      <span className={s['compactText']}>
        <b>{p.symbol === null ? short(p.mint) : `$${p.symbol}`}</b> {buyWords(p.outcome)}{p.why === null ? '' : `: ${p.why}`}
      </span>
      <span className={s['age']}>{formatDuration(now - p.boughtAt)}</span>
    </a>
  );
}
