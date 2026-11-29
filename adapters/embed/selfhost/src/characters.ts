/**
 * Our embedding service's /characters route: which meme character each picture shows, from the log-only
 * character model beside the live picture model (services/embed/src/characters.ts).
 *
 * Its own file beside client.ts because it is a different promise: /embed is TIER 2 and every caller
 * degrades on it; /characters is not used by any decision yet, so its only failure mode is "no names this
 * pass". A 503 (the model is not loaded: not configured, still downloading, or failed) is an ordinary
 * answer — `null` — and never retried; anything else wrong is thrown as VendorUnavailable for the caller
 * to log and drop.
 *
 * What breaks if changed carelessly: `model` travels with every name and is stored beside it. A reply
 * without it would let names from two trainings be counted as one model's.
 */

import { arr, num, rec, str, vendorAnswered, VendorShapeError, VendorUnavailable } from '@insidor/vendor-kit';

import { VENDOR } from './client.ts';

const LABEL = 'POST /characters';

export interface CharacterName {
  readonly name: string;
  readonly p: number;
  readonly second: string;
  readonly secondP: number;
}

export interface CharactersReply {
  /** The model's id: the start of its file's SHA-256. */
  readonly model: string;
  /** One per picture asked, in order; null for one the service could not fetch or read. */
  readonly names: readonly (CharacterName | null)[];
}

export interface CharactersClient {
  /** Names for these pictures, or null when the service has no character model loaded. */
  name(imageUrls: readonly string[]): Promise<CharactersReply | null>;
}

/** Read the reply. Exported so the shape is tested against a recorded reply with no network. */
export function readCharacters(raw: unknown, expected: number): CharactersReply {
  const r = rec(raw);
  const model = str(r.model);
  if (model === null || model === '') throw new VendorShapeError(VENDOR, 'model', 'is missing');
  const list = arr(r.names);
  if (list.length !== expected) throw new VendorShapeError(VENDOR, 'names', `has ${list.length} entries for ${expected} pictures`);
  const names = list.map((entry, i) => {
    if (entry === null) return null;
    const e = rec(entry);
    const name = str(e.name);
    const p = num(e.p);
    const second = str(e.second);
    const secondP = num(e.secondP);
    if (name === null || p === null || second === null || secondP === null) throw new VendorShapeError(VENDOR, `names[${i}]`, 'is not a name');
    return { name, p, second, secondP };
  });
  return { model, names };
}

export function charactersClient(config: { readonly baseUrl: string; readonly secret: string; readonly fetch: typeof globalThis.fetch; readonly timeoutMs?: number }): CharactersClient {
  const url = `${config.baseUrl.replace(/\/+$/, '')}/characters`;
  return {
    async name(imageUrls) {
      if (imageUrls.length === 0) return null;
      let response: Response;
      try {
        response = await config.fetch(url, {
          method: 'POST',
          headers: { 'x-embed-key': config.secret, 'content-type': 'application/json' },
          body: JSON.stringify({ imageUrls }),
          signal: AbortSignal.timeout(config.timeoutMs ?? 60_000),
        });
      } catch (error) {
        throw new VendorUnavailable(VENDOR, LABEL, `request failed: ${error instanceof Error ? error.name : 'unknown'}`);
      }
      if (response.status === 503) {
        await response.body?.cancel().catch(() => undefined);
        return null;
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new VendorUnavailable(VENDOR, LABEL, response.status === 401 ? 'refused the key' : `responded ${response.status}`, response.status);
      }
      const parsed: unknown = await response.json().catch(() => {
        throw new VendorUnavailable(VENDOR, LABEL, 'body was not JSON', response.status);
      });
      vendorAnswered(VENDOR);
      return readCharacters(parsed, imageUrls.length);
    },
  };
}
