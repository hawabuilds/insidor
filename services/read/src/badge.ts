/**
 * GET /badge/feed, /badge/chart/:coinId and /badge/pic/:kind/:id — Insidor on the Solana Breakpoint
 * badge (badge/feed/), cut to what a badge can take.
 *
 * ★ A BADGE TAKES ABOUT 3.5 KB AN ANSWER, AND NOTHING LONGER ARRIVES WHOLE. The badge's server
 * fetches for it and cuts every answer at about 3.5 KB (`truncated`), 60 requests a minute, 6
 * seconds each. The phone's replies are 20-60 KB, so each route here asks THIS service for the
 * phone's own reply (`ask`, the same `handle` the phone reaches) and keeps only what the badge
 * draws, under `MAX_BYTES`. Nothing is ranked, matched or decided here: the order is Most viewed
 * Today's (post-sorts.ts), the coin row is the card's (the phone's coin-status.ts `cardRow`, in
 * words), the chart is the token page's market read. Change those and the badge follows.
 *
 * ★ NUMBERS ARRIVE AS WORDS. The badge's Lua has 32-bit numbers (a float of ~7 digits), so a
 * coin's price, cap and views are formatted here as the phone shows them ("$13K", "92K"), and a
 * chart's candles come scaled to 0..999 against labels the badge only prints.
 *
 * ★ PICTURES ARRIVE AS PIXEL ROWS. A badge shows only pictures bundled with its app or drawn from
 * rows of characters (`ui.image(x, y, rows, {palette})`), never one from an address. /badge/pic
 * reads OUR copy of a picture (the bucket the phone loads first: post-pics/, author-pics/,
 * coin-logos/64/), shrinks it to the badge's size and 16 colours, and sends rows. Only a 32-hex
 * file name or a coin address is accepted, so nothing a caller sends can steer the read elsewhere
 * in the bucket, and with no bucket configured the route is a 404, never a fetch of a link.
 *
 * ★ ONE EXCEPTION, THE POSTER'S FACE (the owner, 2026-11-15: "some x profiles dont have pfp"). Our
 * copy of an X profile picture can lag the post, and the phone then loads X's own link; the badge
 * cannot. So a post whose poster has no copy names X's picture by its two path parts
 * (`<digits>.<file>`), and the route reads it from X's picture host, profile_images/ only. Nothing
 * a caller sends can name another host or folder.
 *
 * What breaks if changed carelessly: an answer over `MAX_BYTES` reaches the badge cut mid-JSON and
 * decodes to nothing; the feed trims posts to stay under it, and a picture's sizes are chosen so
 * its rows fit. An absence keeps its reason (`why`), and a coin with no reading is a dash, never 0.
 */

/** A reply as routes.ts sends it: a status and an already-serialised body (declared here, not imported, so routes.ts can import this file). */
export interface Reply {
  readonly status: number;
  readonly body: string;
}

import { toStill } from './badge-still.ts';
import { playableOnBadge } from './badge-video.ts';

/** Under the badge's ~3.5 KB cut, with room for the headers its server wraps around the body. */
export const MAX_BYTES = 3300;
/** The longest post text sent: two lines and a bit on the badge's card. */
const TEXT_MAX = 140;

/** This service's own reply for a path, as the phone gets it. */
export type Ask = (path: string) => Promise<Reply>;

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
/** A measured value `{ v }` (or `{ v: null, why }`) as a number, or null. */
const measured = (v: unknown): number | null => (isObj(v) ? num(v['v']) : null);
const reply = (status: number, value: unknown): Reply => ({ status, body: JSON.stringify(value) });
const NOT_FOUND: Reply = { status: 404, body: '{"error":"not found"}' };

async function askJson(ask: Ask, path: string): Promise<Json | null> {
  const r = await ask(path);
  if (r.status !== 200) return null;
  const v: unknown = JSON.parse(r.body);
  return isObj(v) ? v : null;
}

/* ------------------------------------------------------------------ words */

/** A count the way the card says it: 950, 9.5K, 92K, 1.2M. */
export function compact(n: number): string {
  const a = Math.abs(n);
  const cut = (v: number, unit: string) => `${v < 10 ? (Math.round(v * 10) / 10).toString() : Math.round(v).toString()}${unit}`;
  if (a >= 1e9) return cut(n / 1e9, 'B');
  if (a >= 1e6) return cut(n / 1e6, 'M');
  if (a >= 1e3) return cut(n / 1e3, 'K');
  return Math.round(n).toString();
}

