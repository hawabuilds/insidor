/**
 * Prompts are FILES, never inline strings.
 *
 * Three reasons, and the third is the one that pays:
 *   - a prompt in a template literal cannot be diffed, reviewed or shown to
 *     someone who does not read code, and the people best placed to improve it
 *     are exactly those people;
 *   - the same text is the instruction sheet a human labeller works from, which
 *     is what keeps a model's labels and a person's labels commensurable;
 *   - it survives the model. When this stage becomes a trained classifier, the
 *     prompt text remains the definition of what the label MEANS.
 *
 * Each prompt is hashed at load, and the hash goes into the decider string on
 * every Decision this judge contributes to. Without it, a prompt edit is
 * invisible in the log and every judgement before and after it looks alike.
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const PROMPT_DIR = join(import.meta.dirname, '..', 'prompts');

export const PROMPT_NAMES = ['system', 'coinability-core', 'subject-vs-story'] as const;
/** The single-post question the feed asks: a set of its own, hashed apart. See POST_PROMPT_SET_SHA. */
export const POST_PROMPT_NAMES = ['post-system', 'post-coinability'] as const;
/** The feed's second question: which kind of post this is, so marketing, sport, fandom and showbiz are held back. */
export const VETO_PROMPT_NAMES = ['post-veto-system', 'post-veto'] as const;
/** The viral-moment question, asked only of a huge, fast post the first answer turned down (Policy.judge.viral). */
export const VIRAL_PROMPT_NAMES = ['post-viral-system', 'post-viral'] as const;
/** Porn and sexual content, asked one post a call so each picture sits beside its own words (Policy.judge.adult). */
export const ADULT_PROMPT_NAMES = ['post-adult-system', 'post-adult'] as const;
export type PromptName = (typeof PROMPT_NAMES)[number] | (typeof POST_PROMPT_NAMES)[number] | (typeof VETO_PROMPT_NAMES)[number] | (typeof VIRAL_PROMPT_NAMES)[number] | (typeof ADULT_PROMPT_NAMES)[number];

export interface Prompt {
  readonly name: PromptName;
  readonly text: string;
  /** First 8 hex characters of the sha256. Enough to name a version in a log. */
  readonly sha: string;
}

function load(name: PromptName): Prompt {
  const text = readFileSync(join(PROMPT_DIR, `${name}.txt`), 'utf8');
  const sha = createHash('sha256').update(text).digest('hex').slice(0, 8);
  return { name, text, sha };
}

/** Read once at module load. A prompt that changes mid-run is unauditable. */
export const PROMPTS: Readonly<Record<PromptName, Prompt>> = Object.freeze({
  system: load('system'),
  'coinability-core': load('coinability-core'),
  'subject-vs-story': load('subject-vs-story'),
  'post-system': load('post-system'),
  'post-coinability': load('post-coinability'),
  'post-veto-system': load('post-veto-system'),
  'post-veto': load('post-veto'),
  'post-viral-system': load('post-viral-system'),
  'post-viral': load('post-viral'),
  'post-adult-system': load('post-adult-system'),
  'post-adult': load('post-adult'),
});

/**
 * One hash over all three, in a fixed order. This is what identifies the
 * instruction set in the decision log — a change to any file changes it.
 */
export const PROMPT_SET_SHA: string = createHash('sha256')
  .update(PROMPT_NAMES.map((n) => PROMPTS[n].sha).join('|'))
  .digest('hex')
  .slice(0, 8);

/**
 * ★ THE FEED'S OWN QUESTION, HASHED APART. The set above asks whether a GROUP of posts shares
 * one subject, and leans hard on "no subject" — right for a narrative, wrong for one post, where
 * it turned down most of the owner's real coined posts (4 of 41 passed). The feed asks of one post
 * whether people could make a coin about it, from the owner's coined-post profile. A set of its
 * own, so a post's answer names which question it answered and the narrative judge is untouched.
 */
export const POST_PROMPT_SET_SHA: string = createHash('sha256')
  .update(POST_PROMPT_NAMES.map((n) => PROMPTS[n].sha).join('|'))
  .digest('hex')
  .slice(0, 8);

/** The kind question's own hash: an answer to it is never mistaken for the coinability answer. */
export const VETO_PROMPT_SET_SHA: string = createHash('sha256')
  .update(VETO_PROMPT_NAMES.map((n) => PROMPTS[n].sha).join('|'))
  .digest('hex')
  .slice(0, 8);

/** The viral-moment question's own hash, apart from the post and kind questions' for the same reason. */
export const VIRAL_PROMPT_SET_SHA: string = createHash('sha256')
  .update(VIRAL_PROMPT_NAMES.map((n) => PROMPTS[n].sha).join('|'))
  .digest('hex')
  .slice(0, 8);

/** The adult question's own hash: an ADULT answer names the exact wording that gave it. */
export const ADULT_PROMPT_SET_SHA: string = createHash('sha256')
  .update(ADULT_PROMPT_NAMES.map((n) => PROMPTS[n].sha).join('|'))
  .digest('hex')
  .slice(0, 8);

/**
 * The same-subject question GROUP asks about a borderline pair of pictures. Kept OUT of the
 * prompt set above, on purpose: the set's hash is in the id of every coinability judgement,
 * and adding an unrelated prompt to it would make every judgement after this look like it
 * came from a different instruction set. This one has its own hash, carried on every answer.
 */
