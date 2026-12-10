/*
 * THE SHARE SHEET AFTER A SELL: the card, a background, three switches, then share. On a phone it
 * is the app's Sheet in two steps (choose, then share); on a desktop one Dialog with the card big on
 * the left. The owner settled the layout on 9 Dec 2026: as few choices as possible — Background
 * (coin picture, purple smoke, your edit) and Show (amounts, market cap, me). An edit adds one more
 * switch, black and white at the drop, on unless turned off (the owner, 10 Dec: not everyone wants it).
 *
 * The drawing is drawCard.ts, the numbers flexTrade.ts, the drop beat.ts and the video makeVideo.ts;
 * this file holds the choices and the buttons.
 *
 * ★ THE COIN PICTURE AND THE SMOKE ARE IMAGES; ONLY AN EDIT MAKES A VIDEO (the owner: "coin image
 *   should be as image not video").
 * ★ THE POST TEXT FOLLOWS THE SWITCHES. Hiding the market cap takes it out of the words too, so the
 *   card and the post never disagree.
 * ★ NOTHING ON THE CARD CAN BE TYPED. Lines can be hidden; a shown number is always the record's.
 * ★ THE CHOICES ARE REMEMBERED in this browser (localStorage), a convenience only.
 *
 * What breaks if changed carelessly: the preview and the saved file are drawn by the same
 * drawCard with the same input. A preview-only tweak here would show one thing and save another.
 */
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { Check, Copy, Film, ImageIcon, Plus, Send } from 'lucide-react'
import { toast } from 'sonner'
import { useStore } from '@/app/providers/StoreProvider'
import { Button } from '@/components/ui/Button'
import { Dialog, Sheet } from '@/components/ui/Overlay'
import { Pills } from '@/components/ui/Pills'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { canvasFile, download, saveFile, type Saved } from '@/lib/saveFile'
import { fetchMyInvites } from '@/session/people'
import { kicksFrom, listen, type Beat } from './beat'
import { drawCard, makeSmoke, type Background, type CardInput, type Hide } from './drawCard'
import { capWords, headline, sideWords, solWords } from './flexTrade'
import { makeVideo, windowOf, type Made } from './makeVideo'
import { closeSellShare, picture, useSellShare, type SellShare as Share } from './sellShare'

const HIDE_KEY = 'insidor:flex-hide'
const GREY_KEY = 'insidor:flex-grey'
const STILL_S = 1e6
const STILL_KICKS = [0.8, 1.6, 2.4]
const PREVIEW_W = 960
const PREVIEW_H = 540

type Edit = { file: File; name: string; buf: AudioBuffer; beat: Beat; drop: number; kicks: number[]; duration: number }

function readHide(): Hide {
  try {
    const o = JSON.parse(localStorage.getItem(HIDE_KEY) ?? '{}')
    return { amounts: o.amounts === true, mc: o.mc === true, me: o.me === true }
  } catch {
    return { amounts: false, mc: false, me: false }
  }
}

function readGrey(): boolean {
  try {
    return localStorage.getItem(GREY_KEY) !== 'off'
  } catch {
    return true
  }
}

export function postWords(s: Share, hide: Hide, code: string | null): string {
  const t = s.trade
  const parts = [`${headline(t)} on $${t.ticker}.`]
  const sold = sideWords(t).toLowerCase()
  if (t.live) {
    /* A bag still held: what it is worth now, never a sale. */
    if (!hide.mc && t.boughtCapUsd !== null && t.soldCapUsd !== null) parts.push(`Bought at ${capWords(t.boughtCapUsd)}, now at ${capWords(t.soldCapUsd)}.`)
    else if (!hide.amounts) parts.push(`Bought with ${solWords(t.boughtSol)} SOL, worth ${solWords(t.soldSol)} SOL now.`)
  } else if (!hide.mc && t.boughtCapUsd !== null && t.soldCapUsd !== null) parts.push(`Bought at ${capWords(t.boughtCapUsd)}, ${sold} at ${capWords(t.soldCapUsd)}.`)
  else if (!hide.amounts) parts.push(`Bought with ${solWords(t.boughtSol)} SOL, ${sold} for ${solWords(t.soldSol)} SOL.`)
  parts.push(!hide.me && code ? `Found it on insidor, join with code ${code}: insidor.app` : 'Found it on insidor: insidor.app')
  return parts.join(' ')
}

