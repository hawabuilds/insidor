/**
 * A SHOWN SHORT VIDEO'S FILE, COPIED INTO OUR OWN STORAGE, so the post plays in the app's own
 * player after the source's signed link has stopped loading (it lasts a day at most).
 *
 * One copy per post in the public picture bucket: `post-videos/<file>.mp4`, where `<file>` is 32
 * hex characters the copier chose (services/project post-videos.ts). The copy's whole public
 * address is what `put` returns and what public.post_video.play_url (0214) records; the read
 * service sends that address as it is, so nothing else has to know the bucket.
 *
 * ★ R2 ONLY, NO SECOND HOME. Every picture store in this package falls back to the first storage
 * vendor when R2 is not configured (coin-logo.ts `writePicture`). A video must not: that vendor
 * meters every byte a phone loads, which is what cut the pictures off on 2026-10-29 (r2.ts), a
 * video is about fifty pictures, and its address inside a reply fails the whole reply on the phone
 * (the app's censor refuses that vendor's name in any value). So this store is built only from an
 * R2 config; with none, the caller copies nothing and says so.
 *
 * ★ ONLY AN MP4 IS STORED, AND IT IS STORED AS IT CAME. The first bytes must say so (`ftyp` at
 * bytes 4 to 7) whatever the host claimed; the check runs on the first chunk, so an error page or
 * a picture is dropped after a few kilobytes. Nothing is re-encoded: the source's files already
 * play on every phone (measured 2026-12-06), and this job has no encoder.
 *
 * ★ THE FILE IS HELD WHOLE IN MEMORY, ABOUT THREE TIMES OVER WHILE IT IS STORED: once as read,
 * and twice more inside `r2Put`, which hashes the body for the signature and copies it into the
 * request. The cap on a file's size (`limits.maxBytes`, Policy.postVideos) is therefore also the
 * cap on memory: three times it for each file in flight. A host that states the size is refused
 * before a byte is read when the size is over the cap, and the buffer is made once at that size.
 *
 * Separate from post-pic.ts because nothing is shared but the bucket: a picture is sniffed as one
 * of four picture types, resized and written at two sizes with a fallback; a video is none of that.
 *
 * What breaks if changed carelessly: the path. public.post_video accepts only
 * `https://<host>/post-videos/<32 hex>.mp4`, and the read service and the app play a file only
 * from an address ending in `.mp4`: a copy stored under any other name is a video that stays a
 * still. And a refusal must stay a returned reason, never a throw: the copier records the reason
 * against the post, and a thrown one would be recorded as nothing.
 */

import { r2Put, r2PublicUrl, type R2Config } from './r2.ts';

/** The folder in the bucket. */
export const POST_VIDEO_FOLDER = 'post-videos';
/** The only file names written: what the copier makes, and nothing a caller could steer into a path. */
export const POST_VIDEO_FILE = /^[0-9a-f]{32}$/;
/** A copy never changes (a post's video is one file), so a phone may keep it for a year. */
const CACHE = 'max-age=31536000, immutable';

/**
 * Why a fetch made no file, in the words public.post_video.why keeps: over the cap, not an mp4, cut
 * off by its own time limit, no answer at all, an answer with no body, or the host's own refusal.
 */
export type VideoRefusal = 'too-big' | 'not-video' | 'timeout' | 'unreachable' | 'empty' | `http-${number}`;

export type VideoDownload = { readonly ok: true; readonly bytes: Uint8Array } | { readonly ok: false; readonly why: VideoRefusal };

export interface VideoLimits {
  /** The largest file read, in bytes. */
  readonly maxBytes: number;
  /** The whole fetch, body included, is abandoned after this long. */
  readonly timeoutMs: number;
}

export interface PostVideoStoreConfig {
  /** Where the copies go. Never null here: with no R2 there is no store (see the header). */
  readonly r2: R2Config;
  readonly fetch: typeof globalThis.fetch;
}

/** A name or bytes `put` will not store. Thrown, because only a bug in the caller can cause it. */
export class VideoRefused extends Error {}

/**
 * Whether these bytes begin as an mp4 VIDEO does: a box named `ftyp` first, whose brand (the four
 * bytes after) is not a sound file's. The source's sound files are mp4 too (`ftypM4A `, measured
 * 2026-12-06), and a post of pictures may hand its sound out as its file: stored as a post's video,
 * that would be a player with nothing to show.
 */