const sameSubjectText = readFileSync(join(PROMPT_DIR, 'same-subject.txt'), 'utf8');
export const SAME_SUBJECT_PROMPT = Object.freeze({
  text: sameSubjectText,
  sha: createHash('sha256').update(sameSubjectText).digest('hex').slice(0, 8),
});

/**
 * The same-character question the narratives pass asks about a post whose picture is like a
 * narrative's but under the same-picture bar (Policy.narrative.archive.character, policy.v264):
 * the same made-up or meme character in a new scene? Apart from the same-subject wording above on
 * purpose: that one counts the same real person and a recoloured photo as the same subject, which is
 * right for a borderline copy and wrong here (a Trump photo is in hundreds of narratives). Its own
 * hash goes on every stored answer (internal.image_pair_check), so the two never share a cached yes.
 */
const sameCharacterText = readFileSync(join(PROMPT_DIR, 'same-character.txt'), 'utf8');
export const SAME_CHARACTER_PROMPT = Object.freeze({
  text: sameCharacterText,
  sha: createHash('sha256').update(sameCharacterText).digest('hex').slice(0, 8),
});

/**
 * The narrative review (Policy.narrative.review, policy.v278): a narrative's posts read together, its
 * character and event named, the posts about something else listed, a title written and the group called
 * a meme or news. And its pair question: two narratives, the same character AND the same event? Apart from
 * the same-character words above: those count only made-up characters and never a real person, and a
 * narrative about a real person's story must still be read as one. Each has its own hash, carried on every
 * stored verdict (internal.narrative_post_review, internal.narrative_merge_check).
 */
const narrativeReviewText = readFileSync(join(PROMPT_DIR, 'narrative-review.txt'), 'utf8');
export const NARRATIVE_REVIEW_PROMPT = Object.freeze({
  text: narrativeReviewText,
  sha: createHash('sha256').update(narrativeReviewText).digest('hex').slice(0, 8),
});
const sameNarrativeText = readFileSync(join(PROMPT_DIR, 'same-narrative.txt'), 'utf8');
export const SAME_NARRATIVE_PROMPT = Object.freeze({
  text: sameNarrativeText,
  sha: createHash('sha256').update(sameNarrativeText).digest('hex').slice(0, 8),
});

/**
 * Whether a coin tied to a post by its name alone is about that post: the coin's words and picture
 * beside the post's (the open model's `openCoinPostCheck`, store 0151). A TEMPLATE, apart from the
 * picture-only question above on purpose: shown only two pictures, the model turned down every
 * cartoon of the post's subject (29 Oct: every Mbappe coin); with the coin's name, description and
 * linked post it kept them and still rejected the common-word coins. Its hash is over the template
 * and goes on every stored answer, so a row says which wording it answered.
 */
const coinPostText = readFileSync(join(PROMPT_DIR, 'coin-post-subject.txt'), 'utf8');
export const COIN_POST_PROMPT = Object.freeze({
  text: coinPostText,
  sha: createHash('sha256').update(coinPostText).digest('hex').slice(0, 8),
});

/**
 * The same question for a post with no picture, only words (policy.v324; the owner, 2026-12-14, after $Solve: a
 * 1.2M-view text post whose coin ran 10x was never asked, because the question above needs the post's picture).
 * Its own file and hash, not a branch of the template above: answers to it carry their own prompt id, so the
 * readers that drop a coin on "no" can leave these out (store repo coin-post-check.ts `refused`) — a words-only
 * "no" only keeps a coin from the older-coin news push, it never takes a coin off a card.
 */
const coinPostWordsText = readFileSync(join(PROMPT_DIR, 'coin-post-words.txt'), 'utf8');
export const COIN_POST_WORDS_PROMPT = Object.freeze({
  text: coinPostWordsText,
  sha: createHash('sha256').update(coinPostWordsText).digest('hex').slice(0, 8),
});

/**
 * The words that introduce the owner's labelled posts when they ride along with the post question
 * as precedent (client.ts `buildRequestBody`). Kept out of the post prompt set, like the
 * same-subject prompt: its hash is folded into the post question's id only when precedents are on
 * (index.ts `promptFor`), so turning them on or editing these words files every answer after it
 * under a new id, and turning them off returns to the rules' own id.
 */
const precedentsText = readFileSync(join(PROMPT_DIR, 'post-precedents.txt'), 'utf8');
export const PRECEDENTS_PROMPT = Object.freeze({
  text: precedentsText,
  sha: createHash('sha256').update(precedentsText).digest('hex').slice(0, 8),
});

/**
 * The words for a post a huge account has just shared (JudgeSubject.sharedBy, Policy.judge.resurface),
 * filled in per post by client.ts `sharedLine` and sent inside that post's story only. Kept out of
 * the post prompt set, like the precedents' words, so that every other post's answer keeps its id;
 * the answers given with it are filed under the post question's own ids, and this hash is recorded
 * with each ask (internal.resurfacing, 0139) — editing these words is visible there, not in the
 * prompt id.
 */
const sharedText = readFileSync(join(PROMPT_DIR, 'post-shared.txt'), 'utf8').trim();
export const SHARED_PROMPT = Object.freeze({
  text: sharedText,
  sha: createHash('sha256').update(sharedText).digest('hex').slice(0, 8),
});
