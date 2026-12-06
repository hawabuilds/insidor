/**
 * ★ ONE VIDEO PLAYS IN THE FEED AT A TIME, WHOEVER'S PLAYER IT IS. An X video plays in our own video
 * element (FeedVideo.tsx), a TikTok in TikTok's own player (FeedTikTok.tsx); both start when they
 * reach the middle of the screen (`PLAY_BAND`), and the one that starts last stops the one before.
 * Each player hands in how to stop it; nothing here knows what kind of player that is.
 *
 * Why it is its own file: the rule used to live inside FeedVideo as one video element, and a TikTok
 * frame could not take part in it, so an X video and a TikTok on the same screen would play over each
 * other (and the phone would decode both).
 *
 * What breaks if changed carelessly: a player that forgets to call `stopped` when it pauses or leaves
 * stays "current", and the next one to start calls a stop on a player that is gone — harmless, but a
 * player that never calls `startOnly` plays alongside whatever else is playing.
 */

/** Stops one player. The same function is handed to `startOnly` and `stopped`. */
export type StopPlayer = () => void;

/**
 * The middle of the screen a feed video plays in: the top and bottom 20% trimmed off, and the sides
 * too, so in a narrative's swipeable row only the post resting in view plays, never the next one
 * peeking in at the edge.
 */
export const PLAY_BAND = '-20% -20% -20% -20%';

let current: StopPlayer | null = null;

/** This player starts: the one playing before it, if another, is stopped. */
export function startOnly(stop: StopPlayer): void {
  if (current !== null && current !== stop) current();
  current = stop;
}

/** This player paused or went away: it is no longer the one playing. */
export function stopped(stop: StopPlayer): void {
  if (current === stop) current = null;
}
