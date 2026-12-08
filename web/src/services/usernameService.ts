export const USERNAME_COOLDOWN_DAYS = 14
export const USERNAME_COOLDOWN_MS = USERNAME_COOLDOWN_DAYS * 24 * 60 * 60 * 1000
export const USERNAME_MIN_LENGTH = 3
export const USERNAME_MAX_LENGTH = 24

const RESERVED_HANDLES = new Set([
  'insidor',
  'admin',
  'support',
  'help',
  'official',
  'solana',
  'wallet',
  'settings',
  'profile',
  'posts',
  'board',
  'narratives',
  'watchlist',
  'activity',
  'system',
  'mod',
  'moderator',
  'root',
  'api',
])

const TAKEN_HANDLES = new Set<string>([
  ...RESERVED_HANDLES,
])

export type UsernameValidation =
  | { status: 'unchanged'; normalized: string }
  | { status: 'available'; normalized: string }
  | { status: 'invalid'; normalized: string; message: string }
  | { status: 'reserved'; normalized: string; message: string; suggestions: string[] }
  | { status: 'taken'; normalized: string; message: string; suggestions: string[] }

export type UsernameCooldown = {
  locked: boolean
  remainingMs: number
  unlocksAt: number | null
  remainingLabel: string
  unlocksLabel: string
  unlocksDateLabel: string
  progressPct: number
}

export function sanitizeHandleInput(raw: string): string {
  return raw.replace(/^@+/, '').replace(/[^a-zA-Z0-9._]/g, '').slice(0, USERNAME_MAX_LENGTH)
}

export function isHandleTaken(handle: string, currentHandle?: string): boolean {
  const lower = handle.toLowerCase()
  if (currentHandle && lower === currentHandle.toLowerCase()) return false
  return TAKEN_HANDLES.has(lower)
}

export function suggestAvailableHandles(base: string, currentHandle?: string, count = 3): string[] {
  const cleaned = base
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '')
    .replace(/^_+|_+$/g, '')
  const root = (cleaned || 'trader').slice(0, USERNAME_MAX_LENGTH - 5)

  const candidates = [
    `${root}_sol`,
    `${root}1`,
    `${root}_`,
    `${root}.sol`,
    `${root}x`,
    `${root}99`,
    `${root}_hq`,
    `real_${root}`,
  ]

  const out: string[] = []
  for (const c of candidates) {
    if (out.length >= count) break
    if (c.length < USERNAME_MIN_LENGTH || c.length > USERNAME_MAX_LENGTH) continue
    if (/^\.|\.$|\.\./.test(c)) continue
    if (isHandleTaken(c, currentHandle)) continue
    if (out.includes(c)) continue
    out.push(c)
  }
  return out
}

export function validateUsername(raw: string, currentHandle: string): UsernameValidation {
  const clean = sanitizeHandleInput(raw.trim())
  const lower = clean.toLowerCase()
  const currentLower = currentHandle.toLowerCase()

  if (!clean) {
    return { status: 'invalid', normalized: clean, message: 'Username cannot be empty' }
  }
  if (clean === currentHandle) {
    return { status: 'unchanged', normalized: clean }
  }
  if (clean.length < USERNAME_MIN_LENGTH) {
    return {
      status: 'invalid',
      normalized: clean,
      message: `Must be at least ${USERNAME_MIN_LENGTH} characters`,
    }
  }
  if (/^\.|\.$/.test(clean)) {
    return {
      status: 'invalid',
      normalized: clean,
      message: "Can't start or end with a period",
    }
  }
  if (/\.\./.test(clean)) {
    return {
      status: 'invalid',
      normalized: clean,
      message: "Can't contain consecutive periods",
    }
  }
  if (!/[a-zA-Z0-9]/.test(clean)) {
    return {
      status: 'invalid',
      normalized: clean,
      message: 'Must include at least one letter or number',
    }
  }
  if (lower === currentLower) {
    return { status: 'available', normalized: clean }
  }
  if (RESERVED_HANDLES.has(lower)) {
    return {
      status: 'reserved',
      normalized: clean,
      message: `@${clean} is reserved`,
      suggestions: suggestAvailableHandles(clean, currentHandle),
    }
  }
  if (TAKEN_HANDLES.has(lower)) {
    return {
      status: 'taken',
      normalized: clean,
      message: `@${clean} is already taken`,
      suggestions: suggestAvailableHandles(clean, currentHandle),
    }
  }
  return { status: 'available', normalized: clean }
}

export function formatRemainingCooldown(ms: number): string {
  if (ms <= 0) return 'now'
  const totalMin = Math.ceil(ms / 60_000)
  const days = Math.floor(totalMin / (60 * 24))
  const hours = Math.floor((totalMin % (60 * 24)) / 60)
  const mins = totalMin % 60
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`
  if (hours > 0) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`
  return `${Math.max(1, mins)}m`
}

export function getUsernameCooldown(handleChangedAt?: number, now = Date.now()): UsernameCooldown {
  if (!handleChangedAt) {
    return {
      locked: false,
      remainingMs: 0,
      unlocksAt: null,
      remainingLabel: '',
      unlocksLabel: '',
      unlocksDateLabel: '',
      progressPct: 100,
    }
  }
  const unlocksAt = handleChangedAt + USERNAME_COOLDOWN_MS
  const remainingMs = Math.max(0, unlocksAt - now)
  const locked = remainingMs > 0
  const elapsed = Math.min(USERNAME_COOLDOWN_MS, Math.max(0, now - handleChangedAt))
  const progressPct = Math.round((elapsed / USERNAME_COOLDOWN_MS) * 100)
  const unlocksDate = new Date(unlocksAt)
  const unlocksLabel = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(unlocksDate)
  const unlocksDateLabel = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
  }).format(unlocksDate)

  return {
    locked,
    remainingMs,
    unlocksAt,
    remainingLabel: formatRemainingCooldown(remainingMs),
    unlocksLabel,
    unlocksDateLabel,
    progressPct,
  }
}
