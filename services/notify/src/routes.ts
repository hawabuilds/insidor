/**
 * THE ALERT ROUTES, for the phone app. Every route needs a signed-in person; each reads or
 * writes only that person's rows.
 *
 *   GET    /alerts                  the list, newest first, with which are unread; ?list=feed|notifications
 *                                    pages one side of it, twenty at a time (list.ts)
 *   POST   /alerts/seen             everything up to now is read
 *   GET    /alerts/unread           { unread }: the bell's dot, the same count as `bell` (personal, never cached)
 *   GET    /prefs                   settings, the multiples offered, the hourly ceiling, push state
 *   PUT    /prefs { prefs }         saved as normalised (core): a bad value is corrected, not stored
 *   POST   /push/subscribe { endpoint, keys, device? }     DELETE the same to stop this device
 *   POST   /push/test               "Test / Notifications are working.", to this person's devices only;
 *                                    listed like any other alert, and answers what each device's push
 *                                    service said
 *   POST   /push/report { step, error, permission, standalone }   the phone says where turning push
 *                                    on stopped; logged, nothing stored (see below)
 *   POST   /diag/taps { device, rows }   the phone's trail of a tapped notification; logged as one
 *                                    `tap diagnostics` line, nothing stored (tap-diag.ts)
 *   PUT    /watch { stories }       the narratives this person stars, mirrored for alerts
 *   GET|PUT|DELETE /post-watch/:itemId    the post sheet's bell on one post (post-watch.ts)
 *   GET|PUT|DELETE /auto-buy[/config|/:itemId]  auto buy on a watched post, owner-only while tested (auto-buy.ts)
 *
 * ★ EVERY STEP OF TURNING PUSH ON LEAVES A LOG LINE (2026-10-14). The owner's phone never saved a
 * device and nothing said why: the phone swallowed the error and the server had no request to log.
 * Now a saved device, a refused test and the phone's own report of where it stopped (permission,
 * service worker, subscribe, save) are each one line in the notify log, with the person's id and
 * never a key, a token or an endpoint path.
 *
 * ★ PUSH STATE IS TOLD AS IT IS. `push.on` is NOTIFY; `push.configured` is whether VAPID keys are
 * present. The app shows "alerts are listed but not pushed" from these, rather than a switch that
 * does nothing.
 */

import type { NotifyPolicy, OwnerPolicy } from '@insidor/contracts/policy.ts';
import type { IdentityCheck, Person, PushSender } from '@insidor/contracts/ports/people.ts';
import { normalisePrefs, type AlertPrefs } from '@insidor/core';

import { prefsOf, type Db } from './deliver.ts';
import { devicesOf, sendToDevices, type Answers } from './devices.ts';
import { json, type Reply, type Request } from './http.ts';
import { cardsOf, coinOf, httpsOrNull, peopleOf, posterFacesOf, thumbsOf } from './faces.ts';
import { bellCount, parseList, readPage } from './list.ts';

/** The rows drawn as a narrative's card in Notifications. */
const NARRATIVE_ROWS = ['starred_speed', 'blowing_up', 'narrative_promoted'];
import { postWatchRoute } from './post-watch.ts';
import { autoBuyRoute } from './auto-buy.ts';
import { NO_POT, potRoute, type PotEnv } from './pot.ts';
import { tapRows } from './tap-diag.ts';
import { isOwnerAccount, soundCue } from './sound-cue.ts';

export interface NotifyDeps {
  readonly db: Db;
  readonly identity: IdentityCheck;
  readonly push: PushSender;
  readonly pushOn: boolean;
  readonly policy: NotifyPolicy;
  readonly now: () => number;
  readonly pace: (client: string, now: number) => boolean;
  /** The push service's last answer per device (main.ts); empty in tests. */
  readonly answers?: Answers;
  /** One JSON log line (main.ts); silent in tests. */
  readonly log?: (msg: string, fields: Record<string, unknown>) => void;
  /** Who the owner is (Policy.owner), for owner-only features (auto-buy.ts). Absent: nobody is. */
  readonly owner?: OwnerPolicy;
  /** The pot's trade service, provider and signer (pot.ts). Absent: the pot answers "not set up". */
  readonly pot?: PotEnv;
}

const hostOf = (endpoint: string): string => {
  try {
    return new URL(endpoint).host;
  } catch {
    return 'unknown';
  }
};
const short = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : null);

