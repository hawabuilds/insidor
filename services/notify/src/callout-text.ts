/**
 * THE WORDS OF A PUBLIC CALLOUT: a short line about the post a coin is named after, written the way a trader
 * types on a phone, and the post's link on its own line (the owner, 2026-12-14; the rules are
 * reports/pumpfun-callouts/template-v2.md and the lessons of day-vs-cupsey.html). Used by pump-callout.ts.
 *
 * Two ways to the line, the first preferred:
 *   rewrite  a small model writes it from the facts below (OpenRouter, the key the runner's judge already uses;
 *            a few calls a day, well under a cent). It may also answer SKIP: death, violence, tragedy, politics.
 *   plain    the template — who, what the post says (its own first words, quoted), one size fact.
 *
 * ★ THE CHECK RUNS ON THE OUTPUT, AND EVERY NUMBER IN IT MUST BE OURS. `checkText` reads the finished text:
 * no banned word (anything that says a machine, an alert or Insidor wrote it; hype; our own reasoning), no
 * emoji, no multiple ("10x"), no number tacked onto the end, within the length — and every number must be
 * one of the facts given, said rounded DOWN (never up, never machine-exact), or appear in the post's own
 * words. A rewrite that fails is dropped for the plain template, which is checked the same way.
 *
 * ★ THE VIEWS ARE THE STORY'S (policy.v328). When the pushed post quotes, answers or reposts an original with more
 * views, `views` is the original's, read fresh at the push (attention.ts), and the words say whose post it is
 * ("40M views on @imadvay's original") — never as the pushed post's own count.
 *
 * ★ THE ONE PRODUCT RULE STILL HOLDS. Only facts about the world are offered to the model: who posted, what,
 * how many saw it, how old the post and the coin are, what traded, the cap our own trades show. Nothing about
 * why we pushed it (judge, model, "early", rivals) is ever in the prompt, so it cannot leak into the text.
 *
 * What breaks if changed carelessly: the number check. Loosen it and a model's invented "500K views" is posted
 * under the owner's name; tighten it past rounding and every rewrite falls back to the template.
 */

/** The facts a callout may say. Every one is a world fact; null is unknown and is never said as zero. */
export interface CalloutFacts {
  readonly symbol: string;
  /** The poster, `@handle`. */
  readonly author: string | null;
  /** The post's own words. */
  readonly excerpt: string;
  /** The post's link, without the scheme (x.com/i/status/…), or null when we cannot form one. */
  readonly link: string | null;
  /** The post's real reach: its own views, or the original's it quotes, answers or reposts when larger (attention.ts). */
  readonly views: number | null;
  /** True when `views` are the original post's, not the pushed post's own. */
  readonly viewsOfOriginal?: boolean;
  /** The original's poster, `@handle`, when `views` are the original's and we know it. */
  readonly originalAuthor?: string | null;
  readonly postAgeMinutes: number | null;
  readonly coinAgeMinutes: number | null;
  readonly volume1hUsd: number | null;
  /** Confirmation only: the cap our own trades showed at the push, and how long ago that was. */
  readonly fromCapUsd: number | null;
  readonly fromMinutesAgo: number | null;
  /** Confirmation only: the cap now, by the same measure. */
  readonly capNowUsd: number | null;
}

/* ── numbers, said as a person says them: rounded down ─────────────────── */

/** 311,402 → "311K"; 1,234,567 → "1.2M"; 847 → "840". Always down. */
export function roundDown(n: number): string {
  if (n >= 1e9) return `${Math.floor(n / 1e8) / 10}B`;
  if (n >= 1e6) return `${Math.floor(n / 1e5) / 10}M`;
  if (n >= 1e3) return `${Math.floor(n / 1e3)}K`;
  if (n >= 100) return String(Math.floor(n / 10) * 10);
  return String(Math.floor(n));
}

const usd = (n: number): string => `$${roundDown(n)}`;

