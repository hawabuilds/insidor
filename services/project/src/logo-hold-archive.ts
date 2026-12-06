/**
 * THE PICTURE SEARCH'S HELD LOGO HOURS, KEPT IN THE PRIVATE ARCHIVE SO A DEPLOY DOES NOT START COLD.
 *
 * The full frame holds every coin logo it has read, by mint hour, in a file in the container's temp
 * directory (post-match.ts `holdLogoHoursIn`, store image-hash.ts `#logosFor`). Frames are separate
 * processes in one container, so the file carries the hours from frame to frame — until a deploy, which
 * starts a new container with no file. The first frames after it then re-read every logo hour the
 * search asks for, twelve hours a statement: on 5 Dec 2026 that was ~85 statements of ~25 s each, about
 * an hour of the heaviest reads on a database already at its disk ceiling, while Trending went stale and
 * the one-coin pass waited for the same disk. Every projector deploy paid it.
 *
 * So the file is copied to the archive bucket (R2, free egress) after a full frame, at most once in
 * UPLOAD_EVERY_MS, and a frame that finds no file restores the copy before it reads anything. The
 * restored hours then go through the store's own checks exactly as a file kept on disk would: the last
 * two hours are re-digested every frame, older hours by the oldest-checked first, and an hour whose
 * digest differs is read again. A copy is never trusted more than the file it replaces.
 *
 * Why its own file: it is the one place the projector talks to the archive, and it must never fail a
 * frame — every error here is said and the frame goes on, reading from the database as it did before.
 *
 * What breaks if changed carelessly: the key. It is named after the hold file, which is named after the
 * database; a copy restored across databases would serve another database's logos under digests this
 * one never computed (they would differ and be re-read, but only as each hour's turn comes).
 */

import { existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';

import { archiveGet, archivePut, readArchiveConfig } from '@insidor/storage-supabase/r2-archive.ts';

/** The two archive calls this needs (r2-archive.ts `archiveGet` / `archivePut`, bound to the bucket). */
export interface HoldArchive {
  readonly get: (path: string) => Promise<Uint8Array | null>;
  readonly put: (path: string, body: Uint8Array) => Promise<void>;
}

/** The archive from the environment (the R2 keys and R2_ARCHIVE_BUCKET); null when they are not all set. */
export function holdArchiveFrom(env: Readonly<Record<string, string | undefined>>, fetcher: typeof globalThis.fetch): HoldArchive | null {
  const a = readArchiveConfig(env);
  if (a === null) return null;
  return {
    get: (path) => archiveGet(a, fetcher, path, 60_000),
    put: (path, body) => archivePut(a, fetcher, path, body, 'application/gzip', 120_000),
  };
}

/** How often a full frame copies the hold out: each copy is a few MB, and a restore re-checks what changed since anyway. */
export const UPLOAD_EVERY_MS = 2 * 60 * 60_000;

/** The archive path for a hold file: named after it, so one database's copy is never another's. */
export const holdKey = (file: string): string => `state/${basename(file)}.gz`;

/** The time of this container's last copy out, beside the hold file (gone with the container, so a new one copies after its first frame). */
const markerOf = (file: string): string => `${file}.uploaded`;

/**
 * Before a frame reads anything: when the container has no hold file, the archive's copy is written in
 * its place. 'kept' when a file was already there, 'restored', or 'none' when the archive has no copy
 * (or could not be read — said, and the frame reads the hours from the database as on any first frame).
 */
export async function restoreLogoHold(file: string, archive: HoldArchive | null, say: (msg: string) => void): Promise<'kept' | 'restored' | 'none'> {
  if (existsSync(file)) return 'kept';
  if (archive === null) return 'none';
  try {
    const gz = await archive.get(holdKey(file));
    if (gz === null) return 'none';
    const body = gunzipSync(gz);
    /* Parsed before it is placed: a damaged copy must not become a file the store then silently ignores forever. */
    JSON.parse(body.toString('utf8'));
    const tmp = `${file}.${process.pid}.restore`;
    writeFileSync(tmp, body);
    /* A frame that wrote its own file meanwhile keeps it: that one is newer. */
    if (existsSync(file)) {
      rmSync(tmp, { force: true });
      return 'kept';
    }
    renameSync(tmp, file);
    /* No upload marker: the copy may be short of hours (written before this merge-on-save fix, or hours
       since), and this container's first full frame fills them in — so that frame sends the copy. */
    return 'restored';
  } catch (e) {
    say(`logo hold not restored: ${e instanceof Error ? e.message : String(e)}`);
    return 'none';
  }
}

/** After a full frame: the hold file copied out, when the last copy is older than `everyMs`. True when a copy was sent. */
export async function keepLogoHold(file: string, archive: HoldArchive | null, nowMs: number, say: (msg: string) => void, everyMs = UPLOAD_EVERY_MS): Promise<boolean> {
  if (archive === null || !existsSync(file)) return false;
  let last = Number.NEGATIVE_INFINITY;
  try {
    last = Number(readFileSync(markerOf(file), 'utf8'));
  } catch {
    /* No copy sent from this container yet. */
  }
  if (Number.isFinite(last) && nowMs - last < everyMs) return false;
  try {
    const body = gzipSync(readFileSync(file));
    await archive.put(holdKey(file), new Uint8Array(body));
    writeFileSync(markerOf(file), String(nowMs));
    say(`logo hold kept in the archive bytes=${body.length} from=${statSync(file).size}`);
    return true;
  } catch (e) {
    say(`logo hold not kept: ${e instanceof Error ? e.message : String(e)}`);
    return false;
  }
}
