/**
 * The same-subject answers about pairs of pictures — and the same-character ones, under their own
 * prompt id — read before asking, written after, and counted for the per-day caps.
 *
 * What breaks if changed carelessly: a pair is stored in one order (`uri_a < uri_b`). Looking
 * it up in the other order would miss the stored answer and pay for the same question again.
 *
 * ★ THE DATABASE ORDERS THE PAIR, NEVER JAVASCRIPT. The check `uri_a < uri_b` is judged under the
 * database's collation (en_US.UTF-8), which compares letters case-blind first and skips `-`/`_`;
 * JavaScript's `<` compares code units. X media ids mix case, so for about 1 pair in 14 the two
 * disagree (`…/HZOum7….jpg` vs `…/HZOVKV….jpg`): the write broke `pair_is_ordered` after the judge
 * was paid, the answer was lost, and the next pass paid again (≈100 an hour on 14 Dec). Both the
 * read and the write order with `least`/`greatest` in SQL, so they agree with the constraint and with
 * each other, whatever the collation.
 */

import type { Millis } from '@insidor/contracts';
import type { SameSubjectAnswer } from '@insidor/contracts/ports/judge.ts';

import type { Db } from '../client.ts';
import { toTimestamp } from '../rows.ts';

export class PgImagePairRepo {
  readonly #db: Db;

  constructor(db: Db) {
    this.#db = db;
  }

  async answer(a: string, b: string, promptId: string): Promise<SameSubjectAnswer | null> {
    const rows = await this.#db.query<{ answer: SameSubjectAnswer }>(
      `select answer from internal.image_pair_check
        where uri_a = least($1::text, $2::text) and uri_b = greatest($1::text, $2::text) and prompt_id = $3`,
      [a, b, promptId],
    );
    return rows[0]?.answer ?? null;
  }

  async record(a: string, b: string, promptId: string, answer: SameSubjectAnswer, judgeId: string, at: Millis, costUsd: number): Promise<void> {
    await this.#db.query(
      `insert into internal.image_pair_check (uri_a, uri_b, prompt_id, answer, judge_id, checked_at, cost_usd)
       values (least($1::text, $2::text), greatest($1::text, $2::text), $3, $4, $5, $6, $7)
       on conflict (uri_a, uri_b, prompt_id) do nothing`,
      [a, b, promptId, answer, judgeId, toTimestamp(at), costUsd],
    );
  }

  /** Pairs checked since an instant — the day's count for the cap. */
  /**
   * Questions asked since `at`: every question, or with `promptPrefix` only those whose prompt id starts
   * with it — the same-character question (`same-character@`) has a day's cap of its own, apart from
   * GROUP's borderline pairs, so neither spends the other's.
   */
  async countSince(at: Millis, promptPrefix?: string): Promise<number> {
    const rows = await this.#db.query<{ n: string | number }>(
      promptPrefix === undefined
        ? `select count(*) as n from internal.image_pair_check where checked_at >= $1`
        : `select count(*) as n from internal.image_pair_check where checked_at >= $1 and starts_with(prompt_id, $2)`,
      promptPrefix === undefined ? [toTimestamp(at)] : [toTimestamp(at), promptPrefix],
    );
    return Number(rows[0]?.n ?? 0);
  }
}
