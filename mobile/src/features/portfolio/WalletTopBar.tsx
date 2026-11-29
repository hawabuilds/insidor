/**
 * THE TOP BAR OF DESIGN A, SHARED BY THE WALLET TAB AND THE POT SCREEN (the owner, 2026-11-28: the two must look
 * like A and like each other): your picture at the left, the Wallet | Pot switch in the middle, the round
 * buttons at the right.
 *
 * Its own file because the two screens must draw it identically: a switch that moved between them would read
 * as two controls, not one. It is built on the app's ScreenHeader, so it sits at the same height as every other
 * tab's title (the root already pads for the notch; padding for it again put this bar lower than the rest).
 *
 * What breaks if changed carelessly: the three columns are 1fr / auto / 1fr so the switch stays centred on the
 * screen whatever the two sides hold; a flex row would push it off centre when the right side has two buttons.
 */

import type { ReactNode } from 'react';

import { ScreenHeader } from '../../shared/ui/ScreenHeader.tsx';
import { Avatar } from './Avatar.tsx';
import s from './wallet-a.module.css';

export function WalletTopBar({ name, pictureUrl, pictureFile = null, seed, profileHref, middle, right }: {
  name: string | null;
  pictureUrl: string | null;
  pictureFile?: string | null;
  seed: string;
  /** Your public page; null draws the picture without a link. */
  profileHref: string | null;
  middle: ReactNode;
  right: ReactNode;
}) {
  const picture = <Avatar name={name} seed={seed} src={pictureUrl} file={pictureFile} size={32} />;
  return (
    <ScreenHeader gutter>
      <div className={s['top']}>
        {profileHref !== null ? <a className={s['me']} href={profileHref} aria-label="Your profile">{picture}</a> : <span className={s['me']}>{picture}</span>}
        <div className={s['mid']}>{middle}</div>
        <div className={s['right']}>{right}</div>
      </div>
    </ScreenHeader>
  );
}
