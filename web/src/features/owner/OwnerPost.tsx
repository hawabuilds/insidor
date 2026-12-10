/*
 * THE OWNER'S CONTROLS ON A POST: "Not a meme", the bar that asks why with Undo, and the coin call
 * (Right coin / Wrong coin, or Which coin?) with its sheet. The phone app's OwnerPost.tsx,
 * OwnerCard.tsx and OwnerCoin.tsx, call for call, in this app's look. Drawn only where
 * `useIsOwner` said yes; every tap stays in the strip and never opens the post.
 *
 * ★ ONE TAP HIDES. The post leaves every list now (ownerStore) and "Not a meme" is saved with the
 *   card as the owner saw it; the why is optional and comes after, as a second "Not a meme" carrying
 *   the note. Undo is "Is a meme", a call of its own: nothing is ever deleted.
 * ★ WHAT A COIN CALL ASKS DEPENDS ON THE CARD. A post showing its one coin asks Right coin / Wrong
 *   coin about THAT coin; Wrong saves at once and opens Which coin?, where a pick saves "wrong" again
 *   with the coin it is. Every other post asks Which coin?, where a pick saves "right".
 * ★ A PASTED ADDRESS IS CHECKED, SHOWN, THEN SAVED. Check asks the service what the address is
 *   ("Can't find this coin" saves nothing); only Confirm saves "This is the coin", which makes it the
 *   post's own coin for everyone on the projector's next run.
 *
 * What breaks if changed carelessly: a hide whose save fails must be undone (`failed`), or the owner
 * sees a post gone that everyone else still sees.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { EyeOff, ShieldCheck, Undo2, X } from 'lucide-react'
import { useStore } from '@/app/providers/StoreProvider'
import { CoinImage } from '@/components/shared/Avatar'
import { Button } from '@/components/ui/Button'
import { Squircle } from '@/components/ui/Squircle'
import { read } from '@/data/live/read'
import { Popup, PopupNote, useLoad } from '@/features/profile/PeopleParts'
import { compact } from '@/lib/format'
import { coinService } from '@/services/coinService'
import { postService } from '@/services/postService'
import { searchService } from '@/services/searchService'
import { checkCoin, ownerSaid, saveCall, saveCoinLabel, type CoinCall, type CoinCheckResult, type PostRef } from '@/session/owner'
import type { Post } from '@/types/domain'
import { callKey, ownerStore, useOwnerState, type JustHidden } from './ownerStore'

/** Quick reasons for "Not a meme", one tap each; the owner can type any other. */
const NOT_A_MEME_NOTES = ['ad', 'sports', 'news', 'politics', 'not funny', 'spam'] as const

export const ownerMini =
  'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-pill bg-raised px-2.5 text-12 leading-4 text-fg-2 transition-colors hover:bg-raised-hover hover:text-fg'

const stop = (f: () => void) => (e: { stopPropagation: () => void; preventDefault?: () => void }) => {
  e.stopPropagation()
  e.preventDefault?.()
  f()
}

/** The card's facts as the owner saw them, saved beside a "Not a meme" (the phone's `cardOf`). */
export function cardOf(post: Post): JustHidden['shown'] {
  const a = postService.getAccountById(post.accountId)
  return {
    excerpt: post.original ?? post.text,
    authorLabel: a.handle ? `@${a.handle}` : null,
    sourceLabel: a.platform === 'tiktok' ? 'TikTok' : 'X',
    permalink: post.permalink ?? null,
    thumbUrl: post.media?.src.startsWith('https://') ? post.media.src : null,
    thumbIsVideo: post.media?.kind === 'video',
  }
}

/** Hides the post now and saves "Not a meme". */
export function hidePost(item: JustHidden): void {
  ownerStore.hideNow(item)
  saveCall({ kind: 'post', itemId: item.itemId, call: 'not', shown: item.shown }).then(
    (saved) => ownerStore.remember(saved === null ? [] : [saved]),
    (e: unknown) => ownerStore.failed(item.itemId, ownerSaid(e)),
  )
}

/** Brings a hidden post back: "Is a meme". Resolves false when it did not save. */
export async function showPost(itemId: string): Promise<boolean> {
  try {
    const saved = await saveCall({ kind: 'post', itemId, call: 'meme' })
    ownerStore.remember(saved === null ? [] : [saved])
    ownerStore.showNow(itemId)
    return true
  } catch (e) {
    ownerStore.failed(null, ownerSaid(e))
    return false
  }
}