const bad = (error: string, status = 400): Reply => json(status, { error });
const STORY = /^[A-Za-z0-9:_\-.]{1,200}$/;
const MAX_WATCHED = 500;

async function ensureProfile(db: Db, p: Person): Promise<void> {
  await db.query('insert into people.profile (user_id, name, wallet) values ($1, $2, $3) on conflict (user_id) do nothing', [p.userId, p.name, p.wallets.find((w) => w.kind === 'embedded')?.address ?? null]);
}

/** What the push service said to this person's most recent push, for the settings screen; null before any (or before 0078). */
async function lastAnswer(db: Db, userId: string): Promise<{ readonly result: 'taken' | 'refused' | 'no-answer'; readonly status: number; readonly at: number } | null> {
  try {
    const [r] = await db.query<{ status: number; at: string }>('select last_status as status, last_at as at from people.push_subscription where user_id = $1 and last_at is not null order by last_at desc limit 1', [userId]);
    if (r === undefined) return null;
    /* Said as an outcome here, so the app renders words and never judges a status code itself. */
    const result = r.status === 0 ? 'no-answer' : r.status >= 200 && r.status < 300 ? 'taken' : 'refused';
    return { result, status: r.status, at: new Date(r.at).getTime() };
  } catch (e) {
    if ((e as { code?: unknown }).code === '42703') return null;
    throw e;
  }
}

