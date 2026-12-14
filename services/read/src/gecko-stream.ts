/**
 * A LIVE PRICE FOR A COIN OUR OWN RECORDING DOES NOT PRICE, from CoinGecko's WebSocket
 * (OnchainSimpleTokenPrice, `wss://stream.coingecko.com/v1`), for the coin pages open right now.
 *
 * ★ WHY IT EXISTS. A coin chainwatch trades live (its live line) moves its chart and cap with every
 * fill. A coin it does not hold trades for does not: an older coin past chainwatch's follow window, a
 * coin whose pool is quoted in a token the market source charts but our recording leaves out
 * (TRENCHER in TTWO, market.ts). Those pages moved only when the market source's kept answer was read
 * again, a minute behind. CoinGecko pushes such a coin's price about every second it trades.
 *
 * ★ ONLY WHAT IS OPEN, AND ONLY A FEW (the Long Tail hackathon, 2026-12-14). market.ts calls `want`
 * when it answered an open coin page's own poll (`&live=1`; a hover's read ahead never sends it) with
 * trades that are not ours. A coin is streamed while a page keeps
 * asking for it, and dropped `idleMs` after the last ask, so a closed page stops costing. At most
 * `max` coins at once (CoinGecko allows 100 a socket): the coins already streaming keep their place
 * and a new one waits for a free one. With nothing wanted the socket is closed.
 *
 * ★ ITS OWN BUDGET. Every message the socket returns costs 0.1 of a monthly credit on the same key as
 * the coin page's REST reads (COINGECKO_COIN_PAGE_KEY, coin-gecko.ts). Every message is counted, pings
 * too (measured 14 Dec: one every 10 s, 8,640 a day for a socket open all day; the docs bill "per response
 * returned" and do not except them), and past `perDay` in a UTC day the socket is closed until the next one: the pages then move as
 * they did before this existed, never on a made-up price. The day's count is kept across restarts
 * (day-spend.ts): a new process reads what the day spent before it opens the socket.
 *
 * ★ A TICK IS COINGECKO'S, AT COINGECKO'S TIME. The price and cap are as it sent them; `at` is its own
 * `last_updated_at`, so the page orders it against trades by when it was true, not when it arrived. A
 * price is never 0: a tick without a positive price is dropped, a missing cap stays null. A tick not
 * renewed for `freshMs` is not served (the stream stopped, the coin stopped trading for long, or the
 * budget ran out); the page then shows what it had, with its own age.
 *
 * What breaks if changed carelessly: the drop after `idleMs`. Without it every coin anyone ever opened
 * streams until the cap is full, new pages never get a slot, and the day's credits go on coins nobody
 * is looking at. And the key: it rides in a header, never the URL, never a log line.
 */

import type { DayCounter } from './day-spend.ts';
import type { Logger } from './log.ts';

const STREAM_URL = 'wss://stream.coingecko.com/v1';
const CHANNEL = JSON.stringify({ channel: 'OnchainSimpleTokenPrice' });
/** CoinGecko's network id for Solana in the lookup `network:address`. */
const NETWORK = 'solana';
/** Reconnect waits: doubled after each failed connection, from the first up to the last. */
const RETRY_FIRST_MS = 1_000;
const RETRY_MAX_MS = 60_000;
/** How often the wanted coins are looked over for ones whose page has closed. */
const SWEEP_MS = 5_000;

/** One price CoinGecko pushed for a coin. */
export interface LiveTick {
  readonly priceUsd: number;
  /** CoinGecko's market cap in dollars; null when it sent none. */
  readonly capUsd: number | null;
  /** CoinGecko's own `last_updated_at`, ms. */
  readonly at: number;
}

