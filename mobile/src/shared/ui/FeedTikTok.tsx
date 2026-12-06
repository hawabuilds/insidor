/**
 * TIKTOK'S OWN PLAYER, STARTING ITSELF MUTED WHILE IT IS IN THE MIDDLE OF THE SCREEN.
 *
 * ★ WHERE IT IS USED NOW: ONLY FULL SCREEN, FOR A TIKTOK WE HOLD NO COPY OF (`big`, the Viewer in
 * features/post-sheet/PostMedia.tsx). It was built for the feed card (the owner, 2026-12-06:
 * "TikTok videos are not playing. They should auto play when you scroll the same way X works"),
 * and within hours a player loaded for every TikTok scrolled past had run into TikTok's usage
 * limit and no TikTok played anywhere. A feed TikTok now plays in our own video element from our
 * stored copy of its file, exactly as an X video does (PostRow.tsx, FeedVideo.tsx), and this
 * player is loaded only by a tap on one that has no copy. Do not put it back in a card: one load
 * per card scrolled past is what trips the limit. The card-only parts below (`hold`, the tap
 * layer) are kept so the frame behaves if it is ever used in a box again.
 *
 * It holds TikTok's player in a frame, started by its own `autoplay` (which starts muted) and told
 * to `pause` and `play` by message as it leaves and comes back to the middle.
 *
 * ★ A TAP OPENS IT FULL SCREEN, AS A TAP ON AN X VIDEO DOES (2026-12-06, the owner: "doesn't expand
 * like X"). A see-through layer lies over the card's player and takes every tap, so the tap reaches
 * the card (PostRow.tsx), which opens the full-screen viewer; that viewer holds this same player
 * (`big`) with TikTok's own play, progress and volume buttons, where a tap on the volume button
 * turns the sound on. The card's player has no buttons of its own, and pauses while full screen is open.
 *
 * ★ ONE VIDEO AT A TIME, X'S AND TIKTOK'S TOGETHER (feed-playing.ts): this one starting pauses an X
 * video playing elsewhere on the screen, and the other way round.
 *
 * ★ AT MOST A FRAME PER CARD ON SCREEN, AND NONE FOR A CARD SCROLLED PAST. The frame is put in only
 * once the card has rested in the middle for `SETTLE_MS`, and taken out once the card leaves the
 * screen altogether, so a long feed of TikToks never holds a page of TikTok's player per card and a
 * fast scroll loads none. That matters beyond the phone's memory: TikTok "may apply usage limits to
 * embedded players on a per-domain basis" (its Embed Player page), and past them every TikTok in the
 * app is a still. A card scrolled back to loads it again. A page kept hidden for Back (App.tsx) has none.
 *
 * ★ THE STILL UNTIL IT PLAYS, AND A STILL — NEVER A BLANK OR STUCK BOX — IF IT CANNOT. The cover
 * lies over the frame until the player says it is playing (raised above it: the owner's iPhone drew
 * TikTok's black, white and logo where the still should have been). A failed start reloads the frame
 * once (the first play in a browser with no TikTok cookie fails, tiktok-player.ts `RETRIES`); a
 * second failure, TikTok's usage limit at once (a 429, `TOO_MANY_REQUESTS`, after which no player
 * loads for a while: tiktok-player.ts `LIMIT_REST_MS`), a page that says
 * nothing within `SILENT_WAIT_MS`, or one that has not started after `STUCK_MS` in view, calls
 * `onFail`, and the card goes back to its still (PostRow.tsx).
 *
 * ★ WHAT THE PLAYER SAID IS REPORTED, ONCE PER OUTCOME PER FRAME: playing, refused, failed with
 * TikTok's own error code and name, silent, or stuck with the last thing it said, with which build
 * sent it and whether it ran as the installed app. Twice: to posthog (`tiktok_feed_player`), and to
 * the phone's own trail (shared/tap-log.ts, step `tiktok-player`), which notify writes to its log
 * at the next start. The second because the owner's iPhone sent posthog nothing at all on
 * 2026-12-06 (its browser blocks it), and the frame is TikTok's page, so a session replay shows an
 * empty box: these reports are the only way to know why a phone shows the still.
 *
 * What breaks if changed carelessly: the frame's sandbox is the sheet player's (scripts, its own
 * origin, presentation) and nothing more: `allow-top-navigation` or `allow-popups` lets a tap on
 * TikTok's name leave the app. Messages are read only from TikTok's origin and only from this
 * frame. Leaving the frame in while the card is off screen keeps a player decoding nothing anyone sees.
 */

