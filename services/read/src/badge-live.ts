/**
 * wss://…/badge/live — one connection a Breakpoint badge holds open while its Insidor feed is on
 * screen, over which it asks for everything the feed draws: a page of posts, pictures, full-resolution
 * pictures, a coin's chart, a post's video.
 *
 * ★ WHY ONE CONNECTION (the owner, 2026-11-15: "i want pfp and image to load instantly ... different
 * components are loading separately"). A badge's web requests go one at a time through the badge's
 * server, 60 a minute, so a card's face, coin logo and picture arrived one after another. A badge may
 * also open only 20 sockets a minute, so a socket per picture cannot keep up with scrolling. Over one
 * open socket the badge sends all of a card's asks at once, and the next cards' too, and answers come
 * back as fast as the link carries them; the badge draws a card once its pieces are in.
 *
 * ★ THE ANSWERS ARE THE ROUTES' OWN. Every ask is answered by the same code as the web route or socket
 * it stands for (badge.ts, badge-still.ts, badge-video.ts), tagged with what was asked (`t`, and the
 * ask's own ids) so the badge can match it. Nothing is worked out here.
 *
 *   badge sends                     the service answers
 *   {t:'feed', c}                   {t:'feed', c, d}                 d: GET /badge/feed?cursor=c
 *   {t:'pic', k, i}                 {t:'pic', k, i, d}               d: GET /badge/pic/k/i (null: none)
 *   {t:'still', i, s}               {t:'still', i, s, w, h, chars}, then {t:'sr', i, s, y, rows}…,
 *                                   then {t:'se', i, s, ok}          badge-still.ts, at s 'card'|'full'
 *   {t:'chart', i, f}               {t:'chart', i, f, d}             d: GET /badge/chart/i?tf=f
 *   {t:'video', i, s}               {t:'v', …} and binary frames, then {t:'ve', why}; one at a time
 *   {t:'prep', i, s}                nothing yet: the post's video (s 'cardsharp' | 'sharp' | 'full') starts
 *                                   decoding, so a {t:'video', i, s} that follows plays at once (one at a time)
 *   {t:'stop'}                      the video stops
 *
 * What breaks if changed carelessly: every message must stay under the badge's 4 KB (a still's rows
 * are fewer per message here than on badge-still.ts's own socket, to leave room for the tags), and a
 * client frame over 125 + 65,535 bytes is refused, never buffered without end.
 */

import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';

import type { Ask, BadgePics, Caps } from './badge.ts';
import { badgeChart, badgeFeed } from './badge.ts';
import type { Still } from './badge-still.ts';
import { acceptKey, frame, type Prepared, type VideoSink } from './badge-video.ts';
import type { Logger } from './log.ts';

export interface BadgeLiveDeps {
  readonly ask: Ask;
  readonly caps?: Caps;
  readonly pics: BadgePics;
  readonly still: (file: string, size: 'full' | 'card') => Promise<Still | null>;
  readonly video: (postId: string, size: string | null, sink: VideoSink, done: (why: string | null) => void) => () => void;
  /** Starts a video decoding ahead, to be played on the next matching {t:'video'} (badge-video.ts). */
  readonly prepare?: (postId: string, size: string | null) => Prepared;
  readonly log: Logger;
}

/** Rows of a still a tagged message carries: room under 4,000 bytes for `{"t":"sr","i":…,"s":…,"y":…,"rows":[…]}`. */
export const liveRowsPerMessage = (w: number): number => Math.floor(3_860 / (w + 3));
const FILE = /^[0-9a-f]{32}$/;
const str = (v: unknown, max = 200): string | null => (typeof v === 'string' && v.length <= max ? v : null);

/** Client frames out of a byte stream (masked, unfragmented); returns the frames and what is left over. */
export function readFrames(buf: Buffer): { frames: { op: number; data: Buffer }[]; rest: Buffer; bad: boolean } {
  const frames: { op: number; data: Buffer }[] = [];
  let at = 0;
  for (;;) {
    if (buf.length - at < 2) break;
    const op = (buf[at] ?? 0) & 0x0f;
    const masked = ((buf[at + 1] ?? 0) & 0x80) !== 0;
    let len = (buf[at + 1] ?? 0) & 0x7f;
    let head = 2;
    if (len === 127) return { frames, rest: Buffer.alloc(0), bad: true };
    if (len === 126) {
      if (buf.length - at < 4) break;
      len = buf.readUInt16BE(at + 2);
      head = 4;
    }
    const maskLen = masked ? 4 : 0;
    if (buf.length - at < head + maskLen + len) break;
    const data = Buffer.from(buf.subarray(at + head + maskLen, at + head + maskLen + len));
    if (masked) for (let i = 0; i < data.length; i++) data[i] = (data[i] ?? 0) ^ (buf[at + head + (i % 4)] ?? 0);
    frames.push({ op, data });
    at += head + maskLen + len;
  }
  return { frames, rest: buf.subarray(at), bad: false };
}

