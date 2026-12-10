/**
 * THE OWN MODEL'S PUSH (Policy.notify.launch.modelPush, policy.v311; the owner, 2026-12-10: "lets do the whole
 * plan without the filter"): a post the judge said no to, which our own model rates memeable, is pushed when a coin
 * tied to it launches after we first held it — through the one push's own rules and screens (launch.ts).
 *
 * Why it exists: the one push reads For You's cards, and a judge-no post is never on For You, so the coins of the
 * posts behind $Jesus, $QEPE, $POLYBEAR, $GRILLBILL, $BOB and $PQC were never pushed although the model, scoring in
 * shadow, had rated each 0.85+ before its coin ran. This file finds those posts and hands launch.ts one candidate
 * per post, as a For You card would; everything after that — first pick per post, rule 2 against when we first
 * held the post, the launch age, once a coin, the launchpad, the screens, the $8K floor, the young hold — is
 * launch.ts's, unchanged, so a model post can never be pushed on easier terms than a judge-yes one.
 *
 * Its own file because it reads what For You never reads (the model's scores, the judge's answers, the coins'
 * links: granted to notify by 0225) and makes choices a card would have made for it:
 *
 *   tied      a coin is the post's when the runner's matcher tied it (one_coin_candidate), when its link names the
 *             post, or when its link names a quote or repost of the post — the coin made from someone's quote of
 *             the original is still the original's coin ($BOB's coin linked a quote of a quote).
 *   one coin  the runner's pick when it is one of them, else the biggest by cap now, then the earliest launched:
 *             one candidate per post, since the first one seen spends the post (rule 1).
 *   one story one post per story (the post it quotes or reposts, else itself), the first we held; a story pushed
 *             once (`m:<root>`) is never pushed again on another of its posts.
 *   held out  a post the owner gave any verdict on, a coin he called wrong, a post For You already shows (its
 *             card is pushed the normal way), an adult post.
 *
 * What breaks if changed carelessly: the judge's "no". A post the judge said yes to is For You's; taking it here
 * too would push it against its first sight rather than its first showing, and earlier than For You's rules allow.
 */

import { notAdult } from './adult-posts.ts';
import type { Db } from './deliver.ts';

/** The story a model push spends: the post the pushed post quotes or reposts, else the post itself. */
export const modelStoryKey = (root: string): string => `m:${root}`;

/**
 * A model post as launch.ts's pass takes it: the shape of its `Picked` (kept here, not imported, so the two files
 * never import each other), with `onForYouMs` the moment we first held the post.
 */
export interface ModelPicked {
  readonly key: string;
  readonly address: string;
  readonly ticker: string;
  readonly onForYouMs: number;
  readonly launchedMs: number | null;
  readonly capUsd: number | null;
  readonly itemId: string;
  readonly excerpt: string | null;
  readonly author: string | null;
  readonly image: string | null;
  readonly logo: string | null;
  readonly model: { readonly root: string; readonly probability: number };
}

/** One (post, coin) the model's push may make, as read. */
export interface ModelRow {
  readonly itemId: string;
  readonly root: string;
  readonly firstSeenMs: number;
  readonly probability: number;
  readonly address: string;
  readonly symbol: string | null;
  readonly launchedMs: number | null;
  /** The runner's pick for the post is this coin. */
  readonly picked: boolean;
  readonly excerpt: string | null;
  readonly author: string | null;
  readonly image: string | null;
}

/*
 * The judge-no posts of the window our model rates memeable at $2 or more, each with every coin tied to it that
 * launched after we first held it and within the late-running age ($3).
 */
