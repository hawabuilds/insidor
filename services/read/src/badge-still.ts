/**
 * wss://…/badge/still?pic=<file>&size=full|card — a post's picture for the Breakpoint badge at the
 * screen's own resolution: one picture pixel to one screen pixel, about 90 colours, the way an app's
 * bundled picture shows (the owner, 2026-11-15, holding up another team's badge: "this persons' one
 * isnt pixalated").
 *
 * ★ WHY A SOCKET. A badge's web answers are ~3.5 KB and 60 a minute; a full-screen picture at full
 * resolution is ~70 KB, so over the web it would take twenty answers and most of a minute. The badge's
 * one socket (badge-video.ts says why it reaches this service directly) carries ≤ 4 KB a message with
 * no per-minute cap, so the picture comes in ~18 messages in a second or two.
 *
 * ★ AS ROWS THE BADGE'S OWN PICTURE DRAWING READS. The first message names the colours (`chars`: one
 * printable character each, never `"`, `\` or `.`, so rows need no escaping and nothing is
 * see-through); then `{ y, rows }` strips of ROWS rows, each under 4 KB; then `{ end: true }`. The
 * badge draws each strip with ui.image as it lands, so the picture fills in from the top.
 *
 * ★ OUR OWN COPY ONLY. `pic` must be a 32-hex file name, read from the bucket's large copy
 * (post-pics/sheet/, 1080 wide) and else the card copy (post-pics/, 360): never a link a caller
 * names. Kept once made (`keep` pictures), since a feed's worth of badges asks for the same few.
 *
 * What breaks if changed carelessly: a strip over 4 KB closes the badge's socket ("too big"); a
 * colour character the badge's palette cannot take fails the whole picture.
 */

import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';

import { acceptKey, frame, ROW_CHARS } from './badge-video.ts';
import type { Logger } from './log.ts';

/** The two sizes: the whole app area, and the card's picture slot. */
export const STILL_SIZES = { full: { w: 320, h: 216 }, card: { w: 300, h: 120 } } as const;
/** Printable characters a colour may be written with: not `"` or `\` (escaped in JSON) or `.` (see-through on the badge). */
export const STILL_CHARS = ROW_CHARS;
const COLOURS = 90;
const FILE = /^[0-9a-f]{32}$/;

export interface BadgeStillDeps {
  readonly base: string | null;
  readonly log: Logger;
  readonly fetch: (url: string) => Promise<{ readonly ok: boolean; arrayBuffer(): Promise<ArrayBuffer> }>;
}

export interface Still {
  readonly w: number;
  readonly h: number;
  readonly chars: Readonly<Record<string, number>>;
  readonly rows: readonly string[];
}

/** RGB pixels cut to at most COLOURS colours (k-means on a sample, every pixel mapped), written as rows. */
export function toStill(rgb: Uint8Array, w: number, h: number, colours = COLOURS): Still {
  const n = w * h;
  const step = Math.max(1, Math.floor(n / 8000));
  let pal: [number, number, number][] = Array.from({ length: colours }, (_, i) => {
    const p = Math.floor(((i + 0.5) / colours) * n) * 3;
    return [rgb[p] ?? 0, rgb[p + 1] ?? 0, rgb[p + 2] ?? 0];
  });
  const nearest = (r: number, g: number, b: number): number => {
    let best = 0;
    let bd = Infinity;
    for (let j = 0; j < pal.length; j++) {
      const c = pal[j]!;
      const d = (r - c[0]) ** 2 + (g - c[1]) ** 2 + (b - c[2]) ** 2;
      if (d < bd) [bd, best] = [d, j];
    }
    return best;
  };
  for (let round = 0; round < 8; round++) {
    const sum = pal.map(() => [0, 0, 0, 0]);
    for (let i = 0; i < n; i += step) {
      const r = rgb[i * 3] ?? 0, g = rgb[i * 3 + 1] ?? 0, b = rgb[i * 3 + 2] ?? 0;
      const s = sum[nearest(r, g, b)]!;
      s[0]! += r; s[1]! += g; s[2]! += b; s[3]!++;
    }
    pal = pal.map((c, j) => {
      const s = sum[j]!;
      return s[3]! > 0 ? [Math.round(s[0]! / s[3]!), Math.round(s[1]! / s[3]!), Math.round(s[2]! / s[3]!)] : c;
    });
  }
  const seen = new Map<number, number>();
  const rows: string[] = [];
  for (let y = 0; y < h; y++) {
    let row = '';
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      const r = rgb[i] ?? 0, g = rgb[i + 1] ?? 0, b = rgb[i + 2] ?? 0;
      const key = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2);
      let j = seen.get(key);
      if (j === undefined) {
        j = nearest(r, g, b);
        seen.set(key, j);
      }
      row += STILL_CHARS[j];
    }
    rows.push(row);
  }
  return { w, h, chars: Object.fromEntries(pal.map((c, j) => [STILL_CHARS[j], (c[0] << 16) | (c[1] << 8) | c[2]])), rows };
}

