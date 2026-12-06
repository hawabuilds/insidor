/**
 * FOR YOU'S VARIETY: no one topic fills the screen (the owner, 2026-10-15: "the feed is majority
 * gta 6 i want to see more new viral posts").
 *
 * The rule: among any `rising.varietyWindow` consecutive For You cards, at most
 * `rising.varietyPerWindow` are about the same topic. Which posts of a big topic keep a place is
 * decided strongest first (most views; a post whose views we have not read comes last), and each
 * keeps its own newest-first place: the order is never changed, only who is in it. A post that
 * does not fit leaves the live list and nothing else: it stays on Popular if it clears Popular's
 * bar, on its story's page, and — if For You ever showed it — on the scroll's older pages
 * (feed-members.ts). So nothing is hidden, a big topic is just not most of the first screen.
 *
 * A topic is joined by any of four facts, transitively: the same promoted story; the same name
 * (the judge's proposed name, else the namer's top guess), normalised so GTA6, GTA VI and gta-6
 * are one; meaning vectors (internal.post_embedding) at least `rising.varietySameMeaning`
 * alike; or the post's own words saying a name other posts carry (`mentionLinks`,
 * `rising.varietyMentions`). Most launch-day posts were in no story, so a story alone would have
 * caught none of them, and most launch-weekend posts were named for their joke, not the game.
 *
 * ★ THE SCROLL, THE SAME WAY (the owner, 2026-11-22). Under the live list the scroll showed every
 * member newest first, and on GTA VI's launch weekend that was 30 of every 80 cards. The projector
 * now runs this rule over the scroll's whole window too (scroll-variety.ts) and the overflow is
 * marked `crowded` (store 0182), which the scroll's pages skip.
 *
 * ★ ONE ACCOUNT, THE SAME WAY (the owner, 2026-10-23: "there's too much Mario Nawfal on For You").
 * A news account posts all day and clears the views bar every time, so it held 6 of 60 cards while
 * every other account held 1–2. The account is a second grouping under the very same rule: among
 * any `rising.authorShare.window` consecutive cards at most `rising.authorShare.perWindow` are from
 * one account (same source, same source account id), its most-viewed posts keep the places, and the
 * next post in line fills the gap. Both groupings are checked in the one pass, so a card is kept
 * only when it fits its topic's share AND its account's.
 *
 * Its own file because rising.ts decides who MAY be on For You and this decides how much of it one
 * topic or one account may take; the sorting stays there. What breaks if changed carelessly: reordering here would
 * break the newest-first rule pull-to-refresh relies on; a vector bar much under the measured one
 * chains unrelated posts into one topic (single linkage), and they would then crowd each other out.
 * Nothing here is ever written to the wire: a topic is the system's reasoning.
 */

import type { Db } from '@insidor/store';

/** One For You candidate as the rule sees it, already in newest-first order. */
export interface VarietyCard {
  readonly id: string;
  /** Views, the strength a big topic's places go by; null when not read. */
  readonly views: number | null;
  /** When it went up, the tie-break for equal strength: newer first. */
  readonly at: number;
}

/**
 * One share rule: cards with the same `groupOf` value (a card missing from it is its own group) take
 * at most `perWindow` places in any `window` consecutive cards.
 */
export interface ShareRule {
  readonly groupOf: ReadonlyMap<string, string>;
  readonly perWindow: number;
  readonly window: number;
}

export interface TopicFacts {
  readonly storyId: string | null;
  /** The judge's proposed name, else the namer's top guess; null when neither. */
  readonly name: string | null;
  /** The post's words and the namer's guess, read for a topic it names (`mentionLinks`); absent: none read. */
  readonly words?: string | null;
}

/** How a post's own words join it to a topic the list is already naming (Policy.rising.varietyMentions). */
export interface MentionRule {
  /** Posts that must carry a name for it to be a topic others can join by mentioning it. */
  readonly minNamed: number;
  /** A shorter name key (letters and digits) is too common a word to join by. */
  readonly minLength: number;
  /** The longest run of words read as one name ("GTA VI" is two). */
  readonly maxWords: number;
}

const ROMAN: Readonly<Record<string, string>> = { II: '2', III: '3', IV: '4', V: '5', VI: '6', VII: '7', VIII: '8', IX: '9', X: '10' };

