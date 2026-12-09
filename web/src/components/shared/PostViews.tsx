/*
 * A POST'S VIEWS, WRITTEN ONE WAY ON EVERY KIND OF POST (the owner, 2026-12-09).
 *
 * Until then a video or picture carried "9.2M views" in a dark pill on the picture, and a text
 * post an icon and "5.4M Views" under it: two weights, two capitals, two places for one fact, in
 * the same column. Now every post says it the way the picture's pill did (the number, then a
 * softer lower-case "views"), under the post at the bottom left, and nothing is drawn on the
 * picture. Its own file because the feed card, the post's page and a coin's posts all draw it, and
 * three copies drift.
 *
 * What breaks if changed carelessly: the gap. The number is plain text on purpose. LiveNum holds
 * a number's width with a mask of zeros so a ticking number does not shake what follows it, but
 * this typeface has no equal-width figures: a "1" is narrower than the "0" standing in for it, so
 * "71.6K" sat further from its word than "82.0K" did. Here the word follows the number at one
 * fixed space, whatever the digits.
 *
 * And the size, on the phone only: a step larger than the pill's was (13px, the owner the same
 * day). On the picture the number had the picture to stand on; under the post, beside the star and
 * share marks, the pill's 12px was too quiet for the one number this feed is read by. The desktop
 * columns keep 12px: a post's own words are 12px there, and a label larger than the post it counts
 * reads as a heading.
 */
import { compact } from '@/lib/format'

export function PostViewsBadge({
  views,
  size = 'default',
  label = 'views',
}: {
  views: number
  size?: 'default' | 'md'
  /** The word after the number: "views today" on the desktop's Most viewed, which is ordered by views gained today. */
  label?: string
}) {
  const formatted = compact(views)
  const textCls = size === 'md' ? 'ios-subhead lg:text-14 lg:leading-5 lg:tracking-normal' : 'ios-footnote lg:text-12 lg:leading-4 lg:tracking-normal'

  return (
    <span className={`${textCls} inline-flex items-baseline whitespace-nowrap font-medium text-fg select-none`} aria-label={`${formatted} ${label}`}>
      {formatted}
      <span className="ml-1 font-normal text-fg/80">{label}</span>
    </span>
  )
}
