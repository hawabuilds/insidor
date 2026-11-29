/**
 * WHAT A CARD NEEDS TO DRAW ITS PICTURES THE WAY X DRAWS THEM, PUT ON EACH CARD AT READ TIME (the
 * owner, 2026-11-22: the feed crops nothing, "the same way X does it"). Two facts about the post's
 * own media, both the source's:
 *
 *   `thumbSize: { width, height }`  how big the picture the card shows is, in pixels. The phone
 *       gives it a box of that shape before a byte of it has loaded; without it the box could only
 *       take its shape once the picture arrived, and every card under it would jump.
 *   `gallery: { items, more }`      for a post with more than one picture or video: each of the
 *       first GALLERY_MAX in the post's order, with its link, its size, whether it is a video and
 *       the file the phone can play, and how many more the post holds. The phone draws them as X
 *       does, a row swiped sideways with every picture whole. Until now a card showed only the
 *       first, and about a fifth of pictured posts on For You hold more (1,830 of 8,505 over two
 *       days, measured 2026-11-22).
 *
 * ★ THE SIZE OF THE PICTURE THE CARD SHOWS, AND ONLY THAT. A post can hold several pictures, and a
 * card that quotes another post may lead with that post's picture: the entry is found by the
 * card's own `thumbUrl`, in the post's media first and then, when the card leads with its quoted
 * post's picture, in that post's. The quoted post may be held only as the copy its quote carried
 * (0128, public.reproduced_post), so both are read.
 *
 * ★ A SIZE THE SOURCE DID NOT REPORT IS NO FIELD, NEVER A GUESS. So is a size that describes
 * something else: a cover standing in for a video we hold no file of is stored as a picture with a
 * length, and its numbers are the player's, not the cover's (measured 2026-11-22: 275 of 305
 * short-video covers on the scroll said 720 by 720 for an upright video). The text source's sizes
 * are the picture's own: 80 of 80 checked against our stored copies agreed within 1%. With no
 * size the phone measures a single picture once it has loaded, and draws one of several square.
 *
 * ★ THE GALLERY IS THE POST'S OWN MEDIA, NEVER ITS QUOTED POST'S. A card that leads with the
 * picture of the post it quotes shows that one picture, as before.
 *
 * ★ ADDED HERE, NOT IN THE PROJECTED PAYLOAD, for the card video's reason (card-video.ts): one
 * indexed read for the ids already in hand, and every card on every list has it at once, the
 * month-old ones on the scroll included. A missing table is never a 500.
 *
 * ★ A POST DRAWN FROM ITS LISTING GETS THE SAME FACTS (`listedMedia`): a narrative's row on the
 * Narratives tab, and a post on a narrative's page that no feed holds a card for. Both draw the
 * post from the narrative's own listing, and both must lay its media out as a For You card would
 * (the owner, 2026-11-22: "optimize narratives too"), so the one rule here says what such a post
 * carries: the shown picture's size, the gallery, whether it is a video, and the file to play.
 *
 * What breaks if changed carelessly: matching the shown picture by its place in the list rather
 * than by its link gives a card the shape of a picture it is not showing. The numbers must stay
 * the source's own pixels, positive and finite: the phone divides one by the other. And a gallery
 * item's file is the post sheet's rule (sheet-media.ts): a card must never play a file the sheet
 * would refuse.
 */

import type { Db } from './queries.ts';
import { sheetMedia } from './sheet-media.ts';

/** `$1` post ids: each post's stored media, and the media of the copy a quote of it carried. */
export const CARD_MEDIA_SQL = `
select x.id as item_id, i.media, rp.media as copy_media
  from unnest($1::text[]) as x(id)
  left join public.item i on i.item_id = x.id
  left join public.reproduced_post rp on rp.item_id = x.id
 where i.item_id is not null or rp.item_id is not null`;

/** The most pictures and videos of one post a card carries: what X shows before its "+N". */
export const GALLERY_MAX = 4;

export interface PictureSize {
  readonly width: number;
  readonly height: number;
}

/** One picture or video of a post that has several. */
export interface GalleryItem {
  /** The picture, or a video's still. */
  readonly url: string;
  readonly isVideo: boolean;
  readonly size?: PictureSize;
  /** A video's own playable file, by the post sheet's rule; absent for a picture and for a video with none. */
  readonly video?: { readonly playUrl: string; readonly loops: boolean };
}

