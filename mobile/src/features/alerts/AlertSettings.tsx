/**
 * FEED SETTINGS (once Alert settings) — Trador's NotificationSettings, with Insidor's kinds and the
 * hourly limit it lacked: this phone's push switch, mute, one switch per kind of alert, the multiples that count,
 * quiet hours, pushes per hour, and the Add to Home Screen guide where the phone needs it.
 *
 * ★ THE SERVER'S STATE IS SAID, NOT HIDDEN. If the alert service has push off (NOTIFY) or no keys,
 * the screen says alerts are listed but not pushed, instead of offering a switch that does nothing.
 * ★ NO DISABLED CONTROLS. While muted, the switches stay usable and a line says nothing is sent.
 *
 * It opens as Trador's does, in a sheet over Notifications (the gear there), rather than as a page;
 * the content stays Insidor's, which is Trador's plus the hourly limit and Insidor's own kinds. The
 * sheet is the shared one (shared/ui/Sheet.tsx), so it closes every way the others do.
 */

import { useEffect, useState } from 'react';

import { posthog } from '../../posthog.ts';
import { fetchAlertSettings, saveAlertPrefs, sendTestPush, type AlertPrefs, type AlertSettings as Settings, type AlertSwitch } from '../../shared/api/people.ts';
import { useLoad } from '../../shared/hooks.ts';
import { useToast } from '../../shared/ui/ComingSoon.tsx';
import { Sheet, SheetBody, SheetHead } from '../../shared/ui/Sheet.tsx';
import { blockedHow, currentPush, disablePush, permission, pushPlace, turnOnPush, type Permission } from './push.ts';
import styles from './alerts.module.css';
import { Num } from '../../shared/ui/Num.tsx';

/* The owner's one push (2026-10-20): only a coin that just launched for a For You post reaches the
   phone, at most Policy.notify.launch.perDay a day. Every other switch decides what is written to Notifications, which is
   never pushed. */
const LISTED = 'In Notifications only, never pushed.';
const ROWS: readonly { readonly key: AlertSwitch; readonly label: string; readonly hint: string }[] = [
  { key: 'launches', label: 'A coin launched for an FYP post', hint: "Pushed. When a coin launches after a post was on For You and people are buying it: the post's first coin only, never the ones after. A few a day at most." },
  { key: 'everyPick', label: 'Every coin we match to a post', hint: "Pushed the moment we match it, in its first hours. Many a day, and most won't last: for people who never want to miss one. Off to start." },
  { key: 'watchedPosts', label: 'First coin for posts you save', hint: LISTED },
  { key: 'starredFirstCoin', label: 'First coin for narratives you star', hint: LISTED },
  { key: 'blowingUp', label: 'Blowing up on FYP', hint: `The fastest-rising posts and brand-new narratives taking off. ${LISTED}` },
  { key: 'starredSpeed', label: 'Narratives you star taking off', hint: `New posts and views in the last hour. ${LISTED}` },
  { key: 'bigAccounts', label: 'Big accounts in narratives you star', hint: `When an account with a million followers or more posts in one. ${LISTED}` },
  { key: 'holdings', label: 'Your holdings', hint: `When a coin you hold doubles (or reaches another multiple below) or halves from what you paid. ${LISTED}` },
  { key: 'createdCoins', label: 'Coins you made', hint: `When a coin you created gets its first buyers. ${LISTED}` },
  { key: 'replies', label: 'Replies to your comments', hint: LISTED },
  { key: 'follows', label: 'New followers', hint: LISTED },
  { key: 'useful', label: 'Likes on your comments', hint: LISTED },
  { key: 'graduations', label: 'Graduations', hint: `When a coin you hold or watch is close to finishing its curve, and when it does. ${LISTED}` },
  { key: 'watchlist', label: 'Your watchlist', hint: `When a coin of a narrative you watch reaches a multiple. Off to start: a watchlist is for browsing. ${LISTED}` },
  { key: 'rising', label: 'New on FYP', hint: `Every post that enters For You. ${LISTED}` },
  { key: 'fypCoins', label: 'Coin found for an FYP post', hint: LISTED },
  { key: 'proven', label: 'Proven coin', hint: `A coin whose own links carry an FYP post. ${LISTED}` },
  { key: 'narratives', label: 'New narratives on the board', hint: `When a narrative reaches the board or is matched to a coin. ${LISTED}` },
  { key: 'coins', label: 'More coins for narratives you star', hint: `Each coin matched after the first. ${LISTED}` },
  { key: 'storyCoins', label: 'Coin for this story', hint: `A new FYP post on a story whose coin you confirmed. ${LISTED}` },
];

