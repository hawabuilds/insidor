const SUB = ['₀', '₁', '₂', '₃', '₄', '₅', '₆', '₇', '₈', '₉']

let cachedTz: string | null = null
export function localTz(): string {
  if (cachedTz !== null) return cachedTz
  try {
    const parts = new Intl.DateTimeFormat(undefined, { timeZoneName: 'short' }).formatToParts(new Date())
    cachedTz = parts.find((p) => p.type === 'timeZoneName')?.value ?? 'UTC'
  } catch {
    cachedTz = 'UTC'
  }
  return cachedTz
}

/** What a number we do not have is shown as. Never a zero: a zero is a claim. */
export const DASH = '—'

export function compact(n: number | null | undefined, digits = 1): string {
  if (n == null || !Number.isFinite(n)) return DASH
  const abs = Math.abs(n)
  const sign = n < 0 ? '-' : ''
  const fmt = (v: number, s: string) => {
    const d = v >= 99.95 ? 0 : digits
    return sign + v.toFixed(d) + s
  }
  if (abs >= 1e9) return fmt(abs / 1e9, 'B')
  if (abs >= 1e6) return fmt(abs / 1e6, 'M')
  if (abs >= 1e3) return fmt(abs / 1e3, 'K')
  return sign + Math.round(abs).toString()
}

export function usd(n: number | null | undefined, digits = 1): string {
  if (n == null || !Number.isFinite(n)) return DASH
  return '$' + compact(n, digits)
}

/**
 * A coin's market cap. Only a positive amount is a cap: no value, an aged one (data/live/store.ts
 * `expireCaps` sets null) or a zero all show the dash. A traded coin cannot be worth $0, so a 0 here
 * is a reading that failed, and "$0" would state it as a fact (the product rule: an absence is a
 * dash, never 0). Money that really can be zero (a balance, a fee) keeps `usd`.
 */
export function cap(n: number | null | undefined, digits = 1): string {
  if (n == null || !Number.isFinite(n) || n <= 0) return DASH
  return usd(n, digits)
}

export function price(p: number | null | undefined): string {
  if (p == null || !Number.isFinite(p)) return DASH
  if (p >= 1) return '$' + p.toFixed(2)
  if (p >= 0.001) return '$' + p.toFixed(5)
  const str = p.toFixed(14).split('.')[1]
  const zeros = str.match(/^0*/)?.[0].length ?? 0
  const sig = str.slice(zeros, zeros + 4)
  const subs = String(zeros).split('').map((d) => SUB[Number(d)]).join('')
  return '$0.0' + subs + sig
}

export function pct(n: number | null | undefined, digits = 1): string {
  if (n == null || !Number.isFinite(n)) return DASH
  const sign = n > 0 ? '+' : n < 0 ? '-' : ''
  const abs = Math.abs(n)
  if (abs >= 10_000) return sign + compact(abs, 1) + '%'
  if (abs >= 1000) return sign + Math.round(abs).toLocaleString('en-US') + '%'
  return sign + abs.toFixed(digits) + '%'
}

export function sol(n: number | null | undefined, digits = 2): string {
  if (n == null || !Number.isFinite(n)) return DASH
  return n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
}

export function ago(minutes: number | null | undefined): string {
  if (minutes == null) return DASH
  if (minutes < 1) return 'now'
  if (minutes < 60) return Math.floor(minutes) + 'm'
  if (minutes < 60 * 24) return Math.floor(minutes / 60) + 'h'
  return Math.floor(minutes / 1440) + 'd'
}

export function formatTime(dateOrMinAgo: Date | number, withTz = true): string {
  const d = typeof dateOrMinAgo === 'number' ? new Date(Date.now() - dateOrMinAgo * 60_000) : dateOrMinAgo
  const hm = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  return withTz ? `${hm} ${localTz()}` : hm
}

/** 45m, 3h 20m, and from a day on days and hours (2d 4h): minutes stop meaning anything past a day (the owner, 2026-12-10). */
export function duration(minutes: number): string {
  if (minutes >= 1440) {
    const d = Math.floor(minutes / 1440)
    const dh = Math.floor((minutes % 1440) / 60)
    return dh === 0 ? `${d}d` : `${d}d ${dh}h`
  }
  const h = Math.floor(minutes / 60)
  const m = Math.round(minutes % 60)
  if (h === 0) return m + 'm'
  if (m === 0) return h + 'h'
  return `${h}h ${m}m`
}

export function shortAddress(a: string): string {
  return a.slice(0, 4) + '…' + a.slice(-4)
}

export function multiple(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return DASH
  if (n >= 1000) return Math.round(n).toLocaleString('en-US') + '×'
  return (n >= 10 ? n.toFixed(0) : n.toFixed(1)) + '×'
}

/**
 * A result's multiple, cut down and never rounded up (the owner, 2026-12-10): 37.59× is "37.5×",
 * not "38×". One decimal below 100, as the share card writes it, so a catch and its card agree.
 */
export function multipleDown(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return DASH
  if (n >= 100) return Math.floor(n).toLocaleString('en-US') + '×'
  return (Math.floor(n * 10 + 1e-9) / 10).toFixed(1) + '×'
}

/** A SOL result to two decimals: a gain cut down (10.0649 is "10.06"), a loss to the nearest, so neither looks better than it was. */
export function solResult(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return DASH
  const a = Math.abs(n)
  return sol(n >= 0 ? Math.floor(a * 100 + 1e-9) / 100 : a, 2)
}

export function age(minutes: number | null | undefined): string {
  if (minutes == null) return 'Age not known'
  const d = Math.floor(minutes / 1440)
  const h = Math.floor((minutes % 1440) / 60)
  const m = Math.floor(minutes % 60)
  if (d > 0) return `${d}d ${h}hr old`
  if (h > 0) return `${h}hr ${m}m old`
  return `${Math.max(1, m)}m old`
}
