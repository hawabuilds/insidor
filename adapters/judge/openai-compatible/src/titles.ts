/**
 * THE NARRATIVE TITLER ON THE OPEN MODEL: a narrative's posts in, a short clear title out
 * (contracts ports/titles.ts; the owner, 2026-10-16: "Short clear title (cheap model)").
 *
 * Its own file, apart from questions.ts, because the other open questions re-wrap the main
 * adapter's own prompts, and this one has no main-adapter twin: there is no Anthropic call to
 * mirror (the owner: "no Anthropic at all"), so its words are written here and hashed here.
 *
 * ★ WORDS ONLY, ONE NARRATIVE A CALL. A title is about what the posts say; sending their pictures
 * would multiply a call's price by ten for a few words. One narrative a call keeps an answer from
 * being matched to the wrong narrative, and a pass asks at most Policy.narrative.title.perPass.
 *
 * ★ PRICED BEFORE, BOOKED AFTER, as questions.ts books every open question: a pessimistic estimate
 * at the host's listed prices checked against the meter before the request leaves, then the host's
 * own dollar figure (or its token counts at the listed prices). An error the host answered with a
 * status is booked at $0 and the narrative is `absent`, asked again on a later pass.
 *
 * ★ A TITLE THAT IS NOT ONE IS NOT KEPT: empty, longer than `maxTitleChars`, a hashtag, a $ticker
 * or a coin address is `absent`, and the narrative keeps its judge's name.
 *
 * ★ AND, IN THE SAME CALL, WHETHER IT IS AN ONLINE MEME WAR BETWEEN COUNTRIES (policy.v155; the
 * owner, 2026-10-23: China vs Turkey, France vs Japan). A few more words on a call already paid for,
 * rather than a second call per narrative. The answer is `fight`: two to `maxCountries` country
 * names when it is one, an empty list when it is not, and absent when the answer is not readable
 * (`cleanCountries`). Real wars, riots, politics, diplomacy and sports are said to be "no" in the
 * prompt itself, because the cost of a wrong yes is a protest shown under a meme-war banner.
 *
 * What breaks if changed carelessly: the prompt's words. They are hashed into the port id, so a
 * change files new titles under a new id — that is the point; editing them without a new hash
 * would make two wordings indistinguishable in the ledger.
 */

import { createHash } from 'node:crypto';

import type { Millis } from '@insidor/contracts';
import type { Budget, Meter, Metered, Spend } from '@insidor/contracts/ports/meter.ts';
import type { TitleOutcome, TitlePort, TitleSubject } from '@insidor/contracts/ports/titles.ts';
import { mergeSpend, metered } from '@insidor/meter';
import { BudgetRefused, VendorUnavailable } from '@insidor/vendor-kit';

import { routerFields } from './client.ts';
import type { HostModel } from './models.ts';
import { messagesReplyOf, type OpenAsk } from './questions.ts';

export const OPEN_TITLE_ENDPOINT = 'narrative-title';
/** As questions.ts: an estimate taken high, so the meter refuses before the host can overspend. */
const MARGIN = 2;

const SYSTEM = [
  'You name stories that are spreading on social media.',
  'You are given several posts about one story and the names people gave its subject.',
  'Write a short, snappy title for the story: 2 to 4 words and at most 28 characters, like a meme\'s name people would say out loud: the character\'s name (or the thing) plus the hook, for example "Pan Baobao Quits Dieting", "Paw-at-You Snow Leopard", "Drake as Captain X". Never filler such as "Goes Viral", "Spreads Online", "Meme", "Trend", "Story" or "Becomes Viral Sensation".',
  'No hashtags, no emoji, no quotation marks, no $tickers, no coin talk, no clickbait. Title case.',
  'Then say whether the posts are an online meme war: ordinary users from two or more different countries or nationalities trading memes, jokes and insults with each other on social media, for example Chinese and Turkish users roasting each other over a cartoon.',
  'A real war, battle, attack, riot, protest, election, government, law, diplomatic or trade dispute, or a sports match or rivalry is NOT an online meme war, nor is news about any of these, even when two countries are named.',
  'A meme that is simply popular in several countries is not one either: the users must be going at each other.',
  'Say yes when the posts themselves show ordinary users of one country or nationality mocking, roasting or insulting another country\'s people, flag, food or culture as memes or jokes, even when only one side is in the posts, or people of both going at each other or calling it a war between them, for example French users mocking Japanese people. A post that only mentions a country, or a guess, is a no.',
  'If it is one, list the countries whose users are fighting as plain English country names, such as "China" and "Turkey"; if not, an empty list.',
  'Answer only with JSON: {"title": "...", "meme_war": true or false, "countries": ["..."]}',
].join(' ');

export const TITLE_PROMPT_SHA = createHash('sha256').update(SYSTEM).digest('hex').slice(0, 8);

const SCHEMA = {
  type: 'object',
  properties: { title: { type: 'string' }, meme_war: { type: 'boolean' }, countries: { type: 'array', items: { type: 'string' } } },
  required: ['title', 'meme_war', 'countries'],
  additionalProperties: false,
};

