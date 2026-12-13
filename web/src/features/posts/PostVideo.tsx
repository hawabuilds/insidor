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
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Volume2, VolumeX } from 'lucide-react'

/*
 * ★ SOUND IS ONE CHOICE FOR THE WHOLE FEED, AS ON X (the owner, 2026-12-08: "autoplay sound with volume
 * button like x"). Every video starts muted, because browsers refuse to start one with sound until the
 * person has tapped. Tapping the speaker on any video turns sound on for that one and every one after
 * it in this visit; tapping again mutes them all. Only the video on screen plays, so only one is heard.
 * Kept for the visit only, never saved: a page that opens with sound on is one the browser blocks.
 *
 * ★ ON DESKTOP, SOUND IS ONE VIDEO'S, NOT THE FEED'S (the owner, 2026-12-13: "it starts to play every video on
 * my screen… I just want it to play that video"). Desktop shows several columns, so several videos play at once
 * and a feed-wide switch made them all loud. There the speaker gives sound to the video tapped and takes it from
 * whichever had it; the phone (one video on screen) keeps the feed-wide choice above, unchanged.
 */
let soundOn = false
/** Desktop: the one video with sound, by its own token; null is all muted. */
let loud: symbol | null = null
const soundListeners = new Set<() => void>()
const tell = () => {
  for (const l of soundListeners) l()
}
const DESKTOP = '(min-width: 1024px)'
const onDesktop = () => typeof window !== 'undefined' && window.matchMedia(DESKTOP).matches
/** Turn sound on or off for this video: on desktop for it alone, on the phone for the whole feed. */
const setSound = (on: boolean, me: symbol) => {
  if (onDesktop()) loud = on ? me : loud === me ? null : loud
  else soundOn = on
  tell()
}
const useSound = (me: symbol) =>
  useSyncExternalStore(
    (l) => (soundListeners.add(l), () => void soundListeners.delete(l)),
    () => (onDesktop() ? loud === me : soundOn),
  )

/** How much of the video must be on screen before it plays. A caller whose video is small and low on its page
    (a coin page's Source) passes less, so it plays as soon as it is plainly in view. */
const SEEN = 0.6

/**
 * Laid over the still picture. `onShowing` says whether a frame is on screen, so the caller can
 * take its play mark away only when the video is really playing.
 */
export function PostVideo({ src, controls, onShowing, seenAt = SEEN }: { src: string; controls?: boolean; onShowing: (showing: boolean) => void; seenAt?: number }) {
  const ref = useRef<HTMLVideoElement | null>(null)
  /* Whether most of it is on screen now, and whether it ever has been (which is when its source is set). */
  const [seen, setSeen] = useState(false)
  const [near, setNear] = useState(false)
  const [showing, setShowing] = useState(false)
  const [broken, setBroken] = useState(false)
  const told = useRef(onShowing)
  told.current = onShowing
  const me = useRef(Symbol('video')).current
  const sound = useSound(me)

  useEffect(() => told.current(showing && !broken), [showing, broken])

  useEffect(() => {
    const el = ref.current
    if (!el || broken || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(
      (entries) => {
        const on = entries[0]?.isIntersecting === true && entries[0].intersectionRatio >= seenAt
        setSeen(on)
        if (on) setNear(true)
      },
      { threshold: [0, seenAt, 1] },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [broken, seenAt])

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
      el.muted = !(onDesktop() ? loud === me : soundOn)
      /* Refused (a browser that blocks even muted autoplay, e.g. Low Power Mode): the picture stays. */
      void el.play().catch(() => {})
    } else {
      el.pause()
    }
  }, [seen, near, broken])

  useEffect(
    () => () => {
      ref.current?.pause()
      /* A loud video leaving the page gives its sound back: the next one starts muted. */
      if (loud === me) {
        loud = null
        tell()
      }
    },
    [me],
  )

  /* The feed's sound choice reaches this video at once; a browser that refuses sound keeps it muted. */
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.muted = !sound
    if (sound && seen && el.paused) void el.play().catch(() => setSound(false, me))
  }, [sound, seen])

  if (broken) return null
  return (
    <>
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
    {showing && !controls && (
      <button
        type="button"
        aria-label={sound ? 'Mute' : 'Turn sound on'}
        aria-pressed={sound}
        onClick={(e) => {
          /* The card opens the post on a tap; the speaker is its own tap. */
          e.preventDefault()
          e.stopPropagation()
          setSound(!sound, me)
        }}
        className="absolute right-1 bottom-1 z-10 inline-flex size-8 items-center justify-center rounded-full transition-transform active:scale-[0.92]"
      >
        {/* The drawn circle is the size of the play mark (24px); the tap area around it stays 32px. */}
        <span className="inline-flex size-6 items-center justify-center rounded-full bg-black/70 text-fg backdrop-blur-md ring-1 ring-inset ring-white/15">
          {sound ? <Volume2 className="size-3" strokeWidth={2} /> : <VolumeX className="size-3" strokeWidth={2} />}
        </span>
      </button>
    )}
    </>
  )
}
