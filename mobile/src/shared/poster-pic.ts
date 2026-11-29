/**
 * Where a poster's profile picture is loaded from, in order: our storage's copy, then the
 * source's own link, then (when both fail) the caller draws the handle's letter. Apart from the
 * components so `node --test` holds the order and the path.
 *
 * ★ OUR COPY FIRST, BECAUSE THE SOURCE'S LINK EXPIRES. The short-video source signs its picture
 * links for about a day, so every older card in the infinite scroll lost its face on every phone.
 * The server copies each feed poster's picture into storage (services/project/src/poster-pics.ts)
 * and sends only the copy's file name (`authorPictureFile`); the path is built here, as a coin
 * logo's is from its address, because the app's censor refuses the storage vendor's name inside
 * any value a reply carries.
 *
 * The base is `VITE_POSTER_PIC_BASE` when set, else the coin-logo base with its folder swapped:
 * both folders sit in the same public bucket, so a deployment that shows copied logos shows copied
 * faces with no new setting. Neither set, the copy is skipped and the link is used as before.
 *
 * What breaks if changed carelessly: the folder must match `POSTER_PIC_FOLDER` in
 * adapters/storage/supabase/src/poster-pic.ts, and a file name is taken only as 32 hex characters,
 * so nothing a reply carries can steer the path elsewhere in the bucket.
 */

const FILE = /^[0-9a-f]{32}$/;

/** The folder of copied faces, from the two settings; '' when neither is set. */
export function posterPicBase(posterBase: string | undefined, coinLogoBase: string | undefined): string {
  const own = (posterBase ?? '').trim().replace(/\/+$/, '');
  if (own !== '') return own;
  const logos = (coinLogoBase ?? '').trim().replace(/\/+$/, '');
  return /\/coin-logos$/.test(logos) ? logos.replace(/\/coin-logos$/, '/author-pics') : '';
}

/**
 * The pictures to try, in order; empty when there is nothing to load (the letter shows).
 *
 * ★ A MISSING VALUE IS NO PICTURE, NOT A CRASH (2026-11-24). The types say string or null, but a
 * read kept on the phone from an older build can lack the field altogether (shared/kept-reads.ts);
 * the coin page's poster crashed the whole screen that way. Anything that is not a string draws
 * the letter, as null does.
 */
export function posterPicSources(file: string | null | undefined, link: string | null | undefined, base: string): readonly string[] {
  const out: string[] = [];
  if (base !== '' && typeof file === 'string' && FILE.test(file)) out.push(`${base}/${file}`);
  if (typeof link === 'string' && link.startsWith('https://')) {
    /* ★ X's profile pictures at their 400px size (the owner, 2026-10-25: "profiles made with X
       accounts have a blurry pfp"): a sign-in with X stores the 48px `_normal` rendition, and a
       profile page draws it many times larger. The same picture is served at `_400x400`; the link as
       stored stays behind it, so a picture with no larger rendition still shows. */
    const sharp = sharpXPicture(link);
    if (sharp !== null) out.push(sharp);
    out.push(link);
  }
  return out;
}

/** An X profile picture's 400px rendition, or null when the link is not a smaller one of those. */
export function sharpXPicture(link: string): string | null {
  const m = /^(https:\/\/pbs\.twimg\.com\/profile_images\/.+)_(?:normal|bigger|mini)(\.[a-z]+)?$/i.exec(link);
  return m === null ? null : `${m[1]}_400x400${m[2] ?? ''}`;
}

/** A copy's file name as the reply carried it; null for anything that is not one. */
export function posterPicFile(v: unknown): string | null {
  return typeof v === 'string' && FILE.test(v) ? v : null;
}
