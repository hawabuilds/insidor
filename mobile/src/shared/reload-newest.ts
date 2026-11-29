/**
 * RELOAD INTO THE NEWEST BUILD, for the crash screen's button (main.tsx `Crashed`, 2026-11-24).
 *
 * A crash on a phone is often an old build: the installed app keeps the build it is running until
 * a fresh open (shared/new-version.ts), and on 24 Nov a user hit React error #185 that the 14 Nov
 * build had already fixed. A plain reload did not get them out: the service worker answers an open
 * with the page it kept whenever the network takes longer than a moment (public/sw.js `shell`), so
 * Reload could bring back the same old build and the same crash.
 *
 * So the button first forgets the kept page and asks the worker to look for a newer one, then
 * reloads: with no kept page, the worker can only answer with the network's, the newest deploy.
 * Its hashed code files are left alone, as they are named by build and a new page asks for new
 * names. Offline, nothing is forgotten: the kept page is the only way the app opens at all, and a
 * reload that opens is better than one that cannot.
 *
 * What breaks if changed carelessly: the cache name and key must follow public/sw.js (`CACHE`'s
 * `insidor-shell` prefix, `SHELL_KEY` '/'), or the kept page survives and Reload stays on the old
 * build. And nothing here may throw or hang: it is the one way out of a crashed screen, so every
 * step is best effort and the reload happens whatever they do.
 */

/** public/sw.js: the shell cache's name starts with this, and the page is kept under this key. */
const SHELL_PREFIX = 'insidor-shell';
const SHELL_KEY = '/';
/** The longest the worker's update is waited for before reloading anyway. */
const UPDATE_WAIT_MS = 3_000;

export async function reloadNewest(): Promise<void> {
  try {
    if (navigator.onLine !== false) {
      if (typeof caches !== 'undefined') {
        for (const name of await caches.keys()) {
          if (name.startsWith(SHELL_PREFIX)) await (await caches.open(name)).delete(SHELL_KEY);
        }
      }
      const registration = await navigator.serviceWorker?.getRegistration();
      if (registration !== undefined) {
        await Promise.race([registration.update(), new Promise((resolve) => setTimeout(resolve, UPDATE_WAIT_MS))]);
      }
    }
  } catch {
    /* Best effort: the reload below is the point. */
  }
  location.reload();
}