/** Dollars as the card shows a cap: "$13K". */
export const usd = (n: number): string => `$${compact(n)}`;

/** A price with two significant digits under a dollar ("$0.000013"), cents above. */
export function price(p: number): string {
  if (p >= 1) return `$${p.toFixed(2)}`;
  if (p <= 0) return '$0';
  const lead = Math.max(0, -Math.floor(Math.log10(p)) - 1);
  return `$${p.toFixed(Math.min(lead + 2, 12))}`;
}

/**
 * Text the badge's font can draw: printable ASCII. Accents are taken off ("é" → "e"), curly quotes
 * and dashes made plain, and anything else dropped; runs of space collapse. Empty when nothing in
 * the text is drawable (a post in a script the font lacks), which the caller says with a reason.
 */
export function fold(text: string): string {
  const plain = text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[‘’‚′]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/[‐-―−]/g, '-')
    .replace(/…/g, '...')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[^\x20-\x7e]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return /[A-Za-z0-9]/.test(plain) ? plain : '';
}

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 3);
  const space = cut.lastIndexOf(' ');
  return `${space > max / 2 ? cut.slice(0, space) : cut}...`;
}

/* ------------------------------------------------------------------ feed */

/** The card's one row, as the badge draws it: the coin, or short grey words. */
export type BadgeCoin =
  | { readonly id: string; readonly t: string; readonly mc: string | null; readonly buy: boolean; readonly note?: string }
  | { readonly note: string; readonly create?: true };

/** The phone's `cardRow` (mobile/src/shared/coin-status.ts) in the badge's words. */
export function coinRow(coins: unknown): BadgeCoin {
  if (!isObj(coins)) return { note: "Couldn't check" };
  const kind = coins['kind'];
  if ((kind === 'one' || kind === 'matched') && isObj(coins['coin'])) {
    const c = coins['coin'];
    const id = typeof c['coinId'] === 'string' ? c['coinId'] : null;
    /* A ticker in a script the badge's font lacks falls back to the coin's name, then to a dash. */
    const t = [c['ticker'], c['name']].map((v) => (typeof v === 'string' ? clip(fold(v), 16) : '')).find((v) => v !== '') ?? '-';
    if (id !== null) {
      const cap = measured(c['marketCapUsd']);
      const buy = c['tradable'] === true;
      return { id, t, mc: cap === null ? null : usd(cap), buy, ...(buy ? {} : { note: "Can't be traded yet" }) };
    }
  }
  if (kind === 'unsure') {
    const n = num(coins['claimCount']) ?? 0;
    if (n <= 0) return { note: 'No coin yet', create: true };
    const more = coins['more'] === true;
    return { note: `${n}${more ? '+' : ''} ${n === 1 && !more ? 'coin uses' : 'coins use'} this name` };
  }
  if (kind === 'none') return { note: 'No coin yet', create: true };
  if (kind === 'pending') return { note: '- still checking' };
  if (kind === 'several' && Array.isArray(coins['coins'])) return { note: `${coins['coins'].length} coins` };
  return { note: "Couldn't check" };
}

export interface BadgePost {
  readonly id: string;
  readonly by: string;
  readonly src: string;
  /** Posted, unix seconds; null when the source did not say. */
  readonly at: number | null;
  readonly views: string | null;
  /** What the post says, in the badge's font; null with `why` when none of it can be drawn. */
  readonly text: string | null;
  readonly why?: string;
  /** Our copy of its picture (32 hex, for /badge/pic/post); null when there is none. */
  readonly pic: string | null;
  /** Our copy of the poster's picture (for /badge/pic/face); null when there is none. */
  readonly face: string | null;
  /** X's own picture of the poster (`<digits>.<file>`, also for /badge/pic/face), tried when our copy fails; neither: the handle's letter. */
  readonly fx: string | null;
  readonly video: boolean;
  readonly coin: BadgeCoin;
}

const HEX32 = /^[0-9a-f]{32}$/;
const file = (v: unknown): string | null => (typeof v === 'string' && HEX32.test(v) ? v : null);
/** An X profile picture named by its path under profile_images/: `<digits>.<file>`. */
const X_FACE = /^(\d{1,25})\.([A-Za-z0-9_-]{1,80}\.(?:jpg|jpeg|png|webp))$/;

