/*
 * WHICH PICTURES A COIN LOGO TRIES, AND IN WHAT ORDER: the phone app's rule (mobile
 * src/shared/coin-logo.ts), carried over so a logo that shows on the phone shows here too.
 *
 * Our stored copy first, then the launchpad's resized copy (its own coins only), then the coin's
 * own picture on more than one IPFS gateway. Before this the web app tried the one link the
 * service gave, and then our copy: on 2026-12-09 that link was ipfs.io, which answered 429 to
 * everyone, and our copy of $LAURA did not exist, so the owner's Catches showed a bare letter
 * while two other gateways served the same file in a fraction of a second.
 *
 * Its own file because every coin disc (CoinImage, the profile's catches) must try the same
 * chain; two lists drift, and the one that drifts shows letters.
 *
 * What breaks if changed carelessly: the launchpad's image service answers EVERY address, one
 * it does not know with a placeholder that loads fine, so it is tried only for its own coins
 * (address ending in "pump"), or a real logo further down is never reached. The gateway list
 * should stay equal to the phone's and the server's logo mirror's.
 */
import { pic } from '@/data/live/read'

/** In the order tried, after the host the link names. Kept equal to the phone's list. */
const IPFS_GATEWAYS: readonly string[] = ['https://pump.mypinata.cloud', 'https://ipfs.io', 'https://dweb.link', 'https://gateway.pinata.cloud']
/** Gateways that resize on request; the small copy is tried before the original. */
const RESIZING_GATEWAYS: readonly string[] = ['https://pump.mypinata.cloud']
const RESIZED = '?img-width=256&img-height=256&img-format=webp'
/* CIDv0 (base58, 46 chars from "Qm") or CIDv1 in base32 (from "b"). */
const CID = /^(Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]{50,100})$/
const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
const LAUNCHPAD_IMAGE = 'https://images.pump.fun/coin-image'

/** The IPFS content id a picture link names, or null. */
function contentId(link: string): string | null {
  const scheme = /^ipfs:\/\/(?:ipfs\/)?([^/?#]+)/i.exec(link.trim())?.[1]
  if (scheme !== undefined) return CID.test(scheme) ? scheme : null
  let url: URL
  try {
    url = new URL(link.trim())
  } catch {
    return null
  }
  const path = /^\/ipfs\/([^/?#]+)/.exec(url.pathname)?.[1]
  if (path !== undefined) return CID.test(path) ? path : null
  const host = /^([^.]+)\.ipfs\./i.exec(url.hostname)?.[1]
  return host !== undefined && CID.test(host) ? host : null
}

/** One picture as a list of URLs: itself when it names no content id, else the host it names and then every gateway. */
function pictureChain(link: string): string[] {
  const cid = contentId(link)
  if (cid === null) return [link]
  const out: string[] = []
  const add = (u: string) => {
    if (!out.includes(u)) out.push(u)
  }
  const gateway = (g: string) => {
    if (RESIZING_GATEWAYS.includes(g)) add(`${g}/ipfs/${cid}${RESIZED}`)
    add(`${g}/ipfs/${cid}`)
  }
  try {
    const u = new URL(link.trim())
    if (u.protocol === 'https:' && u.pathname.startsWith('/ipfs/')) gateway(u.origin)
  } catch {
    /* ipfs://… names no host to prefer */
  }
  for (const g of IPFS_GATEWAYS) gateway(g)
  return out
}

/** Every picture to try for a coin's logo, in order. `pictures` are the links the services gave, best first. */
export function coinLogoSources(address: string, ...pictures: (string | null | undefined)[]): string[] {
  const out: string[] = []
  const add = (u: string) => {
    if (u !== '' && !out.includes(u)) out.push(u)
  }
  const valid = ADDRESS.test(address)
  if (valid) add(pic('coin-logos', address))
  if (valid && /pump$/.test(address)) add(`${LAUNCHPAD_IMAGE}/${address}?variant=256x256`)
  for (const p of pictures) if (typeof p === 'string' && p !== '') for (const u of pictureChain(p)) add(u)
  return out
}