export function isMp4(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 12 || bytes[4] !== 0x66 || bytes[5] !== 0x74 || bytes[6] !== 0x79 || bytes[7] !== 0x70) return false;
  const brand = String.fromCharCode(bytes[8] ?? 0, bytes[9] ?? 0, bytes[10] ?? 0, bytes[11] ?? 0);
  return brand !== 'M4A ' && brand !== 'M4B ';
}

/** The path of a post's copy inside the bucket. */
export const postVideoPath = (file: string): string => `${POST_VIDEO_FOLDER}/${file}.mp4`;

const timedOut = (e: unknown): boolean => e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError');

export function postVideoStore(config: PostVideoStoreConfig) {
  /** Fetch a video's file, stopping at the cap and at the time limit. Never throws: a refusal is a reason. */
  async function download(link: string, limits: VideoLimits): Promise<VideoDownload> {
    const refuse = (why: VideoRefusal): VideoDownload => ({ ok: false, why });
    let response: Response;
    try {
      response = await config.fetch(link, { redirect: 'follow', signal: AbortSignal.timeout(limits.timeoutMs) });
    } catch (e) {
      return refuse(timedOut(e) ? 'timeout' : 'unreachable');
    }
    const drop = async (why: VideoRefusal): Promise<VideoDownload> => {
      await response.body?.cancel().catch(() => {});
      return refuse(why);
    };
    if (!response.ok) return drop(`http-${response.status}`);
    if (response.body === null) return refuse('empty');
    const length = response.headers.get('content-length');
    const stated = length !== null && /^\d+$/.test(length) ? Number(length) : null;
    if (stated !== null && stated > limits.maxBytes) return drop('too-big');
    /* A host that says outright it is sending sound is believed before a byte is read. */
    if ((response.headers.get('content-type') ?? '').toLowerCase().startsWith('audio/')) return drop('not-video');

    /* One buffer at the stated size when the host states it; pieces joined at the end when it does not. */
    const whole = stated === null ? null : new Uint8Array(stated);
    const pieces: Uint8Array[] = [];
    const head = new Uint8Array(12);
    let size = 0;
    let filled = 0;
    let checked = false;
    const reader = response.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value.byteLength === 0) continue;
        if (size + value.byteLength > limits.maxBytes) {
          await reader.cancel().catch(() => {});
          return refuse('too-big');
        }
        if (size < head.byteLength) head.set(value.subarray(0, head.byteLength - size), size);
        if (whole !== null && pieces.length === 0 && size + value.byteLength <= whole.byteLength) {
          whole.set(value, size);
          filled = size + value.byteLength;
        } else pieces.push(value);
        size += value.byteLength;
        if (!checked && size >= head.byteLength) {
          checked = true;
          if (!isMp4(head)) {
            await reader.cancel().catch(() => {});
            return refuse('not-video');
          }
        }
      }
    } catch (e) {
      return refuse(timedOut(e) ? 'timeout' : 'unreachable');
    }
    if (size === 0) return refuse('empty');
    if (!checked) return refuse('not-video');
    /* Less than the host said it would send is a file cut short, and half a video must never be the copy. */
    if (stated !== null && size < stated) return refuse('unreachable');
    if (whole !== null && pieces.length === 0) return { ok: true, bytes: whole };
    /* No stated size, or more than was stated: join what arrived. */
    const bytes = new Uint8Array(size);
    if (whole !== null) bytes.set(whole.subarray(0, filled), 0);
    let at = filled;
    for (const p of pieces) {
      bytes.set(p, at);
      at += p.byteLength;
    }
    return { ok: true, bytes };
  }

  return {
    download,
    /** Where a post's copy is read by anyone: the address public.post_video records. */
    publicUrl: (file: string): string => r2PublicUrl(config.r2, postVideoPath(file)),
    /**
     * Store one post's file under its name and hand back its public address. Throws VideoRefused for
     * a name or bytes that are not what the copier makes, and r2.ts's VendorUnavailable when the
     * store did not take it.
     */
    async put(file: string, bytes: Uint8Array, timeoutMs: number): Promise<string> {
      if (!POST_VIDEO_FILE.test(file)) throw new VideoRefused('not a video file name');
      if (!isMp4(bytes)) throw new VideoRefused('not an mp4');
      const path = postVideoPath(file);
      await r2Put(config.r2, config.fetch, path, bytes, 'video/mp4', CACHE, timeoutMs);
      return r2PublicUrl(config.r2, path);
    },
  };
}

export type PostVideoStore = ReturnType<typeof postVideoStore>;