/** The coin's tick from one stream message, or null when the message is not a Solana price. Pure. */
export function tickOf(raw: unknown): { readonly mint: string; readonly tick: LiveTick } | null {
  if (raw === null || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  if (m['c'] !== 'G1' || m['n'] !== NETWORK || typeof m['ta'] !== 'string' || m['ta'] === '') return null;
  const p = m['p'];
  const t = m['t'];
  if (typeof p !== 'number' || !Number.isFinite(p) || p <= 0) return null;
  if (typeof t !== 'number' || !Number.isFinite(t) || t <= 0) return null;
  const cap = m['m'];
  return { mint: m['ta'], tick: { priceUsd: p, capUsd: typeof cap === 'number' && Number.isFinite(cap) && cap > 0 ? cap : null, at: t * 1000 } };
}

/**
 * Which coins to start and stop streaming, from the ones streaming and when each coin was last asked
 * for. A coin not asked for in `idleMs` stops; the ones still asked for keep their place; free places
 * go to the most recently asked-for coins. Pure.
 */
export function planStream(
  streaming: ReadonlySet<string>,
  wanted: ReadonlyMap<string, number>,
  nowMs: number,
  limits: { readonly idleMs: number; readonly max: number },
): { readonly add: readonly string[]; readonly drop: readonly string[] } {
  const live = (mint: string) => {
    const at = wanted.get(mint);
    return at !== undefined && nowMs - at < limits.idleMs;
  };
  const drop = [...streaming].filter((m) => !live(m));
  const kept = streaming.size - drop.length;
  const room = Math.max(0, limits.max - kept);
  const add = [...wanted]
    .filter(([m]) => !streaming.has(m) && live(m))
    .sort((a, b) => b[1] - a[1])
    .slice(0, room)
    .map(([m]) => m);
  return { add, drop };
}

/** The socket as this module uses it: Node's global WebSocket fits. */
export interface StreamSocket {
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { readonly data: unknown }) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  send(data: string): void;
  close(): void;
}

export interface GeckoStreamDeps {
  /** COINGECKO_COIN_PAGE_KEY. Null: no stream, `want` does nothing and `latest` is always null. Never logged. */
  readonly apiKey: string | null;
  readonly now: () => number;
  readonly log: Pick<Logger, 'info'>;
  /** Opens a socket to `url` with `headers`; the service passes Node's WebSocket. */
  readonly connect: (url: string, headers: Readonly<Record<string, string>>) => StreamSocket;
  /** Most coins streamed at once. */
  readonly max: number;
  /** A coin stops streaming this long after its page last asked for it. */
  readonly idleMs: number;
  /** A tick older than this (by when it arrived) is not served. */
  readonly freshMs: number;
  /** Most messages taken in a UTC day (each costs 0.1 credit). */
  readonly perDay: number;
  /** The day's messages so far, kept across restarts (day-spend.ts); Infinity until read, which keeps the socket shut. */
  readonly day: DayCounter;
}

export interface GeckoStream {
  /** A page is open on this coin and our recording does not price it. */
  want(mint: string): void;
  /** The coin's last tick, while fresh; null otherwise. */
  latest(mint: string): LiveTick | null;
  /** Closes the socket and forgets every coin. */
  stop(): void;
}

const OFF: GeckoStream = { want: () => undefined, latest: () => null, stop: () => undefined };

