/**
 * `node --env-file=.env.local --experimental-strip-types tools/character-replay.ts [--from <iso>] [--to <iso>] [--cap-usd <n>] [--out <file>]`
 *
 * THE SAME-CHARACTER JOIN, REPLAYED (policy.v264 `narrative.archive.character`). A For You post the judge
 * passed, in no narrative, whose picture is like an open narrative's picture but under the archive's
 * same-picture bar, is asked of the open model: is this the same made-up or meme character? A yes (for
 * both pictures, when the narrative has a second one in the band) puts the post in that narrative, and the
 * narrative's link and picture coins whose own picture is the character too become the post's candidates.
 *
 * Why it exists: $hello (死ねにちわー, 2Lw9FQ…) launched 14 Nov on the bald CGI man the "Meme Man Goes Viral
 * on Japanese X" narrative was about, tied to it by link and picture at $4k. Then the man came back on For
 * You in five new scenes (18-26 Nov, 82k-330k views each); the judge named each by its scene (SUICA,
 * THUMBSUP, RAKUSHI, SWIMMER, KUYASHII), the pictures were 0.63-0.90 alike (the bar is 0.97), so none
 * joined, none was tied to $hello, and the coin ran from $36k to $690k with no card ever showing it.
 *
 * The rule replayed, per post at the time it was first on For You (T):
 *   narratives  open, shown, made by T; each one's pictures are its posts' that joined by T
 *   band        the post's best picture likeness with each narrative; any at `archive.pictureBar` or over
 *               and the post would join by picture already (skipped); the `narrativesPerPost` best in
 *               [`character.floor`, pictureBar) are asked, best first, with the narrative's next distinct
 *               picture in the band too; the first narrative all of whose asked pictures say yes is joined
 *   coins       the joined narrative's posts' candidates by T with a link or picture tie, each asked
 *               against the post's picture (no readable coin picture: kept on a picture tie only), and its
 *               cap at T (our hourly candle's close) and highest close after, within a week
 *
 * ★ IT PAYS. Each question is one call to the router's open model (about $0.0002). The answers are kept
 * in a file beside the output, keyed by the prompt's version, so a second run asks nothing already asked.
 * Stops at `--cap-usd`, and at once on a 402.
 *
 * ★ WHAT IT CANNOT SEE. Narrative membership is today's minus later joins, not exactly the membership at
 * T. The live join also runs on groups the regroup made and on good posts that were never on For You;
 * this replays For You's posts only. The pick rule is not run here: the cap at T says whether the coin was
 * over the $15k floor (the $hello posts were put through core `pickOneCoin` by hand: picked each time).
 *
 * What breaks if changed carelessly: the time cut. A narrative or picture that joined after T makes a
 * join that could not have happened then.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';

import { DEFAULT_POLICY } from '../contracts/src/policy.ts';
import { createPool, DB_ROLE } from '../store/src/index.ts';

const arg = (name: string, d: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1]! : d;
};
const FROM = arg('from', '2026-11-14T00:00:00Z');
const TO = arg('to', '2026-11-26T18:00:00Z');
const CAP_USD = Number(arg('cap-usd', '0.8'));
const OUT = arg('out', 'reports/character-replay-2026-11-26.md');
const ANSWERS = OUT.replace(/\.md$/, '.answers.json');
const MODEL = 'nvidia/nemotron-3.5-super-vl';
const SPACE = DEFAULT_POLICY.group.image.space;
const C = DEFAULT_POLICY.narrative.archive.character;
const BAR = DEFAULT_POLICY.narrative.archive.pictureBar;
const SAME_PICTURE = DEFAULT_POLICY.narrative.archive.samePicture;
const SUPPLY = 1_000_000_000;
const PROMPT = readFileSync(new URL('../adapters/judge/anthropic/prompts/same-character.txt', import.meta.url), 'utf8');
const PROMPT_SHA = createHash('sha256').update(PROMPT).digest('hex').slice(0, 8);

type Answer = 'yes' | 'no' | 'unsure' | 'unread';
const answers: Record<string, Answer> = existsSync(ANSWERS) ? JSON.parse(readFileSync(ANSWERS, 'utf8')) : {};
let spent = 0;
let asked = 0;

const small = (u: string): string => (u.includes('pbs.twimg.com/media/') ? u.replace(/\.(jpg|png)$/, '?format=$1&name=small') : u);
const keyOf = (a: string, b: string): string => `${PROMPT_SHA}|${a < b ? `${a}|${b}` : `${b}|${a}`}`;

async function ask(a: string, b: string): Promise<Answer> {
  const key = keyOf(a, b);
  const held = answers[key];
  if (held !== undefined) return held;
  if (spent >= CAP_USD) return 'unread';
  const body = {
    model: MODEL, max_tokens: C.maxOutputTokens, temperature: 0, reasoning: { enabled: false }, response_format: { type: 'json_object' }, usage: { include: true },
    messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: small(a) } }, { type: 'image_url', image_url: { url: small(b) } }, { type: 'text', text: PROMPT }] }],
  };
  let out: Answer = 'unread';
  for (let k = 0; k < 2 && out === 'unread'; k += 1) {
    const r = await fetch('https://openrouter.ai/api/v1/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env['OPENROUTER_API_KEY']}` }, body: JSON.stringify(body) });
    if (r.status === 402) throw new Error('402: credits gone, stopped');
    const j = (await r.json().catch(() => null)) as { usage?: { cost?: number }; choices?: { message?: { content?: string } }[] } | null;
    spent += j?.usage?.cost ?? 0;
    const m = (j?.choices?.[0]?.message?.content ?? '').match(/"answer"\s*:\s*"(yes|no|unsure)"/);
    if (m) out = m[1] as Answer;
  }
  asked += 1;
  answers[key] = out;
  if (asked % 20 === 0) writeFileSync(ANSWERS, JSON.stringify(answers));
  return out;
}

/** Each question at most once, eight at a time. */
async function askAll(pairs: readonly (readonly [string, string])[]): Promise<void> {
  const todo = [...new Map(pairs.map(([a, b]) => [keyOf(a, b), [a, b] as const])).values()].filter(([a, b]) => answers[keyOf(a, b)] === undefined);
  let next = 0;
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (next < todo.length && spent < CAP_USD) {
      const [a, b] = todo[next++]!;
      await ask(a, b);
    }
  }));
}