/** The coin line the owner saw, saved beside a coin call (the phone's `oneCoinLine`, or the post's coin state). */
function coinLine(post: Post): Record<string, string> {
  const t = post.tokenId ? coinService.getById(post.tokenId) : undefined
  if (!t) return { line: post.coinState ?? 'unknown' }
  return { line: `$${t.ticker}${t.mcap !== null ? `, $${compact(t.mcap)} market cap` : ''}`, coinId: `solana:${t.id}` }
}

async function coinCall(post: Post, c: CoinCall, coin: string | null): Promise<void> {
  try {
    const saved = await saveCall({ kind: 'coin_match', itemId: post.id, call: c, coin, shown: coinLine(post) })
    ownerStore.remember(saved === null ? [] : [saved])
  } catch (e) {
    ownerStore.failed(null, ownerSaid(e))
  }
}

/** The owner's words for a coin call once made; null before. */
function coinCallLine(saved: { kind: string; call: string; coin: string | null } | undefined): string | null {
  if (saved === undefined || saved.kind !== 'coin_match') return null
  if (saved.call === 'right') return 'Your coin'
  if (saved.call === 'wrong') return saved.coin === null ? 'Wrong coin' : 'Your coin'
  if (saved.call === 'none') return 'No coin'
  return null
}

/** Under a post card, only for the owner: "Not a meme", and the coin call. One short row. */
export function OwnerPostStrip({ post }: { post: Post }) {
  const { calls } = useOwnerState()
  const [picking, setPicking] = useState<CoinCall | null>(null)
  const token = post.tokenId ? coinService.getById(post.tokenId) : undefined
  const said = coinCallLine(calls.get(callKey({ kind: 'coin_match', itemId: post.id })))
  return (
    <div className="flex flex-wrap items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
      <span className="mr-0.5 inline-flex items-center gap-1 text-10 leading-3 font-medium tracking-[0.06em] text-fg-4 uppercase">
        <ShieldCheck className="size-3" strokeWidth={1.8} /> Owner
      </span>
      <button type="button" onClick={stop(() => hidePost({ itemId: post.id, shown: cardOf(post) }))} className={ownerMini}>
        <EyeOff className="size-3.5" strokeWidth={1.6} /> Not a meme
      </button>
      {said !== null ? (
        <>
          <span className="text-12 leading-4 text-fg-3">{said}</span>
          <button type="button" className="text-12 leading-4 text-fg-2 underline-offset-2 hover:underline" onClick={stop(() => setPicking('right'))}>
            Change
          </button>
          <button type="button" aria-label="Remove my label" className="text-12 leading-4 text-fg-2 underline-offset-2 hover:underline" onClick={stop(() => void coinCall(post, 'cleared', null))}>
            Remove
          </button>
        </>
      ) : token ? (
        <>
          <button type="button" className={ownerMini} onClick={stop(() => void coinCall(post, 'right', token.id))}>
            Right coin
          </button>
          <button
            type="button"
            className={ownerMini}
            onClick={stop(() => {
              void coinCall(post, 'wrong', null)
              setPicking('wrong')
            })}
          >
            Wrong coin
          </button>
        </>
      ) : (
        <button type="button" className={ownerMini} onClick={stop(() => setPicking('right'))}>
          Which coin?
        </button>
      )}
      {picking !== null && <WhichCoin post={post} pickedCall={picking} onClose={() => setPicking(null)} />}
    </div>
  )
}

type SameNameCoin = { address: string; ticker: string | null; name: string | null }

/** GET /post/:id/coins on the read service: the coins with this post's name, as the phone's sheet lists them. */
async function postCoins(postId: string): Promise<SameNameCoin[]> {
  const raw = await read(`/post/${encodeURIComponent(postId)}/coins`)
  const items: unknown[] = Array.isArray(raw?.items) ? raw.items : []
  return items.flatMap((x) => {
    const o = (typeof x === 'object' && x !== null ? x : {}) as Record<string, unknown>
    const address = typeof o.address === 'string' && o.address !== '' ? o.address : null
    if (address === null) return []
    return [{ address, ticker: typeof o.ticker === 'string' && o.ticker !== '' ? o.ticker : null, name: typeof o.name === 'string' && o.name !== '' ? o.name : null }]
  })
}