export function createGeckoStream(deps: GeckoStreamDeps): GeckoStream {
  if (deps.apiKey === null) return OFF;
  const key = deps.apiKey;

  const wanted = new Map<string, number>();
  /* Coins CoinGecko has been told to stream on the socket open now. */
  const streaming = new Set<string>();
  const ticks = new Map<string, { readonly tick: LiveTick; readonly arrived: number }>();
  let socket: StreamSocket | null = null;
  /* The channel is confirmed: coins may be set on it. */
  let ready = false;
  let retryMs = RETRY_FIRST_MS;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let sweepTimer: ReturnType<typeof setInterval> | null = null;
  let spentLogged = false;

  const spent = (): boolean => {
    const used = deps.day.used();
    if (used < deps.perDay) spentLogged = false;
    return used >= deps.perDay;
  };

  const tell = (action: 'set_tokens' | 'unset_tokens', mints: readonly string[]) => {
    if (socket === null || !ready || mints.length === 0) return;
    socket.send(JSON.stringify({ command: 'message', identifier: CHANNEL, data: JSON.stringify({ 'network_id:token_addresses': mints.map((m) => `${NETWORK}:${m}`), action }) }));
  };

  const close = () => {
    const s = socket;
    socket = null;
    ready = false;
    streaming.clear();
    if (s !== null) {
      s.onclose = null;
      s.onmessage = null;
      try {
        s.close();
      } catch {
        /* already closed */
      }
    }
  };

  const open = () => {
    if (socket !== null || retryTimer !== null) return;
    let s: StreamSocket;
    try {
      s = deps.connect(STREAM_URL, { 'x-cg-pro-api-key': key });
    } catch (e) {
      deps.log.info('coingecko stream could not open', { err: e instanceof Error ? e.message : String(e) });
      retry();
      return;
    }
    socket = s;
    s.onmessage = (ev) => {
      const now = deps.now();
      deps.day.add(1);
      let msg: unknown;
      try {
        msg = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      const m = msg as Record<string, unknown>;
      if (m['type'] === 'welcome') {
        s.send(JSON.stringify({ command: 'subscribe', identifier: CHANNEL }));
        return;
      }
      if (m['type'] === 'confirm_subscription') {
        ready = true;
        retryMs = RETRY_FIRST_MS;
        sweep();
        return;
      }
      const got = tickOf(msg);
      if (got !== null) {
        if (ticks.size > 500 && !ticks.has(got.mint)) ticks.delete(ticks.keys().next().value ?? '');
        ticks.set(got.mint, { tick: got.tick, arrived: now });
      }
      if (spent()) sweep();
    };
    s.onclose = (ev) => {
      const code = (ev as { code?: unknown } | null)?.code;
      deps.log.info('coingecko stream closed', { code: typeof code === 'number' ? code : null });
      socket = null;
      ready = false;
      streaming.clear();
      retry();
    };
    s.onerror = () => undefined;
  };

  const retry = () => {
    if (retryTimer !== null) return;
    const wait = retryMs;
    retryMs = Math.min(RETRY_MAX_MS, retryMs * 2);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      sweep();
    }, wait);
    retryTimer.unref?.();
  };

  /* Looks over the wanted coins: closes the socket when nothing is wanted or the day is spent, opens it
     when something is, and tells CoinGecko which coins start and stop. */
  const sweep = () => {
    const now = deps.now();
    for (const [m, at] of wanted) if (now - at >= deps.idleMs) wanted.delete(m);
    if (spent()) {
      /* Infinity is a day not read yet (day-spend.ts), not a spent one: nothing to log. */
      if (!spentLogged && Number.isFinite(deps.day.used())) deps.log.info('coingecko stream day budget spent; closed until the next UTC day', { perDay: deps.perDay });
      if (Number.isFinite(deps.day.used())) spentLogged = true;
      close();
      return;
    }
    if (wanted.size === 0) {
      close();
      if (sweepTimer !== null) clearInterval(sweepTimer);
      sweepTimer = null;
      return;
    }
    if (socket === null) {
      open();
      return;
    }
    if (!ready) return;
    const plan = planStream(streaming, wanted, now, { idleMs: deps.idleMs, max: deps.max });
    tell('unset_tokens', plan.drop);
    for (const m of plan.drop) streaming.delete(m);
    tell('set_tokens', plan.add);
    for (const m of plan.add) streaming.add(m);
  };

  return {
    want(mint) {
      const now = deps.now();
      const fresh = !wanted.has(mint);
      wanted.set(mint, now);
      if (sweepTimer === null) {
        sweepTimer = setInterval(sweep, SWEEP_MS);
        sweepTimer.unref?.();
      }
      /* A new coin, or a socket the day's budget or nothing wanted closed: looked over now, not at the next sweep. */
      if (fresh || socket === null) sweep();
    },
    latest(mint) {
      const k = ticks.get(mint);
      return k !== undefined && deps.now() - k.arrived < deps.freshMs ? k.tick : null;
    },
    stop() {
      wanted.clear();
      if (sweepTimer !== null) clearInterval(sweepTimer);
      sweepTimer = null;
      if (retryTimer !== null) clearTimeout(retryTimer);
      retryTimer = null;
      close();
    },
  };
}
