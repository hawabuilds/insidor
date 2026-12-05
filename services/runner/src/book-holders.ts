/**
 * WHO HOLDS A COIN, ASKED OF CHAINWATCH'S BOOK FIRST AND OF THE CHAIN ONLY WHEN THE BOOK CANNOT SAY.
 *
 * The one-coin pass's bundle screen reads each new pick's twenty largest holders, and its unbought
 * screen the curve's standing (work/one-coin.ts `screenBundles`). Both were one keyed chain call a
 * coin. On 5 Dec 2026 the key ran out of credit at 10:52 UTC; from then every holder read failed,
 * every new pick was held back as "holders_unread", and $Fluffball's early pick at $17.5K, seven
 * minutes after its launch, was never sent. The owner: "stop using helius completely where pumpapi
 * can do the job".
 *
 * Chainwatch's launch book follows every launch from birth on the free trade relay — each wallet's
 * trades and token transfers, the pool's own balance, the curve's reserves — and answers
 * GET /holders?coin= with the same list the chain gives (launch-archive.ts). It says `complete:
 * false` for a coin it did not follow whole (born before it followed transfers, a restart's gap in
 * its life, past its wallet cap), and `{ held: false }` for one it never saw. Only those go to the
 * chain, and only when a chain key is set; with neither, the read throws and the screen treats the
 * coin as unread, exactly as a failed chain read always was — never as clean.
 *
 * Why its own file: it is the one place that decides which source a holder read comes from, so the
 * fallback order is tested here and wiring.ts only hands it the two sources.
 *
 * What breaks if changed carelessly: taking an incomplete book answer. A list that missed a gap's
 * trades or a bundler's split can read clean when the chain would read a bundle; an unread coin is
 * held back for a pass, a wrongly clean one is pushed.
 */

/** The curve's reserves as the book states them, in whole tokens and SOL. */
export interface BookReserves {
  readonly virtualTokens: number;
  readonly virtualSol: number;
  readonly realTokens: number;
  readonly realSol: number;
}

/** What the book said about one coin it holds. */
export interface BookAnswer {
  readonly complete: boolean;
  readonly amounts: readonly string[];
  readonly curve: BookReserves | null;
}

/** GET /holders on chainwatch: the book's answer, or null when it does not hold the coin. Throws when chainwatch cannot be read. */
export async function readBook(deps: { readonly baseUrl: string; readonly fetch: typeof globalThis.fetch; readonly timeoutMs: number }, mint: string): Promise<BookAnswer | null> {
  const url = new URL('/holders', deps.baseUrl);
  url.searchParams.set('coin', mint);
  const res = await deps.fetch(url, { signal: AbortSignal.timeout(deps.timeoutMs) });
  if (!res.ok) throw new Error(`chainwatch /holders answered ${res.status}`);
  const body = (await res.json()) as Record<string, unknown>;
  if (body['held'] !== true) return null;
  const amounts = Array.isArray(body['amounts']) ? body['amounts'].filter((a): a is string => typeof a === 'string') : [];
  const c = body['curve'];
  const n = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  let curve: BookReserves | null = null;
  if (c !== null && typeof c === 'object') {
    const r = c as Record<string, unknown>;
    const [vt, vs, rt, rs] = [n(r['virtualTokens']), n(r['virtualSol']), n(r['realTokens']), n(r['realSol'])];
    if (vt !== null && vs !== null && rt !== null && rs !== null) curve = { virtualTokens: vt, virtualSol: vs, realTokens: rt, realSol: rs };
  }
  return { complete: body['complete'] === true, amounts, curve };
}

export interface HolderSources<S> {
  /** The book; null when no chainwatch address is set. */
  readonly book: ((mint: string) => Promise<BookAnswer | null>) | null;
  /** The chain's twenty largest; null when no chain key is set. */
  readonly chainHolders: ((mint: string) => Promise<readonly string[]>) | null;
  /** The chain's curve standing; null when no chain key is set. */
  readonly chainCurve: ((mint: string) => Promise<S | null>) | null;
  /** The book's reserves as a standing (the venue adapter's `curveStandingOfWhole`). */
  readonly standing: (r: BookReserves) => S | null;
  readonly note: (level: 'info' | 'warn', msg: string, fields: Readonly<Record<string, unknown>>) => void;
  readonly now: () => number;
}

/** A whole answer is kept this long, so the curve read that follows a holder read asks nobody again. */
const KEEP_MS = 60_000;
/** A book that cannot be reached is said once in this long, not once a coin. */
const SAY_EVERY_MS = 600_000;

/**
 * The screen's two reads, book first. Each is absent when neither source exists, which the screen
 * reads as "no holder reads", as it did with no chain key.
 */
export function holderReads<S>(src: HolderSources<S>): { readonly holders?: (mint: string) => Promise<readonly string[]>; readonly curve?: (mint: string) => Promise<S | null> } {
  if (src.book === null && src.chainHolders === null) return {};
  const kept = new Map<string, { readonly at: number; readonly answer: BookAnswer }>();
  let saidAt = Number.NEGATIVE_INFINITY;
  const whole = async (mint: string, reuse: boolean): Promise<BookAnswer | null> => {
    const now = src.now();
    const k = kept.get(mint);
    if (reuse && k !== undefined && now - k.at < KEEP_MS) return k.answer;
    if (src.book === null) return null;
    let a: BookAnswer | null;
    try {
      a = await src.book(mint);
    } catch (e) {
      if (now - saidAt >= SAY_EVERY_MS) {
        saidAt = now;
        src.note('warn', 'holders: chainwatch\'s book not read; the chain is asked when it can be', { err: e instanceof Error ? e.message : String(e) });
      }
      return null;
    }
    for (const [m, v] of kept) if (now - v.at >= KEEP_MS) kept.delete(m);
    if (a === null || !a.complete) return null;
    kept.set(mint, { at: now, answer: a });
    return a;
  };
  return {
    holders: async (mint) => {
      const a = await whole(mint, false);
      if (a !== null) return a.amounts;
      if (src.chainHolders === null) throw new Error('holders: the book does not hold this coin whole and no chain key is set');
      return src.chainHolders(mint);
    },
    curve: async (mint) => {
      const a = await whole(mint, true);
      if (a !== null) return a.curve === null ? null : src.standing(a.curve);
      if (src.chainCurve === null) throw new Error('curve: the book does not hold this coin whole and no chain key is set');
      return src.chainCurve(mint);
    },
  };
}