import { useEffect, useRef, useState } from 'react';

import { useScreenActive } from '../screen-active.ts';
import { feedPlayerUrl, isUsageLimit, noteUsageLimit, playerCommand, playerErrorOf, playerSays, PLAYER_ORIGIN, resting, RETRIES, SILENT_WAIT_MS, STUCK_MS, viewerPlayerUrl } from '../../features/post-sheet/tiktok-player.ts';
import { posthog } from '../../posthog.ts';
import { noteTap } from '../tap-log.ts';
import { PLAY_BAND, startOnly, stopped } from './feed-playing.ts';
import own from '../../features/post-sheet/post-media.module.css';
import styles from './feed-tiktok.module.css';

/** The build this code came in (its bundle's file name), so a report says which build sent it. */
const BUILD = (() => {
  try {
    return new URL(import.meta.url).pathname.split('/').pop() ?? 'unknown';
  } catch {
    return 'unknown';
  }
})();

/** Whether the app runs from the home screen rather than a browser tab. */
const installed = (): boolean =>
  (typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches) ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

/** How long a card rests in the middle of the screen before its player is loaded (see the header). */
const SETTLE_MS = 350;

/**
 * `whole`: the card shows its still whole inside the box (not cut to fill it); the cover over the
 * player does the same. `hold`: full screen is open over the card, so its player pauses. `big`: this
 * is the full-screen viewer's player (TikTok's own buttons, no tap layer).
 */