export function createBadgeLive(deps: BadgeLiveDeps) {
  function upgrade(req: IncomingMessage, socket: Duplex): boolean {
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname !== '/badge/live') return false;
    const key = req.headers['sec-websocket-key'];
    if (typeof key !== 'string' || req.headers.upgrade?.toLowerCase() !== 'websocket') {
      socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      return true;
    }
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${acceptKey(key)}\r\n\r\n`);
    let open = true;
    const send = (m: Record<string, unknown>) => {
      if (open && !socket.destroyed) socket.write(frame(1, Buffer.from(JSON.stringify(m))));
    };
    let stopVideo: (() => void) | null = null;
    let prepared: Prepared | null = null;
    const close = () => {
      if (!open) return;
      open = false;
      stopVideo?.();
      stopVideo = null;
      prepared?.stop();
      prepared = null;
    };
    socket.on('close', close);
    socket.on('error', close);

    const parse = (body: string): unknown => {
      try {
        return JSON.parse(body);
      } catch {
        return null;
      }
    };

    async function answer(m: Record<string, unknown>): Promise<void> {
      const t = m['t'];
      if (t === 'feed') {
        const c = str(m['c'], 8) ?? '0';
        const r = await badgeFeed(c, deps.ask, deps.caps);
        send({ t, c, d: r.status === 200 ? parse(r.body) : null });
      } else if (t === 'pic') {
        const k = str(m['k'], 8) ?? '';
        const i = str(m['i'], 120) ?? '';
        const r = await deps.pics(k, i);
        send({ t, k, i, d: r.status === 200 ? parse(r.body) : null });
      } else if (t === 'still') {
        const i = str(m['i'], 40) ?? '';
        const s = m['s'] === 'full' ? 'full' : 'card';
        const made = FILE.test(i) ? await deps.still(i, s) : null;
        if (made === null) return send({ t: 'se', i, s, ok: false });
        send({ t, i, s, w: made.w, h: made.h, chars: made.chars });
        const per = liveRowsPerMessage(made.w);
        for (let y = 0; y < made.h; y += per) send({ t: 'sr', i, s, y, rows: made.rows.slice(y, y + per) });
        send({ t: 'se', i, s, ok: true });
      } else if (t === 'chart') {
        const i = str(m['i'], 80) ?? '';
        const f = str(m['f'], 4);
        const r = await badgeChart(i, f, deps.ask);
        send({ t, i, f, d: r.status === 200 ? parse(r.body) : null });
      } else if (t === 'prep') {
        const i = str(m['i'], 80) ?? '';
        if (deps.prepare === undefined || (prepared?.postId === i && prepared.size === (str(m['s'], 12) ?? 'sharp'))) return;
        prepared?.stop();
        prepared = deps.prepare(i, str(m['s'], 12) ?? 'sharp');
      } else if (t === 'video') {
        stopVideo?.();
        const i = str(m['i'], 80) ?? '';
        const s = str(m['s'], 12);
        const sink: VideoSink = {
          text: (v) => send({ t: 'v', i, ...v }),
          binary: (b) => {
            if (open && !socket.destroyed) socket.write(frame(2, b));
          },
          backlog: () => socket.writableLength,
        };
        let mine: (() => void) | null = null;
        const done = (why: string | null) => {
          if (stopVideo === mine) stopVideo = null;
          send({ t: 've', i, why });
        };
        /* The video prepared as the card landed, when it is the one asked for: it plays at once. */
        if (prepared !== null && prepared.postId === i && prepared.size === s) {
          const p = prepared;
          prepared = null;
          mine = () => p.stop();
          stopVideo = mine;
          p.attach(sink, done);
        } else {
          mine = deps.video(i, s, sink, done);
          stopVideo = mine;
        }
      } else if (t === 'stop') {
        stopVideo?.();
        stopVideo = null;
        prepared?.stop();
        prepared = null;
      }
    }

    let pending: Buffer = Buffer.alloc(0);
    socket.on('data', (chunk: Buffer) => {
      pending = Buffer.concat([pending, chunk]);
      const { frames, rest, bad } = readFrames(pending);
      pending = rest;
      if (bad || pending.length > 70_000) {
        close();
        socket.destroy();
        return;
      }
      for (const f of frames) {
        if (f.op === 8) {
          close();
          if (!socket.destroyed) socket.end(frame(8, Buffer.from([0x03, 0xe8])));
          return;
        }
        if (f.op === 9) {
          if (!socket.destroyed) socket.write(frame(10, f.data));
          continue;
        }
        if (f.op !== 1) continue;
        const m = parse(f.data.toString('utf8'));
        if (typeof m !== 'object' || m === null || Array.isArray(m)) continue;
        answer(m as Record<string, unknown>).catch((e: unknown) => {
          deps.log.info('badge live ask failed', { err: e instanceof Error ? e.message : String(e) });
        });
      }
    });
    return true;
  }
  return { upgrade };
}
