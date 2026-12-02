/**
 * WHO IS ON FOR YOU AND POPULAR FOR GOOD (0075 public.feed_post): the list the phone's infinite
 * scroll reads, kept by the projector beside the frame it writes.
 *
 * ★ THE RULES (the owner, 2026-10-14: "FYP shows every post that ever made it"):
 *   - A post JOINS a feed the first time a frame shows it, and `first_shown_at` is that frame's time.
 *     It is the scroll's order and is never rewritten, so a page the phone has read never shifts.
 *   - A member is never taken out by the projector's own rules: not by the six-hour rule (which
 *     only stops a post joining For You late — rising.ts lets a member stay in the frame), not by
 *     the day's window, not by the frame's cap, and not by a later judge's "no" after a prompt
 *     change. The judge changing its mind is the system's reasoning, not a fact about the post;
 *     such a post leaves the live frame (and feed_rejection records why, as before) but stays in
 *     the scroll where the person already saw it.
 *   - The owner's "Not a meme" withdraws it (`withdrawn_at`), on every feed, at the next run; the
 *     owner calling it a meme again brings it back at its old place.
 *   - ★ So does a member the frame finds to be a PROMOTION (promotions.ts, the owner 2026-10-24: a
 *     post only pointing at another account's bigger post is never what we show). Withdrawn after the
 *     owner's calls are applied, so his "Is a meme" on a promotion does not bring it back; nothing
 *     restores it, since the rule is about what the post is, not about a judge's answer.
 *   - ★ And so does a post named ADULT (store 0181 internal.adult_post; the owner, 2026-11-19: porn never
 *     reaches the app). The one judge's answer that takes a member out: not a matter of taste but of
 *     what the picture shows. Nothing restores it but the owner deleting its mark.
 *   - ★ And so does a post LET IN BEFORE ITS CHECK FINISHED (`withdrawPendingKind`, Policy.rising.pendingKind;
 *     the owner's 2 Dec taps on a rain mascot, a plush bear and a Sarkozy verdict). The judge's yes and the
 *     kind question's answer about that yes are one check filed in two steps, a minute or more apart, and a
 *     frame in between can show the post. When the kind answer for the very answer that let it in arrives
 *     within the window after it joined, is a held kind, and the live frame holds it for that kind now, the
 *     post was never meant to be shown: it is withdrawn, after the owner's calls, unless his newest call is
 *     "meme" (that call passes it, and restores it as for any withdrawal). This is NOT the judge changing its
 *     mind: a re-score, a new prompt or a kind asked long after leaves the member where it is, as above.
 *     Nothing else restores it.
 *
 * ★ EACH MEMBER'S CARD IS KEPT CURRENT WHILE IT CAN BE. A member in this run's frame or day window
 * gets this run's card; older members are re-projected a few at a time, longest-untried first
 * (`REFRESH_PER_RUN`), so every card is re-read every few minutes to hours. The card carries when it
 * was projected (`payload_at`), and the read service dashes its coin's market numbers once that is
 * older than the market's freshness bar: a cap from yesterday is never shown as today's.
 *
 * Its own file because rising.ts is "what is on screen now" and this is "everything that ever
 * was". It runs inside the projector's one transaction, so every statement is in a savepoint and a
 * database without 0075 is skipped: the feed still commits. What breaks if changed carelessly:
 * writing `first_shown_at` on conflict would move every member to the top on every frame; dropping
 * the savepoint would let a membership failure abort the whole frame.
 */

import type { Policy } from '@insidor/contracts/policy.ts';
import { heldKind } from '@insidor/core';
import type { Db } from '@insidor/store';

/** A projected card (rising.ts `WireRisingPost`), stored whole; only its id is read here, so this
    file needs nothing from rising.ts and the two do not import each other. */
interface FeedCard {
  readonly id: string;
}

/**
 * Old members re-projected per run. One run a minute and about two hundred For You posts a day:
 * forty a run walks a fortnight's members in a little over an hour, and costs the projector one more
 * batch of the reads it already makes for the frame.
 */
export const REFRESH_PER_RUN = 40;

/** What the frame builder needs to know about the members before it builds. */
export interface Membership {
  /** For You's members on the list now: the six-hour rule does not apply to them. */
  readonly fyp: ReadonlySet<string>;
  /** Every member, on either feed: their cards are refreshed when projected. */
  readonly all: ReadonlySet<string>;
  /** Members outside the day's window to re-project this run. */
  readonly refresh: readonly string[];
}

/**
 * `fn` inside a savepoint, so a failure rolls back only its own statements and never the frame;
 * null when it failed. Outside a transaction (a test's bare connection) there is nothing to
 * protect and no savepoint to take, so `fn` runs as it is.
 */