/** "Which coin is from this post?": the coins we think match, a pasted address, and "No coin is from this post". */
function WhichCoin({ post, pickedCall, onClose }: { post: Post; pickedCall: CoinCall; onClose: () => void }) {
  const [loaded] = useLoad(`post-coins:${post.id}`, () => postCoins(post.id))
  const items = loaded.state === 'ready' ? loaded.value : []
  return (
    <Popup open onClose={onClose} title="Which coin is from this post?">
      {loaded.state === 'loading' && <PopupNote>Loading the coins with this name</PopupNote>}
      {loaded.state === 'failed' && <PopupNote>The coins with this name could not be read just now.</PopupNote>}
      {loaded.state === 'ready' && items.length === 0 && <PopupNote>No coin with this name is listed. Paste its address below.</PopupNote>}
      {items.length > 0 && (
        <Squircle cornerRadius={24} desktopCornerRadius={16} cornerSmoothing={0.6} className="flex max-h-[40vh] flex-col divide-y divide-line overflow-y-auto bg-raised/60">
          {items.map((c) => (
            <div key={c.address} className="flex items-center justify-between gap-3 px-4 py-3">
              <span className="min-w-0">
                <span className="block truncate text-14 leading-5 text-fg">{c.ticker !== null ? `$${c.ticker}` : c.address.slice(0, 6)}</span>
                {c.name !== null && <span className="block truncate text-12 leading-4 text-fg-3">{c.name}</span>}
              </span>
              <Button
                variant="inverse"
                size="compact"
                className="px-3"
                onClick={() => {
                  void coinCall(post, pickedCall, c.address)
                  onClose()
                }}
              >
                This one
              </Button>
            </div>
          ))}
        </Squircle>
      )}
      <PasteCoin post={{ itemId: post.id }} onSaved={onClose} />
      <div className="flex items-center justify-between gap-3">
        <span className="text-12 leading-4 text-fg-3">None of these, and no other coin, came from this post.</span>
        <Button
          variant="secondary"
          size="compact"
          className="shrink-0 px-3"
          onClick={() => {
            void coinCall(post, 'none', null)
            onClose()
          }}
        >
          No coin is from this post
        </Button>
      </div>
    </Popup>
  )
}

const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
const usd = (v: number | null): string | null => (v === null ? null : `$${compact(v)}`)
const when = (ms: number): string => new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) + ' UTC'
const gap = (ms: number): string => {
  const m = Math.round(Math.abs(ms) / 60_000)
  if (m < 60) return `${m}m`
  const h = Math.round(m / 60)
  return h < 48 ? `${h}h` : `${Math.round(h / 24)}d`
}

type Found = Extract<CoinCheckResult, { found: true }>
type Step = { kind: 'idle' } | { kind: 'checking' } | { kind: 'problem'; text: string } | { kind: 'preview'; result: Found } | { kind: 'saving'; result: Found }

/**
 * "Search or paste": the field, Paste and Check; then the preview and Confirm. The owner, 2026-12-10:
 * a coin can be found by its name or ticker too. Typing a name lists coins from the app's own search
 * (what is loaded plus the read service's /search, which lands a tick later); tapping one puts its
 * address in the field and checks it, so a searched coin gets the same preview, launch timing and
 * Confirm as a pasted one and is never saved without that look. `post` is the
 * card's post, or a function giving the pasted link (Add a missed post), read when Check is tapped.
 */
