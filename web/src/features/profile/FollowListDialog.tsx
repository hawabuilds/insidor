/*
 * WHO FOLLOWS A MEMBER, AND WHO THEY FOLLOW: the list behind the two counts on a profile, read
 * from the member service when it is opened (GET /profile/:key/followers and /following; the
 * phone's FollowList.tsx is the same list).
 *
 * Its own file because my profile and anyone else's open the same list, and because the list is
 * read only when someone asks for it: a profile does not pay for two lists nobody opened.
 *
 * ★ THE SERVICE SENDS AT MOST 200, IN NAME ORDER. The count on the profile is the true count;
 * this list can be shorter than it, and says so rather than letting the two look like a mistake.
 *
 * What breaks if changed carelessly: a failed read must stay "couldn't be read". Drawing it as
 * "No followers yet" tells a member nobody follows them because a request timed out.
 */
import { fetchFollows } from '@/session/people'
import { ListSurface, PersonRow, Popup, PopupNote, ReadFailed, useLoad } from './PeopleParts'

export type FollowListKind = 'followers' | 'following'
/** The most people the member service lists (services/social routes.ts). */
const LISTED_AT_MOST = 200

export function FollowListDialog({
  open,
  profileKey,
  kind,
  count,
  own,
  onClose,
}: {
  open: boolean
  /** The member's handle or id. */
  profileKey: string
  kind: FollowListKind
  /** The count the profile shows, to say when the list is shorter; null when not known. */
  count: number | null
  own: boolean
  onClose: () => void
}) {
  const [loaded, reload] = useLoad(open ? `${kind}:${profileKey}` : null, () => fetchFollows(profileKey, kind))
  const people = loaded.state === 'ready' ? loaded.value : null
  return (
    <Popup open={open} onClose={onClose} title={kind === 'followers' ? 'Followers' : 'Following'}>
      {loaded.state === 'loading' && <PopupNote>Loading</PopupNote>}
      {loaded.state === 'failed' && (
        <PopupNote>
          <ReadFailed what="This list" onRetry={reload} bare />
        </PopupNote>
      )}
      {people !== null && people.length === 0 && (
        <PopupNote>{kind === 'followers' ? (own ? 'Nobody follows you yet.' : 'No followers yet.') : own ? 'You follow nobody yet.' : 'Not following anyone yet.'}</PopupNote>
      )}
      {people !== null && people.length > 0 && (
        <ListSurface>
          {people.map((p) => (
            <PersonRow key={p.userId} person={p} onOpen={onClose} />
          ))}
        </ListSurface>
      )}
      {people !== null && people.length >= LISTED_AT_MOST && count !== null && count > people.length && (
        <p className="text-center text-12 leading-4 text-fg-4">
          The first {people.length.toLocaleString('en-US')} of {count.toLocaleString('en-US')}, by name.
        </p>
      )}
    </Popup>
  )
}
