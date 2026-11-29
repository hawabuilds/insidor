/**
 * A REST FOR A CONTENT GATEWAY THAT SAID "TOO MANY REQUESTS": the coin metadata reader (wiring.ts) skips a
 * gateway for `restMs` after it answers 429, and asks nothing at all while every gateway is resting.
 *
 * Why it exists: every coin's metadata is read through the gateways in turn, by the universe loop and the
 * coin-link finder at once. Before this, a 429 was followed by the next coin's request to the same gateway
 * a moment later, and the next pass's again — the runner itself kept both public gateways over their limit.
 * On 9 Nov 2026 from about 22:30 UTC every read failed with 429 for over half an hour, and the coins whose
 * links tie them to posts waited the whole time. A rest lets the gateway's window clear; a coin asked while
 * all are resting fails at once and is tried again later, exactly as a refused read already was.
 *
 * ★ A READ THAT MET A RESTING GATEWAY WAS NOT A TRY (26 Nov 2026). The launchpad's own gateway answers 403 for
 * every document it does not hold, so while Pinata's public one rests, each coin only the public one serves fails
 * with that 403, and the 403 used to be the error recorded. Each such failure spent one of the coin's
 * `metadataAttempts`: the universe loop's bursts at 14:45, 14:51 and 14:59 UTC put the public gateway over its
 * limit, its minute's rest turned 40 to 75 coins a burst into "unavailable", and $DUO (launched 14:49, naming the
 * post of a narrative we were showing) spent its three tries in those three rests and was never linked; it ran
 * to $120k within the hour. `throughGateways` now throws a 429 whenever a gateway able to serve the document
 * was skipped or answered 429, and the caller (universe.ts `readCoinMetadata`) does not count that as a try.
 *
 * What breaks if changed carelessly: resting on errors that are not the gateway's limit. A missing document
 * (404) or a timeout on one coin says nothing about the gateway, and resting on it would stop every other
 * coin's read for a minute over one bad link. The launchpad gateway's 403 is the same: it is "not held here",
 * never "slow down", so it must not rest that gateway either.
 */

import { VendorUnavailable } from '@insidor/vendor-kit';

export interface GatewayRest {
  /** Whether this gateway may be asked now. */
  readonly usable: (gateway: string) => boolean;
  /** Rest it after a 429. */
  readonly rest: (gateway: string) => void;
}

export function gatewayRest(restMs: number, now: () => number): GatewayRest {
  const until = new Map<string, number>();
  return {
    usable: (gateway) => (until.get(gateway) ?? 0) <= now(),
    rest: (gateway) => {
      until.set(gateway, now() + restMs);
    },
  };
}

/** A gateway's answer that means its limit: the error carries HTTP 429. */
export const isRateLimit = (e: unknown): boolean => typeof e === 'object' && e !== null && (e as { status?: unknown }).status === 429;

/**
 * One document read through each gateway in turn, skipping a resting one and resting one that answers 429.
 * The first answer wins. When every gateway asked failed and one was skipped or limited, the error is a 429
 * naming the limited gateway, so the caller can tell "the document was not reached" from "it was not there";
 * otherwise it is the last gateway's own failure.
 */
export async function throughGateways<T>(gateways: readonly string[], rest: GatewayRest, read: (gateway: string) => Promise<T>): Promise<T> {
  let failure: unknown = null;
  let limited: string | null = null;
  for (const gateway of gateways) {
    if (!rest.usable(gateway)) {
      limited ??= gateway;
      continue;
    }
    try {
      return await read(gateway);
    } catch (e) {
      if (isRateLimit(e)) {
        rest.rest(gateway);
        limited ??= gateway;
      }
      failure = e;
    }
  }
  if (limited !== null) {
    const other = failure !== null && !isRateLimit(failure) && failure instanceof Error ? `; the others: ${failure.message}` : '';
    throw new VendorUnavailable('ipfs-gateway', 'GET /ipfs/{cid}', `${limited} is resting after a 429${other}`, 429);
  }
  throw failure ?? new VendorUnavailable('ipfs-gateway', 'GET /ipfs/{cid}', 'no gateway configured');
}

/** Pinata's public gateway: where a picture link read through any backup gateway was always written. */
export const PICTURE_GATEWAY = 'https://gateway.pinata.cloud';

/**
 * The gateway a document's picture link is written on: the first gateway's own when it served the document,
 * otherwise Pinata's public one, as before the other backups were added (config.ts METADATA_GATEWAYS). The logo
 * mirror and the phone try the host a link names first and know only these, so adding a backup for the text
 * never changes where a picture is fetched from. A single configured gateway (`METADATA_GATEWAY`) is its own.
 */
export function pictureGateway(gateways: readonly string[], served: string): string {
  if (gateways.length <= 1 || served === gateways[0]) return served;
  return PICTURE_GATEWAY;
}