/** A span of minutes as people say it: "12 min", "3h", "2 days". */
export function span(minutes: number): string {
  if (minutes < 60) return `${Math.max(1, Math.floor(minutes))} min`;
  if (minutes < 48 * 60) return `${Math.floor(minutes / 60)}h`;
  return `${Math.floor(minutes / 1440)} days`;
}

/* ── the topics never called out ──────────────────────────────────────── */

const SENSITIVE = /\b(died|dies|dead|death|deaths|killed|kills?|killing|murder\w*|shooting|shot dead|stabb?\w*|terror\w*|attack(ed|s)?|bomb\w*|massacre|suicide|funeral|rip|r\.i\.p|tragedy|tragic|victims?|hostages?|genocide|war|invasion|election\w*|president\w*|senat\w*|congress\w*|parliament\w*|minister|democrat\w*|republican\w*|trump\w*|biden|kamala|harris|vance|maga|vote|voting|campaign|politic\w*|gop|white house)\b/i;

/** Whether the post is about death, violence, tragedy or politics: such posts are never called out. */
export function sensitiveTopic(text: string): boolean {
  return SENSITIVE.test(text);
}

/* ── the output check ─────────────────────────────────────────────────── */

const BANNED = /\b(auto\w*|bots?|alert\w*|insid[oe]r\w*|signal\w*|algo\w*|scanner|sniper\w*|notif\w*|push(ed|es)?|picked|pick|judge\w*|model|memeable|score\w*|apes?|aped|moon\w*|gems?|lfg|wagmi|ngmi|send it|nfa|dyor|bullish|degen\w*|rocket\w*|easy|guaranteed|next \w+ ?x)\b/i;
const MULTIPLE = /\b\d+(\.\d+)?\s?x\b/i;
const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}]/u;
const NUMBER = /(\d+(?:[.,]\d+)*)\s*([kmb](?![a-z]))?/gi;

/** Every number in a text, as a value ("1.2M" → 1,200,000), with @handles and links taken out first. */
export function numbersIn(text: string): readonly number[] {
  const clean = text.replace(/@\w+/g, ' ').replace(/\b(?:https?:\/\/)?(?:[\w-]+\.)+[a-z]{2,}\/\S*/gi, ' ').replace(/\$[A-Za-z]\w*/g, ' ');
  const out: number[] = [];
  for (const m of clean.matchAll(NUMBER)) {
    const raw = (m[1] ?? '').replace(/,(?=\d{3}\b)/g, '');
    const v = Number(raw.replace(',', '.'));
    if (!Number.isFinite(v)) continue;
    const mult = { k: 1e3, m: 1e6, b: 1e9 }[(m[2] ?? '').toLowerCase() as 'k' | 'm' | 'b'] ?? 1;
    out.push(v * mult);
  }
  return out;
}

/** The fact values a number may stand for (each said rounded down), from the facts given. */
function factValues(f: CalloutFacts): readonly number[] {
  const v: number[] = [];
  for (const n of [f.views, f.volume1hUsd, f.fromCapUsd, f.capNowUsd]) if (n !== null && n > 0) v.push(n);
  for (const m of [f.postAgeMinutes, f.coinAgeMinutes, f.fromMinutesAgo]) {
    if (m === null || m < 0) continue;
    v.push(m);
    if (m >= 60) v.push(m / 60);
    if (m >= 1440) v.push(m / 1440);
  }
  return v;
}

/** A said number stands for a fact if it is that fact rounded down (at most 20% under it; whole and small: exact). */
function standsFor(said: number, fact: number): boolean {
  if (said > fact + 1e-9) return false;
  if (fact < 10) return Math.floor(fact) === said;
  return said >= fact * 0.8;
}

