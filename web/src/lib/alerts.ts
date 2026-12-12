/**
 * A COIN'S ALERTS ON ITS TOKEN PAGE, AS WORDS AND ORDER (the owner, 2026-12-12, designs A and C, after $Grokia's
 * comeback push showed no post and no mark): which of the pushes we sent about a coin is the first — the keyhole pin
 * that was always there — and which are later ones that get their poster's picture; how an alert's time is said; the
 * "since" multiple; the order of the alerted posts under the chart; and how wide the pop-up opens to play a video.
 *
 * Its own file, with no imports, because these are the decisions the chart and the posts list must agree on, and so
 * they can be tested without a browser (alerts.test.ts, `node --test`).
 *
 * What breaks if changed carelessly: FIRST_PUSH_NEAR_MS. The keyhole sits where the app first showed the coin
 * (public.coin_notified), which is not a push; the first push lands minutes from it ($Grokia: shown 13:32, pushed
 * 13:09). Too narrow and the first push gets a picture pin beside the keyhole, twice for one event; too wide and a
 * coin first pushed as a comeback days after it was shown loses its only pin.
 */

/** One push about the coin, as the about read sends it (services/read coin-about.ts `alerts`). */
export type CoinAlert = {
  at: number
  marketCapUsd: number | null
  postId: string | null
  /** For a repost or a quote, the post it carries (its id in this session; a repost whose original the read does not
      hold is kept under `<repost id>#rt`). The pin stays the reposter's or quoter's face. */
  carries?: { kind: 'repost' | 'quote'; postId: string } | null
}

/** How far the first push may be from the keyhole's moment and still be the keyhole's push. */
export const FIRST_PUSH_NEAR_MS = 2 * 3_600_000

/**
 * The keyhole and the later pins. With a keyhole moment, the first push near it is the keyhole's and every other push
 * gets its own pin; with none (a coin pushed but never listed), the first push takes the keyhole and the rest pin.
 */
