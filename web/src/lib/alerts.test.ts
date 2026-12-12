/**
 * The token page's alert decisions (alerts.ts) on $Grokia's real pushes: picked on @MemeGCR's post 17 Nov 13:09 UTC
 * at $42.5K (the app first showed it 13:32), pushed again as a comeback on @genyrational's post 12 Dec 16:59 UTC at
 * $36.9K. Run: node --test --experimental-strip-types web/src/lib/alerts.test.ts (TZ pins the browser's clock).
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import { alertPins, alertWhen, FIRST_PUSH_NEAR_MS, popupWidth, popupWords, sinceMultiple, placePopup, POPUP_GAP, POPUP_MARGIN } from './alerts.ts'

const SHOWN = Date.parse('2026-11-17T13:32:20.297Z')
const FIRST = { at: Date.parse('2026-11-17T13:09:30.992Z'), marketCapUsd: 42467, postId: 'x:2122673688374116796' }
const COMEBACK = { at: Date.parse('2026-12-12T16:59:44.635Z'), marketCapUsd: 36885.08, postId: 'x:2131779275099357313' }

test('★ the first push stays the keyhole; the comeback gets its own pin ($Grokia)', () => {
  const pins = alertPins([COMEBACK, FIRST], SHOWN)
  assert.deepEqual(pins.keyhole, { at: SHOWN, marketCapUsd: null }, 'the keyhole stays where it always was')
  assert.deepEqual(pins.later, [COMEBACK])
})

test('a coin first pushed long after it was shown keeps that push as a pin; never shown, its first push is the keyhole', () => {
  const late = { ...COMEBACK, at: SHOWN + FIRST_PUSH_NEAR_MS + 1 }
  assert.deepEqual(alertPins([late], SHOWN).later, [late])
  assert.deepEqual(alertPins([FIRST, COMEBACK], null), { keyhole: { at: FIRST.at, marketCapUsd: 42467 }, later: [COMEBACK] })
  assert.deepEqual(alertPins([], null), { keyhole: null, later: [] })
  assert.deepEqual(alertPins([], SHOWN), { keyhole: { at: SHOWN, marketCapUsd: null }, later: [] })
})

test('an alert today is its clock time, an older one its day, in the browser\'s time', () => {
  process.env.TZ = 'UTC'
  const now = Date.parse('2026-12-12T18:00:00Z')
  assert.equal(alertWhen(COMEBACK.at, now), '16:59')
  assert.equal(alertWhen(FIRST.at, now), '17 Nov')
})

test('★ "since" is the cap now over the cap at the alert, and nothing when either is unknown', () => {
  assert.equal(sinceMultiple(65_400, 36_885.08)?.toFixed(2), '1.77')
  assert.equal(sinceMultiple(null, 36_885), null)
  assert.equal(sinceMultiple(65_400, null), null)
  assert.equal(sinceMultiple(65_400, 0), null)
})

test('the pop-up closes paragraph gaps and changes nothing else', () => {
  assert.equal(popupWords("WE'RE RUNNING ROBLOX MEMES\n\nBUT NO ONE\n \n\nTHE 'MAN' FACE\nline"), "WE'RE RUNNING ROBLOX MEMES\nBUT NO ONE\nTHE 'MAN' FACE\nline")
})

test('★ a playing video widens the pop-up from 196 to 340, never past the screen less 32 (Play 1)', () => {
  assert.equal(popupWidth(false, 1440), 196)
  assert.equal(popupWidth(true, 1440), 340)
  assert.equal(popupWidth(false, 390), 168, 'a phone: smaller closed')
  assert.equal(popupWidth(true, 390), 220, 'a phone: a small player, never the whole screen')
  assert.equal(popupWidth(true, 200), 168, 'never narrower than closed')
})

test('a repost or quote alert keeps the pin\'s alert as it was: the carried post does not move it', () => {
  const repost = { ...COMEBACK, carries: { kind: 'repost' as const, postId: 'x:2130922361490940275' } }
  assert.deepEqual(alertPins([FIRST, repost], SHOWN).later, [repost])
})

/* Placement, on the Grokia page as the owner saw it: a 1440px desktop, the chart's right-hand pin at x≈1130, and a
   390px phone. Boxes are the pin with its stem (24 wide, 37 tall). */
const pinAt = (x: number, y: number) => ({ left: x - 12, top: y, right: x + 12, bottom: y + 37 })
const DESK = { left: 0, top: 0, right: 1440, bottom: 900 }
const PHONE = { left: 0, top: 0, right: 390, bottom: 844 }

test('a pin near the right edge opens its card on the left, level with the pin', () => {
  const p = placePopup(pinAt(1130, 300), { w: 196, h: 165 }, DESK)
  assert.equal(p.side, 'left')
  assert.equal(p.left, 1130 - 12 - POPUP_GAP - 196)
  assert.equal(p.top, 298)
})

test('a pin near the left edge opens on the right', () => {
  assert.equal(placePopup(pinAt(80, 300), { w: 196, h: 165 }, DESK).side, 'right')
})

test('a pin low on the screen moves its card up so it ends inside the bottom, never over the posts below the fold', () => {
  const p = placePopup(pinAt(700, 820), { w: 340, h: 380 }, DESK)
  assert.equal(p.top + 380, 900 - POPUP_MARGIN)
})

test('a card taller than the screen keeps its top inside', () => {
  assert.equal(placePopup(pinAt(700, 100), { w: 196, h: 2000 }, DESK).top, POPUP_MARGIN)
})

test('a pin scrolled above the visible part takes its card with it instead of leaving it clamped beside nothing', () => {
  const pin = pinAt(1130, 89)
  const p = placePopup(pin, { w: 196, h: 165 }, { ...DESK, top: 124 })
  assert.equal(p.side, 'left')
  assert.ok(p.top <= pin.top && p.top + 165 >= pin.bottom)
})

test('on a phone a playing card that fits beside nothing goes under the pin, inside the screen', () => {
  const p = placePopup(pinAt(300, 200), { w: 358, h: 380 }, PHONE)
  assert.equal(p.side, 'below')
  assert.equal(p.top, 237 + POPUP_GAP)
  assert.equal(p.left, 390 - POPUP_MARGIN - 358)
})

test('on a phone with the pin low, the card goes above the pin', () => {
  const p = placePopup(pinAt(200, 600), { w: 358, h: 380 }, PHONE)
  assert.equal(p.side, 'above')
  assert.equal(p.top, 600 - POPUP_GAP - 380)
})
