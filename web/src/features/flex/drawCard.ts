/*
 * THE SHARE CARD, DRAWN: one frame of the 16:9 card on a canvas, at any size, for the still
 * image, the live preview and every frame of the video. The owner chose this layout on 9 Dec 2026
 * ("Corners"): keyhole top-left, lowercase "insidor" in white top-right, the result in ONE colour
 * (green up, red down) and everything else white.
 *
 * One function draws all three uses so the image someone saves, the preview they tapped and the
 * video they post can never disagree. Time `s` is seconds into the edit: before `drop` only the
 * setup line shows; on the drop the number counts up; on the first kick after it every line lands
 * together; by the third kick the chart has reached the sell. A still is a frame long after that.
 *
 * ★ OUR OWN CHART, NOT A COPY: a faint white thread for the whole run, only the held stretch glows,
 *   the post's author at the start, you at the buy, a white "Sold" tag ("Now" on a bag still held). No +/− circles (Phantom),
 *   no solid result box (Axiom) — the owner turned both down.
 * ★ A HIDDEN PERSON IS A PLAIN DOT. With "Me" off, the buy marker loses the face too, not only the
 *   name: a picture is as identifying as a handle.
 * ★ THE KEYHOLE IS DRAWN FROM ITS VECTOR PATHS (components/shared/KeyholeMark.tsx's), so it is sharp
 *   at 1080p; a scaled bitmap was blurry in the owner's first video.
 *
 * What breaks if changed carelessly: every size is in units of the card's width / 1200, so the
 * phone preview and the 1920-wide video are the same picture. A bare pixel number here shows up
 * as a misplaced line in one of them only.
 */
import { capWords, headline, profitPct, sideWords, solWords, type ChartLine, type FlexTrade } from './flexTrade'

export type Background = 'coin' | 'smoke' | 'edit'
export type Hide = { amounts: boolean; mc: boolean; me: boolean }

export type CardInput = {
  trade: FlexTrade
  chart: ChartLine | null
  logo: CanvasImageSource | null
  me: CanvasImageSource | null
  author: CanvasImageSource | null
  handle: string | null
  code: string | null
  authorHandle: string | null
  hide: Hide
  bg: Background
  /** What fills the background: the coin's picture, or the edit's current frame. */
  source: CanvasImageSource | null
  smoke: CanvasImageSource
  /** Seconds into the edit of the drop and the kicks after it. */
  drop: number
  kicks: number[]
  /** When the edit's part ends (the last 0.35 s fade to black); null for a still. */
  end: number | null
  /** The edit turns black and white on the drop. The trader's switch, on unless they turn it off. */
  grey: boolean
}

