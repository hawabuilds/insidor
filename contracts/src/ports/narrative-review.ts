/**
 * THE NARRATIVE REVIEW'S PORT (Policy.narrative.review, policy.v278): a narrative's posts read together,
 * and two narratives compared, by a model that sees words and pictures.
 *
 * Its own port, apart from the titler's (ports/titles.ts) and the judge's, because it is a different
 * question with a different reader: the titler reads a few posts' words and names a story; this reads the
 * posts with their pictures and says which of them do not belong, which decides membership, and it runs
 * on a model the policy names by role. Folding it into the titler would move that prompt's hash and the
 * titler's cheap model would have to read pictures.
 *
 * Nothing here names a provider or a model. Each answer is one of: an answer, or null when the call
 * could not be made or answered usably (no money, an unreadable reply). A host error is THROWN after it is
 * booked, so the runner can tell "the host is down" (try again later) from "no usable answer".
 *
 * What breaks if changed carelessly: the refs. Posts go as `P1`, `P2`… and an outlier comes back by its
 * ref, never by position; a ref the call did not send is ignored.
 */

import type { Budget, Metered } from './meter.ts';

export interface ReviewPost {
  /** `P1`, `P2`…: unique within a call. */
  readonly ref: string;
  readonly text: string;
  /** The post's picture address as stored, or null for a post with none. */
  readonly pictureUri: string | null;
}

export interface NarrativeReviewAnswer {
  readonly character: string | null;
  readonly event: string | null;
  readonly title: string | null;
  readonly kind: 'meme' | 'news' | null;
  /** Refs of the posts the model says are about something else. */
  readonly outliers: readonly string[];
}

export interface NarrativeSide {
  readonly character: string | null;
  readonly event: string | null;
  readonly title: string | null;
  readonly posts: readonly ReviewPost[];
}

export type SameNarrativeAnswer = 'yes' | 'no' | 'unsure';

export interface NarrativeReviewPort {
  /** 'narrative-review:<vendor>/<model>@<prompt sha>', the id every stored verdict carries. */
  readonly id: string;
  /** The ledger's vendor and endpoints, so the runner can count the day's calls. */
  readonly vendor: string;
  readonly reviewEndpoint: string;
  readonly sameEndpoint: string;
  review(posts: readonly ReviewPost[], budget: Budget): Promise<Metered<NarrativeReviewAnswer | null>>;
  same(a: NarrativeSide, b: NarrativeSide, budget: Budget): Promise<Metered<SameNarrativeAnswer | null>>;
}
