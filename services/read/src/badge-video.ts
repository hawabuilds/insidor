/**
 * wss://…/badge/video?post=<id> — a For You post's video for the Breakpoint badge (badge/feed/),
 * as 16-colour frames the badge draws onto a canvas, played at `fps` while the socket is open.
 *
 * ★ WHY A SOCKET, AND WHY HERE. A badge cannot play a video file: it plays only GIFs bundled with
 * its app, and its web requests are 60 a minute at 3.5 KB each, a still a second at best. A badge
 * app may hold ONE WebSocket to a host it lists, ≤ 4 KB a message either way, with no per-minute
 * cap on what arrives. So this decodes the post's own playable file (the one the phone's card
 * plays: card-video.ts / sheet-media.ts) with ffmpeg, shrinks each frame to the badge's card slot
 * (W × H, drawn 4× there) and 16 colours, and sends each frame as one binary message of packed
 * 4-bit indexes, with the palette sent as text whenever it changes. Vercel does not carry sockets,
 * so the badge reaches this service on its own address.
 *
 * ★ BOUNDED. `maxStreams` at once (more are told `busy`), `seconds` per stream, ffmpeg killed the
 * moment the socket closes, and only a file on `VIDEO_HOSTS`: the address comes from our own stored
 * media, and this never fetches anything else. A post with no playable file of its own (a still,
 * or a TikTok video: our copy of its file, post-video.ts, is on none of those hosts and is not read
 * here) is told `no_video`, and the badge keeps the still it already shows.
 *
 * ★ THE SOCKET IS WRITTEN BY HAND (RFC 6455, server side, text and binary frames under 64 KB, no
 * extensions): this service has no framework and one route that needs it.
 *
 * ★ THREE SIZES. `size=card` (the default) is the card's slot, VIDEO_W x VIDEO_H drawn 4x; `size=full`
 * is the whole screen, FULL_W x FULL_H drawn 4x (320 x 216). Each frame says its size in the palette
 * message, and the badge draws what it is told. `size=sharp` is the whole screen at SHARP_W x SHARP_H
 * drawn 2x (2.5x the pixels, the owner 2026-11-15: "make the image or video quality clearer"): too
 * many pixels for the badge to set one by one in Lua, so a sharp frame goes as text rows the badge's
 * own picture drawing reads (`rows`, ROWS_A_MESSAGE to a message, ~90 colours named in the palette
 * message's `chars`, one character a pixel, so the extra colours cost nothing), at SHARP_FPS frames
 * a second. It is the full-screen default.  is the same, CARD_SHARP_W x CARD_SHARP_H
 * drawn 2x over the card's 300 x 120 picture: the owner (2026-11-15) wants a card's video to play
 * on the card, and a coarse 16-colour clip there was a visible drop from the crisp picture.
 *
 * What breaks if changed carelessly: the sizes must match the badge's canvases (badge/insidor/
 * lib/feed.lua) and a frame must stay under 4 KB, or the badge closes the socket ("too big"):
 * FULL_W x FULL_H / 2 bytes is 2,160.
 */

import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex, Readable } from 'node:stream';

import { CARD_VIDEO_OWN_SQL } from './card-video.ts';
import type { Logger } from './log.ts';
import type { Db } from './queries.ts';
import { sheetMedia } from './sheet-media.ts';

export const VIDEO_W = 75;
export const VIDEO_H = 30;
export const FULL_W = 80;
export const FULL_H = 54;
export const SHARP_W = 160;
export const SHARP_H = 108;
/** The card's picture slot (300 x 120) drawn 2x: a card plays its video in place, as crisp as its picture. */
export const CARD_SHARP_W = 150;
export const CARD_SHARP_H = 60;
const SHARP_FPS = 4;
/** Rows of a sharp frame a message carries: 20 rows of 160 letters is ~3.3 KB, under the badge's 4 KB. */
export const ROWS_A_MESSAGE = 20;
/**
 * Printable characters a colour may be written with in rows the badge's picture drawing reads: not
 * `"` or `\` (escaped in JSON) or `.` (see-through on the badge). badge-still.ts uses the same set.
 */
export const ROW_CHARS = Array.from({ length: 94 }, (_, i) => String.fromCharCode(33 + i)).filter((c) => c !== '"' && c !== '\\' && c !== '.').join('');
/** Colours of a smooth frame (packed two pixels a byte, so 16), and of a sharp one (one character a pixel). */
const COLOURS = 16;
const SHARP_COLOURS = 90;
/**
 * Hosts a post's file may be decoded from: the post source's own video stores. X serves a post's
 * video from either (a feed card marked as a video whose file sat on video-s was refused, and the
 * badge said "This video can't play", 2026-11-15). badge.ts marks a card a video only when this says yes.
 */
