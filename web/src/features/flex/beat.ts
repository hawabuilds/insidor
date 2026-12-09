/*
 * WHERE THE CARD LANDS IN SOMEONE'S EDIT: the beat drop, and the kicks after it. Read from the
 * edit's own sound, in the browser, before anything is made.
 *
 * Apart from the video maker so the listening is pure functions over numbers (a test can hand it
 * a made-up envelope), and so the sheet can show the marker before the video exists.
 *
 * ★ THE DROP IS WHERE THE LONGEST NEAR-SILENCE ENDS IN A STRONG HIT. Hype edits cut the sound for a
 *   moment before the drop; that gap is the most reliable mark there is (the owner's edit: 5.55 s).
 *   An edit with no such gap falls back to the biggest rise in loudness, and the trader can drag it.
 * ★ ONLY THREE MOMENTS FOLLOW THE MUSIC. The owner's first video pulsed on every detected hit and
 *   felt off beat; the card now moves on the drop, lands on the next hard kick and finishes the
 *   chart two kicks later, then holds still.
 *
 * What breaks if changed carelessly: WINDOW_S is 10 ms. The silence and tempo bounds below are in
 * those windows; change it and every bound moves with it.
 */

const WINDOW_S = 0.01

export type Beat = { drop: number; kicks: number[]; envelope: number[] }

/** Loudness every 10 ms (RMS), and the same for the bass only (a one-pole low-pass). */
export function envelopes(samples: Float32Array, rate: number): { all: number[]; low: number[] } {
  const win = Math.max(1, Math.round(rate * WINDOW_S))
  const all: number[] = []
  const low: number[] = []
  let lp = 0
  let a = 0
  let l = 0
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i]
    lp += 0.02 * (v - lp)
    a += v * v
    l += lp * lp
    if ((i + 1) % win === 0) {
      all.push(Math.sqrt(a / win))
      low.push(Math.sqrt(l / win))
      a = 0
      l = 0
    }
  }
  return { all, low }
}

/** The drop, in seconds. */
export function findDrop(all: number[]): number {
  const peak = Math.max(...all, 1e-9)
  const quiet = peak * 0.06
  let best: { at: number; run: number } | null = null
  let run = 0
  for (let i = 0; i < all.length; i++) {
    if (all[i] < quiet) run++
    else {
      /* the gap ends on the drop's first rise; the hit itself may peak a few windows later */
      const hit = Math.max(...all.slice(i, i + 15))
      if (run >= 15 && hit > peak * 0.25 && (!best || run > best.run)) best = { at: i, run }
      run = 0
    }
  }
  if (best) return best.at * WINDOW_S
  /* No gap: the sharpest rise over the 200 ms before it, past the first second. */
  let at = 0
  let rise = -1
  for (let i = 100; i < all.length; i++) {
    const before = Math.min(...all.slice(Math.max(0, i - 20), i))
    if (all[i] - before > rise) {
      rise = all[i] - before
      at = i
    }
  }
  return at * WINDOW_S
}

/**
 * The kicks after the drop: the hardest bass hit in each stretch, chained. The first is looked for
 * 0.3–1.2 s after the drop, each next one 0.35–1.0 s after the last. Only the first and third are
 * used (the lines land on the first, the chart reaches the sell on the third), so a strong hit is
 * what matters, not a perfect tempo; a tempo grid read from these dense edits drifted off the beat.
 */
export function findKicks(low: number[], drop: number, until: number): number[] {
  const rise = low.map((v, i) => v - Math.min(...low.slice(Math.max(0, i - 6), i + 1)))
  const kicks: number[] = []
  let lo = drop + 0.3
  let hi = drop + 1.2
  for (let k = 0; k < 4 && lo < until; k++) {
    const a = Math.round(lo / WINDOW_S)
    const b = Math.min(rise.length, Math.round(hi / WINDOW_S))
    if (b <= a) break
    let at = a
    for (let i = a; i < b; i++) if (rise[i] > rise[at]) at = i
    const t = at * WINDOW_S
    kicks.push(+t.toFixed(3))
    lo = t + 0.35
    hi = t + 1.0
  }
  return kicks
}

/** The edit's sound as one channel. */
export function mono(buf: AudioBuffer): Float32Array {
  if (buf.numberOfChannels === 1) return buf.getChannelData(0)
  const a = buf.getChannelData(0)
  const b = buf.getChannelData(1)
  const out = new Float32Array(a.length)
  for (let i = 0; i < a.length; i++) out[i] = (a[i] + b[i]) / 2
  return out
}

export function listen(buf: AudioBuffer): Beat {
  const { all, low } = envelopes(mono(buf), buf.sampleRate)
  const drop = findDrop(all)
  const peak = Math.max(...all, 1e-9)
  /* a short waveform for the sheet's marker strip: 120 bars */
  const step = Math.max(1, Math.floor(all.length / 120))
  const envelope: number[] = []
  for (let i = 0; i + step <= all.length; i += step) envelope.push(Math.max(...all.slice(i, i + step)) / peak)
  return { drop, kicks: findKicks(low, drop, buf.duration), envelope }
}

/** Kicks again for a drop the trader moved by hand. */
export function kicksFrom(buf: AudioBuffer, drop: number): number[] {
  const { low } = envelopes(mono(buf), buf.sampleRate)
  return findKicks(low, drop, buf.duration)
}
