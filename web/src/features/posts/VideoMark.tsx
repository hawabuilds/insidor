/*
 * A VIDEO ON A PICTURE, ANYWHERE A POST'S PICTURE IS DRAWN: our stored copy plays by itself over the
 * still, muted, with the X-style sound button (PostVideo.tsx); the play mark shows until it does
 * (the owner, 2026-12-09: narrative videos autoplay with the speaker too, as the feed's do).
 *
 * Its own file so the narrative cards, the narrative page and its rail of posts draw a video one way:
 * they each had their own play mark and no video. Posts with no stored copy keep just the mark.
 *
 * What breaks if changed carelessly: the mark is pointer-events-none and PostVideo stops its own
 * button's tap from reaching the card, so the card still opens the post on a tap anywhere else.
 */
import { useState } from 'react'
import { Play } from 'lucide-react'
import { PostVideo } from './PostVideo'

export function VideoMark({ video, isVideo, markClass }: { video: string | undefined; isVideo: boolean; markClass: string }) {
  const [playing, setPlaying] = useState(false)
  return (
    <>
      {video && <PostVideo key={video} src={video} onShowing={setPlaying} />}
      {isVideo && !playing && (
        <span aria-hidden className={`pointer-events-none absolute inline-flex items-center justify-center rounded-full bg-black/70 text-fg backdrop-blur-md ring-1 ring-inset ring-white/15 ${markClass}`}>
          <Play className="translate-x-[0.5px] size-2.5 fill-current" strokeWidth={1.6} />
        </span>
      )}
    </>
  )
}