/** X's own picture of the poster as `<digits>.<file>`, or null when the link is not an X profile picture. */
export function xFaceOf(link: unknown): string | null {
  if (typeof link !== 'string') return null;
  const m = /^https:\/\/pbs\.twimg\.com\/profile_images\/(\d{1,25})\/([A-Za-z0-9_-]{1,80}\.(?:jpg|jpeg|png|webp))$/.exec(link);
  return m === null ? null : `${m[1]}.${m[2]}`;
}

export function badgePost(p: Json, views: number | null): BadgePost | null {
  const id = typeof p['id'] === 'string' ? p['id'] : null;
  const by = typeof p['authorLabel'] === 'string' ? fold(p['authorLabel']) : '';
  if (id === null || by === '') return null;
  const tr = isObj(p['translation']) && typeof p['translation']['text'] === 'string' ? p['translation']['text'] : null;
  const raw = tr ?? (typeof p['excerpt'] === 'string' ? p['excerpt'] : '');
  const text = fold(raw);
  const posted = isObj(p['postedAt']) ? num(p['postedAt']['at']) : null;
  const total = views ?? measured(p['reach']);
  return {
    id,
    by,
    src: typeof p['sourceLabel'] === 'string' ? fold(p['sourceLabel']) : '',
    at: posted === null ? null : Math.floor(posted / 1000),
    views: total === null ? null : compact(total),
    text: text === '' ? null : clip(text, TEXT_MAX),
    ...(text === '' ? { why: raw.trim() === '' ? 'no_words' : 'not_in_font' } : {}),
    pic: file(p['thumbFile']),
    face: file(p['authorPictureFile']),
    fx: xFaceOf(p['authorPictureUrl']),
    video: isObj(p['video']) && playableOnBadge(p['video']['playUrl']),
    coin: coinRow(p['coins']),
  };
}

/**
 * Market caps for coins by Solana address, from the token page's own kept read (main.ts: the
 * market source's profile, kept a minute a coin, many coins a call). A coin it could not read is
 * absent, and the badge shows a dash.
 */
export type Caps = (addresses: readonly string[]) => Promise<ReadonlyMap<string, number>>;

/**
 * GET /badge/feed?cursor=N — For You's Most viewed Today, as many posts as fit one badge answer.
 *
 * ★ EVERY COIN ROW CARRIES A CAP WHEN ONE CAN BE READ (the owner, 2026-11-15: "it should show the
 * marketcap of the token on the feed"). A For You card's cap is often unread (`not_read_yet`): the
 * phone fills it live only once the coin is opened. The badge cannot open each coin, so the page's
 * missing caps are read here in one call through `caps`; a coin it cannot read keeps its dash.
 * `next` is the cursor to ask with next (null at the end). The badge drops an id it already holds,
 * since a post leaving the list between two asks can shift the next page by one.
 */
export async function badgeFeed(cursorRaw: string | null, ask: Ask, caps?: Caps): Promise<Reply> {
  const cursor = cursorRaw === null || cursorRaw === '' ? 0 : /^\d{1,5}$/.test(cursorRaw) ? Number(cursorRaw) : null;
  if (cursor === null) return { status: 400, body: '{"error":"bad request"}' };
  const r = await askJson(ask, `/rising/fyp/sorted?by=most_viewed&window=today&cursor=${cursor}`);
  if (r === null) return NOT_FOUND;
  const views = isObj(r['views']) ? r['views'] : {};
  const all = (Array.isArray(r['posts']) ? r['posts'] : []).filter(isObj);
  const built = all.map((p) => badgePost(p, typeof p['id'] === 'string' ? num(views[p['id']]) : null));
  const unread = [...new Set(built.flatMap((b) => (b !== null && 'id' in b.coin && b.coin.mc === null && b.coin.id.startsWith('solana:') ? [b.coin.id.slice(7)] : [])))];
  if (caps !== undefined && unread.length > 0) {
    let read: ReadonlyMap<string, number> = new Map();
    try {
      read = await caps(unread);
    } catch {
      /* An outage is not a cap: every row keeps its dash. */
    }
    for (let i = 0; i < built.length; i++) {
      const b = built[i];
      if (b === null || b === undefined || !('id' in b.coin) || b.coin.mc !== null) continue;
      const cap = read.get(b.coin.id.slice(7));
      if (cap !== undefined && Number.isFinite(cap) && cap > 0) built[i] = { ...b, coin: { ...b.coin, mc: usd(cap) } };
    }
  }
  const posts: BadgePost[] = [];
  let used = 0;
  for (const b of built) {
    used++;
    if (b === null || b === undefined) continue;
    if (posts.length > 0 && JSON.stringify({ posts: [...posts, b], next: '99999' }).length > MAX_BYTES) {
      used--;
      break;
    }
    posts.push(b);
  }
  const more = used < all.length || typeof r['next'] === 'string';
  return reply(200, { posts, next: more ? String(cursor + used) : null });
}