export interface Gallery {
  readonly items: readonly GalleryItem[];
  /** How many more the post holds beyond `items`. */
  readonly more: number;
}

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const positive = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
/** A link that is the video itself rather than a still of it: a picture box cannot show it. */
const VIDEO_FILE = /\.(mp4|m3u8|mpd|mov|webm)(?:$|[?#])/i;

/** An entry's own size; null when the source reported none, or the entry is a cover standing in for a video (a picture with a length). */
function sizeOf(e: Json): PictureSize | null {
  if (e['kind'] === 'image' && typeof e['durationMs'] === 'number') return null;
  const width = positive(e['width']);
  const height = positive(e['height']);
  return width === null || height === null ? null : { width, height };
}

/**
 * The stored size of the picture `link` names among a post's media: null when no entry is that
 * picture, when the source reported no size for it, or when the entry is a cover standing in for a
 * video, whose numbers are not the cover's own.
 */
export function pictureSize(media: unknown, link: unknown): PictureSize | null {
  if (!Array.isArray(media) || typeof link !== 'string' || link === '') return null;
  for (const e of media) if (isObj(e) && e['uri'] === link) return sizeOf(e);
  return null;
}

/**
 * A post's pictures and videos when it holds more than one, in its own order: the first
 * GALLERY_MAX, and how many more there are. Null for a post with one or none, which the card draws
 * from `thumbUrl` as before.
 */
export function galleryOf(media: unknown): Gallery | null {
  if (!Array.isArray(media)) return null;
  const stills = media.filter((e): e is Json => {
    if (!isObj(e) || (e['kind'] !== 'image' && e['kind'] !== 'video')) return false;
    const uri = e['uri'];
    return typeof uri === 'string' && uri.startsWith('https://') && !VIDEO_FILE.test(uri);
  });
  if (stills.length < 2) return null;
  const items = stills.slice(0, GALLERY_MAX).map((e): GalleryItem => {
    const size = sizeOf(e);
    /* Whether it plays, and from which file, by the sheet's rule for this entry alone. */
    const played = sheetMedia([e]);
    return {
      url: e['uri'] as string,
      isVideo: e['kind'] === 'video' || typeof e['durationMs'] === 'number',
      ...(size === null ? {} : { size }),
      ...(played !== null && played.playUrl !== null ? { video: { playUrl: played.playUrl, loops: played.loops } } : {}),
    };
  });
  return { items, more: stills.length - items.length };
}

/** What a post drawn from its listing carries about its media, as a feed card would. */
export interface ListedMedia {
  /** The shown picture is a still of the post's video. */
  readonly thumbIsVideo: boolean;
  readonly thumbSize?: PictureSize;
  readonly gallery?: Gallery;
  /** The post's own playable file, by the post sheet's rule. */
  readonly video?: { readonly playUrl: string; readonly loops: boolean };
}

/**
 * A listed post's media facts from its stored media and the link of the picture its listing shows.
 * Which entry plays, and whether it loops, is the post sheet's rule (sheet-media.ts), so a listed
 * post never plays a file the sheet would refuse.
 */
export function listedMedia(media: unknown, link: unknown): ListedMedia {
  const played = sheetMedia(media);
  const size = pictureSize(media, link);
  const gallery = galleryOf(media);
  return {
    thumbIsVideo: played !== null && (played.kind === 'video' || played.playUrl !== null),
    ...(size === null ? {} : { thumbSize: size }),
    ...(gallery === null ? {} : { gallery }),
    ...(played !== null && played.playUrl !== null ? { video: { playUrl: played.playUrl, loops: played.loops } } : {}),
  };
}

/** The first size any of these media lists holds for the picture. */
function sizeAmong(lists: readonly unknown[], link: string): PictureSize | null {
  for (const media of lists) {
    const size = pictureSize(media, link);
    if (size !== null) return size;
  }
  return null;
}

/** The id of the post a card quotes, when the card leads with that post's picture; null otherwise. */
function leadingQuoteId(p: Json): string | null {
  const q = p['quote'];
  return isObj(q) && typeof q['id'] === 'string' && q['id'] !== '' && q['thumbUrl'] === p['thumbUrl'] ? q['id'] : null;
}

/**
 * Each card with its picture's size and, for a post of several, its gallery beside it; a card
 * neither is known for is the same object.
 */
export async function withCardMedia<T>(db: Db, payloads: readonly T[]): Promise<readonly T[]> {
  const pictured = (p: unknown): p is Json => isObj(p) && typeof p['id'] === 'string' && typeof p['thumbUrl'] === 'string' && p['thumbUrl'] !== '';
  const ids = new Set<string>();
  for (const p of payloads) {
    if (!pictured(p)) continue;
    ids.add(p['id'] as string);
    const quoted = leadingQuoteId(p);
    if (quoted !== null) ids.add(quoted);
  }
  if (ids.size === 0) return payloads;
  let rows: readonly Record<string, unknown>[];
  try {
    rows = await db.query(CARD_MEDIA_SQL, [[...ids]]);
  } catch (e) {
    if (typeof e === 'object' && e !== null && (e as { code?: unknown }).code === '42P01') return payloads;
    throw e;
  }
  const mediaOf = new Map<string, { readonly own: unknown; readonly copy: unknown }>();
  for (const r of rows) if (typeof r['item_id'] === 'string') mediaOf.set(r['item_id'], { own: r['media'], copy: r['copy_media'] });
  if (mediaOf.size === 0) return payloads;
  return payloads.map((p) => {
    if (!pictured(p)) return p;
    const link = p['thumbUrl'] as string;
    const mine = mediaOf.get(p['id'] as string);
    const quoted = leadingQuoteId(p);
    const theirs = quoted === null ? undefined : mediaOf.get(quoted);
    const size = sizeAmong([mine?.own, mine?.copy, theirs?.own, theirs?.copy], link);
    /* Only the post's own row: a card leading with its quoted post's picture has no media of its own. */
    const gallery = quoted === null ? galleryOf(mine?.own) : null;
    if (size === null && gallery === null) return p;
    return { ...p, ...(size === null ? {} : { thumbSize: size }), ...(gallery === null ? {} : { gallery }) } as T;
  });
}
