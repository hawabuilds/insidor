/*
 * A POST'S VIDEO, PLAYING BY ITSELF: muted, looping, started when most of it is on screen and
 * paused when it leaves, the way the phone app's feed and X play theirs. What plays is our own
 * stored copy of the video (`post.video`, the read service's `video.playUrl`), never the
 * platform's player, so it starts without a tap and without their rate limits.
 *
 * Its own file because the still picture stays in PostCard's PostMedia and this is laid over it:
 * the picture is what shows until a frame has really played, so a video that is slow, blocked or
 * broken leaves the post looking exactly as it did before there was autoplay.
 *
 * ★ MUTED IS WHAT MAKES AUTOPLAY ALLOWED. Browsers refuse to start a video with sound unless the
 *   person tapped it. In the feed there are no controls and taps pass through to the card; on the
 *   post's own page (`controls`) the browser's controls are there to turn sound on.
 * ★ NOTHING IS FETCHED UNTIL IT IS NEARLY ON SCREEN (`preload="none"`, the source set on first
 *   sight). A feed of sixty posts must not start sixty downloads.
 *
 * What breaks if changed carelessly: dropping `muted` or `playsInline` makes every video refuse
 * to start on iPhone, silently, and the feed looks as if it has no videos at all.
 */
import { useEffect, useRef, useState } from 'react'

/** How much of the video must be on screen before it plays. */
const SEEN = 0.6

/**
 * Laid over the still picture. `onShowing` says whether a frame is on screen, so the caller can
 * take its play mark away only when the video is really playing.
 */
export function PostVideo({ src, controls, onShowing }: { src: string; controls?: boolean; onShowing: (showing: boolean) => void }) {
  const ref = useRef<HTMLVideoElement | null>(null)
  /* Whether most of it is on screen now, and whether it ever has been (which is when its source is set). */
  const [seen, setSeen] = useState(false)
  const [near, setNear] = useState(false)
  const [showing, setShowing] = useState(false)
  const [broken, setBroken] = useState(false)
  const told = useRef(onShowing)
  told.current = onShowing

  useEffect(() => told.current(showing && !broken), [showing, broken])

  useEffect(() => {
    const el = ref.current
    if (!el || broken || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(
      (entries) => {
        const on = entries[0]?.isIntersecting === true && entries[0].intersectionRatio >= SEEN
        setSeen(on)
        if (on) setNear(true)
      },
      { threshold: [0, SEEN, 1] },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [broken])

  /*
   * ★ PLAY ONLY ONCE THE SOURCE IS ON THE ELEMENT. The source is set by the render that follows the
   * first sighting; calling play() before it lands asks an empty element to play, which fails
   * silently, and nothing asks again until the video leaves the screen and comes back. That was the
   * first version's bug: on-screen videos sat still. This runs after that render, so the source is there.
   */
  useEffect(() => {
    const el = ref.current
    if (!el || !near || broken) return
    if (seen) {
      el.muted = true
      /* Refused (a browser that blocks even muted autoplay, e.g. Low Power Mode): the picture stays. */
      void el.play().catch(() => {})
    } else {
      el.pause()
    }
  }, [seen, near, broken])

  useEffect(() => () => ref.current?.pause(), [])

  if (broken) return null
  return (
    <video
      ref={ref}
      src={near ? src : undefined}
      muted
      autoPlay={near && seen}
      loop
      playsInline
      preload={near ? 'auto' : 'none'}
      controls={controls === true && showing}
      aria-label="Video"
      onPlaying={() => setShowing(true)}
      onError={() => setBroken(true)}
      className={`absolute inset-0 size-full bg-black object-contain transition-opacity duration-200 ${showing ? 'opacity-100' : 'opacity-0'} ${controls ? '' : 'pointer-events-none'}`}
    />
  )
}