export function alertPins(
  alerts: readonly CoinAlert[],
  notifiedAt: number | null,
): { keyhole: { at: number; marketCapUsd: number | null } | null; later: CoinAlert[] } {
  const sorted = [...alerts].sort((a, b) => a.at - b.at)
  const first = sorted[0]
  if (notifiedAt !== null) {
    const near = first !== undefined && Math.abs(first.at - notifiedAt) <= FIRST_PUSH_NEAR_MS
    return { keyhole: { at: notifiedAt, marketCapUsd: null }, later: near ? sorted.slice(1) : sorted }
  }
  if (first === undefined) return { keyhole: null, later: [] }
  return { keyhole: { at: first.at, marketCapUsd: first.marketCapUsd }, later: sorted.slice(1) }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const pad2 = (n: number) => String(n).padStart(2, '0')

/** A moment in this browser's time: "16:59" when it is today, else "17 Nov". */
export function alertWhen(at: number, now: number = Date.now()): string {
  const d = new Date(at)
  const n = new Date(now)
  const today = d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate()
  return today ? `${pad2(d.getHours())}:${pad2(d.getMinutes())}` : `${d.getDate()} ${MONTHS[d.getMonth()]}`
}

/** The cap now over the cap at the alert; null when either is unknown — then no "since" is said. */
export function sinceMultiple(nowCap: number | null | undefined, alertCap: number | null | undefined): number | null {
  if (nowCap == null || alertCap == null || !Number.isFinite(nowCap) || !Number.isFinite(alertCap) || nowCap <= 0 || alertCap <= 0) return null
  return nowCap / alertCap
}

/** A post's words for the small pop-up: paragraph gaps closed to single line breaks, nothing else changed. */
export const popupWords = (text: string): string => text.replace(/\n[ \t]*(\n[ \t]*)+/g, '\n').trim()

/**
 * The pop-up's width, closed and playing a video in place ("Play 1", the owner, 2026-12-12). ★ A PHONE HAS ITS OWN,
 * SMALLER SIZES (the owner, same day, seeing the 196px card and the screen-wide player cover a 390px chart: "way too
 * big on mobile"): below `PHONE_MAX_PX` the card is 168px closed and 220px playing, its words cut to a few lines and
 * its strip thinner (CoinChart.tsx). Never wider than the screen less 32px.
 */
export const POPUP_PX = 196
export const POPUP_PLAYING_PX = 340
export const PHONE_MAX_PX = 640
export const PHONE_POPUP_PX = 168
export const PHONE_PLAYING_PX = 220
export const isPhoneWidth = (viewport: number): boolean => viewport < PHONE_MAX_PX
export function popupWidth(playing: boolean, viewport: number): number {
  const phone = isPhoneWidth(viewport)
  const closed = phone ? PHONE_POPUP_PX : POPUP_PX
  return playing ? Math.max(closed, Math.min(phone ? PHONE_PLAYING_PX : POPUP_PLAYING_PX, viewport - 32)) : closed
}

/**
 * ★ WHERE THE POP-UP GOES (the owner, 2026-12-12: "make sure the location of the pop ups are ideal"). It used to
 * open downward from the pin's top whatever the pin's height, so a pin low on the chart threw the card over the
 * posts below it and, on a short screen, past the bottom. Now, in the coordinates of `pin` and `bounds` (the part
 * of the scrolling page the reader can see):
 *
 *   beside   on the side with room for the whole card, the roomier one when both fit, `POPUP_GAP` from the pin;
 *            its top level with the pin's, moved up just enough to end `POPUP_MARGIN` inside the bottom, never
 *            above the top — but always level with some part of the pin: once the page scrolls the pin out of
 *            view the card goes with it, rather than staying pinned to the edge beside nothing
 *   under    when neither side has room (a phone, a playing video): centred on the pin, kept inside the sides,
 *            below the pin and its stem if it fits there, else above it, else on the side with more room —
 *            never over the pin itself while it fits anywhere
 */
export type PopupBox = { left: number; top: number; right: number; bottom: number }
export const POPUP_GAP = 10
export const POPUP_MARGIN = 12

export function placePopup(pin: PopupBox, card: { w: number; h: number }, bounds: PopupBox): { left: number; top: number; side: 'left' | 'right' | 'below' | 'above' } {
  const inX = (x: number) => Math.max(bounds.left + POPUP_MARGIN, Math.min(bounds.right - POPUP_MARGIN - card.w, x))
  const inY = (y: number) => Math.max(bounds.top + POPUP_MARGIN, Math.min(bounds.bottom - POPUP_MARGIN - card.h, y))
  const roomRight = bounds.right - POPUP_MARGIN - (pin.right + POPUP_GAP)
  const roomLeft = pin.left - POPUP_GAP - (bounds.left + POPUP_MARGIN)
  if (roomRight >= card.w || roomLeft >= card.w) {
    const right = roomRight >= card.w && (roomLeft < card.w || roomRight >= roomLeft)
    const top = Math.min(pin.top - 2, Math.max(pin.bottom - card.h, inY(pin.top - 2)))
    return { left: right ? pin.right + POPUP_GAP : pin.left - POPUP_GAP - card.w, top, side: right ? 'right' : 'left' }
  }
  const left = inX((pin.left + pin.right) / 2 - card.w / 2)
  const below = pin.bottom + POPUP_GAP
  const above = pin.top - POPUP_GAP - card.h
  if (below + card.h <= bounds.bottom - POPUP_MARGIN) return { left, top: below, side: 'below' }
  if (above >= bounds.top + POPUP_MARGIN) return { left, top: above, side: 'above' }
  const downRoom = bounds.bottom - pin.bottom
  const upRoom = pin.top - bounds.top
  return downRoom >= upRoom ? { left, top: inY(below), side: 'below' } : { left, top: inY(above), side: 'above' }
}
