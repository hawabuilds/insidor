/*
 * THE MOVE-AND-ZOOM STEP BETWEEN PICKING A PICTURE AND SAVING IT. The person drags the picture
 * inside a frame the shape of where it will be shown, zooms with the slider, a pinch or the wheel,
 * and what is inside the frame is exactly what gets uploaded.
 *
 * Kept apart from UploadImageModal because the geometry is its own: the position is held as the
 * point of the picture under the frame's centre (in the picture's own pixels) plus a zoom, never
 * as screen offsets, so the frame can change size (a phone rotating, the dialog narrowing) without
 * the chosen crop moving. The picture always covers the frame; there is no empty edge to upload.
 *
 * ★ THE BANNER FRAME IS 3:1, THE TALLEST WAY IT IS EVER SHOWN (a phone, ~3.2:1). A laptop shows
 * the same banner at ~5:1, cut from the middle (object-center), so the frame marks that middle
 * band with two faint lines: what is between them is seen everywhere.
 *
 * What breaks if changed carelessly: BANNER_RATIO must match the output size in `cropped`, and the
 * profile's `object-center`. Change one without the others and the saved banner no longer shows
 * what the person framed.
 */
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react'

export type CropShape = 'banner' | 'avatar'

const BANNER_RATIO = 3
/* The laptop profile's banner box: 712 × 144 px. */
const WIDE_RATIO = 712 / 144
const MAX_ZOOM = 4
/* Output sizes; the upload step scales and compresses further if it must. */
const OUT = { banner: { w: 1500, h: 500 }, avatar: { w: 512, h: 512 } } as const

export type ImageCropHandle = { cropped: () => string | null }

type View = { cx: number; cy: number; zoom: number }

