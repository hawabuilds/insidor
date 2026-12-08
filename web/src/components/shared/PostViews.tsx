import { AssetIcon } from '@/components/ui/Icon'
import { LiveNum } from '@/components/ui/Primitives'
import { compact } from '@/lib/format'

export function PostViewsBadge({
  views,
  size = 'default',
}: {
  views: number
  size?: 'sm' | 'default' | 'md'
  onSurface?: boolean
}) {
  const formatted = compact(views, 1)
  const iconSize = size === 'md' ? 16 : 14
  const textCls =
    size === 'md'
      ? 'ios-subhead lg:text-14 lg:leading-5 lg:tracking-normal'
      : 'ios-footnote lg:text-12 lg:leading-4 lg:tracking-normal'

  return (
    <span
      className="inline-flex items-center gap-1 whitespace-nowrap select-none"
      aria-label={`${formatted} Views`}
    >
      <AssetIcon name="analytics" size={iconSize} className="[&_img]:brightness-0 [&_img]:invert" />
      <span className={`${textCls} font-normal text-fg tabular-nums`}>
        <LiveNum align="left">{formatted}</LiveNum> Views
      </span>
    </span>
  )
}
