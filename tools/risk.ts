/**
 * `pnpm risk <mint> [--creator <wallet>] [--json]`
 *
 * WHAT COINGECKO SAYS ABOUT ONE SOLANA COIN, IN A TERMINAL: the same check, top traders and creator
 * record the coin page shows, read through the very client the read route uses
 * (services/read/src/coin-gecko.ts, `GET /coin/:id/coingecko`). Written for the Long Tail hackathon
 * (2026-12-14) so a judge can see the numbers without running the database, the app or a phone.
 *
 *   check     GT Score and its parts, mint and freeze authority, holders, top-ten share with and
 *             without the pool wallets, honeypot as the coin page shows it (saying when it is our
 *             reading, not CoinGecko's), verified
 *   traders   the wallets that made the most, how many still hold and how many sold out
 *   creator   the creator wallet's record across Solana (Wallet PnL); the wallet comes from
 *             `--creator`, else ours when DATABASE_URL_APP is set, else CoinGecko's developer wallet
 *   push      whether the push screen would hold the coin: freeze authority live and CoinGecko says unverified
 *
 * ★ THE SAME CODE, NOT A COPY. It builds `createCoinGecko` with the route's own decoders, so what
 * this prints is what the coin page receives: a missing part prints its reason (`not_indexed`,
 * `not_recorded`, `unavailable`...), never a zero. If the route's decoding changes, this changes with
 * it; a second decoder here would drift and show judges numbers the app does not.
 *
 * The honeypot row also needs our launch record (DATABASE_URL_APP) and the token's transfer rules (HELIUS_API_KEY,
 * one account read, never printed); without them it says "can't tell" and why.
 *
 * ★ FOUR CALLS AT MOST, ON ITS OWN KEY. It reads `COINGECKO_COIN_PAGE_KEY` only (never
 * `COINGECKO_API_KEY`, which other services spend from) and caps itself at the four calls a single coin needs.
 * The key is sent as a header and never printed, logged or written anywhere.
 *
 * What breaks if changed carelessly: the push line calls the push screen's own `freezeHolds`
 * (services/notify freeze-check.ts) on this check; never restate the rule here, a copy drifts (one did:
 * it held on a `verified` CoinGecko left out, which the real screen sends). Never print `process.env` or the
 * request headers while debugging this.
 */

import process from 'node:process';

import { honeypotRow, type TransferRules } from '../contracts/src/coin-safety.ts';
import { createMintRules, transferRulesOf } from '../services/read/src/scam-check.ts';
import { createCoinGecko, CREDIT, ourCreator, type GeckoReply } from '../services/read/src/coin-gecko.ts';
import { freezeFromCheck, freezeHolds } from '../services/notify/src/freeze-check.ts';

const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

function usage(msg: string): never {
  process.stderr.write(`${msg}\nusage: pnpm risk <mint> [--creator <wallet>] [--json]\n`);
  process.exit(2);
}

const args = process.argv.slice(2);
const json = args.includes('--json');
const ci = args.indexOf('--creator');
const creatorArg = ci >= 0 ? args[ci + 1] : undefined;
if (ci >= 0 && (creatorArg === undefined || !ADDRESS.test(creatorArg))) usage('--creator needs a Solana wallet address');
const mint = args.find((a, i) => !a.startsWith('--') && (ci < 0 || i !== ci + 1));
if (mint === undefined || !ADDRESS.test(mint)) usage('give a Solana mint address');

const key = process.env['COINGECKO_COIN_PAGE_KEY']?.trim() || null;
if (key === null) process.stderr.write('COINGECKO_COIN_PAGE_KEY is not set: every part will read "not configured".\n');

/* The creator the coin page would use: given by hand, else ours (`ourCreator`, the route's own lookup). */
async function creatorOf(address: string): Promise<string | null> {
  if (creatorArg !== undefined) return creatorArg;
  if (!process.env['DATABASE_URL_APP']) return null;
  const { createPool, asDb, DB_ROLE } = await import('../store/src/index.ts');
  const pool = createPool(DB_ROLE.app, { applicationName: 'insidor-risk' });
  try {
    return await ourCreator((sql, params) => asDb(pool).query(sql, params), address);
  } catch (e) {
    process.stderr.write(`creator lookup failed: ${e instanceof Error ? e.message : String(e)}\n`);
    return null;
  } finally {
    await pool.end().catch(() => undefined);
  }
}

/* The two facts the honeypot row needs beyond CoinGecko's, read the way the route reads them (services/read
   main.ts): our launch record (DATABASE_URL_APP) and the token's transfer rules from the chain (HELIUS_API_KEY,
   one account read). Either missing: the row says "can't tell", as the page would without them. */
async function launchRecorded(address: string): Promise<boolean> {
  if (!process.env['DATABASE_URL_APP']) return false;
  const { createPool, asDb, DB_ROLE } = await import('../store/src/index.ts');
  const pool = createPool(DB_ROLE.app, { applicationName: 'insidor-risk' });
  try {
    return (await asDb(pool).query('select 1 from public.coin_launch_bundle($1)', [address])).length > 0;
  } catch {
    return false;
  } finally {
    await pool.end().catch(() => undefined);
  }
}
const heliusKey = process.env['HELIUS_API_KEY']?.trim() || null;
async function transferRules(address: string): Promise<TransferRules> {
  if (heliusKey === null) return null;
  const { chainClient } = await import('../adapters/venue/solana-pumpfun/src/index.ts');
  const chain = chainClient({ launchpadBaseUrl: '', rpcUrl: `https://mainnet.helius-rpc.com/?api-key=${heliusKey}`, fetch: globalThis.fetch });
  return transferRulesOf(await createMintRules((a) => chain.tokenAccountState(a))(address));
}