export function SellShareHost() {
  const share = useSellShare()
  const isDesktop = useMediaQuery('(min-width: 1024px)')
  if (!share) return null
  return <SellShareView key={share.trade.signature} share={share} desktop={isDesktop} />
}

function SellShareView({ share, desktop }: { share: Share; desktop: boolean }) {
  const { profile } = useStore()
  const t = share.trade
  const up = t.profitSol >= 0
  const [open, setOpen] = useState(true)
  const [step, setStep] = useState<'choose' | 'share'>('choose')
  const [bg, setBg] = useState<Background>(share.pictures.logo ? 'coin' : 'smoke')
  const [hide, setHide] = useState<Hide>(readHide)
  const [grey, setGrey] = useState(readGrey)
  const [edit, setEdit] = useState<Edit | null>(null)
  const [reading, setReading] = useState(false)
  const [made, setMade] = useState<{ key: string; made: Made } | null>(null)
  const [making, setMaking] = useState<number | null>(null)
  const [code, setCode] = useState<string | null>(null)
  const [me, setMe] = useState<HTMLImageElement | null>(null)
  const [copied, setCopied] = useState(false)
  const smoke = useMemo(() => makeSmoke(PREVIEW_W * 2, PREVIEW_H * 2), [])
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const stop = useRef<AbortController | null>(null)

  useEffect(() => {
    fetchMyInvites().then(
      (m) => setCode(m.codes.find((c) => !c.used)?.code ?? null),
      () => setCode(null),
    )
  }, [])
  useEffect(() => {
    let live = true
    void picture([profile.avatar]).then((img) => live && setMe(img))
    return () => void (live = false)
  }, [profile.avatar])
  useEffect(() => {
    try {
      localStorage.setItem(HIDE_KEY, JSON.stringify(hide))
    } catch {
      /* a convenience only */
    }
  }, [hide])
  useEffect(() => {
    try {
      localStorage.setItem(GREY_KEY, grey ? 'on' : 'off')
    } catch {
      /* a convenience only */
    }
  }, [grey])

  const close = () => {
    stop.current?.abort()
    setOpen(false)
    window.setTimeout(closeSellShare, 300)
  }

  const handle = profile.handle && profile.handle !== '' ? profile.handle : null
  const card = (source: CanvasImageSource | null, still: boolean): CardInput => ({
    trade: t,
    chart: share.chart,
    logo: share.pictures.logo,
    me,
    author: share.pictures.author,
    handle,
    code,
    authorHandle: share.authorHandle,
    hide,
    bg,
    source,
    smoke,
    drop: still ? 0 : (edit?.drop ?? 0),
    kicks: still ? STILL_KICKS : (edit?.kicks ?? STILL_KICKS),
    end: null,
    grey: bg === 'edit' ? grey : true,
  })
  const madeKey = edit ? `${edit.name}|${edit.drop}|${JSON.stringify(hide)}|${grey ? 1 : 0}|${code}|${me ? 1 : 0}` : ''
  const video = bg === 'edit' && edit !== null
  const ready = video ? made?.key === madeKey ? made.made : null : null

  /* the preview: a still for the images, the edit playing over its window for a video */
  useEffect(() => {
    const cv = canvasRef.current
    if (!cv) return
    const x = cv.getContext('2d')
    if (!x) return
    if (!video || !edit) {
      drawCard(x, STILL_S, card(bg === 'coin' ? share.pictures.logo : null, true))
      return
    }
    const url = URL.createObjectURL(edit.file)
    const v = document.createElement('video')
    v.muted = true
    v.playsInline = true
    v.src = url
    videoRef.current = v
    const { start, end } = windowOf(edit.drop, edit.duration)
    let raf = 0
    const tick = () => {
      if (v.currentTime >= end || v.ended) v.currentTime = start
      drawCard(x, v.readyState >= 2 ? v.currentTime : start, { ...card(v, false), end })
      raf = requestAnimationFrame(tick)
    }
    v.addEventListener('loadeddata', () => {
      v.currentTime = start
      void v.play().catch(() => {})
      tick()
    }, { once: true })
    return () => {
      cancelAnimationFrame(raf)
      v.pause()
      v.removeAttribute('src')
      v.load()
      URL.revokeObjectURL(url)
      videoRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bg, edit, hide, grey, code, me, step, open])

  const pick = async (file: File) => {
    setReading(true)
    try {
      const ctx = new AudioContext()
      const buf = await ctx.decodeAudioData(await file.arrayBuffer())
      void ctx.close()
      const beat = listen(buf)
      setEdit({ file, name: file.name, buf, beat, drop: beat.drop, kicks: beat.kicks, duration: buf.duration })
      setBg('edit')
    } catch {
      toast.error("That video's sound couldn't be read", { description: 'Try an MP4 or MOV with sound.', duration: 4000 })
    } finally {
      setReading(false)
    }
  }

  const moveDrop = (drop: number) => {
    if (!edit) return
    const d = Math.max(0.2, Math.min(edit.duration - 1, drop))
    setEdit({ ...edit, drop: d, kicks: kicksFrom(edit.buf, d) })
  }

  /* made without waiting, so Save image can open the iPhone's share sheet in the same tap */
  const still = (name: string): File => {
    const cv = document.createElement('canvas')
    cv.width = 1920
    cv.height = 1080
    drawCard(cv.getContext('2d')!, STILL_S, { ...card(bg === 'coin' ? share.pictures.logo : null, true), bg: bg === 'edit' ? 'smoke' : bg, smoke: makeSmoke(1920, 1080) })
    return canvasFile(cv, name)
  }

  const makeIt = async (): Promise<Made | null> => {
    if (!edit) return null
    if (ready) return ready
    const ac = new AbortController()
    stop.current = ac
    /* ★ Made here, inside the tap, before anything waits: an iPhone only lets sound start from a tap,
       and the recorded way in makeVideo needs this to be running long after the tap is over. */
    const audio = new AudioContext()
    void audio.resume()
    setMaking(0)
    try {
      const out = await makeVideo(edit.file, edit.buf, card(null, false), (f) => setMaking(f), ac.signal, audio)
      setMade({ key: madeKey, made: out })
      return out
    } catch (e) {
      if (!ac.signal.aborted) toast.error("The video couldn't be made", { description: e instanceof Error ? e.message : undefined, duration: 5000 })
      return null
    } finally {
      setMaking(null)
      void audio.close()
    }
  }

  const words = postWords(share, hide, code)
  const fileName = `insidor-${t.ticker.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'flex'}`

  const fileToShare = async (): Promise<File | null> => {
    if (video) {
      const m = await makeIt()
      return m ? new File([m.blob], `${fileName}.${m.type.includes('webm') ? 'webm' : 'mp4'}`, { type: m.type }) : null
    }
    return still(`${fileName}.png`)
  }

  const postToX = async () => {
    const f = await fileToShare()
    if (!f) return
    if (navigator.canShare?.({ files: [f] })) {
      await navigator.share({ files: [f], text: words }).catch(() => {})
      return
    }
    download(f, f.name)
    window.open(`https://x.com/intent/post?text=${encodeURIComponent(words)}`, '_blank', 'noopener')
    toast.info('Saved', { description: `Attach ${f.name} to your post on X.`, duration: 5000 })
  }
  /* On an iPhone a save opens the share sheet ("Save Video" / "Save Image"); see lib/saveFile. */
  const madeFile = (m: Made) => new File([m.blob], `${fileName}.${m.type.includes('webm') ? 'webm' : 'mp4'}`, { type: m.type })
  const saved = (r: Saved, what: string) => {
    if (r === 'again') toast.info(`Your ${what} is ready`, { description: `Tap Save ${what} again to put it in Photos.`, duration: 5000 })
  }
  const saveVideo = async () => {
    /* already made (the phone makes it before this step): straight to the sheet, inside the tap */
    if (ready) return saved(await saveFile(madeFile(ready)), 'video')
    const m = await makeIt()
    if (m) saved(await saveFile(madeFile(m)), 'video')
  }
  const saveImage = async () => saved(await saveFile(still(`${fileName}.png`)), 'image')
  const copyText = async () => {
    try {
      await navigator.clipboard.writeText(words)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      toast.info("Couldn't copy", { description: words, duration: 6000 })
    }
  }

  const sw = sideWords(t)
  const title = t.live ? `Your $${t.ticker} bag` : /%$/.test(sw) ? `${sw} of your $${t.ticker}` : `${sw} your $${t.ticker}`
  const sub = (
    <>
      <span className={up ? 'text-up' : 'text-down'}>
        {up ? '+' : '−'}
        {solWords(t.profitSol, up)} SOL
      </span>{' '}
      {up ? 'profit' : 'loss'} · {solWords(t.soldSol)} SOL {t.live ? 'now' : 'received'}
    </>
  )
  const busy = making !== null
  const makingLabel = busy ? `Making your video ${Math.round((making ?? 0) * 100)}%` : null

  const preview = (
    <div className="relative aspect-video w-full overflow-hidden rounded-card bg-black ring-1 ring-inset ring-white/[0.06]">
      <canvas ref={canvasRef} width={PREVIEW_W} height={PREVIEW_H} className="block size-full" aria-label="Your share card" />
      {busy && (
        <div className="absolute inset-0 grid place-items-center bg-black/55 text-center ios-footnote text-fg lg:text-12">
          <div>
            {makingLabel}
            <div className="mx-auto mt-2 h-1 w-32 overflow-hidden rounded-pill bg-white/20">
              <div className="h-full bg-fg" style={{ width: `${Math.round((making ?? 0) * 100)}%` }} />
            </div>
          </div>
        </div>
      )}
    </div>
  )

  const head = (
    <div className="flex items-center gap-3">
      <span className={`grid size-9 shrink-0 place-items-center rounded-full ${up ? 'bg-up-soft text-up' : 'bg-down-soft text-down'}`}>
        <Check className="size-[18px]" strokeWidth={2} />
      </span>
      <div className="min-w-0">
        <div className="ios-title-3 truncate font-semibold text-fg lg:text-18 lg:leading-6 lg:tracking-normal">{title}</div>
        <div className="ios-footnote mt-0.5 truncate text-fg-3 lg:text-12 lg:leading-4">{sub}</div>
      </div>
    </div>
  )

  const choices = (
    <>
      <div className="ios-footnote mt-5 mb-2 text-fg-3 lg:mt-0 lg:text-12 lg:leading-4">Background</div>
      <Pills
        contained
        touch
        full
        value={bg}
        onChange={(v) => {
          if (v === 'edit' && !edit) fileRef.current?.click()
          else setBg(v)
        }}
        items={[
          ...(share.pictures.logo ? [{ value: 'coin' as const, label: 'Coin picture' }] : []),
          { value: 'smoke' as const, label: 'Purple smoke' },
          {
            value: 'edit' as const,
            label: (
              <>
                <Plus className="size-3.5" strokeWidth={1.8} /> {reading ? 'Reading…' : 'Your edit'}
              </>
            ),
          },
        ]}
      />
      <input
        ref={fileRef}
        type="file"
        accept="video/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) void pick(f)
        }}
      />
      {bg === 'edit' && edit && <DropStrip edit={edit} onMove={moveDrop} onChange={() => fileRef.current?.click()} />}
      {bg === 'edit' && edit && (
        <div className="mt-3 flex justify-center">
          <button
            type="button"
            aria-pressed={grey}
            onClick={() => setGrey((g) => !g)}
            className={`px-3.5 ios-footnote inline-flex h-9 items-center justify-center gap-1.5 rounded-pill transition-[background-color,color,transform] duration-150 active:scale-[0.97] lg:h-8 lg:text-12 lg:leading-4 ${
              grey ? 'bg-line-strong text-fg' : 'text-fg-3 shadow-[inset_0_0_0_1px_var(--color-line-strong)]'
            }`}
          >
            {grey && <Check className="size-3.5" strokeWidth={2} />}
            Black and white at the drop
          </button>
        </div>
      )}
      <div className="ios-footnote mt-5 mb-2 text-fg-3 lg:text-12 lg:leading-4">Show</div>
      <div className="grid grid-cols-3 gap-2">
        {(
          [
            ['amounts', 'Amounts'],
            ['mc', 'Market cap'],
            ['me', 'Me'],
          ] as const
        ).map(([k, label]) => {
          const on = !hide[k]
          return (
            <button
              key={k}
              type="button"
              aria-pressed={on}
              onClick={() => setHide((h) => ({ ...h, [k]: !h[k] }))}
              className={`ios-footnote inline-flex h-9 items-center justify-center gap-1.5 rounded-pill transition-[background-color,color,transform] duration-150 active:scale-[0.97] lg:h-8 lg:text-12 lg:leading-4 ${
                on ? 'bg-line-strong text-fg' : 'text-fg-3 shadow-[inset_0_0_0_1px_var(--color-line-strong)]'
              }`}
            >
              {on && <Check className="size-3.5" strokeWidth={2} />}
              {label}
            </button>
          )
        })}
      </div>
    </>
  )

  const shareButtons = (
    <>
      <Button variant="inverse" size="lg" full icon={<Send className="size-4" strokeWidth={1.7} />} loading={busy} onClick={() => void postToX()}>
        Post to X
      </Button>
      <div className="mt-3 grid grid-cols-2 gap-3">
        {video ? (
          <Button variant="secondary" size="lg" full icon={<Film className="size-4" strokeWidth={1.7} />} disabled={busy} onClick={() => void saveVideo()}>
            Save video
          </Button>
        ) : null}
        <Button variant="secondary" size="lg" full className={video ? '' : 'col-span-2'} icon={<ImageIcon className="size-4" strokeWidth={1.7} />} disabled={busy} onClick={() => void saveImage()}>
          Save image
        </Button>
      </div>
      <Button variant="ghost" size="lg" full className="mt-1" icon={copied ? <Check className="size-4 text-up" strokeWidth={1.8} /> : <Copy className="size-4" strokeWidth={1.6} />} onClick={() => void copyText()}>
        {copied ? 'Copied' : 'Copy text'}
      </Button>
    </>
  )

  if (desktop) {
    return (
      <Dialog open={open} onClose={close} width={980} title={head}>
        <div className="grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] gap-6 px-6 pb-6">
          <div>
            {preview}
            <div className="mt-4 rounded-card bg-raised px-4 py-3.5 text-14 leading-5 text-fg-2">{words}</div>
          </div>
          <div>
            {choices}
            <div className="mt-6">{shareButtons}</div>
          </div>
        </div>
      </Dialog>
    )
  }

  return (
    <Sheet
      open={open}
      onClose={close}
      footer={
        step === 'choose' ? (
          <>
            <Button
              variant="inverse"
              size="lg"
              full
              loading={busy}
              onClick={async () => {
                if (video && !(await makeIt())) return
                setStep('share')
              }}
            >
              {busy ? makingLabel : 'Share'}
            </Button>
            <Button variant="ghost" size="lg" full className="mt-1" onClick={close}>
              Not now
            </Button>
          </>
        ) : (
          shareButtons
        )
      }
    >
      <div className="px-6 pt-3">
        {step === 'choose' ? head : <div className="ios-title-3 font-semibold text-fg">Share</div>}
        <div className="mt-5">{step === 'share' && ready ? <MadeVideo made={ready} /> : preview}</div>
        {step === 'choose' ? choices : <div className="ios-subhead mt-4 rounded-card bg-raised px-4 py-3.5 text-fg-2">{words}</div>}
      </div>
    </Sheet>
  )
}

