/**
 * The TikTok player's decisions, apart from its frame (TikTokPlayer.tsx) so `node --test` can hold
 * them: the post's video id from our post id, the official player's address with its settings, and
 * what one of the player's messages means.
 *
 * ★ SINCE 2026-12-06 THIS PLAYER IS THE FALLBACK, NOT THE WAY A TIKTOK PLAYS. The file link our
 * TikTok data source returns (not the one TikTok's site hands a browser, described below) plays in
 * a plain video element from any page, but dies within a day. So the servers keep our own copy of
 * each shown TikTok's file and the app plays that like an X video (services/project
 * post-videos.ts, services/read card-video.ts, shared/ui/PostRow.tsx). TikTok's player is loaded
 * only for a TikTok with no copy, on a tap: full screen, and in the post sheet.
 *
 * Why the official player at all (measured 2026-10-14): the video file TikTok hands out is signed
 * for the session that asked for it and is a 403 to anyone else — with no Referer, with ours, with
 * TikTok's, from an iPhone or a desktop. It plays only with that session's cookie AND TikTok's own
 * Referer, which a page on our site can never send. So the file can never be played by our own
 * video element, and serving it through our server would be re-hosting their video. Their player
 * page (`/player/v1/<id>`) carries no frame block, so it can sit in the sheet.
 *
 * ★ THE FIRST PLAY CAN FAIL AND THE SECOND WORKS. A browser that has never opened TikTok has no
 * session cookie when the player page loads, and the player's first play is a PLAYBACK_ERROR; the
 * page load itself sets the cookie, so the same page loaded again plays. `RETRIES` is that one
 * reload; a second failure is a real one (a deleted or private video) and the still comes back.
 *
 * ★ IT NEVER STARTS ITSELF, SO IT HAS SOUND (the owner, 2026-10-14: "tiktok video not playing
 * sound"). With `autoplay=1` the player always starts muted, whatever `muted` says (measured in
 * Safari and Chrome), and a phone only lets sound start from a tap inside the frame: unmuting it
 * from our page (its `unMute` message) makes Safari pause it instead. So the player loads still, and
 * the viewer's tap on its own play button starts it, with sound.
 *
 * ★ IN THE FEED IT DOES START ITSELF, MUTED, THE WAY X'S FEED DOES (the owner, 2026-12-06: "TikTok
 * videos are not playing. They should auto play when you scroll the same way X works";
 * `feedPlayerUrl`, shared/ui/FeedTikTok.tsx). A player that starts itself is muted — exactly what a
 * feed wants. Sound comes from TikTok's own volume button inside the frame: a tap there is a tap in
 * the frame, which a phone lets turn sound on. The post sheet keeps the player above, which waits
 * for its tap and so plays with sound from the start. A browser that refuses even that start says
 * so (`refused`, TikTok's 3002 AUTOPLAY_ERROR) and is told to mute and play.
 *
 * TikTok's player messages and settings are from its Embed Player page (developers.tiktok.com,
 * read 2026-12-06): `play`, `pause`, `mute`, `unMute` in `{ type, value, 'x-tiktok-player': true }`.
 * The same page says TikTok "may apply usage limits to embedded players on a per-domain basis";
 * past that the player's item lookup is a 429 and it says `TOO_MANY_REQUESTS` — a failure like any
 * other, so the still comes back.
 *
 * What breaks if changed carelessly: reading messages from any origin lets another frame stop or
 * fake the player. `autoplay=1`, or `force_muted=1`, in the SHEET's player brings back a video with
 * no sound on the iPhone; `force_muted=1` in the feed's would stop its own volume button turning it on.
 */

export const PLAYER_ORIGIN = 'https://www.tiktok.com';
/** How many times a failed play reloads the player before the still comes back (see the header). */
export const RETRIES = 1;
/**
 * How long the player page has to say anything at all before it counts as blocked or down. Not
 * how long it has to be ready: a player that is not playing says `ready` only once it is tapped,
 * and TikTok's cookie notice (shown in some countries) waits for an answer; those waits are the
 * viewer's, not a failure. The page's own hello comes within a second.
 */
export const SILENT_WAIT_MS = 12_000;

/**
 * How long a player that starts itself may take to start once it is in view, before it counts as
 * stuck. Its page can be up and say `ready` and then show TikTok's logo for ever: that is what
 * TikTok's usage limit looked like on the owner's iPhone (2026-12-06, a black box, then white, then
 * the logo, and no play). Ten seconds is far past a slow start on a phone (under two seconds when it
 * plays) and short enough that the card does not sit on the logo.
 */
export const STUCK_MS = 10_000;

/**
 * ★ TIKTOK'S USAGE LIMIT IS WAITED OUT, NOT RETRIED (2026-12-06). Past its limit TikTok's player
 * refuses every video at once (`2005 TOO_MANY_REQUESTS`, every embed of it, for every video). That
 * day the owner's phone and the office Mac were refused on every load, the morning after feed
 * autoplay began loading a player for each TikTok scrolled past, and reloading once more on each
 * refusal; other sites using the player report the limit lifting by itself once it resets. So the
 * first refusal is believed: no reload, and no TikTok player is loaded in this app for
 * `LIMIT_REST_MS` (kept across a restart where the browser allows), every TikTok showing its still
 * and, full screen, a link to watch it on TikTok. Loading on through it would only keep the limit up.
 */
export const LIMIT_REST_MS = 15 * 60_000;
const LIMIT_KEY = 'insidor.tiktok.restUntil';
let restUntil: number | null = null;

/** The error `playerErrorOf` names is TikTok's usage limit. Pure. */
export function isUsageLimit(error: string | null): boolean {
  return error !== null && error.startsWith('2005 ');
}

