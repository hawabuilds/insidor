/**
 * The floating pill tab bar, after Trador's `TabBar.tsx`.
 *
 * Floating rather than full width: it reads as a control over the feed instead of a frame
 * around it, and rows scrolling visibly under its blurred edge is what makes the app feel like
 * one surface. Icons only, with each label in `aria-label`. No badge on any tab, as in Trador:
 * the unread count is on the bell in the Feed's header (features/alerts/Parts.tsx).
 */

import { hrefFor, type Tab } from '../route.ts';
import { CrownIcon, HomeIcon, LayersIcon, SearchIcon, WalletIcon } from './icons.tsx';
import styles from './ui.module.css';

const TABS = [
  { key: 'feed', label: 'For you', Icon: HomeIcon },
  { key: 'narratives', label: 'Narratives', Icon: LayersIcon },
  { key: 'search', label: 'Search', Icon: SearchIcon },
  { key: 'alerts', label: 'Insidor Board', Icon: CrownIcon },
  { key: 'portfolio', label: 'Portfolio', Icon: WalletIcon },
] as const;

export function TabBar({ current }: { current: Tab }) {
  return (
    <nav className={styles['tabbar']} aria-label="Primary">
      <div className={styles['tabbarPill']}>
        {TABS.map(({ key, label, Icon }) => (
          <a
            key={key}
            href={hrefFor({ screen: key })}
            aria-label={label}
            aria-current={key === current ? 'page' : undefined}
            className={`${styles['tabbarItem']} ${key === current ? styles['tabbarOn'] : ''}`}
          >
            <Icon size={21} />
          </a>
        ))}
      </div>
    </nav>
  );
}