/** The finished video, playing muted with a tap for sound. */
function MadeVideo({ made }: { made: Made }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    const u = URL.createObjectURL(made.blob)
    setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [made])
  const ref = useRef<HTMLVideoElement>(null)
  const [muted, setMuted] = useState(true)
  return (
    <div className="relative aspect-video w-full overflow-hidden rounded-card bg-black">
      {url && <video ref={ref} src={url} muted={muted} autoPlay loop playsInline className="block size-full object-cover" />}
      <button
        type="button"
        className="ios-caption-1 absolute bottom-2.5 left-2.5 rounded-pill bg-black/60 px-2.5 py-1 text-fg"
        onClick={() => {
          const v = ref.current
          if (!v) return
          const next = !muted
          /* ★ Set on the element itself: React does not pass a changed `muted` prop on to a video
             already showing, so the button changed its words and the video stayed silent. */
          v.muted = next
          setMuted(next)
          if (!next) {
            v.currentTime = 0
            void v.play().catch(() => {})
          }
        }}
      >
        {muted ? 'Tap for sound' : 'Sound on'}
      </button>
    </div>
  )
}

/** The edit's loudness with the drop marked; drag it to move where the card lands. */
function DropStrip({ edit, onMove, onChange }: { edit: Edit; onMove: (s: number) => void; onChange: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const at = edit.drop / edit.duration
  const place = (e: ReactPointerEvent) => {
    const r = ref.current?.getBoundingClientRect()
    if (!r) return
    onMove(((e.clientX - r.left) / r.width) * edit.duration)
  }
  return (
    <div className="mt-3 rounded-card bg-raised px-3 py-2.5">
      <div
        ref={ref}
        className="relative flex h-8 cursor-ew-resize touch-none items-center gap-px"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          place(e)
        }}
        onPointerMove={(e) => e.buttons && place(e)}
        role="slider"
        aria-label="Where the card lands"
        aria-valuemin={0}
        aria-valuemax={Math.round(edit.duration * 10) / 10}
        aria-valuenow={Math.round(edit.drop * 10) / 10}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') onMove(edit.drop - 0.1)
          if (e.key === 'ArrowRight') onMove(edit.drop + 0.1)
        }}
      >
        {edit.beat.envelope.map((v, i) => (
          <i key={i} className={`flex-1 rounded-[1px] ${i / edit.beat.envelope.length >= at ? 'bg-grey-200' : 'bg-grey-700'}`} style={{ height: `${Math.max(8, v * 100)}%` }} />
        ))}
        <span className="pointer-events-none absolute -top-1 -bottom-1 w-0.5 bg-up" style={{ left: `${at * 100}%` }}>
          <span className="absolute -top-1.5 -left-[5px] size-3 rounded-full bg-up ring-[3px] ring-raised" />
        </span>
      </div>
      <div className="ios-caption-1 mt-2 flex justify-between text-fg-3">
        <button type="button" className="truncate text-left" onClick={onChange}>
          {edit.name} · drop at <span className="text-fg">{edit.drop.toFixed(1)} s</span>
        </button>
        <span className="shrink-0 pl-2">Drag to move</span>
      </div>
    </div>
  )
}