/**
 * A name as a topic key: letters and digits only, upper case, and a trailing roman numeral read as
 * a number when a word of two or more letters stands before it as its own word or a known tag
 * ("GTA VI", "GTAVI" → "GTA6"). Null for an empty name.
 */
export function topicName(name: string | null): string | null {
  if (name === null) return null;
  const spaced = name.toUpperCase().replace(/[^A-Z0-9 ]+/g, ' ').trim();
  if (spaced === '') return null;
  const m = /^(.*?[A-Z]{2,})\s*(II|III|IV|VI|VII|VIII|IX)$/.exec(spaced) ?? /^(.*[A-Z]{2,})\s+(V|X)$/.exec(spaced);
  const joined = m === null ? spaced : `${m[1]}${ROMAN[m[2] as string]}`;
  const key = joined.replace(/\s+/g, '');
  return key === '' ? null : key;
}

/**
 * ★ A POST THAT SAYS THE TOPIC'S NAME IS IN THE TOPIC (the owner, 2026-11-22: "gta flooded the fyp").
 * The judge names a post for its own joke, so on GTA VI's launch weekend one game's posts came named
 * POLICE DOG, SIMULATION, LUCIA, ARTHURMORGAN, VERMINVIGILANTE — ten topics of one or two, none over
 * the share — while their words all said "GTA 6" or "GTA VI", and seven others were named GTA6
 * outright. The meaning vectors could not tell them apart either (a GTA post's nearest GTA neighbour
 * 0.71–0.83, an unrelated post's nearest GTA post up to 0.83).
 * So: a name at least `minNamed` posts of the list carry (normalised, `topicName`) is a topic, and a
 * post whose words or namer's guess contain it — any run of up to `maxWords` words read the same way —
 * joins it. A post mentioning several joins only the most-named one (its own name counted among
 * them, so a GTA6 post that also says "Bigfoot" stays GTA6), and one post naming two big topics never
 * fuses them; names under `minLength` letters are common words and join nothing.
 * Returns pairs (post, a post carrying the name) for `topicsOf`, which MOVES that one post into the
 * name's topic rather than merging the two: joined, a post named BULL that said "GTA 6" pulled every
 * BULL post with it, and over the scroll's week 1,777 of 3,382 members became one topic.
 * ★ AND ONLY A POST THAT IS ALONE (the owner, 2026-11-22: "how are you able to recognise whether a post
 * is a general GTA post or a specific character or meme from the game?"). A post already joined to
 * others — the same narrative, a specific name two posts share (SIMULATION, the self-aware NPC, in
 * Turkish and Spanish), the same picture (the tie cat under a Spanish and a French joke) — is a meme of
 * its own with its own share; only a one-off joke (POLICE DOG) or a plain game post folds into GTA6.
 */
export function mentionLinks(ids: readonly string[], facts: ReadonlyMap<string, TopicFacts>, rule: MentionRule): (readonly [string, string])[] {
  const holders = new Map<string, string[]>();
  for (const id of ids) {
    const key = topicName(facts.get(id)?.name ?? null);
    if (key !== null) holders.set(key, [...(holders.get(key) ?? []), id]);
  }
  const named = new Map([...holders].filter(([key, hs]) => hs.length >= rule.minNamed && key.length >= rule.minLength));
  if (named.size === 0) return [];
  const pairs: (readonly [string, string])[] = [];
  for (const id of ids) {
    const f = facts.get(id);
    const own = topicName(f?.name ?? null);
    const words = (f?.words ?? '').toUpperCase().split(/[^A-Z0-9]+/).filter((w) => w !== '');
    /* Its own name, when a topic, competes too: a GTA6 post that also says "Bigfoot" stays in GTA6. */
    let best: string | null = own !== null && named.has(own) ? own : null;
    for (let i = 0; i < words.length; i += 1) {
      for (let n = 1; n <= rule.maxWords && i + n <= words.length; n += 1) {
        const key = topicName(words.slice(i, i + n).join(' '));
        if (key === null || !named.has(key)) continue;
        const size = (named.get(key) as string[]).length;
        const bestSize = best === null ? -1 : (named.get(best) as string[]).length;
        /* A tie keeps what it has: its own name first, else the first name read. */
        if (size > bestSize) best = key;
      }
    }
    const to = best === null || best === own ? undefined : (named.get(best) as string[])[0];
    if (to !== undefined && to !== id) pairs.push([id, to]);
  }
  return pairs;
}