/* ------------------------------------------------------------------ chart */

export const BADGE_TIMEFRAMES = ['1m', '5m', '1h', '1D'] as const;
/** Candles sent: as many as the badge's chart has columns for at 6 px each. */
const CANDLES = 44;

/**
 * GET /badge/chart/:coinId?tf= — the token page's chart and head for one coin: name, cap,
 * liquidity, price, the change across the candles shown, and the candles in market cap scaled to
 * 0..999 with the axis's top and bottom as labels. A market that could not be read is
 * `{ kind: 'unavailable', why }`; the cap's absence keeps the about read's reason.
 */
export async function badgeChart(coinId: string, tfRaw: string | null, ask: Ask): Promise<Reply> {
  const tf = (BADGE_TIMEFRAMES as readonly string[]).includes(tfRaw ?? '') ? (tfRaw as string) : '5m';
  const id = encodeURIComponent(coinId);
  const [market, about] = await Promise.all([askJson(ask, `/coin/${id}/market?tf=${tf}`), askJson(ask, `/coin/${id}/about`)]);
  if (market === null) return NOT_FOUND;
  const coin = isObj(market['coin']) ? market['coin'] : {};
  const head = {
    tf,
    t: typeof coin['ticker'] === 'string' ? fold(coin['ticker']) : '',
    name: typeof coin['name'] === 'string' ? clip(fold(coin['name']), 32) : '',
  };
  const candles = (Array.isArray(market['candles']) ? market['candles'] : [])
    .filter(isObj)
    .map((c) => [num(c['o']), num(c['h']), num(c['l']), num(c['c'])] as const)
    .filter((c): c is readonly [number, number, number, number] => c.every((v) => v !== null && v > 0))
    .slice(-CANDLES);
  const capNow = about === null ? null : measured(about['marketCapUsd']);
  const liq = about === null ? null : measured(about['liquidityUsd']);
  if (market['kind'] !== 'read' || candles.length === 0) {
    /* An empty list is a coin nobody has traded on this chart's range; a missing one is a market not read. */
    const why = market['kind'] === 'read' && Array.isArray(market['candles']) ? 'no_trades_yet' : 'market_not_read';
    return reply(200, { kind: 'unavailable', why, ...head, mc: capNow === null ? null : usd(capNow), liq: liq === null ? null : usd(liq) });
  }
  const last = candles[candles.length - 1]![3];
  /* The axis reads in market cap when the cap was read (the token page's rule): every price times the
     supply the cap implies. Without a cap it reads in price. */
  const supply = capNow === null ? null : capNow / last;
  const scale = (p: number) => (supply === null ? p : p * supply);
  const lo = Math.min(...candles.map((c) => c[2]));
  const hi = Math.max(...candles.map((c) => c[1]));
  const span = hi - lo || hi || 1;
  const at = (p: number) => Math.round(((p - lo) / span) * 999);
  const first = candles[0]![0];
  return reply(200, {
    kind: 'read',
    ...head,
    price: price(last),
    ch: Math.round(((last - first) / first) * 10000) / 100,
    mc: capNow === null ? null : usd(capNow),
    liq: liq === null ? null : usd(liq),
    axis: supply === null ? 'price' : 'cap',
    top: supply === null ? price(hi) : compact(scale(hi)),
    bottom: supply === null ? price(lo) : compact(scale(lo)),
    now: supply === null ? price(last) : compact(scale(last)),
    c: candles.map((c) => c.map(at)),
  });
}

/* ------------------------------------------------------------------ pictures */

export type PicKind = 'post' | 'face' | 'coin';

