export function seeded(seed: number) {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function hash(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
export function fakeAddress(seed: string, suffix = 'pump'): string {
  const r = seeded(hash(seed))
  let s = ''
  for (let i = 0; i < 40; i++) s += B58[Math.floor(r() * B58.length)]
  return s + suffix
}

export function walk(seed: number, n: number, start: number, end: number, vol = 0.06): number[] {
  const r = seeded(seed)
  const out: number[] = []
  let v = Math.log(Math.max(1, start))
  const target = Math.log(Math.max(1, end))
  for (let i = 0; i < n; i++) {
    const remaining = n - i
    const drift = (target - v) / remaining
    const shockRoll = r()
    const shockMul = shockRoll > 0.88 ? 2.4 + r() * 1.4 : shockRoll < 0.08 ? 1.8 + r() * 1.1 : 1
    const step = (r() - 0.485) * vol * 2 * shockMul
    v += drift + step
    out.push(Math.max(100, Math.exp(v)))
  }
  out[n - 1] = end
  return out
}

export type Candle = { o: number; h: number; l: number; c: number; v: number }

export function candles(seed: number, n: number, start: number, end: number, vol = 0.08): Candle[] {
  const closes = walk(seed, n, start, end, vol)
  const r = seeded(seed + 7)
  return closes.map((c, i) => {
    const o = i === 0 ? start : closes[i - 1]
    const body = Math.abs(c - o)
    const topWickBurst = r() > 0.78 ? 1.8 + r() * 1.6 : 0.4 + r() * 0.9
    const botWickBurst = r() > 0.78 ? 1.8 + r() * 1.6 : 0.4 + r() * 0.9
    const hi = Math.max(o, c) * (1 + r() * vol * 0.75 * topWickBurst) + body * r() * 0.35
    const lo = Math.max(100, Math.min(o, c) * (1 - r() * vol * 0.65 * botWickBurst) - body * r() * 0.25)
    const v = (0.4 + r() * 1.4) * (hi - lo) * 48 + r() * c * 0.45
    return { o, h: hi, l: lo, c, v }
  })
}

export function growth(seed: number, n: number, end: number, steep = 6): number[] {
  const r = seeded(seed)
  const out: number[] = []
  for (let i = 0; i < n; i++) {
    const x = i / (n - 1)
    const s = 1 / (1 + Math.exp(-steep * (x - 0.55)))
    const s0 = 1 / (1 + Math.exp(steep * 0.55))
    const s1 = 1 / (1 + Math.exp(-steep * 0.45))
    const norm = (s - s0) / (s1 - s0)
    out.push(Math.max(0, norm * end * (1 + (r() - 0.5) * 0.03)))
  }
  for (let i = 1; i < n; i++) out[i] = Math.max(out[i], out[i - 1])
  out[n - 1] = end
  return out
}