export const FONT = `'Suisse Intl', 'Helvetica Neue', Arial, sans-serif`
const UP = '#34d399'
const DOWN = '#f87171'
const ease = (f: number) => 1 - Math.pow(1 - Math.max(0, Math.min(1, f)), 3)
const clamp01 = (f: number) => Math.max(0, Math.min(1, f))
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const dayWords = (ms: number) => {
  const d = new Date(ms)
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`
}
const KH = typeof Path2D === 'undefined' ? null : new Path2D('M50 12 a24 24 0 0 1 14.6 43 L71 88 H29 l6.4-33 A24 24 0 0 1 50 12 Z')

const sizeOf = (im: CanvasImageSource): [number, number] => {
  const o = im as { naturalWidth?: number; videoWidth?: number; width?: number | SVGAnimatedLength; naturalHeight?: number; videoHeight?: number; height?: number | SVGAnimatedLength }
  const w = o.naturalWidth || o.videoWidth || (typeof o.width === 'number' ? o.width : 0)
  const h = o.naturalHeight || o.videoHeight || (typeof o.height === 'number' ? o.height : 0)
  return [w, h]
}

/** The rows under the number, from what the trader chose to show. */
export function cardRows(t: FlexTrade, hide: Hide): [string, string, 'result' | 'plain'][] {
  const rows: [string, string, 'result' | 'plain'][] = []
  rows.push(['Profit', hide.amounts ? profitPct(t) : `${t.profitSol >= 0 ? '+' : '−'}${solWords(t.profitSol, t.profitSol >= 0)} SOL`, 'result'])
  const side = (label: string, amount: number, cap: number | null) => {
    const a = hide.amounts ? null : `${solWords(amount)} SOL`
    const c = hide.mc || cap === null ? null : `${capWords(cap)} MC`
    const v = a && c ? `${a} at ${c}` : a ?? (c ? `at ${c}` : null)
    if (v) rows.push([label, v, 'plain'])
  }
  side('Bought', t.boughtSol, t.boughtCapUsd)
  side(sideWords(t), t.soldSol, t.soldCapUsd)
  return rows
}

/** The smoke background, made once per size. */
export function makeSmoke(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d')!
  g.fillStyle = '#07050d'
  g.fillRect(0, 0, w, h)
  g.globalCompositeOperation = 'lighter'
  const blobs: [number, number, number, number, number, number, number][] = [
    [0.78, 0.45, 0.55, 124, 58, 237, 0.55],
    [0.62, 0.62, 0.4, 168, 85, 247, 0.4],
    [0.9, 0.3, 0.35, 196, 181, 253, 0.22],
    [0.3, 0.7, 0.45, 76, 29, 149, 0.5],
    [0.5, 0.3, 0.3, 109, 40, 217, 0.3],
    [0.85, 0.8, 0.4, 139, 92, 246, 0.3],
  ]
  for (const [bx, by, br, r, gg, b, a] of blobs) {
    const gr = g.createRadialGradient(bx * w, by * h, 0, bx * w, by * h, br * w)
    gr.addColorStop(0, `rgba(${r},${gg},${b},${a})`)
    gr.addColorStop(1, `rgba(${r},${gg},${b},0)`)
    g.fillStyle = gr
    g.fillRect(0, 0, w, h)
  }
  return c
}

/** One scratch canvas for the grey, kept between frames so a video does not make one per frame. */
let greyCtx: CanvasRenderingContext2D | null = null
function greyLayer(w: number, h: number): CanvasRenderingContext2D {
  if (!greyCtx) greyCtx = document.createElement('canvas').getContext('2d')!
  const cv = greyCtx.canvas
  if (cv.width !== w || cv.height !== h) {
    cv.width = w
    cv.height = h
  } else greyCtx.clearRect(0, 0, w, h)
  return greyCtx
}

export function drawCard(x: CanvasRenderingContext2D, s: number, c: CardInput) {
  const W = x.canvas.width
  const H = x.canvas.height
  const u = W / 1200
  const t = c.trade
  const tone = t.profitSol >= 0 ? UP : DOWN
  const toneGlow = t.profitSol >= 0 ? 'rgba(52,211,153,' : 'rgba(248,113,113,'

  const txt = (str: string, px: number, py: number, size: number, weight: number, color: string, align: CanvasTextAlign = 'left') => {
    x.font = `${weight} ${size * u}px ${FONT}`
    x.fillStyle = color
    x.textAlign = align
    x.textBaseline = 'top'
    x.fillText(str, px * u, py * u)
    return x.measureText(str).width / u
  }
  const circ = (img: CanvasImageSource | null, cx: number, cy: number, r: number, ring?: string, rw = 0) => {
    x.save()
    x.beginPath()
    x.arc(cx, cy, r, 0, Math.PI * 2)
    x.clip()
    if (img) {
      const [iw, ih] = sizeOf(img)
      const k = Math.max((2 * r) / (iw || 1), (2 * r) / (ih || 1))
      x.drawImage(img, cx - (iw * k) / 2, cy - (ih * k) / 2, iw * k, ih * k)
    } else {
      x.fillStyle = '#2a2a2a'
      x.fill()
    }
    x.restore()
    if (ring) {
      x.beginPath()
      x.arc(cx, cy, r, 0, Math.PI * 2)
      x.lineWidth = rw
      x.strokeStyle = ring
      x.stroke()
    }
  }
  const rr = (a: number, b: number, w: number, h: number, r: number) => {
    x.beginPath()
    x.moveTo(a + r, b)
    x.arcTo(a + w, b, a + w, b + h, r)
    x.arcTo(a + w, b + h, a, b + h, r)
    x.arcTo(a, b + h, a, b, r)
    x.arcTo(a, b, a + w, b, r)
    x.closePath()
  }

  x.save()
  x.fillStyle = '#000'
  x.fillRect(0, 0, W, H)

  /*
   * background: the edit in colour until the drop, black and white from it unless the trader turned
   * that off (`grey`); the coin's picture always black and white. ★ NOT WITH ctx.filter: Safari (Mac and iPhone) ignores it, so the edit stayed in
   * colour after the drop (the owner, 2026-12-10). The grey is laid on with the 'saturation' blend and
   * the dimming with a black wash, which every browser draws the same; the contrast lift is a
   * 'soft-light' pass of the picture's own grey over itself.
   * ★ THE GREY IS MADE AT HALF SIZE, then stretched. At full HD the blends took an iPhone so long that
   *   the recorded video fell from 28 to 13 frames a second at the drop and the card landed a frame or
   *   two behind the beat (the owner's insidor-two.mp4, 10 Dec). Half size is quicker than even the
   *   colour picture at full size; the card's text and chart are still drawn at full size over it, and
   *   a still (the coin picture) keeps the full size.
   */
  const after = s >= c.drop
  const im = c.bg === 'smoke' ? c.smoke : c.source
  if (im) {
    const silent = s > c.drop - 0.35 && s < c.drop
    const [iw, ih] = sizeOf(im)
    const grey = c.bg !== 'smoke' && after && c.grey
    /* half size only while a video plays; a still has time to be drawn sharp */
    const q = c.end === null ? 1 : 0.5
    const g = grey ? greyLayer(Math.round(W * q), Math.round(H * q)) : null
    if (iw && ih) {
      const k = Math.max(W / iw, H / ih) * (c.bg === 'coin' ? 1.15 : 1)
      if (g) {
        const gw = g.canvas.width
        const gh = g.canvas.height
        g.drawImage(im, ((W - iw * k) / 2) * q, ((H - ih * k) / 2) * q, iw * k * q, ih * k * q)
        g.globalCompositeOperation = 'saturation'
        g.fillStyle = '#808080'
        g.fillRect(0, 0, gw, gh)
        g.globalCompositeOperation = 'soft-light'
        g.globalAlpha = 0.6
        g.drawImage(g.canvas, 0, 0)
        g.globalAlpha = 1
        g.globalCompositeOperation = 'source-over'
        x.drawImage(g.canvas, 0, 0, W, H)
      } else x.drawImage(im, (W - iw * k) / 2, (H - ih * k) / 2, iw * k, ih * k)
    }
    if (c.bg !== 'smoke') {
      x.fillStyle = `rgba(0,0,0,${after ? 0.18 : silent ? 0.55 : 0.15})`
      x.fillRect(0, 0, W, H)
    }
  }
  const shade = x.createLinearGradient(0, 0, W, 0)
  shade.addColorStop(0, 'rgba(6,5,10,.86)')
  shade.addColorStop(0.46, 'rgba(6,5,10,.55)')
  shade.addColorStop(1, 'rgba(6,5,10,.12)')
  x.globalAlpha = after ? 1 : 0.8
  x.fillStyle = shade
  x.fillRect(0, 0, W, H)
  x.globalAlpha = 1

  /* brand */
  if (KH) {
    const h = 52 * u
    const k = h / 76
    x.save()
    x.translate(52 * u - 26 * k, 42 * u - 12 * k)
    x.scale(k, k)
    const rg = x.createLinearGradient(0, 12, 0, 88)
    rg.addColorStop(0, '#a47bff')
    rg.addColorStop(1, '#6d3df0')
    x.lineJoin = 'round'
    x.strokeStyle = rg
    x.lineWidth = (2 * 2.6 * u) / k
    x.shadowColor = 'rgba(183,155,255,.35)'
    x.shadowBlur = 5 * u
    x.stroke(KH)
    x.shadowBlur = 0
    x.fillStyle = '#0d0b16'
    x.fill(KH)
    const wg = x.createLinearGradient(0, 25.5, 0, 46.5)
    wg.addColorStop(0, '#fff')
    wg.addColorStop(1, '#e4dcff')
    x.beginPath()
    x.ellipse(50, 36, 16, 10.5, 0, 0, Math.PI * 2)
    x.fillStyle = wg
    x.fill()
    x.beginPath()
    x.arc(54, 36, 6.8, 0, Math.PI * 2)
    x.fillStyle = '#0d0b16'
    x.fill()
    x.beginPath()
    x.arc(56.2, 33.6, 2.1, 0, Math.PI * 2)
    x.fillStyle = '#fff'
    x.fill()
    x.restore()
  }
  txt('insidor', 1148, 44, 46, 500, '#fff', 'right')
  circ(c.logo, 72 * u, 154 * u, 20 * u)
  txt(`$${t.ticker}`, 104, 138, 30, 600, '#fff')

  if (!after) {
    if (c.hide.mc || t.boughtCapUsd === null) txt(`Bought ${dayWords(t.boughtAt)}`, 56, 204, 34, 400, 'rgba(255,255,255,.8)')
    else {
      const w1 = txt('Bought at ', 56, 204, 34, 400, 'rgba(255,255,255,.8)')
      const w2 = txt(`${capWords(t.boughtCapUsd)} MC`, 56 + w1, 204, 34, 700, '#fff')
      txt(`  ·  ${dayWords(t.boughtAt)}`, 56 + w1 + w2, 204, 34, 400, 'rgba(255,255,255,.6)')
    }
  } else {
    const e = s - c.drop
    const land = (c.kicks[0] ?? c.drop + 0.8) - c.drop
    /* the big number counts up to its value and lands on the first kick */
    const final = headline(t)
    const isMultiple = final.endsWith('×')
    const f = ease(e / land)
    const shown = f >= 1 ? final : isMultiple ? `${(Math.floor((1 + (t.multiple - 1) * f) * 10 + 1e-9) / 10).toFixed(1)}×` : final
    const sc = 1 + 0.12 * Math.exp(-e * 10)
    x.save()
    x.translate(46 * u, 178 * u)
    x.scale(sc, sc)
    x.font = `700 ${112 * u}px ${FONT}`
    x.fillStyle = tone
    x.textAlign = 'left'
    x.textBaseline = 'top'
    x.fillText(shown, 0, 0)
    x.restore()

    const a = ease((e - land) / 0.2)
    if (a > 0) {
      x.globalAlpha = a
      const dy = (1 - a) * 14
      cardRows(t, c.hide).forEach(([l, v, kind], i) => {
        txt(l, 56, 306 + i * 32 + dy, 23, 400, 'rgba(255,255,255,.55)')
        txt(v, 206, 306 + i * 32 + dy, 23, 500, kind === 'result' ? tone : '#fff')
      })
      if (!c.hide.me && c.handle) {
        circ(c.me, 77 * u, 511 * u, 25 * u)
        txt(`@${c.handle}`, 116, 494, 34, 600, '#fff')
      }
      if (!c.hide.me && c.code) {
        const w1 = txt('Join with code ', 52, 556, 19, 400, 'rgba(255,255,255,.72)')
        const w2 = txt(c.code, 52 + w1, 556, 19, 700, '#fff')
        txt('·  insidor.app', 52 + w1 + w2 + 12, 556, 19, 400, 'rgba(255,255,255,.72)')
      } else txt('insidor.app', 52, 556, 19, 400, 'rgba(255,255,255,.72)')
      if (c.authorHandle) {
        x.font = `400 ${19 * u}px ${FONT}`
        const a1 = 'from '
        const a2 = `@${c.authorHandle}`
        const a3 = "'s post"
        const w = x.measureText(a1).width
        x.font = `700 ${19 * u}px ${FONT}`
        const ww = x.measureText(a2).width
        x.font = `400 ${19 * u}px ${FONT}`
        const w3 = x.measureText(a3).width
        const pw = 48 * u + w + ww + w3 + 16 * u
        const ph = 46 * u
        const bx = W - 52 * u - pw
        const by = H - 44 * u - ph
        rr(bx, by, pw, ph, ph / 2)
        x.fillStyle = 'rgba(10,8,16,.62)'
        x.fill()
        circ(c.author, bx + 23 * u, by + ph / 2, 15 * u)
        const tx = (bx + 48 * u) / u
        const ty = (by + ph / 2 - 11 * u) / u
        txt(a1, tx, ty, 19, 400, 'rgba(255,255,255,.85)')
        txt(a2, tx + w / u, ty, 19, 700, '#fff')
        txt(a3, tx + (w + ww) / u, ty, 19, 400, 'rgba(255,255,255,.85)')
      }
      x.globalAlpha = 1
    }

    /* the chart reaches the sell on the third kick, then its tail draws */
    if (c.chart) {
      const ch = c.chart
      const cEnd = (c.kicks[2] ?? c.drop + 2) - c.drop + 0.02
      const fsl = ch.sell / (ch.v.length - 1)
      const fr = e < cEnd ? ease(e / cEnd) * fsl : fsl + (1 - fsl) * ease((e - cEnd) / 0.35)
      drawChart(x, u, ch, fr, c, tone, toneGlow)
    }
    if (e < 0.2 && c.bg === 'edit') {
      x.fillStyle = `rgba(255,255,255,${0.4 * (1 - e / 0.2)})`
      x.fillRect(0, 0, W, H)
    }
  }
  if (c.end !== null && s > c.end - 0.35) {
    x.fillStyle = `rgba(0,0,0,${clamp01((s - (c.end - 0.35)) / 0.35)})`
    x.fillRect(0, 0, W, H)
  }
  x.restore()
}

function drawChart(x: CanvasRenderingContext2D, u: number, ch: ChartLine, f: number, c: CardInput, tone: string, glow: string) {
  const H = x.canvas.height
  const L = 560
  const T = 150
  const CW = 580
  const CHh = 330
  const n = ch.v.length
  const mx = Math.max(...ch.v) * 1.08
  const sw = 5
  const pts = ch.v.map((q, i): [number, number] => [L + (i / (n - 1)) * CW, T + CHh - (q / mx) * CHh])
  const curve = (a: number, b: number) => {
    x.moveTo(pts[a][0] * u, pts[a][1] * u)
    for (let i = a + 1; i <= b; i++) {
      const [x0, y0] = pts[i - 1]
      const [x1, y1] = pts[i]
      const cx = (x0 + x1) / 2
      x.bezierCurveTo(cx * u, y0 * u, cx * u, y1 * u, x1 * u, y1 * u)
    }
  }
  const fi = f * (n - 1)
  x.save()
  x.beginPath()
  x.rect(0, 0, (L + f * CW) * u, H)
  x.clip()
  x.beginPath()
  curve(ch.buy, ch.sell)
  x.lineTo(pts[ch.sell][0] * u, (T + CHh + 30) * u)
  x.lineTo(pts[ch.buy][0] * u, (T + CHh + 30) * u)
  x.closePath()
  const gr = x.createLinearGradient(0, T * u, 0, (T + CHh) * u)
  gr.addColorStop(0, `${glow}.16)`)
  gr.addColorStop(1, `${glow}0)`)
  x.fillStyle = gr
  x.fill()
  x.lineCap = 'round'
  x.lineJoin = 'round'
  x.beginPath()
  curve(0, n - 1)
  x.strokeStyle = 'rgba(255,255,255,.36)'
  x.lineWidth = sw * 0.45 * u
  x.stroke()
  x.beginPath()
  curve(ch.buy, ch.sell)
  x.strokeStyle = tone
  x.lineWidth = sw * 1.15 * u
  x.shadowColor = `${glow}.8)`
  x.shadowBlur = 14 * u
  x.stroke()
  x.shadowBlur = 0
  x.restore()
  if (f > 0 && f < 1) {
    const [hx, hy] = pts[Math.min(n - 1, Math.floor(fi))]
    x.beginPath()
    x.arc(hx * u, hy * u, sw * u, 0, Math.PI * 2)
    x.fillStyle = '#fff'
    x.shadowColor = tone
    x.shadowBlur = 16 * u
    x.fill()
    x.shadowBlur = 0
  }
  const pop = (i: number) => ease(clamp01((fi - i) / 4))
  const marks: [number, CanvasImageSource | null, boolean][] = []
  if (ch.post !== null) marks.push([ch.post, c.author, c.authorHandle !== null])
  marks.push([ch.buy, c.me, !c.hide.me])
  for (const [i, img, face] of marks) {
    const p = pop(i)
    if (p <= 0) continue
    x.globalAlpha = p
    if (face && img) {
      const r = sw * 3.1 * u * (0.6 + 0.4 * p)
      x.save()
      x.beginPath()
      x.arc(pts[i][0] * u, pts[i][1] * u, r, 0, Math.PI * 2)
      x.clip()
      const [iw, ih] = sizeOf(img)
      const k = Math.max((2 * r) / (iw || 1), (2 * r) / (ih || 1))
      x.drawImage(img, pts[i][0] * u - (iw * k) / 2, pts[i][1] * u - (ih * k) / 2, iw * k, ih * k)
      x.restore()
      x.beginPath()
      x.arc(pts[i][0] * u, pts[i][1] * u, r, 0, Math.PI * 2)
      x.lineWidth = 2.6 * u
      x.strokeStyle = '#fff'
      x.stroke()
    } else {
      x.beginPath()
      x.arc(pts[i][0] * u, pts[i][1] * u, sw * 1.1 * u, 0, Math.PI * 2)
      x.fillStyle = '#fff'
      x.fill()
    }
    x.globalAlpha = 1
  }
  const ps = ease(clamp01(fi - ch.sell))
  if (ps > 0) {
    const [sx, sy] = pts[ch.sell]
    x.globalAlpha = ps
    x.beginPath()
    x.arc(sx * u, sy * u, sw * 0.9 * u, 0, Math.PI * 2)
    x.fillStyle = '#fff'
    x.fill()
    x.font = `700 ${15 * u}px ${FONT}`
    const tag = c.trade.live ? 'Now' : 'Sold'
    const tw = x.measureText(tag).width
    const ph = 26 * u
    const pw = tw + 22 * u
    const bx = sx * u - pw / 2
    const by = sy * u - ph - 14 * u - (1 - ps) * 8 * u
    x.beginPath()
    x.roundRect(bx, by, pw, ph, ph / 2)
    x.fillStyle = '#fff'
    x.fill()
    x.fillStyle = '#0b0912'
    x.textAlign = 'center'
    x.textBaseline = 'middle'
    x.fillText(tag, sx * u, by + ph / 2 + 1)
    x.globalAlpha = 1
  }
}
