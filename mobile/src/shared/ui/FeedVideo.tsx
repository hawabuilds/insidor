/**
 * A POST'S VIDEO PLAYED INSIDE ITS FEED CARD: muted, looping, while the card is on screen, the way
 * X and TikTok play a feed. The card's still sits under it until the first frame draws. Its small
 * sound button turns the sound on here; a tap on the video opens it full screen (the post sheet's
 * Viewer, with sound and controls) from the second it was at.
 *
 * ★ ONE VIDEO PLAYS AT A TIME. A video starts when it reaches the middle of the screen
 * (`PLAY_BAND`) and pauses when it leaves; the one that starts last stops the one before, a TikTok
 * in its own player included (feed-playing.ts). Two half-shown cards never play over each other,
 * and the phone decodes one video, not a screen's worth.
 *
 * ★ NOTHING LOADS OR PLAYS OFF SCREEN. The file is asked for only once the card first comes into
 * view (`preload="none"` until then), so a long feed costs the viewer's data only for what they
 * stop on. The file comes from the post's source, or, for a TikTok, from our own stored copy of it
 * (TikTok's file links die within a day); never through our servers. A page kept hidden for
 * Back (App.tsx, `useScreenActive`) pauses its video.
 *
 * ★ A VIDEO THAT CANNOT PLAY IS THE STILL, NEVER A BLANK BOX (`onFail`). Only a real media error
 * counts: `play()` also rejects when a pause or a scroll interrupts it, and treating that as a
 * failure would swap a working video for its still.
 *
 * ★ A VIDEO IN A BOX OF ITS OWN IS NEVER CUT TO FIT IT (the owner, 2026-11-22). The box is the
 * still's shape (shared/media-box.ts), which is the video's own for nearly every post; the file
 * says its real shape once its first bytes arrive (`onShape`), and a video whose shape is not the
 * box's (`whole`: a box held at a stand-in shape, a still that is another picture of the post) is
 * fitted inside it, whole. In a row of several (MediaStrip.tsx) it fills its tile, which is its own
 * shape unless the tile is held at the widest a tile may be, where its sides are cut as X cuts them.
 *
 * What breaks if changed carelessly: `muted` and `playsInline` must be set from the start, or an
 * iPhone refuses to start the video by itself and opens its own full-screen player. And X answers
 * 403 to a video request that names another site as its referrer: the page's referrer policy is set
 * once at load by features/post-sheet/PostMedia.tsx (`keepReferrerHome`), which the app always loads.
 */

import { useEffect, useRef, useState, type MouseEvent } from 'react';

import { useScreenActive } from '../screen-active.ts';
import { SoundOffIcon, SoundOnIcon } from '../../features/post-sheet/sheet-icons.tsx';
import { PLAY_BAND, startOnly, stopped } from './feed-playing.ts';
import styles from './feed-video.module.css';

/**
 * `silent`: a GIF, which has no sound and so no sound button. `onOpen`: a tap on the video, with
 * the second it was at, so full screen carries on from there. `hold`: full screen is open over it,
 * so it pauses, and plays again (if still in view) once that closes. `whole`: fit the video inside
 * the box rather than fill it. `onShape`: the file's own shape, width over height, once it is known.
 * `onSize`: the same in the file's own pixels, for a card whose still cannot say the video's shape.
 */
export function FeedVideo({ src, poster, silent, hold, whole = false, onShape, onSize, onOpen, onFail }: { src: string; poster: string | null; silent: boolean; hold: boolean; whole?: boolean; onShape?: (shape: number) => void; onSize?: (width: number, height: number) => void; onOpen: (at: number) => void; onFail: () => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [seen, setSeen] = useState(false);
  const [inView, setInView] = useState(false);
  const [muted, setMuted] = useState(true);
  const active = useScreenActive();
  /* How another player stops this one (feed-playing.ts): the same function for as long as it is on the page. */
  const stop = useRef(() => ref.current?.pause()).current;

  useEffect(() => {
    const el = ref.current;
    if (el === null || typeof IntersectionObserver === 'undefined') return;
    /* Two watchers: one on the whole screen (load the file once the card shows at all), one on the
       screen's middle band (play while the video sits in it). */
    const near = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting === true) setSeen(true);
    });
    const middle = new IntersectionObserver(([entry]) => setInView(entry?.isIntersecting === true), { rootMargin: PLAY_BAND });
    near.observe(el);
    middle.observe(el);
    return () => {
      near.disconnect();
      middle.disconnect();
    };
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (el === null || !seen) return;
    if (inView && active && !hold) {
      startOnly(stop);
      el.play().catch(() => undefined);
    } else {
      el.pause();
      stopped(stop);
    }
  }, [inView, active, seen, hold, stop]);

  useEffect(() => () => stopped(stop), [stop]);

  const toggleSound = (e: MouseEvent) => {
    e.stopPropagation();
    const el = ref.current;
    if (el === null) return;
    el.muted = !muted;
    setMuted(!muted);
    if (el.paused) el.play().catch(() => undefined);
  };

  return (
    <>
      <video
        ref={ref}
        className={whole ? styles['videoWhole'] : styles['video']}
        src={seen ? src : undefined}
        poster={poster ?? undefined}
        muted
        loop
        playsInline
        preload={seen ? 'metadata' : 'none'}
        onLoadedMetadata={(e) => {
          const { videoWidth, videoHeight } = e.currentTarget;
          if (videoWidth <= 0 || videoHeight <= 0) return;
          onShape?.(videoWidth / videoHeight);
          onSize?.(videoWidth, videoHeight);
        }}
        onError={onFail}
        onClick={(e) => {
          e.stopPropagation();
          onOpen(ref.current?.currentTime ?? 0);
        }}
      />
      {silent ? null : (
        <button type="button" className={styles['sound']} aria-label={muted ? 'Turn sound on' : 'Turn sound off'} onClick={toggleSound}>
          {muted ? <SoundOffIcon size={16} /> : <SoundOnIcon size={16} />}
        </button>
      )}
    </>
  );
}