async function guarded<T>(db: Db, name: string, fn: () => Promise<T>): Promise<T | null> {
  let saved = true;
  try {
    await db.query(`savepoint ${name}`);
  } catch {
    saved = false;
  }
  try {
    const out = await fn();
    if (saved) await db.query(`release savepoint ${name}`);
    return out;
  } catch (e) {
    if (saved) await db.query(`rollback to savepoint ${name}`);
    console.warn(`feed members: ${name} failed: ${e instanceof Error ? e.message.slice(0, 200) : 'unknown'}`);
    return null;
  }
}

async function migrated(db: Db): Promise<boolean> {
  const rows = await db.query<{ t: string | null }>(`select to_regclass('public.feed_post')::text as t`);
  return (rows[0]?.t ?? null) !== null;
}

/** The members, or null when 0075 is not applied (the frame is then built exactly as before). */
export async function loadMembership(db: Db, sinceMs: number, refreshPerRun: number = REFRESH_PER_RUN): Promise<Membership | null> {
  if (!(await migrated(db))) return null;
  return guarded(db, 'feed_members_load', async () => {
    const members = await db.query<{ feed_id: string; item_id: string }>(
      `select feed_id, item_id from public.feed_post where withdrawn_at is null`,
    );
    /* Outside the window: inside it, the frame projects every passing post anyway. */
    const refresh = await db.query<{ item_id: string }>(
      `select f.item_id
         from public.feed_post f
         join public.item i on i.item_id = f.item_id
        where f.withdrawn_at is null
          and (f.payload is null or coalesce(i.posted_at, i.first_seen_at) < $1)
        group by f.item_id
        order by min(f.tried_at) asc nulls first
        limit $2`,
      [new Date(sinceMs).toISOString(), refreshPerRun],
    );
    return {
      fyp: new Set(members.filter((m) => m.feed_id === 'fyp').map((m) => m.item_id)),
      all: new Set(members.map((m) => m.item_id)),
      refresh: refresh.map((r) => r.item_id),
    };
  });
}

/**
 * After the frame is written: the posts it shows join (or stay on) their feeds with this run's
 * card; every other member projected this run takes its new card; the members this run tried to
 * refresh are marked tried; and the owner's newest call on each member withdraws or restores it.
 */
export async function writeMembership(
  db: Db,
  nowMs: number,
  shown: { readonly fyp: readonly FeedCard[]; readonly popular: readonly FeedCard[] },
  projected: readonly FeedCard[],
  tried: readonly string[],
  /** Members found to be promotions this run (rising.ts `RisingFrame.promotions`): withdrawn from every feed. */
  promotions: readonly string[] = [],
): Promise<void> {
  if (!(await migrated(db))) return;
  const now = new Date(nowMs).toISOString();
  await guarded(db, 'feed_members', async () => {
    for (const feed of ['fyp', 'popular'] as const) {
      const posts = shown[feed];
      if (posts.length === 0) continue;
      await db.query(
        `insert into public.feed_post (feed_id, item_id, first_shown_at, last_shown_at, payload, payload_at, tried_at)
         select $1, p.id, $2::timestamptz, $2::timestamptz, p.payload, $2::timestamptz, $2::timestamptz
           from unnest($3::text[], $4::jsonb[]) as p(id, payload)
         on conflict (feed_id, item_id) do update
            set last_shown_at = excluded.last_shown_at, payload = excluded.payload,
                payload_at = excluded.payload_at, tried_at = excluded.tried_at`,
        [feed, now, posts.map((p) => p.id), posts.map((p) => JSON.stringify(p))],
      );
    }
    if (projected.length > 0) {
      await db.query(
        `update public.feed_post f
            set payload = p.payload, payload_at = $1::timestamptz, tried_at = $1::timestamptz
           from unnest($2::text[], $3::jsonb[]) as p(id, payload)
          where f.item_id = p.id and (f.payload_at is null or f.payload_at < $1::timestamptz)`,
        [now, projected.map((p) => p.id), projected.map((p) => JSON.stringify(p))],
      );
    }
    if (tried.length > 0) {
      await db.query(`update public.feed_post set tried_at = $1::timestamptz where item_id = any($2::text[])`, [now, [...tried]]);
    }
    /* The owner's newest call on each member (0054): "not" withdraws it, anything newer restores it. */
    await db.query(
      `update public.feed_post f
          set withdrawn_at = case when o.verdict = 'not' then $1::timestamptz else null end
         from (select distinct on (ofb.item_id) ofb.item_id, ofb.verdict
                 from internal.owner_feedback ofb
                where ofb.subject_kind = 'post'
                  and ofb.item_id in (select item_id from public.feed_post)
                order by ofb.item_id, ofb.created_at desc, ofb.id desc) o
        where o.item_id = f.item_id
          and (f.withdrawn_at is null) = (o.verdict = 'not')`,
      [now],
    );
    if (promotions.length > 0) {
      await db.query(`update public.feed_post set withdrawn_at = $1::timestamptz where withdrawn_at is null and item_id = any($2::text[])`, [now, [...promotions]]);
    }
  });
  /* ★ An ADULT post (store 0181) is withdrawn from every feed, after the owner's calls so his "Is a meme"
     cannot bring it back. Its own savepoint: a database before 0181 skips it, the rest still commits. */
  await guarded(db, 'feed_members_adult', async () => {
    await db.query(
      `update public.feed_post f set withdrawn_at = $1::timestamptz
        where f.withdrawn_at is null and exists (select 1 from internal.adult_post ap where ap.item_id = f.item_id)`,
      [now],
    );
  });
}