export const VIDEO_HOSTS: readonly string[] = ['video.twimg.com', 'video-s.twimg.com'];
/** Whether the badge can play this file: one of VIDEO_HOSTS. */
export function playableOnBadge(url: unknown): boolean {
  if (typeof url !== 'string') return false;
  try {
    return VIDEO_HOSTS.includes(new URL(url).hostname);
  } catch {
    return false;
  }
}
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const POST_ID = /^[a-z]{1,12}:[A-Za-z0-9_-]{1,64}$/;

/** Where a video's messages go: badge-video.ts's own socket, or badge-live.ts's. */
export interface VideoSink {
  readonly text: (message: Record<string, unknown>) => void;
  readonly binary: (frame: Buffer) => void;
  /** Bytes still waiting to go out; frames are dropped past 16 KB. */
  readonly backlog: () => number;
}

/** A post's video being decoded ahead, waiting to be played (badge-video.ts `prepare`). */
export interface Prepared {
  readonly postId: string;
  readonly size: string | null;
  readonly attach: (sink: VideoSink, done: (why: string | null) => void) => void;
  readonly stop: () => void;
}

export interface BadgeVideoDeps {
  readonly db: Db;
  readonly log: Logger;
  readonly ffmpeg?: string;
  readonly fps?: number;
  readonly seconds?: number;
  readonly maxStreams?: number;
  /** Starts the decoder; replaced in tests. */
  readonly decode?: (args: readonly string[]) => ChildProcessByStdio<null, Readable, Readable>;
}

/* ------------------------------------------------------------------ the socket */

/** The handshake's answer key for a client's Sec-WebSocket-Key. */
export const acceptKey = (key: string): string => createHash('sha1').update(key + GUID).digest('base64');

/** One unmasked server frame: 1 text, 2 binary, 8 close, 10 pong. */
export function frame(opcode: number, payload: Buffer): Buffer {
  const n = payload.length;
  const head = n < 126 ? Buffer.from([0x80 | opcode, n]) : Buffer.from([0x80 | opcode, 126, n >> 8, n & 255]);
  return Buffer.concat([head, payload]);
}

/* ------------------------------------------------------------------ colours */

/** `count` colours for an RGB frame (16 by default): k-means seeded evenly through the frame (or from `seed`), 4 rounds on a sample. */
export function palette(rgb: Uint8Array, seed: readonly number[] | null, count = COLOURS): number[] {
  const n = rgb.length / 3;
  const step = Math.max(1, Math.floor(n / 6000));
  let pal: [number, number, number][] = seed !== null && seed.length === count
    ? seed.map((c) => [(c >> 16) & 255, (c >> 8) & 255, c & 255])
    : Array.from({ length: count }, (_, i) => {
        const p = Math.floor(((i + 0.5) / count) * n) * 3;
        return [rgb[p] ?? 0, rgb[p + 1] ?? 0, rgb[p + 2] ?? 0];
      });
  for (let round = 0; round < 4; round++) {
    const sum = pal.map(() => [0, 0, 0, 0]);
    for (let i = 0; i < n; i += step) {
      const r = rgb[i * 3] ?? 0, g = rgb[i * 3 + 1] ?? 0, b = rgb[i * 3 + 2] ?? 0;
      const j = nearest(pal, r, g, b);
      const s = sum[j]!;
      s[0]! += r; s[1]! += g; s[2]! += b; s[3]!++;
    }
    pal = pal.map((c, j) => {
      const s = sum[j]!;
      return s[3]! > 0 ? [Math.round(s[0]! / s[3]!), Math.round(s[1]! / s[3]!), Math.round(s[2]! / s[3]!)] : c;
    });
  }
  return pal.map(([r, g, b]) => (r << 16) | (g << 8) | b);
}

function nearest(pal: readonly (readonly [number, number, number])[], r: number, g: number, b: number): number {
  let best = 0;
  let bd = Infinity;
  for (let j = 0; j < pal.length; j++) {
    const c = pal[j]!;
    const d = (r - c[0]) ** 2 + (g - c[1]) ** 2 + (b - c[2]) ** 2;
    if (d < bd) [bd, best] = [d, j];
  }
  return best;
}