const PERMISSION_WORDS: Readonly<Record<Permission, string>> = {
  granted: 'Allowed',
  denied: 'Blocked',
  default: 'Not asked yet',
  unsupported: 'This browser has no notifications',
};

/** What the push service said to the last push, in words: a fact about the last send, never a guess about the next. */
function lastPushWords(last: Settings['push']['last']): string {
  if (last === null || last === undefined) return 'None sent yet';
  const when = new Date(last.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (last.result === 'taken') return `Taken by your phone's push service at ${when}`;
  if (last.result === 'no-answer') return `Your phone's push service did not answer at ${when}`;
  return `Refused by your phone's push service (${last.status}) at ${when}`;
}

function Switch({ on, label, onChange }: { on: boolean; label: string; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} className={`${styles['switch']} ${on ? styles['switchOn'] : ''}`} onClick={() => onChange(!on)}>
      <span />
    </button>
  );
}

/** Notification settings (called Feed settings until 2026-11-14) as Trador shows its notification settings: a titled sheet over Notifications. */
export function SettingsSheet({ onClose }: { onClose: () => void }) {
  const [loaded] = useLoad('alert-settings', () => fetchAlertSettings());
  return (
    <Sheet label="Notification settings" onClose={onClose}>
      <SheetHead title="Notification settings" />
      <SheetBody last>
        {loaded.state === 'loading' ? <p className={styles['sheetNote']}>Loading</p> : null}
        {loaded.state === 'failed' ? <p className={styles['sheetNote']}>Your settings couldn't be read just now.</p> : null}
        {loaded.state === 'ready' ? <Body initial={loaded.value} /> : null}
      </SheetBody>
    </Sheet>
  );
}

function Body({ initial }: { initial: Settings }) {
  const toast = useToast();
  const [s, setS] = useState(initial);
  const [device, setDevice] = useState<'on' | 'off' | 'denied'>('off');
  /* Where the last try to turn push on stopped, kept on screen (the toast goes): the step and the browser's own words. */
  const [stopped, setStopped] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const place = pushPlace();
  useEffect(() => {
    void currentPush(s.push.devices).then(setDevice, () => undefined);
  }, [s.push.devices]);
  const p = s.prefs;

  const save = async (next: AlertPrefs) => {
    setS({ ...s, prefs: next });
    try {
      setS(await saveAlertPrefs(next));
    } catch (e) {
      toast("Couldn't save that", e instanceof Error ? e.message : '');
    }
  };
  /* ★ From the tap, with nothing awaited before the permission prompt (iPhone refuses a prompt that does not come straight from a tap). */
  const togglePush = async (on: boolean) => {
    if (!on) {
      await disablePush();
      setDevice('off');
      setS(await fetchAlertSettings().catch(() => s));
      return;
    }
    const r = await turnOnPush(s.push.publicKey);
    if (r.kind === 'on') {
      setStopped(null);
      setDevice('on');
      setS(await fetchAlertSettings().catch(() => ({ ...s, push: { ...s.push, devices: Math.max(1, s.push.devices) } })));
      toast('Notifications are on', 'Send a test to see one now.');
      return;
    }
    if (r.kind === 'denied') {
      setDevice(r.blocked ? 'denied' : 'off');
      return;
    }
    setStopped(r.line);
    toast("Couldn't turn notifications on", r.line);
  };
  const test = async () => {
    setTesting(true);
    const r = await sendTestPush().catch(() => ({ sent: 0, why: 'Notifications could not be reached just now.' }));
    setTesting(false);
    if (r.sent > 0) posthog.capture('push_test_sent', { recipient_count: r.sent });
    toast(r.sent > 0 ? 'Test sent' : 'Nothing sent', r.why ?? 'Check your phone now.');
    setS(await fetchAlertSettings().catch(() => s));
  };
  const serverPush = s.push.on && s.push.configured;
  const multiple = (m: number) => {
    const has = p.multiples.includes(m);
    if (has && p.multiples.length === 1) return;
    void save({ ...p, multiples: has ? p.multiples.filter((x) => x !== m) : [...p.multiples, m].sort((a, b) => a - b) });
  };

  return (
    <>
      {place === 'needs-home-screen' ? (
        <div className={styles['guide']}>
          <b>Add Insidor to your Home Screen first</b>
          <ol>
            <li>Tap the Share button in Safari.</li>
            <li>Choose Add to Home Screen, then Add.</li>
            <li>Open Insidor from your Home Screen and come back here.</li>
          </ol>
          <span>On iPhone, Safari only delivers notifications to apps on the Home Screen.</span>
        </div>
      ) : null}
      {place === 'unsupported' ? <p className={styles['sheetNote']}>This browser can't show push notifications. Everything still lands in Notifications.</p> : null}
      {!serverPush ? <p className={styles['sheetNote']}>Your notifications still land in Notifications, but this server is not sending pushes yet.</p> : null}

      {place === 'ready' && serverPush ? (
        <div className={styles['set']}>
          <div className={styles['setRow']}>
            <div>
              <b>Push notifications</b>
              <span>{device === 'denied' ? 'Blocked for Insidor on this phone.' : device === 'on' ? 'This phone gets your notifications.' : 'Turn on notifications on this phone.'}</span>
            </div>
            {device !== 'denied' ? <Switch on={device === 'on'} label="Push notifications" onChange={(on) => void togglePush(on)} /> : null}
          </div>
          {device === 'denied' ? (
            <p className={styles['sheetNote']}>{blockedHow()}</p>
          ) : null}
          {/* The state as it is, three facts: what the phone allows, whether our server holds this phone, and what the last push got back. */}
          <div className={styles['setRow']}>
            <div>
              <span>Permission: {PERMISSION_WORDS[permission()]}</span>
              <span>Saved on our server: {s.push.devices > 0 ? (s.push.devices === 1 ? '1 device of yours' : `${s.push.devices} devices of yours`) : 'not yet'}</span>
              <span>Last push: {lastPushWords(s.push.last)}</span>
            </div>
          </div>
          {stopped !== null ? <p className={styles['sheetNote']}>{stopped}</p> : null}
          {device === 'on' || s.push.devices > 0 ? (
            <button type="button" className={styles['link']} aria-busy={testing} onClick={() => void test()}>
              {testing ? 'Sending a test' : 'Send a test push'}
            </button>
          ) : null}
        </div>
      ) : null}

      <div className={styles['set']}>
        <div className={styles['setRow']}>
          <div>
            <b>Mute everything</b>
            <span>{p.muted ? 'Muted: nothing is sent and nothing is listed.' : 'One switch, above all the others.'}</span>
          </div>
          <Switch on={p.muted} label="Mute everything" onChange={(muted) => void save({ ...p, muted })} />
        </div>
      </div>

      <div className={styles['set']}>
        {ROWS.map((r) => (
          <div key={r.key}>
            <div className={styles['setRow']}>
              <div>
                <b>{r.label}</b>
                {r.hint !== '' ? <span>{r.hint}</span> : null}
              </div>
              <Switch on={p.on[r.key]} label={r.label} onChange={(on) => void save({ ...p, on: { ...p.on, [r.key]: on } })} />
            </div>
            {r.key === 'holdings' ? (
              <div className={styles['chips']} role="group" aria-label="Multiples that notify you">
                {s.multiplesOffered.map((m) => (
                  <button key={m} type="button" aria-pressed={p.multiples.includes(m)} className={p.multiples.includes(m) ? styles['chipOn'] : styles['chip']} onClick={() => multiple(m)}>
                    <Num>{`${m}x`}</Num>
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ))}
      </div>

      <div className={styles['set']}>
        <div className={styles['setRow']}>
          <div>
            <b>Pushes per hour</b>
            <span>Past this, the rest wait in your feed.</span>
          </div>
          <div className={styles['stepper']}>
            {p.perHour > 1 ? <button type="button" aria-label="Fewer" onClick={() => void save({ ...p, perHour: p.perHour - 1 })}>−</button> : <span />}
            <b>{p.perHour}</b>
            {p.perHour < s.maxPerHour ? <button type="button" aria-label="More" onClick={() => void save({ ...p, perHour: p.perHour + 1 })}>+</button> : <span />}
          </div>
        </div>
        <div className={styles['setRow']}>
          <div>
            <b>Quiet hours</b>
            <span>{p.quietStart !== null && p.quietEnd !== null ? `${p.quietStart} to ${p.quietEnd}, ${p.timezone}. They land in your feed, not as pushes.` : 'Off'}</span>
          </div>
          <Switch
            on={p.quietStart !== null}
            label="Quiet hours"
            onChange={(on) => void save(on ? { ...p, quietStart: '22:00', quietEnd: '07:00', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' } : { ...p, quietStart: null, quietEnd: null })}
          />
        </div>
        {p.quietStart !== null && p.quietEnd !== null ? (
          <div className={styles['times']}>
            <label>From <input type="time" value={p.quietStart} onChange={(e) => void save({ ...p, quietStart: e.target.value })} /></label>
            <label>To <input type="time" value={p.quietEnd} onChange={(e) => void save({ ...p, quietEnd: e.target.value })} /></label>
          </div>
        ) : null}
      </div>
    </>
  );
}
