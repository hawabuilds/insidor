/**
 * NOTIFICATION SETTINGS — six rows, not twenty-five. The owner (2026-11-24): too many options, few
 * worth having. So the sheet asks only what a person would actually change: push on this phone, the
 * two alerts that are pushed, three groups of what lands in the Notifications list, and quiet hours.
 *
 * ★ THE SERVER'S SWITCHES ARE UNCHANGED. core/src/notify/alerts.ts still holds twenty switches and
 * services/notify still checks each one; a group row here writes all of its members together, and a
 * switch with no row (the For You activity, the watchlist) keeps whatever it is stored as, which is
 * its default for everyone who never touched it. So the cut changes no delivery rule, only the
 * screen. Mute, pushes per hour and the multiples are kept the same way, at their stored values; mute
 * still shows a row while it is on, or a muted person would have no way back.
 *
 * ★ SHORT WORDS (the owner, 2026-11-24: "too wordy, like competitors"). A label of two or three
 * words and a hint of a few, as other apps' settings read; the details live in the code, not on screen.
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

/* The two alerts that reach the phone (the owner, 2026-10-20 and 2026-11-09). */
const PUSHED: readonly { readonly key: AlertSwitch; readonly label: string; readonly hint: string }[] = [
  { key: 'launches', label: 'New coins on FYP posts', hint: 'A few a day' },
  { key: 'everyPick', label: 'Every coin match', hint: 'Many a day' },
];

/* What lands in the Notifications list without buzzing the phone, in three groups a person can
   understand. Each row turns all of its server switches on or off together. */
const LISTED: readonly { readonly keys: readonly AlertSwitch[]; readonly label: string; readonly hint: string }[] = [
  { keys: ['holdings', 'createdCoins', 'graduations'], label: 'Your coins', hint: 'Price moves, graduations, first buyers' },
  { keys: ['watchedPosts', 'starredFirstCoin', 'starredSpeed', 'bigAccounts', 'coins'], label: 'Starred and saved', hint: 'New coins and big moves' },
  { keys: ['replies', 'follows', 'useful'], label: 'Replies and follows', hint: 'Replies, likes, new followers' },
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
  const [help, setHelp] = useState(false);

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
      {place === 'unsupported' ? <p className={styles['sheetNote']}>This browser can't show push notifications.</p> : null}
      {!serverPush ? <p className={styles['sheetNote']}>Push is not available yet.</p> : null}

      {place === 'ready' && serverPush ? (
        <div className={styles['set']}>
          <div className={styles['setRow']}>
            <div>
              <b>Push notifications</b>
              {device === 'denied' ? <span>Blocked on this phone</span> : null}
            </div>
            {device !== 'denied' ? <Switch on={device === 'on'} label="Push notifications" onChange={(on) => void togglePush(on)} /> : null}
          </div>
          {device === 'denied' ? (
            <p className={styles['sheetNote']}>{blockedHow()}</p>
          ) : null}
          {stopped !== null ? <p className={styles['sheetNote']}>{stopped}</p> : null}
          {device === 'on' || s.push.devices > 0 ? (
            <button type="button" className={styles['link']} aria-busy={testing} onClick={() => void test()}>
              {testing ? 'Sending' : 'Send test'}
            </button>
          ) : null}
          <button type="button" className={styles['link']} aria-expanded={help} onClick={() => setHelp(!help)}>
            Troubleshoot
          </button>
          {/* The state as it is, three facts: what the phone allows, whether our server holds this phone, and what the last push got back. */}
          {help ? (
            <div className={styles['setRow']}>
              <div>
                <span>Permission: {PERMISSION_WORDS[permission()]}</span>
                <span>Saved on our server: {s.push.devices > 0 ? (s.push.devices === 1 ? '1 device of yours' : `${s.push.devices} devices of yours`) : 'not yet'}</span>
                <span>Last push: {lastPushWords(s.push.last)}</span>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {p.muted ? (
        <div className={styles['set']}>
          <div className={styles['setRow']}>
            <div>
              <b>Muted</b>
            </div>
            <Switch on label="Muted" onChange={() => void save({ ...p, muted: false })} />
          </div>
        </div>
      ) : null}

      <h3 className={styles['setTitle']}>Push</h3>
      <div className={styles['set']}>
        {PUSHED.map((r) => (
          <div key={r.key} className={styles['setRow']}>
            <div>
              <b>{r.label}</b>
              <span>{r.hint}</span>
            </div>
            <Switch on={p.on[r.key]} label={r.label} onChange={(on) => void save({ ...p, on: { ...p.on, [r.key]: on } })} />
          </div>
        ))}
      </div>

      <h3 className={styles['setTitle']}>In app only</h3>
      <div className={styles['set']}>
        {LISTED.map((r) => (
          <div key={r.label} className={styles['setRow']}>
            <div>
              <b>{r.label}</b>
              <span>{r.hint}</span>
            </div>
            <Switch
              on={r.keys.every((k) => p.on[k])}
              label={r.label}
              onChange={(on) => void save({ ...p, on: { ...p.on, ...Object.fromEntries(r.keys.map((k) => [k, on])) } })}
            />
          </div>
        ))}
      </div>

      <div className={styles['set']}>
        <div className={styles['setRow']}>
          <div>
            <b>Quiet hours</b>
            <span>{p.quietStart !== null && p.quietEnd !== null ? `${p.quietStart} to ${p.quietEnd}` : 'Off'}</span>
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