/** What the store says about one For You member whose kind check may have finished after it joined. */
export interface PendingKindFact {
  /** When it joined For You (`first_shown_at`). */
  readonly firstShownMs: number;
  /** The kind question's answer for the judge answer that let it in (internal.kind_asked), and when it came. */
  readonly kind: string | null;
  readonly kindAtMs: number;
  /** The owner's newest call on the post (0054), or null. */
  readonly ownerCall: string | null;
}

/**
 * Whether a member let in before its kind check finished is withdrawn (the header): the kind answer came
 * after the join and within `rising.pendingKind.windowMs` of it, it names a held kind by exactly the
 * projector's test (core `heldKind` over `judge.heldKinds`, as rising.ts `postHeldKind`), the live frame
 * holds the post for that same kind now (`frameHeld`, rising.ts `RisingFrame.heldBy`), and the owner's
 * newest call is not "meme".
 */
export function pendingKindWithdraws(fact: PendingKindFact, frameHeld: string | undefined, policy: Policy): boolean {
  const w = policy.rising.pendingKind;
  if (!w.on || fact.ownerCall === 'meme') return false;
  const after = fact.kindAtMs - fact.firstShownMs;
  if (!(after > 0 && after <= w.windowMs)) return false;
  const held = heldKind(fact.kind, policy.judge.heldKinds);
  return held !== null && frameHeld === held;
}

/**
 * After the owner's calls (writeMembership): For You's members the live frame holds by a kind (`held`, the
 * frame's `heldBy` for the posts not on it now) that were let in before their kind check finished are
 * withdrawn. The judge answer that let one in is its newest post-question answer at or before it joined; its
 * kind answer is the kind question's note on that very answer (0095). Its own savepoint, so a failed read
 * leaves the members as they were and the frame still commits. Returns the posts withdrawn.
 */
export async function withdrawPendingKind(db: Db, nowMs: number, held: ReadonlyMap<string, string>, policy: Policy): Promise<readonly string[]> {
  if (!policy.rising.pendingKind.on || held.size === 0 || !(await migrated(db))) return [];
  const out = await guarded(db, 'feed_members_pending_kind', async () => {
    const rows = await db.query<{ item_id: string; first_shown_at: Date | string; kind: string | null; asked_at: Date | string; owner_call: string | null }>(
      `select f.item_id, f.first_shown_at, ka.kind, ka.asked_at,
              (select o.verdict from internal.owner_feedback o
                where o.subject_kind = 'post' and o.item_id = f.item_id
                order by o.created_at desc, o.id desc limit 1) as owner_call
         from public.feed_post f
         join lateral (select pj.judged_at from internal.post_judgement pj
                        where pj.item_id = f.item_id and pj.prompt_id not like 'post-kind%' and pj.judged_at <= f.first_shown_at
                        order by pj.judged_at desc, pj.id desc limit 1) a on true
         join internal.kind_asked ka on ka.item_id = f.item_id and ka.answer_judged_at = a.judged_at
        where f.feed_id = 'fyp' and f.withdrawn_at is null and f.item_id = any($1::text[])`,
      [[...held.keys()]],
    );
    const ids = rows
      .filter((r) => pendingKindWithdraws({
        firstShownMs: new Date(r.first_shown_at).getTime(),
        kind: r.kind,
        kindAtMs: new Date(r.asked_at).getTime(),
        ownerCall: r.owner_call,
      }, held.get(r.item_id), policy))
      .map((r) => r.item_id);
    if (ids.length > 0) {
      await db.query(
        `update public.feed_post set withdrawn_at = $1::timestamptz where feed_id = 'fyp' and withdrawn_at is null and item_id = any($2::text[])`,
        [new Date(nowMs).toISOString(), ids],
      );
      console.log(`feed members: withdrew ${ids.length} For You post(s) let in before their kind check held them: ${ids.join(', ')}`);
    }
    return ids;
  });
  return out ?? [];
}