/**
 * Each post's topic id: posts linked by a shared story, a shared name, or a pair in `alike`
 * (meaning vectors or pictures over their bars) are one topic. A post linked to nothing is its own
 * topic. Then each pair in `moves` (`mentionLinks`) puts its first post, when it is still alone, into
 * its second's topic.
 */
export function topicsOf(
  ids: readonly string[],
  facts: ReadonlyMap<string, TopicFacts>,
  alike: readonly (readonly [string, string])[],
  moves: readonly (readonly [string, string])[] = [],
): ReadonlyMap<string, string> {
  const parent = new Map(ids.map((id) => [id, id] as const));
  const find = (id: string): string => {
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root) ?? root;
    parent.set(id, root);
    return root;
  };
  const join = (a: string, b: string): void => {
    if (!parent.has(a) || !parent.has(b)) return;
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(rb, ra);
  };
  const firstBy = new Map<string, string>();
  for (const id of ids) {
    const f = facts.get(id);
    const name = topicName(f?.name ?? null);
    const keys = [...(f?.storyId == null ? [] : [`story:${f.storyId}`]), ...(name === null ? [] : [`name:${name}`])];
    for (const key of keys) {
      const first = firstBy.get(key);
      if (first === undefined) firstBy.set(key, id);
      else join(first, id);
    }
  }
  for (const [a, b] of alike) join(a, b);
  const out = new Map(ids.map((id) => [id, find(id)] as const));
  /* ★ Only a post that is alone moves. One already joined to others — by its narrative, a name it
     shares, the same picture — is part of a specific meme and stays there (the owner, 2026-11-22: the
     self-aware NPC, named SIMULATION in Turkish and Spanish, is its own meme, not "a GTA post"). */
  const size = new Map<string, number>();
  for (const root of out.values()) size.set(root, (size.get(root) ?? 0) + 1);
  for (const [id, to] of moves) if (out.has(id) && parent.has(to) && size.get(out.get(id) as string) === 1) out.set(id, find(to));
  return out;
}

/**
 * The cards that keep a place, in their given order: strongest first, a card joins when, for every
 * rule, its group still has at most `perWindow` cards in every `window` consecutive cards of the list
 * with it in. A card of another group only spreads a group's cards apart, so admitting by strength
 * never breaks a place already given; a pass that admits nothing new ends it. No rules: every card.
 */
export function withVariety<T extends VarietyCard>(cards: readonly T[], rules: readonly ShareRule[]): T[] {
  if (rules.length === 0) return [...cards];
  const position = new Map(cards.map((c, i) => [c.id, i] as const));
  const strength = [...cards].sort((a, b) => {
    if (a.views === null || b.views === null) return a.views === null ? (b.views === null ? b.at - a.at : 1) : -1;
    return b.views - a.views || b.at - a.at;
  });
  const kept = new Set<string>();
  const fitsRule = (list: readonly T[], card: T, rule: ShareRule): boolean => {
    const group = (c: T): string => rule.groupOf.get(c.id) ?? c.id;
    const at = list.flatMap((c, i) => (group(c) === group(card) ? [i] : []));
    for (let i = 0; i + rule.perWindow < at.length; i += 1) if ((at[i + rule.perWindow] as number) - (at[i] as number) < rule.window) return false;
    return true;
  };
  const fits = (card: T): boolean => {
    const list = cards.filter((c) => kept.has(c.id) || c.id === card.id);
    return rules.every((rule) => fitsRule(list, card, rule));
  };
  let added = true;
  while (added) {
    added = false;
    for (const card of strength) {
      if (kept.has(card.id) || !fits(card)) continue;
      kept.add(card.id);
      added = true;
    }
  }
  return cards.filter((c) => kept.has(c.id)).sort((a, b) => (position.get(a.id) as number) - (position.get(b.id) as number));
}

/**
 * The short-video sources, by id. Here and not in policy: policy may not name a platform, and the
 * project service already reads each post's source. A source added later is mixed in freely until
 * it is named here.
 */
export const SHORT_VIDEO_SOURCES: ReadonlySet<string> = new Set(['tiktok', 'instagram']);