const parse = (s: string): Float32Array => Float32Array.from(JSON.parse(s) as number[]);
const dot = (a: Float32Array, b: Float32Array): number => {
  let s = 0;
  for (let i = 0; i < a.length; i += 1) s += a[i]! * b[i]!;
  return s;
};

async function main(): Promise<void> {
  const pool = createPool(DB_ROLE.internal, { applicationName: 'character-replay', statementTimeoutMs: 120_000 } as never);
  /* Each read on its own: the questions take many minutes, and the pooler drops a connection held idle that long. */
  (pool as unknown as { on(e: 'error', f: () => void): void }).on('error', () => undefined);
  const q = async <T,>(sql: string, params: unknown[] = []): Promise<T[]> => {
    for (let k = 0; ; k += 1) {
      try {
        return (await pool.query(sql, params)).rows as T[];
      } catch (e) {
        if (k >= 3) throw e;
        await new Promise((r) => setTimeout(r, 2_000 * (k + 1)));
      }
    }
  };

  const posts = await q<{ item_id: string; shown: Date; body: string | null }>(
    `select distinct on (f.item_id) f.item_id, f.first_shown_at as shown, left(i.body, 90) as body
       from public.feed_post f join public.item i using (item_id)
      where f.feed_id = 'fyp' and f.first_shown_at >= $1 and f.first_shown_at < $2
        and exists (select 1 from internal.post_judgement j where j.item_id = f.item_id and j.coinable)
        and not exists (select 1 from internal.narrative_member m where m.item_id = f.item_id)
      order by f.item_id, f.first_shown_at`, [FROM, TO]);
  const narratives = await q<{ narrative_id: string; created_at: Date; title: string | null }>(`select narrative_id, created_at, title from internal.narrative where state = 'open' and shown`);
  const titleOf = new Map(narratives.map((n) => [n.narrative_id, n.title ?? n.narrative_id] as const));
  const createdOf = new Map(narratives.map((n) => [n.narrative_id, n.created_at.getTime()] as const));
  const members = await q<{ narrative_id: string; item_id: string; joined_at: Date }>(
    `select m.narrative_id, m.item_id, m.joined_at from internal.narrative_member m join internal.narrative n using (narrative_id) where n.state = 'open' and n.shown`);
  async function vectors(ids: string[]): Promise<Map<string, { uri: string; v: Float32Array }>> {
    const out = new Map<string, { uri: string; v: Float32Array }>();
    for (let i = 0; i < ids.length; i += 1000) {
      for (const r of await q<{ subject_id: string; uri: string; v: string }>(
        `select distinct on (subject_id) subject_id, uri, embedding::text as v from internal.image_embedding where subject_kind = 'item' and space = $2 and subject_id = any($1) order by subject_id, uri`,
        [ids.slice(i, i + 1000), SPACE])) out.set(r.subject_id, { uri: r.uri, v: parse(r.v) });
    }
    return out;
  }
  const mv = await vectors([...new Set(members.map((m) => m.item_id))]);
  const pv = await vectors(posts.map((p) => p.item_id));
  console.error(`posts ${posts.length} (${pv.size} with a picture), narrative pictures ${mv.size}`);

  /* Each post's questions, against the narratives as they stood at its T. */
  type Ask = { narrative: string; score: number; pictures: string[] };
  type Plan = { post: (typeof posts)[number]; uri: string; asks: Ask[] };
  const plans: Plan[] = [];
  const perDay = new Map<string, number>();
  let skippedSame = 0;
  for (const p of [...posts].sort((a, b) => a.shown.getTime() - b.shown.getTime())) {
    const v = pv.get(p.item_id);
    if (v === undefined) continue;
    const T = p.shown.getTime();
    const by = new Map<string, { s: number; uri: string; v: Float32Array }[]>();
    for (const m of members) {
      if (m.joined_at.getTime() > T || (createdOf.get(m.narrative_id) ?? Infinity) > T) continue;
      const w = mv.get(m.item_id);
      if (w === undefined) continue;
      by.set(m.narrative_id, [...(by.get(m.narrative_id) ?? []), { s: dot(v.v, w.v), uri: w.uri, v: w.v }]);
    }
    if ([...by.values()].some((l) => l.some((x) => x.s >= BAR))) { skippedSame += 1; continue; }
    const asks: Ask[] = [];
    for (const [id, list] of by) {
      const sorted = [...list].sort((x, y) => y.s - x.s);
      const top = sorted[0]!;
      if (top.s < C.floor) continue;
      /* The narrative's next distinct picture (the archive keeps pictures under `samePicture` to each other). */
      const second = sorted.find((x) => x.uri !== top.uri && dot(x.v, top.v) < SAME_PICTURE && x.s >= C.floor);
      asks.push({ narrative: id, score: top.s, pictures: second === undefined ? [top.uri] : [top.uri, second.uri] });
    }
    asks.sort((x, y) => y.score - x.score);
    const chosen = asks.slice(0, C.narrativesPerPost);
    if (chosen.length === 0) continue;
    const day = p.shown.toISOString().slice(0, 10);
    perDay.set(day, (perDay.get(day) ?? 0) + chosen.reduce((n, a) => n + a.pictures.length, 0));
    plans.push({ post: p, uri: v.uri, asks: chosen });
  }
  const planned = plans.flatMap((p) => p.asks.flatMap((a) => a.pictures.map((m) => [p.uri, m] as const)));
  console.error(`questions planned: ${planned.length}`);
  await askAll(planned);
  const joins = plans.flatMap((p) => {
    const a = p.asks.find((x) => x.pictures.every((m) => answers[keyOf(p.uri, m)] === 'yes'));
    return a === undefined ? [] : [{ plan: p, ask: a }];
  });

  /* The coins each join would hand the post: its narrative's link and picture candidates by T, the coin's own picture asked. */
  type Coin = { address: string; symbol: string | null; ties: string[]; logo: string | null };
  const coinsOf = new Map<number, Coin[]>();
  for (const [i, j] of joins.entries()) {
    coinsOf.set(i, await q<Coin>(
      `select distinct on (c.address) c.address, a.symbol, array(select jsonb_array_elements_text(c.evidence -> 'ties')) as ties,
              (select e.uri from internal.image_embedding e where e.subject_kind = 'asset' and e.subject_id = 'solana:' || c.address and e.space = $3 order by e.uri limit 1) as logo
         from internal.one_coin_candidate c join internal.narrative_member m on m.item_id = c.item_id left join public.asset a on a.address = c.address
        where m.narrative_id = $1 and m.joined_at <= $2 and c.found_at <= $2 and (c.evidence -> 'ties') ?| array['link', 'picture']`,
      [j.ask.narrative, j.plan.post.shown.toISOString(), SPACE]));
  }
  await askAll(joins.flatMap((j, i) => (coinsOf.get(i) ?? []).flatMap((c) => (c.logo === null ? [] : [[j.plan.uri, c.logo] as const]))));
  writeFileSync(ANSWERS, JSON.stringify(answers));

  const lines: string[] = [];
  let handed = 0;
  for (const [i, j] of joins.entries()) {
    const T = j.plan.post.shown.toISOString();
    const caps: string[] = [];
    for (const c of coinsOf.get(i) ?? []) {
      const a = c.logo === null ? 'unread' : answers[keyOf(j.plan.uri, c.logo)] ?? 'unread';
      if (!(a === 'yes' || ((a === 'unread' || a === 'unsure') && c.ties.includes('picture')))) continue;
      handed += 1;
      const k = await q<{ at: number | null; peak: number | null; peak_at: Date | null }>(
        `with h as (select k.bucket, k.c * ${SUPPLY} as c from internal.coin_candle_1h k join internal.chart_coin cc on cc.id = k.coin_id where cc.address = $1)
         select (select c from h where bucket <= $2 order by bucket desc limit 1) as at,
                (select max(c) from h where bucket > $2 and bucket <= $2::timestamptz + interval '7 days') as peak,
                (select bucket from h where bucket > $2 and bucket <= $2::timestamptz + interval '7 days' order by c desc limit 1) as peak_at`, [c.address, T]);
      const r = k[0];
      caps.push(`$${c.symbol ?? c.address.slice(0, 6)} (${c.ties.join('+')}${a === 'yes' ? '' : ', logo unread'}) ${r?.at == null ? 'no candle' : `$${Math.round(r.at / 1000)}k`} → ${r?.peak == null ? '—' : `peak $${Math.round(r.peak / 1000)}k ${r.peak_at?.toISOString().slice(5, 16)}`}`);
    }
    lines.push(`| ${T.slice(5, 16)} | ${j.plan.post.item_id} | ${(j.plan.post.body ?? '').replace(/\s+/g, ' ').replace(/\|/g, '/').slice(0, 60)} | ${(titleOf.get(j.ask.narrative) ?? j.ask.narrative).replace(/\|/g, '/')} | ${j.ask.score.toFixed(3)} | ${j.ask.pictures.length} | ${caps.join('; ') || '—'} |`);
  }
  await pool.end();

  const report = [
    `# Same-character join, replayed ${FROM.slice(0, 10)} – ${TO.slice(0, 10)} (prompt same-character@${PROMPT_SHA})`,
    '',
    `For You posts the judge passed, in no narrative: ${posts.length} (${pv.size} with a picture vector); ${skippedSame} already over the same-picture bar ${BAR}.`,
    `Questions asked this run: ${asked}, spent $${spent.toFixed(4)}. Floor ${C.floor}, up to ${C.narrativesPerPost} narratives a post, a second picture when the narrative has one in the band.`,
    `Questions a day (joins only; coin checks are a few more): ${[...perDay].sort().map(([d, n]) => `${d.slice(5)} ${n}`).join(', ')}`,
    `Joins: ${joins.length}. Coins handed over: ${handed}.`,
    '',
    '| first on For You | post | words | joins narrative | picture likeness | pictures asked | coins handed over: cap then → highest close within 7 days |',
    '|---|---|---|---|---|---|---|',
    ...lines,
    '',
  ].join('\n');
  writeFileSync(OUT, report);
  console.log(report);
  console.error(`picture pairs for checking by eye: ${JSON.stringify(joins.map((j) => [j.plan.post.item_id, j.plan.uri, j.ask.pictures[0], titleOf.get(j.ask.narrative)]))}`);
}

main().catch((e: unknown) => {
  writeFileSync(ANSWERS, JSON.stringify(answers));
  console.error(`character-replay failed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
