import { useState } from 'react'
import { getSvgPath } from 'figma-squircle'
import { Check, Copy, Download } from 'lucide-react'
import { toast } from 'sonner'
import { useStore } from '@/app/providers/StoreProvider'
import { Button } from '@/components/ui/Button'
import { assetIcons, Logo } from '@/components/ui/Icon'
import { Dialog } from '@/components/ui/Overlay'
import { Squircle } from '@/components/ui/Squircle'
import { inUsd } from '@/data/live'
import { multiple, pct, sol, usd } from '@/lib/format'
import { canvasFile, saveFile } from '@/lib/saveFile'

export type FlexCardData = {
  title: string
  subtitle: string
  pnlSol: number
  pnlPct: number
  gainMultiple?: number
  entryLabel: string
  entryValue: string
  currentLabel: string
  currentValue: string
  badge?: string
  thumbSrc?: string
  hideSol?: boolean
}

export function PnlFlexDialog({ data, onClose }: { data: FlexCardData | null; onClose: () => void }) {
  const { profile } = useStore()
  const [copied, setCopied] = useState(false)

  if (!data) return null

  const positive = data.pnlSol >= 0
  const headline = data.gainMultiple && data.gainMultiple >= 2 ? multiple(data.gainMultiple) : pct(data.pnlPct, 1)

  const copyText = () => {
    const solSegment = data.hideSol ? '' : ` (${positive ? '+' : '-'}${sol(Math.abs(data.pnlSol), 2)} SOL)`
    const line = `${data.title} ${headline}${solSegment}, ${data.entryValue} → ${data.currentValue} on Insidor (@${profile.handle})`
    navigator.clipboard?.writeText(line).catch(() => {})
    setCopied(true)
    toast.success('PnL summary copied', { id: 'flex-copy', duration: 2200 })
    window.setTimeout(() => setCopied(false), 1600)
  }

  const downloadPng = async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 1200
    canvas.height = 675
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    ctx.fillStyle = '#050507'
    ctx.fillRect(0, 0, 1200, 675)

    const g1 = ctx.createRadialGradient(1020, 90, 20, 1020, 90, 520)
    g1.addColorStop(0, 'rgba(153, 69, 255, 0.24)')
    g1.addColorStop(1, 'rgba(153, 69, 255, 0)')
    ctx.fillStyle = g1
    ctx.fillRect(0, 0, 1200, 675)

    const g2 = ctx.createRadialGradient(180, 620, 20, 180, 620, 480)
    g2.addColorStop(0, positive ? 'rgba(45, 255, 84, 0.16)' : 'rgba(255, 45, 65, 0.16)')
    g2.addColorStop(1, 'rgba(0, 0, 0, 0)')
    ctx.fillStyle = g2
    ctx.fillRect(0, 0, 1200, 675)

    const framePath = new Path2D(
      getSvgPath({
        width: 1152,
        height: 627,
        cornerRadius: 32,
        cornerSmoothing: 0.6,
      }),
    )
    ctx.save()
    ctx.translate(24, 24)
    ctx.strokeStyle = '#1B1B1B'
    ctx.lineWidth = 2
    ctx.stroke(framePath)
    ctx.restore()

    try {
      const logoImg = await new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image()
        img.onload = () => resolve(img)
        img.onerror = reject
        img.src = assetIcons.logo
      })
      ctx.drawImage(logoImg, 76, 70, 150, 36)
    } catch {
      ctx.fillStyle = '#9945FF'
      ctx.font = '600 28px "Suisse Intl", sans-serif'
      ctx.fillText('Insidor', 76, 98)
    }

    if (data.badge) {
      ctx.fillStyle = '#b98aff'
      ctx.font = '500 22px "Suisse Intl", sans-serif'
      ctx.textAlign = 'right'
      ctx.fillText(data.badge, 1124, 96)
      ctx.textAlign = 'left'
    }

    ctx.fillStyle = '#F1F1F1'
    ctx.font = '600 54px "Suisse Intl", sans-serif'
    ctx.fillText(data.title, 76, 210)

    ctx.fillStyle = '#777777'
    ctx.font = '400 26px "Suisse Intl", sans-serif'
    ctx.fillText(data.subtitle, 76, 252)

    ctx.fillStyle = positive ? '#2DFF54' : '#FF2D41'
    ctx.font = '600 116px "Suisse Intl", sans-serif'
    ctx.fillText(headline, 76, 398)

    if (!data.hideSol) {
      ctx.fillStyle = '#F1F1F1'
      ctx.font = '500 32px "Suisse Intl", sans-serif'
      const solLine = `${positive ? '+' : '-'}${sol(Math.abs(data.pnlSol), 2)} SOL  (≈ ${usd(inUsd(Math.abs(data.pnlSol)), 0)})`
      ctx.fillText(solLine, 76, 452)
    }

    ctx.strokeStyle = '#1b1b1b'
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.moveTo(76, 515)
    ctx.lineTo(1124, 515)
    ctx.stroke()

    ctx.fillStyle = '#777777'
    ctx.font = '400 20px "Suisse Intl", sans-serif'
    ctx.fillText(data.entryLabel, 76, 558)
    ctx.fillText(data.currentLabel, 370, 558)

    ctx.fillStyle = '#F1F1F1'
    ctx.font = '500 28px "Suisse Intl", sans-serif'
    ctx.fillText(data.entryValue, 76, 598)
    ctx.fillText(data.currentValue, 370, 598)

    ctx.textAlign = 'right'
    ctx.fillStyle = '#F1F1F1'
    ctx.font = '500 26px "Suisse Intl", sans-serif'
    ctx.fillText(profile.name, 1124, 566)
    ctx.fillStyle = '#777777'
    ctx.font = '400 22px "Suisse Intl", sans-serif'
    ctx.fillText(`@${profile.handle}  insidor.app`, 1124, 600)

    /* an iPhone gets the share sheet's "Save Image" instead of Safari's file preview (lib/saveFile) */
    void saveFile(canvasFile(canvas, `insidor-pnl-${data.title.replace(/[^a-zA-Z0-9]/g, '').toLowerCase()}.png`)).then((r) => {
      if (r === 'downloaded') toast.success('PnL card saved as PNG', { id: 'flex-png', duration: 2400 })
      else if (r === 'again') toast.info('Tap Save again to put it in Photos', { id: 'flex-png', duration: 4000 })
    })
  }

  return (
    <Dialog open={!!data} onClose={onClose} width={520} title="Share PnL" hideClose>
      <div className="px-6 pt-1 pb-6">
        <Squircle
          cornerRadius={16}
          cornerSmoothing={0.6}
          stroke="#1B1B1B"
          strokeWidth={1}
          strokeOpacity={1}
          strokePosition="center"
          className="relative overflow-hidden bg-[#050507] p-6"
          style={{
            backgroundImage: positive
              ? 'radial-gradient(circle at 92% 8%, rgba(153,69,255,0.22), transparent 52%), radial-gradient(circle at 12% 96%, rgba(45,255,84,0.14), transparent 52%)'
              : 'radial-gradient(circle at 92% 8%, rgba(153,69,255,0.22), transparent 52%), radial-gradient(circle at 12% 96%, rgba(255,45,65,0.14), transparent 52%)',
          }}
        >
          <div className="flex items-center justify-between gap-3">
            <Logo height={18} />
            {data.badge && (
              <span className="rounded-pill bg-accent/15 px-2.5 py-1 text-10 font-normal text-accent-text lg:font-medium">{data.badge}</span>
            )}
          </div>

          <div className="mt-6 flex items-center gap-3">
            {data.thumbSrc && (
              <img
                src={data.thumbSrc}
                alt=""
                className="size-11 shrink-0 rounded-full bg-surface object-cover ring-1 ring-inset ring-white/10"
              />
            )}
            <div className="min-w-0">
              <div className="truncate text-24 font-normal leading-none text-fg lg:font-medium">{data.title}</div>
              <div className="mt-1.5 truncate text-12 leading-4 text-fg-3">{data.subtitle}</div>
            </div>
          </div>

          <div className="mt-6">
            <div className={`text-[44px] font-normal leading-none tracking-[-0.02em] lg:font-medium ${positive ? 'text-up' : 'text-down'}`}>
              {headline}
            </div>
            {!data.hideSol && (
              <div className="mt-2.5 flex items-baseline gap-2 text-14 leading-4">
                <span className="font-normal text-fg lg:font-medium">
                  {positive ? '+' : '-'}
                  {sol(Math.abs(data.pnlSol), 2)} SOL
                </span>
                <span className="text-fg-3">≈ {usd(inUsd(Math.abs(data.pnlSol)), 0)}</span>
              </div>
            )}
          </div>

          <div className="mt-6 flex items-end justify-between gap-4 border-t border-line pt-4">
            <div className="flex items-center gap-6">
              <div>
                <div className="text-10 leading-3 text-fg-3">{data.entryLabel}</div>
                <div className="mt-1 text-14 font-normal leading-4 text-fg lg:font-medium">{data.entryValue}</div>
              </div>
              <div>
                <div className="text-10 leading-3 text-fg-3">{data.currentLabel}</div>
                <div className="mt-1 text-14 font-normal leading-4 text-fg lg:font-medium">{data.currentValue}</div>
              </div>
            </div>

            <div className="flex items-center gap-2 text-right">
              <div className="min-w-0">
                <div className="truncate text-12 font-normal leading-4 text-fg lg:font-medium">{profile.name}</div>
                <div className="truncate text-10 leading-3 text-fg-3">@{profile.handle}</div>
              </div>
              <img
                src={profile.avatar}
                alt=""
                className="size-7 shrink-0 rounded-full object-cover ring-1 ring-inset ring-white/15"
              />
            </div>
          </div>
        </Squircle>

        <div className="mt-5 grid grid-cols-2 gap-3">
          <Button
            variant="secondary"
            size="md"
            icon={copied ? <Check className="size-4 text-up" strokeWidth={1.8} /> : <Copy className="size-4" strokeWidth={1.6} />}
            onClick={copyText}
          >
            {copied ? 'Copied' : 'Copy text'}
          </Button>
          <Button
            variant="inverse"
            size="md"
            className="font-normal"
            icon={<Download className="size-4" strokeWidth={1.7} />}
            onClick={downloadPng}
          >
            Save PNG
          </Button>
        </div>
      </div>
    </Dialog>
  )
}