export function FeedTikTok({ id, poster, whole, hold = false, big = false, onFail }: { id: string; poster: string; whole: boolean; hold?: boolean; big?: boolean; onFail: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const active = useScreenActive();
  /* On the screen at all; in its middle band. */
  const [near, setNear] = useState(false);
  const [inView, setInView] = useState(false);
  /* The frame is in: put in at the middle, kept while the card is anywhere on screen. */
  const [mounted, setMounted] = useState(false);
  /* Each reload is a new frame (its `key`), so the player starts clean with the cookie it now has. */
  const [attempt, setAttempt] = useState(0);
  /* The player has said it is playing (this frame): the cover comes off. */
  const [shown, setShown] = useState(false);
  /* The card hands in a new `onFail` each render; the player's watch must not restart for that. */
  const failRef = useRef(onFail);
  failRef.current = onFail;
  const want = inView && active && !hold;
  const wantRef = useRef(want);
  wantRef.current = want;

  const send = (type: 'play' | 'pause' | 'mute' | 'unMute') => frame.current?.contentWindow?.postMessage(playerCommand(type), PLAYER_ORIGIN);
  /* How another player stops this one (feed-playing.ts): the same function for as long as it is on the page. */
  const stop = useRef(() => send('pause')).current;

  useEffect(() => {
    const el = box.current;
    if (el === null || typeof IntersectionObserver === 'undefined') return;
    const all = new IntersectionObserver(([entry]) => setNear(entry?.isIntersecting === true));
    const middle = new IntersectionObserver(([entry]) => setInView(entry?.isIntersecting === true), { rootMargin: PLAY_BAND });
    all.observe(el);
    middle.observe(el);
    return () => {
      all.disconnect();
      middle.disconnect();
    };
  }, []);

  /* In once it has rested in the middle; out once off screen or the page is hidden. */
  useEffect(() => {
    if (want) {
      /* TikTok's limit is being waited out (tiktok-player.ts `LIMIT_REST_MS`): the still, no player. */
      if (resting(Date.now())) {
        failRef.current();
        return undefined;
      }
      const t = setTimeout(() => setMounted(true), SETTLE_MS);
      return () => clearTimeout(t);
    }
    if (!near || !active) setMounted(false);
    return undefined;
  }, [want, near, active]);

  useEffect(() => {
    if (!mounted) {
      setShown(false);
      stopped(stop);
    }
  }, [mounted, stop]);

  /* Play in the middle, pause out of it. A frame just put in starts by itself; this tells one
     already in to carry on, and stops whatever else was playing. */
  useEffect(() => {
    if (!mounted) return;
    if (want) {
      startOnly(stop);
      send('play');
    } else {
      send('pause');
      stopped(stop);
    }
  }, [want, mounted, stop]);

  useEffect(() => () => stopped(stop), [stop]);

  /* What this frame has said and reported, for the reports and the stuck watch below. */
  const lastSaid = useRef('nothing');
  const report = useRef<(outcome: string, error?: string | null) => void>(() => undefined);

  useEffect(() => {
    if (!mounted) return;
    let heard = false;
    let played = false;
    const loadedAt = Date.now();
    const told = new Set<string>();
    lastSaid.current = 'nothing';
    report.current = (outcome: string, error: string | null = null) => {
      if (told.has(outcome)) return;
      told.add(outcome);
      const fields = { outcome, error, attempt, ms: Date.now() - loadedAt, video: id, build: BUILD, installed: installed(), big };
      posthog.capture('tiktok_feed_player', fields);
      noteTap('tiktok-player', fields);
    };
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      const said = playerSays(e.origin, e.data);
      if (said === null) return;
      heard = true;
      lastSaid.current = said === 'failed' ? `failed ${playerErrorOf(e.data) ?? ''}`.trim() : said;
      if (said === 'playing' || said === 'refused') report.current(said);
      if (said === 'failed') report.current('failed', playerErrorOf(e.data));
      /* TikTok's usage limit: believed at once, never reloaded into (tiktok-player.ts). */
      if (said === 'failed' && !played && isUsageLimit(playerErrorOf(e.data))) {
        noteUsageLimit(Date.now());
        failRef.current();
        return;
      }
      if (said === 'ready' && !wantRef.current) send('pause');
      if (said === 'playing') {
        played = true;
        setShown(true);
        /* It started itself after the card had already left the middle. */
        if (!wantRef.current) send('pause');
      }
      if (said === 'refused' && wantRef.current) {
        send('mute');
        send('play');
      }
      /* A failure after it has played (a stall near the end) is not worth a reload that starts it over. */
      if (said === 'failed' && !played) {
        if (attempt < RETRIES) setAttempt(attempt + 1);
        else failRef.current();
      }
    };
    window.addEventListener('message', onMessage);
    const t = setTimeout(() => {
      if (!heard) {
        report.current('silent');
        failRef.current();
      }
    }, SILENT_WAIT_MS);
    return () => {
      window.removeEventListener('message', onMessage);
      clearTimeout(t);
    };
  }, [mounted, attempt, id, big]);

  /* In view, in, and not started after `STUCK_MS`: TikTok's logo for ever is a failure too. The
     time counts only while the card is in the middle, so a card resting at the screen's edge is
     not called stuck for being paused there. */
  useEffect(() => {
    if (!mounted || !want || shown) return;
    const t = setTimeout(() => {
      report.current('stuck', lastSaid.current);
      failRef.current();
    }, STUCK_MS);
    return () => clearTimeout(t);
  }, [mounted, want, shown, attempt]);

  return (
    /* Until the player is in, the box is see-through: the card's own still shows. */
    <div ref={box} className={mounted ? `${styles['box']} ${styles['on']}` : styles['box']}>
      {mounted ? (
        <iframe
          key={attempt}
          ref={frame}
          className={own['frame']}
          src={big ? viewerPlayerUrl(id) : feedPlayerUrl(id)}
          title="TikTok video"
          sandbox="allow-scripts allow-same-origin allow-presentation"
          allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
        />
      ) : null}
      {/* The still, over the frame until it plays; taps go through it to the player. */}
      {mounted && !shown ? <img className={whole ? `${styles['cover']} ${styles['coverWhole']}` : styles['cover']} src={poster} alt="" /> : null}
      {/* Takes the card's taps off the player, so a tap reaches the card and opens full screen. */}
      {big ? null : <div className={styles['tap']} />}
    </div>
  );
}