const read = createCoinGecko({
  apiKey: key,
  fetch: globalThis.fetch,
  now: Date.now,
  log: { info: (msg, fields) => process.stderr.write(`${msg} ${JSON.stringify(fields ?? {})}\n`) },
  creatorOf,
  keepMs: 0,
  creatorKeepMs: 0,
  youngKeepMs: 0,
  perMinute: 4,
  perDay: 4,
  launchRecorded,
  transferRules,
});

const reply: GeckoReply = await read(mint);

if (json) {
  process.stdout.write(`${JSON.stringify(reply, null, 2)}\n`);
  process.exit(0);
}

const WHY: Record<string, string> = {
  not_configured: 'no key: set COINGECKO_COIN_PAGE_KEY',
  not_indexed: 'not indexed by CoinGecko yet (a new coin fills in about 1 to 5 minutes after launch)',
  not_recorded: 'creator wallet not known: pass --creator <wallet>',
  busy: 'over this run\'s call cap',
  unavailable: 'CoinGecko did not answer',
};
const dash = (why: string) => `- (${WHY[why] ?? why})`;
const n = (v: number | null, digits = 1): string => (v === null ? '- (not given)' : v.toLocaleString('en-US', { maximumFractionDigits: digits }));
const pct = (v: number | null): string => (v === null ? '- (not given)' : `${v.toFixed(1)}%`);
const usd = (v: number | null): string => {
  if (v === null) return '- (not given)';
  const a = Math.abs(v);
  const s = a >= 1e6 ? `${(a / 1e6).toFixed(2)}M` : a >= 1e3 ? `${(a / 1e3).toFixed(1)}K` : a.toFixed(0);
  return `${v < 0 ? '-' : ''}$${s}`;
};
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
const authority = (v: 'yes' | 'no' | null) => (v === null ? '- (not given)' : v === 'yes' ? 'LIVE' : 'renounced');
const out: string[] = [];

out.push(`Coin ${mint}`, '');
out.push('CoinGecko check');
const c = reply.check;
if (c.kind === 'missing') out.push(`  ${dash(c.why)}`);
else {
  const p = c.gtParts;
  out.push(`  GT Score          ${n(c.gtScore)}${p === null ? '' : `  (pool ${n(p.pool, 0)}, transactions ${n(p.transaction, 0)}, creation ${n(p.creation, 0)}, info ${n(p.info, 0)}, holders ${n(p.holders, 0)})`}`);
  out.push(`  Mint authority    ${authority(c.mintAuthority)}`);
  out.push(`  Freeze authority  ${authority(c.freezeAuthority)}`);
  out.push(`  Holders           ${n(c.holderCount, 0)}`);
  out.push(`  Top 10 hold       ${pct(c.top10Pct)}  (${pct(c.top10ExPoolsPct)} without pool wallets)`);
  /* The coin page's own row (contracts coin-safety.ts `honeypotRow`), saying when it is our reading. */
  const h = honeypotRow({ honeypot: c.honeypot, freezeAuthority: c.freezeAuthority, launchpadCoin: c.launchpadCoin, transferRules: c.transferRules });
  const why = c.transferRules === null && c.launchpadCoin && c.freezeAuthority === 'no' ? '; transfer rules not read: set HELIUS_API_KEY' : '';
  out.push(`  Honeypot          ${h.ours ? 'No (our reading: launchpad coin, freeze renounced, no transfer fee or hook; CoinGecko: unknown)' : h.value === 'unknown' ? `- (CoinGecko can't tell${why})` : h.value === 'yes' ? 'Yes' : 'No'}`);
  out.push(`  Verified          ${c.verified === null ? '- (not given)' : c.verified ? 'yes' : 'no'}`);
}

out.push('', 'Top traders (most made first)');
const t = reply.traders;
if (t.kind === 'missing') out.push(`  ${dash(t.why)}`);
else {
  const byTransfer = t.list.filter((w) => w.left === 'by_transfer').length;
  const notGiven = t.list.filter((w) => w.left === 'unknown').length;
  out.push(`  ${t.list.length} wallets: ${t.stillHold} still hold, ${t.soldOut} sold out${byTransfer > 0 ? `, ${byTransfer} got theirs by transfer` : ''}${notGiven > 0 ? `, ${notGiven} not given` : ''}`);
  for (const w of t.list.slice(0, 5)) {
    /* The coin page's row, the read's own `left` (contracts coin-safety.ts traderLeft). */
    const held = w.left === 'by_transfer' ? 'held - (by transfer)' : w.left === 'sold_out' ? 'sold out' : w.left === 'unknown' || w.heldShare === null ? 'held - (not given)' : `holds ${Math.round(w.heldShare * 100)}%`;
    out.push(`  ${short(w.address)}  made ${usd(w.realizedUsd)}  bought ${usd(w.boughtUsd)}  sold ${usd(w.soldUsd)}  ${held}`);
  }
}

out.push('', 'Creator record (all coins on Solana)');
const r = reply.creator;
if (r.kind === 'missing') out.push(`  ${dash(r.why)}`);
else {
  out.push(`  ${r.address}`);
  out.push(`  Realized ${usd(r.realizedUsd)}  unrealized ${usd(r.unrealizedUsd)}  across ${n(r.coins, 0)} coins`);
}

out.push('', 'Push screen');
out.push(
  c.kind === 'missing'
    ? '  sent (no CoinGecko check, so nothing to hold on)'
    : freezeHolds(freezeFromCheck(c))
      ? '  HELD: freeze authority is live and the coin is not verified'
      : '  sent',
);

out.push('', CREDIT);
process.stdout.write(`${out.join('\n')}\n`);
