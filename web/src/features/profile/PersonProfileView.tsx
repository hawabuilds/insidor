/*
 * ANOTHER MEMBER'S PROFILE, INSIDE THE APP: the page a signed-in member lands on from a follow
 * list, a comment or search, with the app's own bars around it (the owner, 2026-12-10: the share
 * page opened from the followers list "doesn't match the design").
 *
 * Its own file because the body is not its own: it is PublicProfilePage's `PersonProfile`, the
 * same read and the same drawing as the share page a visitor gets, laid out the way the member's
 * own profile is (ProfileView.tsx: a phone column, a 760px panel on a desktop). Only the frame
 * differs, so the two can never show a member differently.
 *
 * What breaks if changed carelessly: the links out of the profile go through the app's router,
 * not the address bar. Sending a coin or post through the address would leave this page drawn
 * under it, because the router only reads the address on Back and Forward.
 */
import { useNav } from '@/app/router'
import { parseExternalProfileHandle } from '@/lib/domains'
import { PersonProfile } from './PublicProfilePage'

export function PersonProfileView({ path }: { path: string }) {
  const nav = useNav()
  const handle = parseExternalProfileHandle(path) ?? ''
  const go = (to: string) => {
    const [, first, second] = to.split('/')
    if (first === 'coin' && second) nav.openToken(second)
    else if (first === 'post' && second) nav.openPost(second)
    else nav.go(first === 'profile' ? 'profile' : 'posts')
  }
  return (
    <div className="scrollbar-thin h-full w-full overflow-y-auto overscroll-contain bg-canvas">
      <div className="mx-auto flex w-full max-w-xl flex-col px-4 pt-1 pb-[max(40px,env(safe-area-inset-bottom))] lg:max-w-[760px] lg:px-0 lg:pt-0 lg:pb-6">
        <PersonProfile key={handle} handle={handle} onNavigateApp={go} />
      </div>
    </div>
  )
}