const MODEL_SQL = `
  with scored as materialized (
    select s.item_id, s.probability from internal.coin_model_score s
     where s.target = 'memeable' and s.probability >= $2 and s.scored_at > now() - make_interval(secs => $1::float8 / 1000)
  ), posts as materialized (
    select i.item_id, i.source, i.source_item_id, i.first_seen_at, coalesce(i.reproduction_of, i.rebroadcast_of, i.item_id) as root,
           left(i.body, 280) as body, i.author_key, s.probability
      from scored s join public.item i on i.item_id = s.item_id
     where i.origin = 'observed' and i.first_seen_at > now() - make_interval(secs => $1::float8 / 1000) and ${notAdult('i.item_id')}
       and exists (select 1 from internal.post_judgement j where j.item_id = i.item_id and j.prompt_id not like 'post-kind%')
       and not exists (select 1 from internal.post_judgement j where j.item_id = i.item_id and j.coinable is true and j.prompt_id not like 'post-kind%')
       and not exists (select 1 from internal.owner_feedback o where o.item_id = i.item_id)
       and not exists (select 1 from public.feed_post f where f.feed_id = 'fyp' and f.item_id = i.item_id and f.withdrawn_at is null)
  ), wrong as materialized (
    select o.coin_address from internal.owner_feedback o where o.verdict = 'wrong' and o.coin_address is not null
  ), ties as (
    select p.item_id, c.address from posts p join internal.one_coin_candidate c on c.item_id = p.item_id
    union
    select p.item_id, a.address from posts p
      join internal.coin_post_link l on l.source = p.source and l.source_item_id = p.source_item_id
      join public.asset a on a.asset_key = l.asset_key
    union
    select p.item_id, a.address from posts p
      join public.item q on q.reproduction_of = p.item_id or q.rebroadcast_of = p.item_id
      join internal.coin_post_link l on l.source = q.source and l.source_item_id = q.source_item_id
      join public.asset a on a.asset_key = l.asset_key
  )
  select p.item_id as "itemId", p.root, (extract(epoch from p.first_seen_at) * 1000)::float8 as "firstSeenMs", p.probability,
         t.address, a.symbol, (extract(epoch from a.minted_at) * 1000)::float8 as "launchedMs",
         exists (select 1 from internal.post_coin_pick k where k.item_id = p.item_id and k.outcome = 'picked' and k.address = t.address) as picked,
         p.body as excerpt, case when au.handle is null then null else '@' || au.handle end as author,
         (select m ->> 'uri' from jsonb_array_elements(case when jsonb_typeof(i.media) = 'array' then i.media else '[]'::jsonb end) m limit 1) as image
    from ties t
    join posts p on p.item_id = t.item_id
    join public.item i on i.item_id = p.item_id
    join public.asset a on a.chain = 'solana' and a.address = t.address
    left join public.author au on au.author_key = p.author_key
   where a.minted_at >= p.first_seen_at and a.minted_at > now() - make_interval(secs => $3::float8 / 1000)
     and t.address not in (select w.coin_address from wrong w)`;

/** The rows, or none: before 0225's grants (or without them) the model's push is silent, as before v311. */
export async function loadModelRows(db: Db, withinMs: number, minMemeable: number, lateMs: number, log?: (msg: string, f: Record<string, unknown>) => void): Promise<readonly ModelRow[]> {
  try {
    const rows = await db.query<ModelRow>(MODEL_SQL, [withinMs, minMemeable, lateMs]);
    return rows.map((r) => ({ ...r, firstSeenMs: Number(r.firstSeenMs), probability: Number(r.probability), launchedMs: r.launchedMs === null ? null : Number(r.launchedMs), picked: r.picked === true }));
  } catch (e) {
    const code = (e as { code?: unknown }).code;
    if (code !== '42501' && code !== '42P01' && code !== '42703') throw e;
    log?.('launch: the own model\'s posts are not readable; no model push', { code });
    return [];
  }
}

const https = (v: unknown): string | null => (typeof v === 'string' && /^https:\/\/\S+$/.test(v) && v.length <= 2_000 ? v : null);

/**
 * The pure step: one candidate per post (the pick, else the biggest by cap now, then the earliest launched) and one
 * post per story (the first we held), leaving out a story already pushed and a post For You's own pass reads.
 */
export function modelPicks(rows: readonly ModelRow[], capOf: (address: string) => number | null, seen: ReadonlySet<string>, forYou: ReadonlySet<string>): ModelPicked[] {
  const byPost = new Map<string, ModelRow[]>();
  for (const r of rows) {
    if (forYou.has(r.itemId) || seen.has(modelStoryKey(r.root))) continue;
    byPost.set(r.itemId, [...(byPost.get(r.itemId) ?? []), r]);
  }
  const rank = (a: ModelRow, b: ModelRow): number => {
    if (a.picked !== b.picked) return a.picked ? -1 : 1;
    const ca = capOf(a.address) ?? -1;
    const cb = capOf(b.address) ?? -1;
    if (ca !== cb) return cb - ca;
    return (a.launchedMs ?? Infinity) - (b.launchedMs ?? Infinity) || a.address.localeCompare(b.address);
  };
  const chosen = [...byPost.values()].map((list) => [...list].sort(rank)[0]!);
  const byStory = new Map<string, ModelRow>();
  for (const r of chosen) {
    const had = byStory.get(r.root);
    if (had === undefined || r.firstSeenMs < had.firstSeenMs || (r.firstSeenMs === had.firstSeenMs && r.itemId < had.itemId)) byStory.set(r.root, r);
  }
  return [...byStory.values()].map((r) => ({
    key: `p:${r.itemId}`, address: r.address, ticker: r.symbol ?? '', onForYouMs: r.firstSeenMs, launchedMs: r.launchedMs,
    capUsd: null, itemId: r.itemId, excerpt: r.excerpt, author: r.author, image: https(r.image), logo: null,
    model: { root: r.root, probability: r.probability },
  }));
}

/** The push recorded for the projector (0225): the post stays on For You while it is news. Once per post. */
export async function recordModelPush(db: Db, itemId: string, address: string, probability: number): Promise<void> {
  await db.query('insert into internal.model_push (item_id, address, probability) values ($1, $2, $3) on conflict (item_id) do nothing', [itemId, address, probability]);
}
