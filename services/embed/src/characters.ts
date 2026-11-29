/**
 * The character model: which meme character a picture shows (CJ, Doge, Pepe…), or "none". A second
 * model beside the live picture model, fine-tuned from it on the owner's Mac (insidor-train/finetune4.py),
 * answering on its own route (/characters) and never touching a vector or a space.
 *
 * Its own file because it is the one part of this service that is optional and log-only: the file is
 * fetched once from CHARACTER_MODEL_URL into MODEL_DIR (the Railway volume), checked against
 * CHARACTER_MODEL_SHA256, and only then loaded. Its classes (CHARACTER_CLASSES, a JSON list, "none" last)
 * name the model's output columns.
 *
 * ★ NOTHING HERE MAY STOP THE SERVICE. The live picture and words models load first and answer whatever
 * happens here: settings missing, a download that fails, a file whose hash differs, a model that will not
 * load — each is logged once and /characters answers 503. A boot that died over the log-only model would
 * take the live vectors down with it.
 *
 * ★ THE HASH IS THE MODEL'S NAME. The reply carries the first 12 hex of the file's SHA-256 as `model`, and
 * the runner stores it beside every name, so names from two trainings are never read as one model's.
 *
 * What breaks if changed carelessly: the classes must be the list the file was exported with, in order;
 * a list from another training names every column wrong while every answer still looks well-formed.
 */

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface CharacterSettings {
  readonly url: string;
  readonly sha256: string;
  readonly classes: readonly string[];
}

type Env = Readonly<Record<string, string | undefined>>;

/** The three settings, or a reason they are not usable (the service then runs without characters). */
export function readCharacterSettings(env: Env): CharacterSettings | { readonly off: string } {
  const url = (env['CHARACTER_MODEL_URL'] ?? '').trim();
  const sha256 = (env['CHARACTER_MODEL_SHA256'] ?? '').trim().toLowerCase();
  const rawClasses = (env['CHARACTER_CLASSES'] ?? '').trim();
  if (url === '' && sha256 === '' && rawClasses === '') return { off: 'not configured' };
  if (!/^https:\/\//.test(url)) return { off: 'CHARACTER_MODEL_URL must be an https address' };
  if (!/^[0-9a-f]{64}$/.test(sha256)) return { off: 'CHARACTER_MODEL_SHA256 must be 64 hex characters' };
  let classes: unknown;
  try {
    classes = JSON.parse(rawClasses);
  } catch {
    return { off: 'CHARACTER_CLASSES is not JSON' };
  }
  if (!Array.isArray(classes) || classes.length < 2 || !classes.every((c) => typeof c === 'string' && c !== '') || classes.at(-1) !== 'none') {
    return { off: 'CHARACTER_CLASSES must be a list of names ending in "none"' };
  }
  return { url, sha256, classes: classes as string[] };
}

/** The short model id carried in every reply and stored with every name. */
export const characterModelId = (s: CharacterSettings): string => s.sha256.slice(0, 12);

async function fileSha256(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/**
 * The model file's local path, fetched once: a file already in `dir` with the right hash is used as it
 * is; otherwise it is downloaded to a temporary name, checked, and only then moved into place, so a
 * half-written file is never loaded. Throws with a short reason on any failure.
 */
export async function ensureCharacterFile(s: CharacterSettings, dir: string, fetchFn: typeof globalThis.fetch = globalThis.fetch): Promise<string> {
  const path = join(dir, `characters-${characterModelId(s)}.onnx`);
  const have = await stat(path).catch(() => null);
  if (have !== null && (await fileSha256(path)) === s.sha256) return path;
  await mkdir(dir, { recursive: true });
  const response = await fetchFn(s.url, { signal: AbortSignal.timeout(600_000) });
  if (!response.ok) throw new Error(`download answered ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const got = createHash('sha256').update(bytes).digest('hex');
  if (got !== s.sha256) throw new Error('downloaded file does not match CHARACTER_MODEL_SHA256');
  const tmp = `${path}.part`;
  await writeFile(tmp, bytes);
  await rename(tmp, path).catch(async (error: unknown) => {
    await rm(tmp, { force: true });
    throw error;
  });
  return path;
}

export interface CharacterName {
  /** The most likely class, "none" included. */
  readonly name: string;
  readonly p: number;
  /** The most likely class that is not the first, so a near-miss is visible in the log. */
  readonly second: string;
  readonly secondP: number;
}

/** The top two classes of one picture's probabilities. Exported for the tests. */
export function topTwo(probabilities: Float32Array, classes: readonly string[]): CharacterName | null {
  if (probabilities.length !== classes.length || probabilities.length < 2) return null;
  let a = 0;
  let b = 1;
  if ((probabilities[b] ?? 0) > (probabilities[a] ?? 0)) [a, b] = [b, a];
  for (let i = 2; i < probabilities.length; i += 1) {
    const v = probabilities[i] ?? 0;
    if (v > (probabilities[a] ?? 0)) [a, b] = [i, a];
    else if (v > (probabilities[b] ?? 0)) b = i;
  }
  const round = (x: number): number => Math.round(x * 1e4) / 1e4;
  return { name: classes[a] as string, p: round(probabilities[a] ?? 0), second: classes[b] as string, secondP: round(probabilities[b] ?? 0) };
}
