/**
 * ADD TO HOME SCREEN — the iPhone Safari screen with the Share, Add to Home Screen steps. Its own
 * file because two places show it: the door before sign-in (features/landing) and sign-up after
 * it (SignUpSteps.tsx), and the door must not load the rest of sign-up to draw its first screen.
 *
 * What breaks if changed carelessly: both places mark the same 'home' step passed (flow.ts), so a
 * phone sees this once; a second key would ask the same question twice.
 */

import { useState } from 'react';

import { Frame, Line, Primary, Question, TextLink } from './Frame.tsx';
import styles from './signup.module.css';

function ShareGlyph() {
  return (
    <svg className={styles['shareIcon']} viewBox="0 0 24 24" aria-label="Share">
      <path d="M8.5 9.5H7a2 2 0 0 0-2 2V19a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7.5a2 2 0 0 0-2-2h-1.5" />
      <path d="M12 14.5V3" />
      <path d="M8.5 6.5 12 3l3.5 3.5" />
    </svg>
  );
}

/**
 * Shown twice over, never both on one phone: at the door before sign-in (`door`), and after sign-in
 * for a member who passed the door some other way. ★ The door one comes first on purpose: iPhone
 * gives the Home Screen app its own storage, so a sign-in made in Safari does not carry over, and a
 * member told to add it after signing up had to sign in all over again. At the door it says so, and
 * shows the invite code to bring, since the kept code stays in Safari too.
 */
export function HomeStep({ onLater, door = null }: { readonly onLater: () => void; readonly door?: { readonly onBack: () => void; readonly code: string | null } | null }) {
  const [how, setHow] = useState(false);
  return (
    <Frame
      {...(door !== null ? { onBack: door.onBack } : {})}
      foot={
        <>
          <Primary onClick={() => setHow(true)}>Show me how</Primary>
          <TextLink onClick={onLater}>{door !== null ? 'Sign in here instead' : 'Later'}</TextLink>
        </>
      }
    >
      <Question>Add Insidor to your Home Screen</Question>
      {door !== null ? (
        <Line>Do it before you sign in: a sign-in in Safari doesn't carry over, so you'd have to sign in again there. iPhone only sends alerts to apps on your Home Screen.</Line>
      ) : (
        <Line>iPhone only sends alerts to apps on your Home Screen. It opens full screen and faster too.</Line>
      )}
      <div className={`${styles['card']} ${styles['steps']}`}>
        <ol>
          <li>
            <span className={styles['num']}>1</span>
            <span>
              Tap <ShareGlyph /> Share in Safari
            </span>
          </li>
          <li>
            <span className={styles['num']}>2</span>Choose Add to Home Screen
          </li>
          <li>
            <span className={styles['num']}>3</span>Open Insidor from there{door !== null ? ' and sign in' : ''}
          </li>
        </ol>
      </div>
      {door?.code != null ? <Line>Your invite code is {door.code}. Enter it after you sign in there.</Line> : null}
      {how ? (
        <button type="button" className={styles['showHow']} onClick={() => setHow(false)}>
          <span>
            Tap <ShareGlyph /> in Safari's bar, then Add to Home Screen.
          </span>
          <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 4v16M5 13l7 7 7-7" />
          </svg>
        </button>
      ) : null}
    </Frame>
  );
}
