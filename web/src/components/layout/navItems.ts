import type { AssetIconName } from '@/components/ui/Icon'
import type { PageId } from '@/types/domain'

export const PRIMARY_NAV_ITEMS: { id: PageId; label: string; icon: AssetIconName }[] = [
  { id: 'posts', label: 'Posts', icon: 'home' },
  { id: 'narratives', label: 'Narratives', icon: 'layers' },
  { id: 'board', label: 'Board', icon: 'coins' },
  { id: 'watchlist', label: 'Watchlist', icon: 'starNav' },
]

export const PAGE_LABELS: Record<PageId, string> = {
  posts: 'Posts',
  narratives: 'Narratives',
  board: 'Board',
  watchlist: 'Watchlist',
  wallet: 'Wallet',
  activity: 'Activity',
  profile: 'Profile',
  settings: 'Settings',
}
