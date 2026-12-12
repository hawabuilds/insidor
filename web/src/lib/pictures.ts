/*
 * EVERY PICTURE A PAGE SHOWS, IN THE BROWSER BEFORE THE PAGE DRAWS (the owner, 2026-12-12: "I need it fast. Do
 * whatever it takes"). Coin logos, people's faces and post pictures are fetched and decoded here while the page's
 * reads are out (data/live/prepare.ts) and on a hover or a press (lib/prefetch.ts), so the page's own <img>s find
 * them in the browser's cache and are complete on their first frame: no picture arrives after the page.
 *
 * Its own file because the coin-logo chain must be walked exactly as CoinImage walks it (lib/coinLogo.ts): the
 * picture that loaded here is recorded there, so the page's logo starts at that picture and never re-tries a miss.
 *
 * What breaks if changed carelessly: a promise from here that can hang holds a page on its placeholder until its
 * time limit, so every wait is bounded (`within`); and preloading pictures the page will not show spends the
 * user's bandwidth for nothing, so callers pass only what is on screen when the page opens.
 */
import { pictureFallback } from '@/data/live/store'
import type { Account, Media, Token } from '@/types/domain'
import { coinLogoSources, logoNext, logoStart, logoWorked } from './coinLogo'

const loaded = new Set<string>()
const going = new Map<string, Promise<boolean>>()

/** One picture fetched and decoded; true when it loaded. Asked twice, fetched once. */
function loadOne(url: string): Promise<boolean> {
  if (loaded.has(url)) return Promise.resolve(true)
  const already = going.get(url)
  if (already) return already
  const p = new Promise<boolean>((resolve) => {
    const img = new Image()
    img.decoding = 'async'
    img.onload = () => {
      loaded.add(url)
      /* Decoded too, so the page's first frame paints it rather than a blank box. */
      void img.decode().then(
        () => resolve(true),
        () => resolve(true),
      )
    }
    img.onerror = () => resolve(false)
    img.src = url
  })
  going.set(url, p)
  void p.then(() => going.delete(url))
  return p
}

/** The first picture of a chain that loads, or null. */
async function firstOf(urls: readonly (string | undefined | null)[]): Promise<string | null> {
  for (const u of urls) if (u && (await loadOne(u))) return u
  return null
}

/** A coin's logo, walked as CoinImage walks it and its answer recorded, so the page's logo opens on it. */
export async function preloadCoinLogo(token: Pick<Token, 'id' | 'logo' | 'logoAlt'> | undefined): Promise<void> {
  if (!token) return
  const sources = coinLogoSources(token.id, token.logo, token.logoAlt)
  for (let i = logoStart(token.id, sources); i < sources.length; i = logoNext(sources, i)) {
    if (await loadOne(sources[i]!)) {
      logoWorked(token.id, sources[i]!)
      return
    }
  }
}

/** A person's face: their picture, then the stored copy Avatar falls back to. */
export function preloadFace(account: Pick<Account, 'avatar'> | undefined): Promise<unknown> {
  const a = account?.avatar
  return a ? firstOf([a, pictureFallback.get(a)]) : Promise.resolve()
}

/** A post's picture, or its video's still. */
export function preloadMedia(media: Media | undefined): Promise<unknown> {
  return media?.src ? loadOne(media.src) : Promise.resolve()
}

/** Any picture by its address. */
export function preloadUrl(url: string | null | undefined): Promise<unknown> {
  return url ? loadOne(url) : Promise.resolve()
}

/** All of them, for at most `ms`: a slow picture host never holds a page longer than that. */
export function preloadAll(work: Promise<unknown>[], ms: number): Promise<void> {
  return Promise.race([Promise.all(work).then(() => undefined), new Promise<void>((r) => window.setTimeout(r, ms))])
}

/** True when the picture is already in the browser, loaded and decoded. */
export const isPreloaded = (url: string): boolean => loaded.has(url)