/** The coin answers that mean a coin exists for the post: proven, the board's, or same-named ones. */
const COINED: ReadonlySet<string> = new Set(['matched', 'one', 'several', 'unsure']);

/**
 * `rising.shortVideoShare`'s one group: every short video with no coin, so at most `perWindow` of
 * them stand in any `window` cards. A coined one is left out of the group, and so never held back.
 */
export function shortVideoGroup(posts: readonly { readonly id: string; readonly source: string; readonly coinKind: string | null }[]): ReadonlyMap<string, string> {
  return new Map(posts.filter((p) => SHORT_VIDEO_SOURCES.has(p.source) && !COINED.has(p.coinKind ?? '')).map((p) => [p.id, 'short video, no coin'] as const));
}

/** A post's account as a group key: the same account on the same source. */
export const accountKey = (source: string, sourceAuthorId: string): string => `${source}:${sourceAuthorId}`;

/**
 * The names and alike pairs for the posts on offer. The namer's guess and the vectors are read in
 * savepoints: a database without them (0074, 0076) gives no pairs and no guesses, and the rule then
 * goes by story and the judge's name alone, never failing the frame.
 */
export async function loadTopicLinks(
  db: Db,
  ids: readonly string[],
  sameMeaning: number,
  /** The post vectors' space (Policy.group.image.postSpace): the bar was measured in it, never across two. */
  space: string,
  /** The picture link (Policy.rising.varietyMentions.samePicture); null: none. */
  samePicture: { readonly bar: number; readonly from: number; readonly width: number } | null = null,
): Promise<{ readonly guesses: ReadonlyMap<string, string>; readonly alike: readonly (readonly [string, string])[] }> {
  if (ids.length < 2) return { guesses: new Map(), alike: [] };
  const guarded = async <R>(name: string, sql: string, params: unknown[]): Promise<R[]> => {
    let saved = true;
    try {
      await db.query(`savepoint ${name}`);
    } catch {
      saved = false;
    }
    try {
      const rows = await db.query<R & Record<string, unknown>>(sql, params);
      if (saved) await db.query(`release savepoint ${name}`);
      return rows;
    } catch (e) {
      if (saved) await db.query(`rollback to savepoint ${name}`);
      console.warn(`variety: ${name} failed: ${e instanceof Error ? e.message.slice(0, 200) : 'unknown'}`);
      return [];
    }
  };
  const guessRows = await guarded<{ item_id: string; name: string }>(
    'variety_guess',
    `select item_id, name from internal.name_guess where item_id = any($1::text[]) and rank = 1`,
    [[...ids]],
  );
  const pairRows = await guarded<{ a: string; b: string }>(
    'variety_alike',
    `select x.item_id as a, y.item_id as b
       from internal.post_embedding x
       join internal.post_embedding y on y.space = x.space and y.item_id > x.item_id
      where x.space = $3
        and x.item_id = any($1::text[]) and y.item_id = any($1::text[])
        and 1 - (x.embedding <=> y.embedding) >= $2`,
    [[...ids], sameMeaning, space],
  );
  /* The picture half alone. A post with no picture has a zero half, whose distance is NaN — and Postgres
     orders NaN above every number, so it would pass any bar and chain every words-only post into one
     topic (2026-11-22: 292 pairs among 60 cards). Only halves that hold a picture are compared. */
  const pic = (t: string): string => `subvector(${t}.embedding::vector, $3::int, $4::int)::vector`;
  const pictureRows = samePicture === null ? [] : await guarded<{ a: string; b: string }>(
    'variety_picture',
    `select x.item_id as a, y.item_id as b
       from internal.post_embedding x
       join internal.post_embedding y on y.space = x.space and y.item_id > x.item_id
      where x.space = $5
        and x.item_id = any($1::text[]) and y.item_id = any($1::text[])
        and vector_norm(${pic('x')}) > 0.1 and vector_norm(${pic('y')}) > 0.1
        and 1 - (${pic('x')} <=> ${pic('y')}) >= $2`,
    [[...ids], samePicture.bar, samePicture.from, samePicture.width, space],
  );
  return { guesses: new Map(guessRows.map((r) => [r.item_id, r.name] as const)), alike: [...pairRows, ...pictureRows].map((r) => [r.a, r.b] as const) };
}