/** Why a finished callout may not be posted; null when it may. */
export function checkText(text: string, f: CalloutFacts, maxChars: number, recent: readonly string[] = []): string | null {
  const lines = text.split('\n');
  const line = lines[0] ?? '';
  if (lines.length > 2 || line.trim() === '') return 'shape';
  if (lines.length === 2 && lines[1] !== f.link) return 'link';
  if (text.length > maxChars) return 'length';
  if (line.trim().length < 20) return 'too short';
  if (BANNED.test(line)) return `banned word "${BANNED.exec(line)?.[0] ?? ''}"`;
  if (MULTIPLE.test(line)) return 'a multiple';
  if (EMOJI.test(line)) return 'emoji';
  if (/[#]|https?:/i.test(line)) return 'tag or link in the line';
  if (/\d[\d.,]*\s*[kmb]?\s*[.!]?$/i.test(line.trim())) return 'ends on a number';
  const words = new Set(numbersIn(f.excerpt).map((n) => Math.round(n * 1000)));
  const facts = factValues(f);
  for (const n of numbersIn(line)) {
    if (words.has(Math.round(n * 1000))) continue;
    if (!facts.some((fact) => standsFor(n, fact))) return `number ${n} is not ours`;
  }
  const opening = (s: string) => s.toLowerCase().split(/\s+/).slice(0, 3).join(' ');
  if (recent.some((r) => opening(r) === opening(line))) return 'same opening as a recent callout';
  return null;
}

/* ── the plain template ───────────────────────────────────────────────── */

/** The post's first words, whole words only, quoted. */
function firstWords(excerpt: string, max: number): string {
  const flat = excerpt.replace(/https?:\/\/\S+/g, '').replace(/@\w+/g, '').replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{200D}#]/gu, '').replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const at = cut.lastIndexOf(' ');
  return (at > max / 2 ? cut.slice(0, at) : cut).replace(/[,.;:!?-]+$/, '');
}

/** The one size fact, in the template's order; always ends on a word. */
function sizeFact(f: CalloutFacts): string | null {
  if (f.fromCapUsd !== null && f.fromMinutesAgo !== null && f.fromMinutesAgo >= 1) return `was ${usd(f.fromCapUsd)} ${span(f.fromMinutesAgo)} ago`;
  if (f.views !== null && f.views >= 1_000) {
    if (f.viewsOfOriginal !== true) return `${roundDown(f.views)} views on it`;
    const by = f.originalAuthor ?? null;
    return `${roundDown(f.views)} views on ${by !== null && by !== f.author ? `${by}'s original` : 'the original'}`;
  }
  if (f.postAgeMinutes !== null) return `posted ${span(f.postAgeMinutes)} ago`;
  if (f.coinAgeMinutes !== null) return `coin is ${span(f.coinAgeMinutes)} old`;
  if (f.volume1hUsd !== null && f.volume1hUsd >= 1_000) return `${usd(f.volume1hUsd)} traded in the last hour`;
  return null;
}

/** The template line and link: who, what the post says, one size fact. Null when there is nothing to say. */
export function plainText(f: CalloutFacts, maxChars: number): string | null {
  const size = sizeFact(f);
  const link = f.link === null ? '' : `\n${f.link}`;
  const who = f.author ?? 'this post';
  for (const max of [70, 50, 32]) {
    const words = firstWords(f.excerpt, max).toLowerCase().replace(/"/g, "'");
    const what = words === '' ? `${who} posted it` : `${who}: "${words}"`;
    const line = size === null ? what : `${what}, ${size}`;
    if (line.length + link.length <= maxChars) return line + link;
  }
  return null;
}

/* ── the rewrite ──────────────────────────────────────────────────────── */

export interface RewriteDeps {
  readonly apiKey: string;
  readonly model: string;
  readonly fetch: typeof globalThis.fetch;
  readonly timeoutMs: number;
  readonly baseUrl?: string;
}

const RULES = `you write one short callout line for a solana memecoin, posted by a trader from their phone.
rules:
- lowercase, plain, natural word order. a fragment is fine. no full stop needed.
- say what the post is about and who posted it, and at most one size fact. facts only. write @handles exactly as given.
- use only numbers from the facts, rounded DOWN and short (311K, 1.2M, $42K). never invent or round up a number.
- never end the line on a number. never write a multiple like 10x. no emoji, no hashtags, no links, no hype, no prediction, no advice.
- never say auto, bot, alert, signal, pick, push, model, insidor, moon, gem, ape, lfg.
- open differently from the recent lines given. vary it: sometimes the subject first, sometimes the person, sometimes the news.
- at most 95 characters.
- if the post is about death, killing, violence, an attack, a war, a tragedy, or politics or a politician, answer exactly SKIP.
answer with the line only.`;

/** The model's line (no link), SKIP, or null when it could not be asked or answered nothing usable. */
export async function rewrite(f: CalloutFacts, recent: readonly string[], deps: RewriteDeps): Promise<string | 'SKIP' | null> {
  const facts: Record<string, unknown> = {
    poster: f.author,
    post: f.excerpt.slice(0, 400),
    ...(f.views === null
      ? {}
      : f.viewsOfOriginal === true
        ? { original_post: `the post this one quotes, answers or reposts${f.originalAuthor == null ? '' : `, by ${f.originalAuthor}`}`, original_post_views: roundDown(f.views) }
        : { post_views: roundDown(f.views) }),
    ...(f.postAgeMinutes === null ? {} : { post_age: span(f.postAgeMinutes) }),
    ...(f.coinAgeMinutes === null ? {} : { coin_age: span(f.coinAgeMinutes) }),
    ...(f.volume1hUsd === null ? {} : { traded_last_hour: usd(f.volume1hUsd) }),
    ...(f.fromCapUsd === null || f.fromMinutesAgo === null ? {} : { market_cap_earlier: `${usd(f.fromCapUsd)} ${span(f.fromMinutesAgo)} ago` }),
    ...(f.capNowUsd === null ? {} : { market_cap_now: usd(f.capNowUsd) }),
  };
  const examples = ['@Rainmaker1973 posted a hanging kitty video, 311K views on it', 'spacex is gifting 2M shares to kids. @altcap has the post', 'ai hacking agents got distracted playing tetris lol', 'degu caught on camera mid poop-throw, japanese post going around'];
  const user = `facts: ${JSON.stringify(facts)}\nstyle examples (do not copy): ${examples.join(' | ')}\nrecent lines (open differently): ${recent.length === 0 ? 'none' : recent.join(' | ')}`;
  try {
    const res = await deps.fetch(`${deps.baseUrl ?? 'https://openrouter.ai/api/v1'}/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${deps.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: deps.model, max_tokens: 400, temperature: 0.9, reasoning: { effort: 'low', exclude: true }, messages: [{ role: 'system', content: RULES }, { role: 'user', content: user }] }),
      signal: AbortSignal.timeout(deps.timeoutMs),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { choices?: { message?: { content?: unknown } }[] };
    const content = body.choices?.[0]?.message?.content;
    if (typeof content !== 'string') return null;
    const line = content.trim().split('\n')[0]?.trim().replace(/^["'“]|["'”]$/g, '') ?? '';
    if (/^skip\.?$/i.test(line)) return 'SKIP';
    return line === '' ? null : line;
  } catch {
    return null;
  }
}

export interface ComposedText {
  readonly text: string;
  readonly source: 'rewrite' | 'plain';
  /** Why the rewrite was not used, when it was not. */
  readonly why: string | null;
}

/**
 * The callout to post: the rewrite when it passes the check, else the plain template when it does; 'skip' when
 * the post is a topic never called out; null when neither passes.
 */
export async function composeText(f: CalloutFacts, recent: readonly string[], maxChars: number, deps: RewriteDeps | null): Promise<ComposedText | 'skip' | null> {
  if (sensitiveTopic(f.excerpt)) return 'skip';
  const link = f.link === null ? '' : `\n${f.link}`;
  let why: string | null = 'no model key';
  if (deps !== null) {
    const line = await rewrite(f, recent, deps);
    if (line === 'SKIP') return 'skip';
    if (line === null) why = 'the model did not answer';
    else {
      const text = line + link;
      why = checkText(text, f, maxChars, recent);
      if (why === null) return { text, source: 'rewrite', why: null };
    }
  }
  const plain = plainText(f, maxChars);
  if (plain !== null && checkText(plain, f, maxChars) === null) return { text: plain, source: 'plain', why };
  return null;
}