/** Each kind's badge size (pixels, before the badge scales it) and whether its corners are cut round. */
const PIC_SIZES: Record<PicKind, { readonly w: number; readonly h: number; readonly round: boolean }> = {
  post: { w: 75, h: 30, round: false }, //  x4 on the badge: the card's picture when the live link is down
  face: { w: 32, h: 32, round: true }, //   x1: the card's face, one picture pixel to one screen pixel
  coin: { w: 20, h: 20, round: true }, //   x1 on a card's coin row, x2 on the chart's head
};
/**
 * Faces and coin logos in full colour (badge-still.ts's ~90, one character each), not 16 (the owner,
 * 2026-11-15: "I can't really see the PFP of the people on the feed"): at 32 x 32 a face in 16
 * colours is a blur of flat patches; in 90 it is the person.
 */
const FULL_COLOUR: ReadonlySet<PicKind> = new Set(['face', 'coin']);
/**
 * A post's picture at its other sizes (`?size=`). `full`: the whole screen x5 (320 x 215) in one
 * answer. `sharp` (the whole screen x2, 320 x 216) and `cardsharp` (the card's slot x2, 300 x 120)
 * have 2.5x the pixels, too many for one answer: they come in strips of STRIP_ROWS rows
 * (`&part=0..n-1`, each under MAX_BYTES), all cut from one shrink so every strip shares a palette.
 */
const POST_SIZES: Record<string, { readonly w: number; readonly h: number; readonly round: boolean; readonly strips: boolean }> = {
  full: { w: 64, h: 43, round: false, strips: false },
  sharp: { w: 160, h: 108, round: false, strips: true },
  cardsharp: { w: 150, h: 60, round: false, strips: true },
};
/** Rows a strip carries: 18 rows of 160 is ~3.2 KB with its palette, under one badge answer. */
export const STRIP_ROWS = 18;
/** Characters a picture's colours are written with; '.' is see-through on the badge. */
const CHARS = 'ABCDEFGHIJKLMNOP';
const COLOURS = CHARS.length;

export interface BadgePicsDeps {
  /** The public bucket the phone loads our copies from, without a trailing slash; null: no pictures. */
  readonly base: string | null;
  readonly fetch: (url: string) => Promise<{ readonly ok: boolean; arrayBuffer(): Promise<ArrayBuffer> }>;
}

/** Where our copy of a picture is, or null when the id is not one of ours. */
export function picUrl(base: string, kind: PicKind, id: string): string | null {
  if (kind === 'coin') return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(id) ? `${base}/coin-logos/64/${id}` : null;
  if (kind === 'face') {
    const x = X_FACE.exec(id);
    if (x !== null) return `https://pbs.twimg.com/profile_images/${x[1]}/${x[2]}`;
  }
  if (!HEX32.test(id)) return null;
  return kind === 'post' ? `${base}/post-pics/${id}` : `${base}/author-pics/${id}`;
}

export interface PixelRows {
  readonly w: number;
  readonly h: number;
  /** Character → colour, 0xRRGGBB, for the badge's `palette` option. */
  readonly pal: Readonly<Record<string, number>>;
  readonly rows: readonly string[];
}

/** RGBA pixels already cut to ≤16 colours, written as rows (see-through and cut corners as '.'). */
export function toRows(rgba: Uint8Array, w: number, h: number, round: boolean): PixelRows {
  const pal: Record<string, number> = {};
  const index = new Map<number, string>();
  const rows: string[] = [];
  for (let y = 0; y < h; y++) {
    let row = '';
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const dx = x + 0.5 - w / 2;
      const dy = y + 0.5 - h / 2;
      if ((rgba[i + 3] ?? 0) < 128 || (round && dx * dx + dy * dy > (w / 2) * (w / 2))) {
        row += '.';
        continue;
      }
      const rgb = ((rgba[i] ?? 0) << 16) | ((rgba[i + 1] ?? 0) << 8) | (rgba[i + 2] ?? 0);
      let ch = index.get(rgb);
      if (ch === undefined) {
        /* Past 16 (the quantiser keeps under it; this is the guard): the nearest colour already named. */
        if (index.size >= COLOURS) {
          let best = '';
          let bd = Infinity;
          for (const [c, k] of index) {
            const d = (((c >> 16) & 255) - (rgb >> 16)) ** 2 + (((c >> 8) & 255) - ((rgb >> 8) & 255)) ** 2 + ((c & 255) - (rgb & 255)) ** 2;
            if (d < bd) [bd, best] = [d, k];
          }
          ch = best;
        } else {
          ch = CHARS[index.size] as string;
          index.set(rgb, ch);
          pal[ch] = rgb;
        }
      }
      row += ch;
    }
    rows.push(row);
  }
  return { w, h, pal, rows };
}

