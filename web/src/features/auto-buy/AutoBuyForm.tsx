import { useState } from 'react'
import { useStore } from '@/app/providers/StoreProvider'
import { Avatar } from '@/components/shared/Avatar'
import { Button } from '@/components/ui/Button'
import { AssetIcon } from '@/components/ui/Icon'
import { Pills } from '@/components/ui/Pills'
import { SmoothCollapse } from '@/components/ui/Primitives'
import { Squircle } from '@/components/ui/Squircle'
import { PostHeader } from '@/features/posts/PostCard'
import { SolGlyph } from '@/features/trading/TradePanel'
import { sol, usd } from '@/lib/format'
import { coinService } from '@/services/coinService'
import { narrativeService } from '@/services/narrativeService'
import { postService } from '@/services/postService'
import type { AutoBuyScope } from '@/types/domain'

const AMOUNTS = [0.1, 0.25, 0.5, 1]
const MCAPS = [50_000, 100_000, 250_000, 500_000, 1_000_000]
const TOLERANCE = [
  { value: '0', label: 'None' },
  { value: '3', label: '3' },
  { value: '10', label: '10' },
  { value: '-1', label: 'Any' },
]

export function AutoBuyForm({ scope, targetId, onDone }: { scope: AutoBuyScope; targetId: string; onDone?: () => void }) {
  const { ruleFor, saveAutoBuy, removeAutoBuy, togglePauseAutoBuy, balance, prefs } = useStore()
  const existing = ruleFor(scope, targetId)
  const [amount, setAmount] = useState(existing ? String(existing.amount) : String(prefs.defaultAutoBuyAmount))
  const [maxMcap, setMaxMcap] = useState(existing?.maxMcap ?? prefs.defaultAutoBuyMaxMcap)
  const [tolerance, setTolerance] = useState(existing?.tolerance ?? prefs.defaultAutoBuyTolerance)
  const [confirm, setConfirm] = useState(false)
  const a = parseFloat(amount) || 0
  const valid = a > 0 && a <= balance
  const post = scope === 'post' ? postService.getById(targetId) : undefined
  const narrative = scope === 'narrative' ? narrativeService.getById(targetId) : undefined
  const similarNow = post ? post.similar.map((id) => coinService.getById(id)).length : 0
  const where = post ? 'this post' : `any post in “${narrative?.title}”`
  const tolText = tolerance === 0 ? 'only if no other coins use the name' : tolerance === -1 ? 'regardless of copycats' : `if ${tolerance} or fewer copycats exist`

  return (
    <div className="flex flex-col gap-6">
      {post ? (
        <Squircle cornerRadius={24} desktopCornerRadius={12} cornerSmoothing={0.6} className="flex gap-3 bg-raised p-5">
          <Avatar account={postService.getAccountById(post.accountId)} size={28} />
          <div className="min-w-0 flex-1">
            <PostHeader post={post} />
            <p className="clamp-2 mt-2 text-12 leading-[1.35] text-fg-2">{post.text}</p>
          </div>
        </Squircle>
      ) : (
        <Squircle cornerRadius={24} desktopCornerRadius={12} cornerSmoothing={0.6} className="flex items-center gap-3 bg-raised p-5">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-surface text-fg-2">
            <AssetIcon name="layers" size={16} />
          </span>
          <div className="min-w-0">
            <div className="truncate text-14 leading-4 font-normal text-fg lg:font-medium">{narrative?.title}</div>
            <div className="mt-1 text-12 leading-4 text-fg-3">First verified coin from any new post in this narrative</div>
          </div>
        </Squircle>
      )}

      <Field label="Amount" hint={`${sol(balance)} SOL available`}>
        <Squircle
          cornerRadius={24}
          desktopCornerRadius={12}
          cornerSmoothing={0.6}
          className={`flex items-center gap-3 bg-raised px-5 py-4 ${a > balance ? 'text-down' : 'text-fg'}`}
        >
          <input
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1'))}
            aria-label="Amount in SOL"
            className="min-w-0 flex-1 bg-transparent text-18 leading-5 font-normal outline-none focus:outline-none focus-visible:outline-none lg:font-medium"
          />
          <span className="inline-flex shrink-0 items-center gap-2 rounded-pill bg-raised-hover px-3 py-2 text-12 leading-4 font-normal whitespace-nowrap text-fg lg:font-medium">
            <SolGlyph size={20} />
            <span>SOL</span>
          </span>
        </Squircle>
        <div className="mt-3.5 flex gap-2">
          {AMOUNTS.map((v) => {
            const active = a === v
            return (
              <button
                key={v}
                type="button"
                onClick={() => setAmount(String(v))}
                className={`flex-1 rounded-pill py-2.5 text-12 leading-4 transition-[background-color,color,transform] duration-150 active:scale-[0.97] ${
                  active ? 'bg-line-strong font-normal text-fg lg:font-medium' : 'bg-raised text-fg-2 hover:bg-raised-hover hover:text-fg'
                }`}
              >
                {v}
              </button>
            )
          })}
        </div>
      </Field>

      <Field label="Maximum market cap" hint="Skip if higher when matched">
        <Pills
          contained
          full
          surface="canvas"
          items={MCAPS.map((v) => ({ value: String(v), label: usd(v, 0) }))}
          value={String(maxMcap)}
          onChange={(v) => setMaxMcap(Number(v))}
        />
      </Field>

      <Field label="Copycat tolerance" hint={post ? `${similarNow} similar now` : 'Per post'}>
        <Pills contained full surface="canvas" items={TOLERANCE} value={String(tolerance)} onChange={(v) => setTolerance(Number(v))} />
        <p className="ios-footnote mt-2 text-fg-3 lg:text-12 lg:leading-[1.4] lg:tracking-normal">Maximum other coins using the same name allowed before match.</p>
      </Field>

      <Squircle
        cornerRadius={24}
        desktopCornerRadius={12}
        cornerSmoothing={0.6}
        className="ios-footnote bg-canvas/70 px-5 py-4 text-fg-3 lg:text-12 lg:leading-[1.45] lg:tracking-normal"
      >
        Buy <span className="font-normal text-fg lg:font-medium">{sol(a)} SOL</span> of the first verified coin for {where}, under{' '}
        <span className="font-normal text-fg lg:font-medium">{usd(maxMcap, 0)} MC</span>, {tolText}.
      </Squircle>

      <div className="flex flex-col pt-1">
        <SmoothCollapse open={confirm}>
          <p className="pb-3.5 text-12 leading-[1.45] text-fg-2">
            Confirm: Insidor will spend up to {sol(a)} SOL automatically when matched. You can pause or remove this rule any time.
          </p>
        </SmoothCollapse>
        {confirm ? (
          <div className="flex gap-2">
            <Button size="lg" variant="secondary" className="flex-1" onClick={() => setConfirm(false)}>
              Back
            </Button>
            <Button
              size="lg"
              variant="primary"
              className="flex-1"
              onClick={() => (saveAutoBuy({ scope, targetId, amount: a, maxMcap, tolerance }), onDone?.())}
            >
              Confirm
            </Button>
          </div>
        ) : (
          <div className="flex gap-2">
            {existing && (
              <>
                <Button size="lg" variant="ghost" onClick={() => (removeAutoBuy(scope, targetId), onDone?.())}>
                  Remove
                </Button>
                <Button size="lg" variant="secondary" onClick={() => togglePauseAutoBuy(existing.id)}>
                  {existing.paused ? 'Resume' : 'Pause'}
                </Button>
              </>
            )}
            <Button size="lg" variant="primary" className="flex-1" disabled={!valid} onClick={() => setConfirm(true)}>
              {a > balance ? 'Insufficient SOL' : existing ? 'Update Auto buy' : 'Arm Auto buy'}
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}

function Field({ label, hint, children }: { label: string; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <span className="text-14 leading-4 font-normal text-fg lg:font-medium">{label}</span>
        {hint && <span className="text-12 leading-4 text-fg-3">{hint}</span>}
      </div>
      {children}
    </div>
  )
}