export function ImageCrop({ src, shape, ref }: { src: string; shape: CropShape; ref?: Ref<ImageCropHandle> }) {
  const frameRef = useRef<HTMLDivElement>(null)
  const [img, setImg] = useState<HTMLImageElement | null>(null)
  const [frame, setFrame] = useState({ w: 0, h: 0 })
  const [view, setView] = useState<View>({ cx: 0, cy: 0, zoom: 1 })
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const pinch = useRef<{ dist: number; zoom: number } | null>(null)

  useEffect(() => {
    let live = true
    const el = new Image()
    el.onload = () => {
      if (!live) return
      setImg(el)
      setView({ cx: el.naturalWidth / 2, cy: el.naturalHeight / 2, zoom: 1 })
    }
    el.src = src
    return () => {
      live = false
    }
  }, [src])

  useLayoutEffect(() => {
    const el = frameRef.current
    if (!el) return
    const read = () => setFrame({ w: el.clientWidth, h: el.clientHeight })
    read()
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  /* Screen pixels per picture pixel at zoom 1: just enough to cover the frame. */
  const base = img && frame.w ? Math.max(frame.w / img.naturalWidth, frame.h / img.naturalHeight) : 1

  const clamp = useCallback(
    (v: View): View => {
      if (!img || !frame.w) return v
      const zoom = Math.min(MAX_ZOOM, Math.max(1, v.zoom))
      const k = base * zoom
      const halfW = frame.w / (2 * k)
      const halfH = frame.h / (2 * k)
      return {
        zoom,
        cx: Math.min(img.naturalWidth - halfW, Math.max(halfW, v.cx)),
        cy: Math.min(img.naturalHeight - halfH, Math.max(halfH, v.cy)),
      }
    },
    [img, frame.w, frame.h, base],
  )

  const shown = clamp(view)
  const k = base * shown.zoom

  useImperativeHandle(
    ref,
    () => ({
      cropped: () => {
        if (!img || !frame.w) return null
        const sw = frame.w / k
        const sh = frame.h / k
        const out = OUT[shape]
        const canvas = document.createElement('canvas')
        /* Never upscale past the picture's own pixels. */
        canvas.width = Math.max(1, Math.round(Math.min(out.w, sw)))
        canvas.height = Math.max(1, Math.round(canvas.width * (sh / sw)))
        const ctx = canvas.getContext('2d')
        if (!ctx) return null
        ctx.imageSmoothingQuality = 'high'
        ctx.drawImage(img, shown.cx - sw / 2, shown.cy - sh / 2, sw, sh, 0, 0, canvas.width, canvas.height)
        return canvas.toDataURL('image/jpeg', 0.92)
      },
    }),
    [img, frame.w, frame.h, k, shown.cx, shown.cy, shape],
  )

  const zoomTo = (zoom: number) => setView((v) => clamp({ ...clamp(v), zoom }))

  const onPointerDown = (e: React.PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()]
      pinch.current = { dist: Math.hypot(a.x - b.x, a.y - b.y), zoom: shown.zoom }
    }
  }
  const onPointerMove = (e: React.PointerEvent) => {
    const prev = pointers.current.get(e.pointerId)
    if (!prev) return
    const next = { x: e.clientX, y: e.clientY }
    pointers.current.set(e.pointerId, next)
    if (pointers.current.size >= 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()]
      const dist = Math.hypot(a.x - b.x, a.y - b.y)
      zoomTo((pinch.current.zoom * dist) / Math.max(1, pinch.current.dist))
      return
    }
    const dx = next.x - prev.x
    const dy = next.y - prev.y
    setView((v) => {
      const c = clamp(v)
      return clamp({ ...c, cx: c.cx - dx / k, cy: c.cy - dy / k })
    })
  }
  const onPointerUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId)
    if (pointers.current.size < 2) pinch.current = null
  }

  /* The wheel zooms; React's onWheel is passive, so the page would scroll too. */
  useEffect(() => {
    const el = frameRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      setView((v) => {
        const c = clamp(v)
        return clamp({ ...c, zoom: c.zoom * Math.exp(-e.deltaY / 400) })
      })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [clamp])

  const isBanner = shape === 'banner'
  const band = isBanner ? (1 - BANNER_RATIO / WIDE_RATIO) / 2 : 0

  return (
    <div className="flex flex-col gap-4">
      <div className={isBanner ? 'w-full' : 'mx-auto w-full max-w-60'}>
        <div
          ref={frameRef}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          className={`relative w-full cursor-grab touch-none overflow-hidden bg-raised select-none active:cursor-grabbing ${
            isBanner ? 'rounded-card' : 'rounded-full'
          }`}
          style={{ aspectRatio: isBanner ? `${BANNER_RATIO} / 1` : '1 / 1' }}
          aria-label="Drag to move the picture"
        >
          {img && frame.w > 0 && (
            <img
              src={src}
              alt=""
              draggable={false}
              className="pointer-events-none absolute top-0 left-0 max-w-none origin-top-left"
              style={{
                width: img.naturalWidth,
                height: img.naturalHeight,
                transform: `translate(${frame.w / 2 - shown.cx * k}px, ${frame.h / 2 - shown.cy * k}px) scale(${k})`,
              }}
            />
          )}
          {isBanner && band > 0 && (
            <>
              <div className="pointer-events-none absolute inset-x-0 border-t border-dashed border-fg/35" style={{ top: `${band * 100}%` }} />
              <div className="pointer-events-none absolute inset-x-0 border-b border-dashed border-fg/35" style={{ bottom: `${band * 100}%` }} />
            </>
          )}
          <div className={`pointer-events-none absolute inset-0 ring-1 ring-inset ring-line-strong ${isBanner ? 'rounded-card' : 'rounded-full'}`} />
        </div>
      </div>

      <div className="flex items-center gap-3">
        <span className="text-12 leading-4 text-fg-3">Zoom</span>
        <input
          type="range"
          min={1}
          max={MAX_ZOOM}
          step={0.01}
          value={shown.zoom}
          onChange={(e) => zoomTo(Number(e.target.value))}
          aria-label="Zoom"
          className="h-1 min-w-0 flex-1 cursor-pointer accent-[var(--color-accent)]"
        />
      </div>
      <p className="-mt-1 text-12 leading-4 text-fg-3">
        {isBanner ? 'Drag to move. Wide screens show the part between the lines.' : 'Drag to move. Zoom to get closer.'}
      </p>
    </div>
  )
}