/** A country name as we keep it: letters, spaces, dots and hyphens, two to this many characters. */
const MAX_COUNTRY_CHARS = 40;
const COUNTRY = /^[\p{L}][\p{L} .'-]*[\p{L}.]$/u;

export interface OpenTitlerDeps {
  readonly client: Pick<OpenAsk, 'send'>;
  readonly meter: Meter;
  readonly now: () => Millis;
  readonly model: HostModel;
  readonly vendor: string;
  readonly providers: readonly string[];
  readonly router?: boolean;
  readonly charsPerToken: number;
  readonly maxOutputTokens: number;
  readonly maxTitleChars: number;
  /** Policy.narrative.fight.maxCountries: more countries than this is read as no fight. Absent: the question's answer is not read. */
  readonly maxCountries?: number;
}

/** The user message: the posts, numbered, then the names. */
export function titleRequestText(s: TitleSubject): string {
  const posts = s.posts.map((p, i) => `${i + 1}. ${p.replace(/\s+/g, ' ').trim()}`).join('\n');
  const names = s.names.length === 0 ? '' : `\nNames people gave it: ${s.names.join(', ')}`;
  return `Posts:\n${posts}${names}`;
}

/** A model's answer as a title, or null when it is not one we would show. */
export function cleanTitle(raw: unknown, maxChars: number): string | null {
  if (typeof raw !== 'string') return null;
  const t = raw.replace(/\s+/g, ' ').replace(/^["'“”‘’]+|["'“”‘’.]+$/g, '').trim();
  if (t === '' || t.length > maxChars) return null;
  if (/[#$]|https?:\/\//i.test(t) || /[1-9A-HJ-NP-Za-km-z]{32,44}/.test(t)) return null;
  return t;
}

/**
 * The model's meme-war answer as countries: two to `maxCountries` names, each once, title-cased and
 * in alphabetical order (so "Turkey, China" and "china, turkey" are one fight); [] for a "no", or a
 * "yes" naming fewer than two or more than `maxCountries`; null when the answer is not readable.
 */
export function cleanCountries(memeWar: unknown, countries: unknown, maxCountries: number): readonly string[] | null {
  if (typeof memeWar !== 'boolean' || !Array.isArray(countries)) return null;
  if (!memeWar) return [];
  const names = new Map<string, string>();
  for (const c of countries) {
    if (typeof c !== 'string') return null;
    const t = c.replace(/\s+/g, ' ').trim();
    if (t.length < 2 || t.length > MAX_COUNTRY_CHARS || !COUNTRY.test(t)) return null;
    const cased = t.split(' ').map((w) => (w === w.toLowerCase() ? w.charAt(0).toUpperCase() + w.slice(1) : w)).join(' ');
    names.set(cased.toLowerCase(), cased);
  }
  const out = [...names.values()].sort((a, b) => a.localeCompare(b));
  return out.length >= 2 && out.length <= maxCountries ? out : [];
}

export function openTitler(deps: OpenTitlerDeps): TitlePort {
  const inP = deps.model.usdPerInputToken;
  const outP = deps.model.usdPerOutputToken;
  return {
    id: `titles:${deps.vendor}/${deps.model.id}@${TITLE_PROMPT_SHA}`,
    model: deps.model.id,

    async title(subjects: readonly TitleSubject[], _budget: Budget): Promise<Metered<readonly TitleOutcome[]>> {
      const at = deps.now();
      const spec = { vendor: deps.vendor, endpoint: OPEN_TITLE_ENDPOINT, unit: 'per-call' as const, estUnits: 1, at };
      if (inP === null || outP === null) throw new RangeError(`titles: the host lists no price for ${deps.model.id}, and an unpriced call is refused`);
      const spends: Spend[] = [];
      const out: TitleOutcome[] = [];
      for (const s of subjects) {
        const text = titleRequestText(s);
        const estimate = ((SYSTEM.length + text.length) / deps.charsPerToken * inP + deps.maxOutputTokens * outP) * MARGIN;
        const body = {
          model: deps.model.id,
          max_tokens: deps.maxOutputTokens,
          temperature: 0,
          messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: text }],
          response_format: { type: 'json_schema', json_schema: { name: 'narrative_title', strict: true, schema: SCHEMA } },
          ...routerFields(deps.router, deps.providers, deps.model.id),
        };
        const book = { [`${deps.vendor}:${OPEN_TITLE_ENDPOINT}`]: { vendor: deps.vendor, endpoint: OPEN_TITLE_ENDPOINT, unit: 'per-call' as const, usdPerUnit: estimate, unitName: 'narrative title call', measuredAt: 'estimated per call from the host model list prices' } };
        try {
          const call = await metered(deps.meter, book, spec, async () => {
            try {
              const reply = messagesReplyOf(await deps.client.send(body));
              return { value: reply as ReturnType<typeof messagesReplyOf> | null, units: 1, usdActual: reply.costUsd ?? reply.inputTokens * inP + reply.outputTokens * outP };
            } catch (error) {
              if (error instanceof VendorUnavailable && error.status !== undefined) return { value: null, units: 0, usdActual: 0 };
              throw error;
            }
          });
          spends.push(call.spend);
          const reply = call.value;
          if (reply === null) {
            out.push({ kind: 'absent', ref: s.ref, detail: 'the host refused the call' });
            continue;
          }
          const content = reply.reply['content'];
          const said = Array.isArray(content) ? String((content[0] as { text?: unknown } | undefined)?.text ?? '') : '';
          let parsed: { title?: unknown; meme_war?: unknown; countries?: unknown } = {};
          try {
            const o = JSON.parse(said) as unknown;
            parsed = typeof o === 'object' && o !== null ? (o as typeof parsed) : {};
          } catch {
            parsed = {};
          }
          const title = cleanTitle(parsed.title, deps.maxTitleChars);
          const fight = deps.maxCountries === undefined ? null : cleanCountries(parsed.meme_war, parsed.countries, deps.maxCountries);
          out.push(title === null ? { kind: 'absent', ref: s.ref, detail: 'no usable title in the answer' } : { kind: 'titled', ref: s.ref, title, ...(fight === null ? {} : { fight }) });
        } catch (error) {
          if (error instanceof BudgetRefused) throw error;
          out.push({ kind: 'absent', ref: s.ref, detail: error instanceof Error ? error.message : String(error) });
        }
      }
      return { value: out, spend: mergeSpend(spends, spec, 'per-call') };
    },
  };
}
