/*
 * WHAT A PROFILE SAYS: the three cells of the stats strip, a holding's gain, a rank's name and
 * what is left to climb, the Follow button's words, "Followed by @a and 4 others", how long ago.
 * The phone's wording (the repository's mobile/src/features/profile/profile-words.ts and
 * features/people/rank.ts), kept apart from the screens because these are decisions, not layout,
 * and my own profile and anyone else's must say the same thing for the same fact.
 *
 * This file used to work a member's "catches" out of the trades this browser remembered, and
 * where it had nothing it filled in: half a SOL of cost, a five minute delay, views at the buy.
 * None of that was known, so all of it is gone. The numbers now come from the read service's
 * catches read (session/people.ts) or are not shown.
 *
 * ★ A STAT WE CANNOT SAY IS A DASH WITH ITS REASON UNDER IT, NEVER 0. Zero coins caught early is
 * a fact and shows 0. A best catch with nothing bought here to measure from is "—" over "Not
 * bought here". A portfolio its owner hid is "—" over "Hidden" on every cell, never an empty
 * strip that reads as nothing caught.
 *
 * What breaks if changed carelessly: the mutuals count includes the people named. "Followed by
 * @a and 4 others" is five people; counting the others as the total says one too many.
 */
import { DASH } from '@/lib/format'
import type { CatchStat, Catches, Gain, Measured, ProfileCard, RankId } from '@/session/people'

/* ── ranks ────────────────────────────────────────────────────────── */

export const RANK_NAME: Record<RankId, string> = { intern: 'Intern', analyst: 'Analyst', quant: 'Quant', wolf: 'Wolf', goat: 'GOAT' }

/** The rank card's second line: what is left to climb, or that there is nothing left. */
export function rankLine(c: Pick<ProfileCard, 'rank' | 'topOfSeason' | 'next'>): string | null {
  if (c.rank === null) return null
  if (c.rank === 'goat' || c.topOfSeason) return 'Top 1% this season'
  if (c.next === null) return 'Top of Wolf'
  return `${c.next.repToGo.toLocaleString('en-US')} rep to ${RANK_NAME[c.next.rank]}`
}

/* ── the stats strip ──────────────────────────────────────────────── */

export type StatCell = {
  label: 'Caught early' | 'Best catch' | 'Hit rate'
  /** The figure, or a dash. */
  value: string
  /** Under a dash, why; null under a figure. */
  reason: string | null
}

const WHY: Record<string, string> = {
  none_caught: 'None yet',
  no_entry: 'Not bought here',
  no_market: 'No price now',
  not_read_yet: 'Not read yet',
}

/** "164×", "2.5×": whole above ten, one place under it, rounded down so a catch is never overstated. */
export function multipleWords(x: number): string {
  return `${x >= 10 ? Math.round(x).toLocaleString('en-US') : (Math.floor(x * 10) / 10).toFixed(1).replace(/\.0$/, '')}×`
}

const cell = (label: StatCell['label'], s: CatchStat, figure: (n: number) => string): StatCell =>
  s.known ? { label, value: figure(s.amount), reason: null } : { label, value: DASH, reason: WHY[s.why] ?? 'Not read yet' }

export type StripState = 'shown' | 'hidden' | 'no_wallet' | 'unread' | 'loading'

/** The three cells. `catches` matters only when the state is `shown`. */
export function statCells(catches: Catches | null, state: StripState): StatCell[] {
  const labels = ['Caught early', 'Best catch', 'Hit rate'] as const
  const all = (reason: string | null): StatCell[] => labels.map((label) => ({ label, value: DASH, reason }))
  if (state === 'hidden') return all('Hidden')
  if (state === 'no_wallet') return all('No wallet yet')
  if (state === 'loading') return all(null)
  if (state === 'unread' || catches === null || catches.kind === 'unavailable') return all('Not read yet')
  return [
    cell('Caught early', catches.caughtEarly, (n) => n.toLocaleString('en-US')),
    cell('Best catch', catches.bestCatch, multipleWords),
    cell('Hit rate', catches.hitRate, (n) => `${Math.round(n * 100)}%`),
  ]
}

/* ── a holding ────────────────────────────────────────────────────── */

const MEASURE_WHY: Record<string, string> = {
  no_market: 'No price now',
  not_read_yet: 'Not read yet',
  not_reported: 'Not reported',
}

/** A dollar amount in full ("$8,214.32"), or a dash with why there is none. */
export function dollars(m: Measured): { text: string; reason: string | null } {
  if (!m.known) return { text: DASH, reason: MEASURE_WHY[m.why] ?? 'Not read yet' }
  return { text: `$${m.amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, reason: null }
}

/**
 * A holding's gain against what was paid for it in Insidor. Only a coin bought here has one: a
 * coin bought elsewhere has no cost we can stand behind, so it is a dash that says so.
 */
export function gainWords(g: Gain): { text: string; tone: 'up' | 'down' | 'none'; reason: string | null } {
  if (g.kind === 'none') return { text: DASH, tone: 'none', reason: g.why === 'not_bought_here' ? 'Not bought here' : 'Trades not read' }
  const sign = g.sol > 0 ? '+' : g.sol < 0 ? '-' : ''
  const pct = `${sign}${Math.abs(g.pct).toLocaleString('en-US', { maximumFractionDigits: Math.abs(g.pct) >= 100 ? 0 : 1 })}%`
  /* More held than was bought here: the figure covers the part bought here only, and says so. */
  return { text: pct, tone: g.sol < 0 ? 'down' : 'up', reason: g.partial ? 'On the part bought here' : null }
}

/* ── follow ───────────────────────────────────────────────────────── */

/** Null on your own profile. "Follow back" only when they follow you and you do not follow them. */
export function followLabel(p: { isMe: boolean; iFollow: boolean; followsMe: boolean }): 'Follow' | 'Follow back' | 'Following' | null {
  if (p.isMe) return null
  if (p.iFollow) return 'Following'
  return p.followsMe ? 'Follow back' : 'Follow'
}

const who = (m: { handle: string | null; name: string | null }): string => (m.handle !== null ? `@${m.handle}` : (m.name ?? 'someone'))

/** The line under the counts; null when nobody you follow follows them. */
export function mutualsLine(m: ProfileCard['mutuals']): string | null {
  if (m === null || m.count <= 0 || m.people.length === 0) return null
  const [a, b] = m.people
  if (m.count === 1) return `Followed by ${who(a)}`
  if (m.count === 2 && b !== undefined) return `Followed by ${who(a)} and ${who(b)}`
  const others = m.count - 1
  return `Followed by ${who(a)} and ${others.toLocaleString('en-US')} ${others === 1 ? 'other' : 'others'}`
}

/** A count the service sent, or a dash when it sent none. */
export const countWords = (n: number | null): string => (n === null ? DASH : n.toLocaleString('en-US'))

/** "now", "5m", "3h", "12d": how long ago; a dash when the time is not known. */
export function agoWords(at: number | null, now: number): string {
  if (at === null) return DASH
  const ms = Math.max(0, now - at)
  if (ms < 60_000) return 'now'
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)}m`
  if (ms < 86_400_000) return `${Math.floor(ms / 3_600_000)}h`
  return `${Math.floor(ms / 86_400_000)}d`
}