export function PasteCoin({ post, onSaved }: { post: PostRef | (() => PostRef | string); onSaved: () => void }) {
  const [text, setText] = useState('')
  const [step, setStep] = useState<Step>({ kind: 'idle' })
  /* The name typed, settled for a moment so the search is asked once per word, not per letter. */
  const [term, setTerm] = useState('')
  useEffect(() => {
    const t = setTimeout(() => setTerm(text.trim()), 250)
    return () => clearTimeout(t)
  }, [text])
  useStore() // re-reads when the service's search answer lands
  const naming = term.length >= 2 && !ADDRESS.test(term) && step.kind === 'idle'
  const hits = naming ? searchService.search(term, 'coins').coins.slice(0, 6) : []
  const target = (): PostRef | string => (typeof post === 'function' ? post() : post)
  const field = 'h-10 min-w-0 flex-1 rounded-pill bg-raised px-4 text-14 text-fg outline-none placeholder:text-fg-4'

  const paste = async () => {
    try {
      setText((await navigator.clipboard.readText()).trim())
      setStep({ kind: 'idle' })
    } catch {
      setStep({ kind: 'problem', text: "Couldn't read the clipboard. Paste into the field instead." })
    }
  }
  const check = async (picked?: string) => {
    if (step.kind === 'checking' || step.kind === 'saving') return
    const coin = (picked ?? text).trim()
    if (!ADDRESS.test(coin)) return setStep({ kind: 'problem', text: "That isn't a Solana address: 32 to 44 letters and numbers." })
    const ref = target()
    if (typeof ref === 'string') return setStep({ kind: 'problem', text: ref })
    setStep({ kind: 'checking' })
    try {
      const result = await checkCoin(coin, ref)
      setStep(result.found ? { kind: 'preview', result } : { kind: 'problem', text: "Can't find this coin" })
    } catch (e) {
      setStep({ kind: 'problem', text: ownerSaid(e) })
    }
  }
  const confirm = async (result: Found) => {
    if (step.kind === 'saving') return
    const ref = target()
    if (typeof ref === 'string') return setStep({ kind: 'problem', text: ref })
    setStep({ kind: 'saving', result })
    try {
      const saved = await saveCoinLabel(result.coin.address, ref)
      ownerStore.remember(saved === null ? [] : [saved])
      onSaved()
    } catch (e) {
      setStep({ kind: 'problem', text: ownerSaid(e) })
    }
  }

  const shown = step.kind === 'preview' || step.kind === 'saving' ? step.result : null
  return (
    <div className="flex flex-col gap-2.5">
      <span className="text-12 leading-4 text-fg-3">Search a coin name or paste its contract address</span>
      <div className="flex items-center gap-2">
        <input
          className={field}
          value={text}
          placeholder="Coin name, ticker or address"
          aria-label="Coin name, ticker or contract address"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          onChange={(e) => {
            setText(e.target.value)
            if (step.kind !== 'checking' && step.kind !== 'saving') setStep({ kind: 'idle' })
          }}
        />
        <Button variant="secondary" size="compact" className="px-3" onClick={() => void paste()}>
          Paste
        </Button>
        <Button variant="inverse" size="compact" className="px-3" onClick={() => void check()}>
          {step.kind === 'checking' ? 'Checking' : 'Check'}
        </Button>
      </div>
      {naming &&
        (hits.length === 0 ? (
          <p className="text-12 leading-4 text-fg-3">No coin found with that name yet. Paste its address instead.</p>
        ) : (
          <Squircle cornerRadius={24} desktopCornerRadius={16} cornerSmoothing={0.6} className="flex max-h-[32vh] flex-col divide-y divide-line overflow-y-auto bg-raised/60">
            {hits.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setText(t.ca)
                  setTerm(t.ca)
                  void check(t.ca)
                }}
                className="flex items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-raised"
              >
                <CoinImage token={t} size={28} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-14 leading-5 text-fg">${t.ticker}</span>
                  <span className="block truncate text-12 leading-4 text-fg-3">
                    {t.name} · {t.ca.slice(0, 4)}…{t.ca.slice(-4)}
                  </span>
                </span>
                <span className="shrink-0 text-12 leading-4 text-fg-2 tabular-nums">{t.mcap !== null ? `$${compact(t.mcap)}` : '—'}</span>
              </button>
            ))}
          </Squircle>
        ))}
      {step.kind === 'problem' && <p className="text-12 leading-4 text-down">{step.text}</p>}
      {shown !== null && <Preview result={shown} saving={step.kind === 'saving'} onConfirm={() => void confirm(shown)} />}
    </div>
  )
}