/** RGBA pixels in full colour (toStill's ~90), see-through and cut corners as '.'. */
export function fullColour(rgba: Uint8Array, w: number, h: number, round: boolean): PixelRows {
  const rgb = new Uint8Array(w * h * 3);
  for (let i = 0; i < w * h; i++) {
    rgb[i * 3] = rgba[i * 4] ?? 0;
    rgb[i * 3 + 1] = rgba[i * 4 + 1] ?? 0;
    rgb[i * 3 + 2] = rgba[i * 4 + 2] ?? 0;
  }
  const still = toStill(rgb, w, h);
  const rows = still.rows.map((row, y) =>
    [...row].map((c, x) => {
      const dx = x + 0.5 - w / 2;
      const dy = y + 0.5 - h / 2;
      return (rgba[(y * w + x) * 4 + 3] ?? 0) < 128 || (round && dx * dx + dy * dy > (w / 2) * (w / 2)) ? '.' : c;
    }).join(''),
  );
  return { w, h, pal: still.chars, rows };
}

/**
 * The picture route, with what it made kept (`keep` pictures, oldest out first): a feed's worth of
 * badges asks for the same few dozen pictures, and each costs one bucket read and one shrink.
 */
export function createBadgePics(deps: BadgePicsDeps, keep = 600) {
  const kept = new Map<string, PixelRows>();
  /** One strip of a striped picture: its rows from `y`, the shared palette, and how many strips there are. */
  const strip = (rows: PixelRows, part: number): Reply => {
    const n = Math.ceil(rows.h / STRIP_ROWS);
    if (!(part >= 0 && part < n)) return NOT_FOUND;
    const y = part * STRIP_ROWS;
    return reply(200, { w: rows.w, h: rows.h, y, n, pal: rows.pal, rows: rows.rows.slice(y, y + STRIP_ROWS) });
  };
  return async function pic(kindRaw: string, id: string, sizeName: string | null = null, part = 0): Promise<Reply> {
    if (deps.base === null || (kindRaw !== 'post' && kindRaw !== 'face' && kindRaw !== 'coin')) return NOT_FOUND;
    const kind: PicKind = kindRaw;
    const url = picUrl(deps.base, kind, id);
    if (url === null) return NOT_FOUND;
    const other = kind === 'post' && sizeName !== null ? POST_SIZES[sizeName] : undefined;
    const size = other ?? PIC_SIZES[kind];
    const answer = (rows: PixelRows): Reply => (other?.strips === true ? strip(rows, part) : reply(200, rows));
    const key = `${kind}:${id}:${size.w}`;
    const hit = kept.get(key);
    if (hit !== undefined) return answer(hit);
    const res = await deps.fetch(url);
    /* No copy yet (or the bucket refused): the badge keeps its letter or blank, and asks again later. */
    if (!res.ok) return reply(404, { error: 'not found', why: 'no_copy' });
    const { default: sharp } = await import('sharp');
    if (other === undefined && FULL_COLOUR.has(kind)) {
      const rgba = new Uint8Array(await sharp(Buffer.from(await res.arrayBuffer())).resize(size.w, size.h, { fit: 'cover' }).ensureAlpha().raw().toBuffer());
      const rows = fullColour(rgba, size.w, size.h, size.round);
      kept.set(key, rows);
      if (kept.size > keep) kept.delete(kept.keys().next().value as string);
      return answer(rows);
    }
    const quantised = await sharp(Buffer.from(await res.arrayBuffer()))
      .resize(size.w, size.h, { fit: 'cover' })
      .png({ palette: true, colours: COLOURS, dither: 0 })
      .toBuffer();
    const rgba = await sharp(quantised).ensureAlpha().raw().toBuffer();
    const rows = toRows(new Uint8Array(rgba), size.w, size.h, size.round);
    kept.set(key, rows);
    if (kept.size > keep) kept.delete(kept.keys().next().value as string);
    return answer(rows);
  };
}

export type BadgePics = ReturnType<typeof createBadgePics>;