/** TikTok said its limit is reached: no player loads until `LIMIT_REST_MS` from `now`. */
export function noteUsageLimit(now: number): void {
  restUntil = now + LIMIT_REST_MS;
  try {
    localStorage.setItem(LIMIT_KEY, String(restUntil));
  } catch {
    /* Kept in this page only. */
  }
}

/** Whether TikTok's limit is still being waited out at `now`. */
export function resting(now: number): boolean {
  if (restUntil === null) {
    try {
      restUntil = Number(localStorage.getItem(LIMIT_KEY)) || 0;
    } catch {
      restUntil = 0;
    }
  }
  return now < restUntil;
}

/** The video's id on TikTok, from our post id (`tiktok:<digits>`); null for anything else. */
export function tiktokVideoId(postId: string): string | null {
  const m = /^tiktok:(\d{6,25})$/.exec(postId);
  return m?.[1] ?? null;
}

/**
 * The official player for one video: its own controls, not playing until its play button is tapped
 * (so it plays with sound, see the header), no description, music line or related videos.
 */
export function playerUrl(id: string): string {
  const q = new URLSearchParams({
    controls: '1',
    autoplay: '0',
    loop: '0',
    description: '0',
    music_info: '0',
    rel: '0',
    native_context_menu: '0',
    closed_caption: '0',
  });
  return `${PLAYER_ORIGIN}/player/v1/${id}?${q}`;
}

/**
 * The feed's player for one video: it starts itself (muted, see the header) and loops, with no
 * controls of its own — no play button, progress, time, full screen or volume. A tap on the card
 * opens the video full screen (`viewerPlayerUrl`), as a tap on an X video does, so nothing in the
 * card's player is ever tapped and a volume button there could not be reached.
 */
export function feedPlayerUrl(id: string): string {
  const q = new URLSearchParams({
    autoplay: '1',
    loop: '1',
    controls: '1',
    progress_bar: '0',
    play_button: '0',
    timestamp: '0',
    fullscreen_button: '0',
    volume_control: '0',
    description: '0',
    music_info: '0',
    rel: '0',
    native_context_menu: '0',
    closed_caption: '0',
  });
  return `${PLAYER_ORIGIN}/player/v1/${id}?${q}`;
}

/**
 * The full-screen player a tap on a feed card opens: it carries on by itself (muted: a phone lets a
 * page start a video only without sound), with TikTok's play button, progress, time and volume
 * button, so a tap on the volume button inside it turns the sound on.
 */
export function viewerPlayerUrl(id: string): string {
  const q = new URLSearchParams({
    autoplay: '1',
    loop: '1',
    controls: '1',
    progress_bar: '1',
    play_button: '1',
    timestamp: '1',
    fullscreen_button: '0',
    volume_control: '1',
    description: '0',
    music_info: '0',
    rel: '0',
    native_context_menu: '0',
    closed_caption: '0',
  });
  return `${PLAYER_ORIGIN}/player/v1/${id}?${q}`;
}

/** One message to the player, in the shape its page reads. Sent only to `PLAYER_ORIGIN`. */
export function playerCommand(type: 'play' | 'pause' | 'mute' | 'unMute'): { type: string; value: null; 'x-tiktok-player': true } {
  return { type, value: null, 'x-tiktok-player': true };
}

/**
 * What one message says: the page is alive, the player is ready, it is playing, it failed, the
 * browser refused to let it start itself (only a player that starts itself can hear this), or nothing.
 */
export type PlayerSays = 'alive' | 'ready' | 'playing' | 'failed' | 'refused';

/** TikTok's AUTOPLAY_ERROR: the browser would not let the player start itself (its Embed Player page). */
const AUTOPLAY_ERROR = 3002;

export function playerSays(origin: string, data: unknown): PlayerSays | null {
  if (origin !== PLAYER_ORIGIN) return null;
  let d: unknown = data;
  if (typeof d === 'string') {
    try {
      d = JSON.parse(d);
    } catch {
      /* The page's own analytics script says "[tea-sdk]ready" as plain text: the page is up. */
      return 'alive';
    }
  }
  if (typeof d !== 'object' || d === null) return 'alive';
  const m = d as Record<string, unknown>;
  if (m['x-tiktok-player'] !== true) return 'alive';
  switch (m['type']) {
    case 'onPlayerReady':
      return 'ready';
    case 'onPlayerError': {
      const v = m['value'];
      const code = typeof v === 'object' && v !== null ? (v as Record<string, unknown>)['errorCode'] : null;
      return code === AUTOPLAY_ERROR ? 'refused' : 'failed';
    }
    case 'onError':
      return 'failed';
    case 'onStateChange':
      return m['value'] === 1 ? 'playing' : 'alive';
    case 'onCurrentTime':
      return 'playing';
    default:
      return 'alive';
  }
}

/**
 * A player error's code and name as TikTok sends them ("2005 TOO_MANY_REQUESTS"), for the feed's
 * report of what the player said (shared/ui/FeedTikTok.tsx); null for any other message.
 */
export function playerErrorOf(data: unknown): string | null {
  let d: unknown = data;
  if (typeof d === 'string') {
    try {
      d = JSON.parse(d);
    } catch {
      return null;
    }
  }
  if (typeof d !== 'object' || d === null) return null;
  const m = d as Record<string, unknown>;
  if (m['x-tiktok-player'] !== true || m['type'] !== 'onPlayerError') return null;
  const v = m['value'];
  if (typeof v !== 'object' || v === null) return 'unknown';
  const e = v as Record<string, unknown>;
  return `${String(e['errorCode'] ?? '?')} ${String(e['errorType'] ?? '?')}`;
}
