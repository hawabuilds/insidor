/*
 * A SCREEN THAT FAILS TO DRAW SAYS SO, INSTEAD OF BLANKING THE APP.
 *
 * React drops the whole tree when a component throws while drawing, and the app had no catcher, so one
 * bad answer on one screen left the member a black page with no way back (the owner, 2026-12-12: the
 * desktop profile "goes black" — a kept answer read back in the wrong shape). This wraps the signed-in
 * app: a throw is sent to PostHog as an exception, and the member gets one plain line and a button that
 * opens the app again from the start.
 *
 * What breaks if changed carelessly: catching here must never stand in for fixing the screen that threw.
 * It is the floor, not the fix. Drawing anything that needs the store or the router here would throw
 * again inside the catcher itself, so it stays plain.
 */
import { Component, type ReactNode } from 'react'
import { posthog } from '@/session/posthog'

export class ScreenGuard extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: unknown) {
    console.error(error)
    posthog.captureException(error)
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="flex h-full min-h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
        <p className="text-14 leading-5 text-fg-2">This screen couldn&rsquo;t be drawn.</p>
        <button
          type="button"
          className="rounded-pill bg-raised px-4 py-2 text-14 leading-5 text-fg"
          onClick={() => window.location.assign('/app')}
        >
          Open Insidor again
        </button>
      </div>
    )
  }
}