/** Rows a message carries for a width: the most that keep `{"y":…,"rows":[…]}` under 4,000 bytes. */
export const rowsPerMessage = (w: number): number => Math.floor(3_960 / (w + 3));

export function createBadgeStill(deps: BadgeStillDeps, keep = 60) {
  const kept = new Map<string, Still>();

  async function still(file: string, size: keyof typeof STILL_SIZES): Promise<Still | null> {
    const key = `${file}:${size}`;
    const hit = kept.get(key);
    if (hit !== undefined) return hit;
    if (deps.base === null) return null;
    let res = await deps.fetch(`${deps.base}/post-pics/sheet/${file}`);
    if (!res.ok) res = await deps.fetch(`${deps.base}/post-pics/${file}`);
    if (!res.ok) return null;
    const { w, h } = STILL_SIZES[size];
    const { default: sharp } = await import('sharp');
    const rgb = await sharp(Buffer.from(await res.arrayBuffer())).resize(w, h, { fit: 'cover' }).removeAlpha().raw().toBuffer();
    const made = toStill(new Uint8Array(rgb), w, h);
    kept.set(key, made);
    if (kept.size > keep) kept.delete(kept.keys().next().value as string);
    return made;
  }

  /** Answers a socket upgrade on /badge/still; false for any other path. */
  function upgrade(req: IncomingMessage, socket: Duplex): boolean {
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname !== '/badge/still') return false;
    const key = req.headers['sec-websocket-key'];
    if (typeof key !== 'string' || req.headers.upgrade?.toLowerCase() !== 'websocket') {
      socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      return true;
    }
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${acceptKey(key)}\r\n\r\n`);
    const send = (text: string) => {
      if (!socket.destroyed) socket.write(frame(1, Buffer.from(text)));
    };
    const finish = (why: string | null) => {
      send(JSON.stringify(why === null ? { end: true } : { end: true, why }));
      if (!socket.destroyed) socket.write(frame(8, Buffer.from([0x03, 0xe8])));
      socket.end();
    };
    socket.on('error', () => undefined);
    socket.on('data', (b: Buffer) => {
      if (((b[0] ?? 0) & 0x0f) === 8) socket.end();
    });
    const file = url.searchParams.get('pic') ?? '';
    const size = url.searchParams.get('size') === 'card' ? 'card' : 'full';
    if (!FILE.test(file)) return finish('bad_pic'), true;
    void still(file, size).then(
      (s) => {
        if (s === null) return finish('no_copy');
        send(JSON.stringify({ w: s.w, h: s.h, chars: s.chars }));
        const per = rowsPerMessage(s.w);
        for (let y = 0; y < s.h; y += per) send(JSON.stringify({ y, rows: s.rows.slice(y, y + per) }));
        finish(null);
      },
      (e: unknown) => {
        deps.log.info('badge still failed', { err: e instanceof Error ? e.message : String(e) });
        finish('not_read');
      },
    );
    return true;
  }

  return { upgrade, still };
}
