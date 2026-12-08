import { BadgeCheck, CircleDashed, Clock3, Layers } from 'lucide-react'
import { duration } from '@/lib/format'
import { Tooltip } from '@/components/ui/Primitives'
import type { CatchType, CoinStatusKind } from '@/types/domain'

export function CoinStatus({ kind, minimal }: { kind: CoinStatusKind; minimal?: boolean }) {
  const map = {
    matched: { icon: <BadgeCheck className="size-3.5 shrink-0" strokeWidth={1.75} />, label: 'Matched', cls: 'text-accent-text', tip: 'Verified as the coin for its post' },
    story: { icon: <Layers className="size-3.5 shrink-0" strokeWidth={1.5} />, label: 'Story coin', cls: 'text-fg-2', tip: 'Verified for a narrative, not a single post' },
    unverified: { icon: <CircleDashed className="size-3.5 shrink-0" strokeWidth={1.5} />, label: 'Unverified', cls: 'text-fg-3', tip: 'Uses a similar name. Not verified for any post' },
    listed: { icon: <Clock3 className="size-3.5 shrink-0" strokeWidth={1.5} />, label: 'Just listed', cls: 'text-fg-3', tip: 'Recently launched. Not verified for any post' },
  }[kind]
  return (
    <Tooltip content={map.tip}>
      <span className={`inline-flex items-center gap-1 text-12 whitespace-nowrap ${map.cls}`}>
        {map.icon}
        {!minimal && map.label}
      </span>
    </Tooltip>
  )
}

export function CatchTag({ type, leadMin, long }: { type: CatchType; leadMin?: number; long?: boolean }) {
  if (type === 'pre')
    return (
      <Tooltip content="Post was discovered before its coin existed">
        <span className="inline-flex items-center gap-1 text-10 whitespace-nowrap text-accent-text">
          <span className="size-1.5 shrink-0 rounded-full bg-accent" />
          <span>{long ? `Caught ${duration(leadMin ?? 0)} before the coin` : `${duration(leadMin ?? 0)} early`}</span>
        </span>
      </Tooltip>
    )
  return (
    <Tooltip content="Post was discovered as its coin launched">
      <span className="inline-flex items-center gap-1 text-10 whitespace-nowrap text-fg-3">
        <span className="box-border size-1.5 shrink-0 rounded-full border border-fg-3" />
        {long ? 'Caught at launch' : 'At launch'}
      </span>
    </Tooltip>
  )
}