/** A frame as the badge reads it: two pixels a byte, the left one in the high four bits. */
/** A frame as rows of palette characters (ROW_CHARS[j] for the palette's j-th colour), for the badge's picture drawing. */
export function letterRows(rgb: Uint8Array, w: number, pal: readonly number[]): string[] {
  const cols = pal.map((c) => [(c >> 16) & 255, (c >> 8) & 255, c & 255] as const);
  const rows: string[] = [];
  const n = rgb.length / 3;
  const seen = new Map<number, string>();
  let row = '';
  for (let i = 0; i < n; i++) {
    const r = rgb[i * 3] ?? 0, g = rgb[i * 3 + 1] ?? 0, b = rgb[i * 3 + 2] ?? 0;
    const key = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2);
    let ch = seen.get(key);
    if (ch === undefined) {
      ch = ROW_CHARS[nearest(cols, r, g, b)] as string;
      seen.set(key, ch);
    }
    row += ch;
    if ((i + 1) % w === 0) {
      rows.push(row);
      row = '';
    }
  }
  return rows;
}

export function pack(rgb: Uint8Array, pal: readonly number[]): Buffer {
  const cols = pal.map((c) => [(c >> 16) & 255, (c >> 8) & 255, c & 255] as const);
  const n = rgb.length / 3;
  const out = Buffer.alloc(Math.ceil(n / 2));
  for (let i = 0; i < n; i++) {
    const j = nearest(cols, rgb[i * 3] ?? 0, rgb[i * 3 + 1] ?? 0, rgb[i * 3 + 2] ?? 0);
    out[i >> 1] = (out[i >> 1] ?? 0) | (i % 2 === 0 ? j << 4 : j);
  }
  return out;
}

/* ------------------------------------------------------------------ the route */