export async function handle(req: Request, deps: NotifyDeps): Promise<Reply> {
  if (!deps.pace(req.client, deps.now())) return bad('Too many requests. Wait a moment.', 429);
  const url = new URL(req.url, 'http://local');
  const seg = url.pathname.split('/').filter((s) => s !== '');
  const m = req.method;
  if (m === 'GET' && seg.length === 0) return json(200, { service: 'notify' });
  if (m === 'GET' && seg[0] === 'health') return json(200, { ok: true });
  if (m === 'GET' && seg[0] === 'push' && seg[1] === 'key') return json(200, { publicKey: deps.push.publicKey, on: deps.pushOn });

  const me = req.token === null ? null : await deps.identity.verify(req.token);
  if (me === null) return bad('Sign in first.', 401);
  await ensureProfile(deps.db, me);
  const P = deps.policy;
  const path = seg.join('/');

  if (m === 'GET' && path === 'alerts') {
    const q = parseList(url.searchParams, P.inboxLimit);
    if (q === null) return bad('bad request');
    const [seen] = await deps.db.query<{ seenAt: string }>('select seen_at as "seenAt" from people.alert_seen where user_id = $1', [me.userId]);
    const seenAt = seen === undefined ? 0 : new Date(seen.seenAt).getTime();
    const page = await readPage(deps.db, me.userId, q);
    const rows = page.rows.map((r) => ({ ...r, facts: (typeof r.facts === 'string' ? JSON.parse(r.facts) : r.facts) as Record<string, unknown> }));
    /* The face on each row (faces.ts): saved with the alert, or looked up where it was not. */
    const people = await peopleOf(deps.db, rows);
    /* Follow back: whether I already follow each follower (Trador shows the button only when not). */
    const followers = rows.flatMap((r) => (r.kind === 'follow' ? [people.get(r.id)?.userId ?? ''] : [])).filter((u) => u !== '');
    const iFollow = new Set(followers.length === 0 ? [] : (await deps.db.query<{ userId: string }>('select followee_id as "userId" from people.follow where follower_id = $1 and followee_id = any($2::text[])', [me.userId, followers])).map((f) => f.userId));
    /* Every row about a post: its poster's stored copy and link (faces.ts posterFacesOf). */
    const posters = await posterFacesOf(deps.db, rows);
    /* What each row is about, drawn as such (faces.ts): a post's own card, a post's or narrative's picture. */
    const thumbs = await thumbsOf(deps.db, rows);
    const cards = await cardsOf(deps.db, rows);
    /* Alert sounds are the owner's alone (sound-cue.ts): any of her accounts, by Policy.owner.wallets. */
    const sounds = await isOwnerAccount(deps.db, deps.owner?.wallets ?? [], me.userId, deps.now());
    const alerts = rows.map((r) => {
      const facts = r.facts;
      const at = new Date(r.at).getTime();
      const person = people.get(r.id) ?? null;
      const poster = posters.get(r.id) ?? null;
      const picture = httpsOrNull(facts['picture']) ?? person?.picture ?? poster?.url ?? null;
      return {
        id: r.id, kind: r.kind, title: r.title, body: r.body, href: r.href, at, unread: at > seenAt, pushed: r.pushed === true,
        symbol: typeof facts['symbol'] === 'string' ? facts['symbol'] : null, rank: typeof facts['rank'] === 'string' ? facts['rank'] : null, season: typeof facts['season'] === 'number' ? facts['season'] : null,
        picture, pictureFile: poster?.file ?? null, coin: coinOf(r), thumb: thumbs.get(r.id) ?? null, post: cards.get(r.id) ?? null,
        /* A post blowing up: its views gained over the last half hour, the card's green fact. */
        speed: r.kind === 'blowing_up' && typeof facts['gain'] === 'number' && typeof facts['gainMinutes'] === 'number' ? { gain: facts['gain'], minutes: facts['gainMinutes'] } : null,
        /* A narrative's row: its title and the last hour's facts, for the narrative card. */
        story: NARRATIVE_ROWS.includes(r.kind) && facts['what'] !== 'post' && typeof facts['title'] === 'string'
          ? { title: facts['title'], newPosts: typeof facts['newPosts'] === 'number' ? facts['newPosts'] : null, viewsGained: typeof facts['viewsGained'] === 'number' ? facts['viewsGained'] : null, starred: r.kind === 'starred_speed' }
          : null,
        /* The sound the owner's laptop plays for it (sound-cue.ts); null is silence. */
        cue: sounds ? soundCue(r.kind, facts) : null,
        actor: r.kind === 'follow' && person !== null && person.userId !== me.userId ? { userId: person.userId, handle: person.handle, name: person.name, iFollow: iFollow.has(person.userId) } : null,
      };
    });
    /* `unread` is this reply's unread rows, as before; `bell` is every unread notification; `seenAt`
       lets the app keep the line between new and read where it was when the screen opened. */
    return json(200, { unread: alerts.filter((a) => a.unread).length, bell: await bellCount(deps.db, me.userId), seenAt, alerts, cursor: page.cursor, sounds });
  }
  const watchedPost = await postWatchRoute(deps.db, m, seg, me.userId);
  if (watchedPost !== null) return watchedPost;
  const autoBuy = await autoBuyRoute(deps.db, m, seg, me, req.body, { policy: P.autoBuy, owner: deps.owner ?? { wallets: [], xHandles: [] }, now: deps.now });
  if (autoBuy !== null) return autoBuy;
  const pot = await potRoute(deps.db, m, seg, me, req.body, { policy: P, owner: deps.owner ?? { wallets: [], xHandles: [] }, env: deps.pot ?? NO_POT, now: deps.now });
  if (pot !== null) return pot;
  if (m === 'GET' && path === 'alerts/unread') return json(200, { unread: await bellCount(deps.db, me.userId) });
  if (m === 'POST' && path === 'alerts/seen') {
    await deps.db.query('insert into people.alert_seen (user_id, seen_at) values ($1, now()) on conflict (user_id) do update set seen_at = now()', [me.userId]);
    return json(200, { seen: true });
  }

  if (path === 'prefs' && (m === 'GET' || m === 'PUT')) {
    if (m === 'PUT') {
      const raw = (req.body as { prefs?: unknown } | null)?.prefs;
      if (typeof raw !== 'object' || raw === null) return bad('bad request');
      const prefs: AlertPrefs = normalisePrefs(raw as Partial<AlertPrefs>, P);
      await deps.db.query('insert into people.alert_prefs (user_id, prefs) values ($1, $2) on conflict (user_id) do update set prefs = excluded.prefs, updated_at = now()', [me.userId, JSON.stringify(prefs)]);
    }
    const [devices] = await deps.db.query<{ n: number }>('select count(*)::int as n from people.push_subscription where user_id = $1', [me.userId]);
    return json(200, {
      prefs: await prefsOf(deps.db, me.userId, P),
      multiplesOffered: P.milestones,
      maxPerHour: P.maxPerHour,
      push: { on: deps.pushOn, configured: deps.push.configured, publicKey: deps.push.publicKey, devices: devices?.n ?? 0, last: await lastAnswer(deps.db, me.userId) },
    });
  }

  if (path === 'push/subscribe') {
    const b = (req.body ?? {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
    if (typeof b.endpoint !== 'string' || !b.endpoint.startsWith('https://') || b.endpoint.length > 1_000) return bad('bad request');
    if (m === 'DELETE') {
      await deps.db.query('delete from people.push_subscription where endpoint = $1 and user_id = $2', [b.endpoint, me.userId]);
      return json(200, { subscribed: false });
    }
    if (m !== 'POST' || typeof b.keys?.p256dh !== 'string' || typeof b.keys.auth !== 'string') return bad('bad request');
    const device = short((req.body as { device?: unknown }).device, 60) ?? '';
    const [was] = await deps.db.query<{ n: number }>('select count(*)::int as n from people.push_subscription where endpoint = $1 and user_id = $2', [b.endpoint, me.userId]);
    await deps.db.query(
      `insert into people.push_subscription (endpoint, user_id, p256dh, auth, user_agent) values ($1, $2, $3, $4, $5)
       on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, user_agent = excluded.user_agent`,
      [b.endpoint, me.userId, b.keys.p256dh, b.keys.auth, device],
    );
    /* The phone re-sends its device on every open (self-healing); only a new one is worth a line. */
    if ((was?.n ?? 0) === 0) deps.log?.('push device saved', { user: me.userId, host: hostOf(b.endpoint), device });
    return json(200, { subscribed: true });
  }

  if (m === 'POST' && path === 'push/report') {
    const r = (req.body ?? {}) as Record<string, unknown>;
    deps.log?.('push setup stopped', {
      user: me.userId,
      step: short(r['step'], 40),
      error: short(r['error'], 200),
      permission: short(r['permission'], 20),
      standalone: r['standalone'] === true,
      device: short(r['device'], 60),
    });
    return json(200, { noted: true });
  }

  if (m === 'POST' && path === 'diag/taps') {
    const rows = tapRows(req.body);
    if (rows.length > 0) deps.log?.('tap diagnostics', { user: me.userId, device: short((req.body as Record<string, unknown> | null)?.['device'], 80), rows });
    return json(200, { noted: rows.length });
  }

  if (m === 'POST' && path === 'push/test') {
    if (!deps.pushOn) return json(200, { sent: 0, devices: 0, why: 'Push is off on this server (NOTIFY).' });
    if (!deps.push.configured) return json(200, { sent: 0, devices: 0, why: 'Push keys are not set on this server.' });
    const devices = await devicesOf(deps.db, me.userId);
    const title = 'Test';
    const body = 'Notifications are working.';
    const href = '/#/feed/notifications';
    const r = await sendToDevices(deps.db, deps.push, deps.answers ?? new Map(), devices, { title, body, url: href, tag: `push_test:${deps.now()}` }, P.pushTtlS);
    /* Listed like every other notification, with how it went. */
    await deps.db.query(
      `insert into people.alert (user_id, kind, subject, rung, title, body, href, facts, delivery) values ($1, 'push_test', $2, 0, $3, $4, $5, '{}'::jsonb, $6)`,
      [me.userId, String(deps.now()), title, body, href, r.sent > 0 ? 'push' : devices.length === 0 ? 'no-device' : 'refused'],
    );
    deps.log?.('push test', { user: me.userId, devices: devices.length, sent: r.sent, answers: r.answers.map((a) => `${a.host} ${a.status}${a.reason === '' ? '' : ` ${a.reason}`}`) });
    const refused = r.answers.find((a) => a.status !== 201 && a.status !== 0);
    const why =
      r.sent > 0 ? null
      : devices.length === 0 ? 'This phone is not saved for notifications yet. Turn Feed notifications on above.'
      : refused !== undefined ? `Your phone's push service refused it (${refused.status}). Turn Feed notifications off and on again.`
      : "Your phone's push service did not answer. Try again in a moment.";
    return json(200, { sent: r.sent, devices: devices.length, why });
  }

  if (m === 'PUT' && path === 'watch') {
    const stories = (req.body as { stories?: unknown } | null)?.stories;
    if (!Array.isArray(stories) || stories.length > MAX_WATCHED || !stories.every((s) => typeof s === 'string' && STORY.test(s))) return bad('bad request');
    await deps.db.query('delete from people.watch where user_id = $1 and not (story_id = any($2::text[]))', [me.userId, stories]);
    await deps.db.query('insert into people.watch (user_id, story_id) select $1, unnest($2::text[]) on conflict do nothing', [me.userId, stories]);
    return json(200, { watching: stories.length });
  }

  return bad('not found', 404);
}
