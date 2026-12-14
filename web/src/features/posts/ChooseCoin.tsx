import { useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { useStore } from '@/app/providers/StoreProvider'
import { useNav } from '@/app/router'
import { Change, CoinImage } from '@/components/shared/Avatar'
import { CoinStatus } from '@/components/shared/CoinBadges'
import { Button } from '@/components/ui/Button'
import { SmoothCollapse } from '@/components/ui/Primitives'
import { Squircle } from '@/components/ui/Squircle'
import { cap, age, usd } from '@/lib/format'
import { coinService } from '@/services/coinService'
import type { Post } from '@/types/domain'

export function ChooseCoin({ post, onDone }: { post: Post; onDone: () => void }) {
  const nav = useNav()
  const { ensureWallet } = useStore()
  const matched = post.tokenId ? coinService.getById(post.tokenId) : undefined
  const others = post.similar.map((id) => coinService.getById(id)!).sort((a, b) => (b.mcap ?? -1) - (a.mcap ?? -1))
  const all = [...(matched ? [matched] : []), ...others]
  const [sel, setSel] = useState(all[0]?.id)
  const chosen = all.find((t) => t.id === sel)
  const verified = chosen?.id === matched?.id && !!matched

  return (
    <div className="flex flex-col">
      <p className="px-6 pb-5 text-12 leading-[1.45] text-fg-3">
        {matched
          ? 'One coin is verified for this post. The others only use a similar name.'
          : 'No coin is verified for this post yet. These coins only use a similar name.'}
      </p>

      <ul role="radiogroup" className="flex flex-col gap-2 px-4">
        {all.map((t) => {
          const isMatch = t.id === matched?.id
          const active = t.id === sel
          return (
            <li key={t.id}>
              <button
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setSel(t.id)}
                className={`flex w-full items-center gap-3 rounded-full px-3.5 py-2.5 text-left transition-colors duration-150 ${
                  active ? 'bg-raised' : 'hover:bg-raised/60'
                }`}
              >
                <span
                  className={`flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors ${
                    active ? 'border-accent' : 'border-fg-5'
                  }`}
                >
                  {active && <span className="size-2 rounded-full bg-accent" />}
                </span>
                <CoinImage token={t} size={32} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-14 leading-4 font-normal text-fg lg:font-medium">${t.ticker}</span>
                    <CoinStatus kind={isMatch ? 'matched' : 'unverified'} />
                  </div>
                  <div className="mt-1 flex items-center gap-1.5 text-12 leading-4 text-fg-3">
                    <span className="truncate">{t.name}</span>
                    <span className="text-fg-5" aria-hidden>
                      ·
                    </span>
                    <span className="shrink-0">{age(t.ageMin)}</span>
                  </div>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1 whitespace-nowrap">
                  <span className="text-12 leading-4 font-normal text-fg lg:font-medium">
                    {cap(t.mcap)} <span className="font-normal text-fg-3">MC</span>
                  </span>
                  <Change value={t.change24h} />
                </div>
              </button>
            </li>
          )
        })}
      </ul>

      <div className="flex flex-col px-6 pt-5 pb-[max(28px,env(safe-area-inset-bottom))] lg:pb-6">
        <SmoothCollapse open={!!chosen && !verified}>
          <div className="pb-3.5">
            <Squircle
              cornerRadius={24}
              desktopCornerRadius={12}
              cornerSmoothing={0.6}
              className="flex items-start gap-2.5 bg-warn-soft px-4 py-3 text-12 leading-[1.4] text-warn"
            >
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} />
              <span>${chosen?.ticker} is not verified for this post. Open it to review before trading.</span>
            </Squircle>
          </div>
        </SmoothCollapse>
        {chosen &&
          (verified ? (
            <Button variant="primary" size="lg" full onClick={() => (onDone(), ensureWallet() && nav.openTrade(chosen.id))}>
              Buy ${chosen.ticker}
            </Button>
          ) : (
            <Button variant="secondary" size="lg" full onClick={() => (onDone(), nav.openToken(chosen.id))}>
              Open ${chosen.ticker}
            </Button>
          ))}
      </div>
    </div>
  )
}