export function createBadgeVideo(deps: BadgeVideoDeps) {
  const fps = deps.fps ?? 8;
  const seconds = deps.seconds ?? 30;
  const maxStreams = deps.maxStreams ?? 4;
  const decode = deps.decode ?? ((args) => spawn(deps.ffmpeg ?? 'ffmpeg', [...args], { stdio: ['ignore', 'pipe', 'pipe'] }));
  let open = 0;

  async function videoOf(postId: string): Promise<string | null> {
    const rows = await deps.db.query(CARD_VIDEO_OWN_SQL, [[postId]]);
    const media = rows[0] === undefined ? null : sheetMedia(rows[0]['media']);
    const url = media?.playUrl ?? null;
    return url !== null && playableOnBadge(url) ? url : null;
  }

  /**
   * Starts decoding a post's video at once and keeps its frames (`prepare`), to be sent when
   * `attach(sink, done)` is called: from the first frame, paced at the video's rate by this service,
   * whether the decode has finished or is still going (the owner, 2026-11-15: "with the instant
   * start too": the badge prepares a card's video as it lands, so RIGHT plays it at once). ffmpeg
   * decodes as fast as it can rather than at play speed, so a prepared clip is never half gone.
   * `done(why)` once after attach, null after a whole play; never after stop().
   */
  function prepare(postId: string, sizeName: string | null): Prepared {
    const sharp = sizeName === 'sharp' || sizeName === 'cardsharp';
    const [w, h] = sizeName === 'cardsharp' ? [CARD_SHARP_W, CARD_SHARP_H] : sharp ? [SHARP_W, SHARP_H] : sizeName === 'full' ? [FULL_W, FULL_H] : [VIDEO_W, VIDEO_H];
    const rate = sharp ? SHARP_FPS : fps;
    const frames: Uint8Array[] = [];
    let decoded = false;
    let failed: string | null = null;
    let child: ChildProcessByStdio<null, Readable, Readable> | null = null;
    let closed = false;
    let counted = false;
    let attached: { sink: VideoSink; done: (why: string | null) => void } | null = null;
    let tick: ReturnType<typeof setInterval> | null = null;
    let sentAt = 0;
    let pal: number[] | null = null;

    const release = () => {
      if (counted) {
        counted = false;
        open = Math.max(0, open - 1);
      }
    };
    const end = (why: string | null) => {
      if (closed) return;
      closed = true;
      if (tick !== null) clearInterval(tick);
      child?.kill('SIGKILL');
      release();
      attached?.done(why);
    };
    const send = () => {
      if (attached === null) return;
      if (failed !== null && sentAt === 0) return end(failed);
      if (sentAt >= frames.length) {
        if (decoded || failed !== null) end(null);
        return;
      }
      const rgb = frames[sentAt]!;
      frames[sentAt] = new Uint8Array(0); // sent: its memory goes
      /* The palette follows the picture every two seconds (or at the first frame) and is sent before the frame using it. */
      if (pal === null || sentAt % (rate * 2) === 0) {
        pal = palette(rgb, pal, sharp ? SHARP_COLOURS : COLOURS);
        const chars = sharp ? Object.fromEntries(pal.map((c, j) => [ROW_CHARS[j], c])) : undefined;
        attached.sink.text({ w, h, fps: rate, pal, ...(chars === undefined ? {} : { chars }) });
      }
      /* A badge that cannot keep up drops frames here rather than queueing them. */
      if (attached.sink.backlog() < 16_384) {
        if (!sharp) attached.sink.binary(pack(rgb, pal));
        else {
          const rows = letterRows(rgb, w, pal);
          for (let y = 0; y < h; y += ROWS_A_MESSAGE) attached.sink.text({ y, rows: rows.slice(y, y + ROWS_A_MESSAGE) });
        }
      }
      sentAt++;
    };

    if (!POST_ID.test(postId)) failed = 'bad_post';
    else if (open >= maxStreams) failed = 'busy';
    else {
      open++;
      counted = true;
      void videoOf(postId).then((file) => {
        if (closed) return;
        if (file === null) {
          failed = 'no_video';
          release();
          if (attached !== null) send();
          return;
        }
        const vf = `fps=${rate},scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}`;
        child = decode(['-hide_banner', '-loglevel', 'error', '-t', String(seconds), '-i', file, '-vf', vf, '-an', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
        const size = w * h * 3;
        let pending = Buffer.alloc(0);
        child.stdout.on('data', (chunk: Buffer) => {
          pending = Buffer.concat([pending, chunk]);
          while (pending.length >= size) {
            frames.push(new Uint8Array(pending.subarray(0, size)));
            pending = pending.subarray(size);
          }
        });
        child.stderr.on('data', () => undefined);
        child.on('close', (code) => {
          decoded = true;
          if (code !== 0 && frames.length === 0) {
            deps.log.info('badge video decode failed', { post: postId, code });
            failed = 'video_not_read';
          }
          release();
        });
        child.on('error', (e) => {
          deps.log.info('badge video decoder missing', { err: e.message });
          failed = 'video_not_read';
          decoded = true;
          release();
        });
      }, (e: unknown) => {
        deps.log.info('badge video lookup failed', { err: e instanceof Error ? e.message : String(e) });
        failed = 'video_not_read';
        release();
      });
    }

    return {
      postId,
      size: sizeName,
      attach(sink, done) {
        if (closed || attached !== null) return;
        attached = { sink, done };
        send();
        if (!closed) tick = setInterval(send, Math.round(1000 / rate));
      },
      stop() {
        if (closed) return;
        closed = true;
        if (tick !== null) clearInterval(tick);
        child?.kill('SIGKILL');
        release();
      },
    };
  }

  /** Prepares and plays at once: the socket below, and badge-live.ts when nothing was prepared. */
  function stream(postId: string, sizeName: string | null, sink: VideoSink, done: (why: string | null) => void): () => void {
    const p = prepare(postId, sizeName);
    p.attach(sink, done);
    return () => p.stop();
  }

  /** Answers a socket upgrade on /badge/video; false for any other path (left to the caller). */
  function upgrade(req: IncomingMessage, socket: Duplex): boolean {
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname !== '/badge/video') return false;
    const key = req.headers['sec-websocket-key'];
    if (typeof key !== 'string' || req.headers.upgrade?.toLowerCase() !== 'websocket') {
      socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      return true;
    }
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${acceptKey(key)}\r\n\r\n`);
    const send = (opcode: number, data: Buffer | string) => {
      if (!socket.destroyed) socket.write(frame(opcode, typeof data === 'string' ? Buffer.from(data) : data));
    };
    const stop = stream(url.searchParams.get('post') ?? '', url.searchParams.get('size'), {
      text: (m) => send(1, JSON.stringify(m)),
      binary: (b) => send(2, b),
      backlog: () => socket.writableLength,
    }, (why) => {
      send(1, JSON.stringify(why === null ? { end: true } : { end: true, why }));
      send(8, Buffer.from([0x03, 0xe8]));
      socket.end();
    });
    socket.on('close', stop);
    socket.on('error', stop);
    /* What the badge sends: only a close (or a ping) matters; everything else is ignored. */
    socket.on('data', (b: Buffer) => {
      const op = (b[0] ?? 0) & 0x0f;
      if (op === 8) { stop(); socket.end(); }
      if (op === 9) send(10, Buffer.alloc(0));
    });
    return true;
  }

  return { upgrade, stream, prepare };
}