function Preview({ result, saving, onConfirm }: { result: Found; saving: boolean; onConfirm: () => void }) {
  const c = result.coin
  const after = result.launchedAfterMs
  const launch = after === null ? 'When it launched against the post is not known' : after >= 0 ? `Launched ${gap(after)} after the post` : `Launched ${gap(after)} before the post`
  const fact = (label: string, value: ReactNode) => (
    <div className="flex items-baseline justify-between gap-3 text-12 leading-4">
      <span className="text-fg-3">{label}</span>
      <span className="text-right text-fg tabular-nums">{value}</span>
    </div>
  )
  return (
    <Squircle cornerRadius={24} desktopCornerRadius={16} cornerSmoothing={0.6} className="flex flex-col gap-3 bg-raised/60 p-4">
      <div className="flex items-center gap-3">
        {c.logoUrl !== null ? <img src={c.logoUrl} alt="" className="size-11 shrink-0 rounded-full object-cover" /> : <span className="size-11 shrink-0 rounded-full bg-raised" />}
        <span className="min-w-0">
          <span className="block truncate text-14 leading-5 text-fg">{c.name ?? '— no name listed'}</span>
          <span className="block truncate text-12 leading-4 text-fg-3">{c.ticker !== null ? `$${c.ticker}` : '— no ticker listed'}</span>
        </span>
      </div>
      {fact('MC', usd(c.marketCapUsd) ?? '— not listed by the markets')}
      {fact('Highest MC so far', usd(c.highestMarketCapUsd) ?? `— ${c.highestWhy ?? 'not read'}`)}
      {fact('Launched', c.launchedAt !== null ? when(c.launchedAt) : '— the launch time could not be read')}
      <p className="text-12 leading-4 text-fg-2">{launch}</p>
      {after !== null && after < 0 && <p className="text-12 leading-4 text-warn">This coin is older than the post</p>}
      {!result.postStored && <p className="text-12 leading-4 text-fg-3">This post isn't in our system yet. Saving adds it to the missed posts.</p>}
      <Button variant="inverse" size="md" full onClick={onConfirm}>
        {saving ? 'Saving' : 'Confirm'}
      </Button>
    </Squircle>
  )
}

/** After a hide: "Hidden for everyone", why (optional), Undo. Or what went wrong. */
export function HideBar() {
  const { justHidden, problem } = useOwnerState()
  const [note, setNote] = useState('')
  if (justHidden === null && problem === null) return null
  const close = () => {
    setNote('')
    ownerStore.dismissJustHidden()
  }
  const saveNote = (text: string) => {
    if (justHidden === null || text.trim() === '') return
    const item = justHidden
    close()
    saveCall({ kind: 'post', itemId: item.itemId, call: 'not', note: text.trim(), shown: item.shown }).then(
      (saved) => ownerStore.remember(saved === null ? [] : [saved]),
      (e: unknown) => ownerStore.failed(null, ownerSaid(e)),
    )
  }
  return (
    <Squircle cornerRadius={24} cornerSmoothing={0.6} wrapperClassName="relative z-20 mx-3 mb-2" className="flex flex-col gap-2.5 bg-raised/95 px-4 py-3 backdrop-blur-md">
      <div role="status" className="flex items-center justify-between gap-3">
        <span className="ios-subhead text-fg">{justHidden !== null ? 'Hidden for everyone' : problem}</span>
        <div className="flex items-center gap-1">
          {justHidden !== null && (
            <button
              type="button"
              onClick={() => {
                const id = justHidden.itemId
                close()
                void showPost(id)
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-pill px-3 text-12 font-medium text-fg hover:bg-raised-hover"
            >
              <Undo2 className="size-3.5" strokeWidth={1.7} /> Undo
            </button>
          )}
          <button type="button" aria-label="Close" onClick={close} className="flex size-8 items-center justify-center rounded-full text-fg-3 hover:text-fg">
            <X className="size-4" strokeWidth={1.6} />
          </button>
        </div>
      </div>
      {justHidden !== null && problem !== null && <span className="text-12 leading-4 text-down">{problem}</span>}
      {justHidden !== null && (
        <>
          <div className="scrollbar-none -mx-1 flex gap-1.5 overflow-x-auto px-1">
            <span className="ios-footnote shrink-0 self-center pr-1 text-fg-3">Why?</span>
            {NOT_A_MEME_NOTES.map((n) => (
              <button key={n} type="button" onClick={() => saveNote(n)} className="h-7 shrink-0 rounded-pill bg-surface px-3 text-12 leading-4 text-fg-2 hover:text-fg">
                {n}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <input
              value={note}
              maxLength={200}
              placeholder="A few words (optional)"
              onChange={(e) => setNote(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') saveNote(note)
              }}
              className="h-9 min-w-0 flex-1 rounded-pill bg-surface px-3.5 text-12 text-fg outline-none placeholder:text-fg-4"
            />
            {note.trim() !== '' && (
              <Button variant="inverse" size="compact" className="px-3" onClick={() => saveNote(note)}>
                Save
              </Button>
            )}
          </div>
        </>
      )}
    </Squircle>
  )
}
