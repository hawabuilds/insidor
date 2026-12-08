import { spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

const DEFAULT_BASE_URL = process.env.BASE_URL || 'http://localhost:5173'

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean)

const VIEWPORTS = [
  { name: 'small-mobile-320', width: 320, height: 568, mobile: true, dpr: 2 },
  { name: 'large-mobile-414', width: 414, height: 896, mobile: true, dpr: 2 },
  { name: 'landscape-keyboard-568x320', width: 568, height: 320, mobile: true, dpr: 2 },
  { name: 'zoom-200-reflow-640x400', width: 640, height: 400, mobile: false, dpr: 2 },
  { name: 'tablet-768', width: 768, height: 1024, mobile: true, dpr: 2 },
  { name: 'desktop-1280', width: 1280, height: 800, mobile: false, dpr: 1 },
  { name: 'large-desktop-1920', width: 1920, height: 1080, mobile: false, dpr: 1 },
]

const ROUTES = [
  '/',
  '/narratives',
  '/narratives/n1',
  '/board',
  '/watchlist',
  '/wallet',
  '/wallet/auto-buy',
  '/activity',
  '/profile',
  '/@ayofadipe',
  '/settings',
  '/post/p1',
  '/coin/t-1',
]

const OVERLAY_VIEWPORTS = [
  { name: 'small-mobile-320', width: 320, height: 568, mobile: true, dpr: 2 },
  { name: 'landscape-keyboard-568x320', width: 568, height: 320, mobile: true, dpr: 2 },
  { name: 'tablet-768', width: 768, height: 1024, mobile: true, dpr: 2 },
  { name: 'desktop-1280', width: 1280, height: 800, mobile: false, dpr: 1 },
]

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function findChrome() {
  for (const candidate of CHROME_CANDIDATES) {
    if (fs.existsSync(candidate)) return candidate
  }
  throw new Error(
    'Could not find Chrome/Chromium executable. Set CHROME_PATH=/path/to/chrome and retry.',
  )
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.unref()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 9240
      srv.close(() => resolve(port))
    })
  })
}

async function isReachable(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(1000) })
    return res.ok
  } catch {
    return false
  }
}

async function ensureServer() {
  if (await isReachable(DEFAULT_BASE_URL)) {
    return { baseUrl: DEFAULT_BASE_URL, stop: async () => {} }
  }
  const port = await getFreePort()
  const baseUrl = `http://127.0.0.1:${port}`
  const proc = spawn(
    'npx',
    ['vite', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    { stdio: 'ignore' },
  )
  for (let i = 0; i < 60; i++) {
    if (await isReachable(baseUrl)) {
      return {
        baseUrl,
        stop: async () => {
          proc.kill('SIGTERM')
          await sleep(150)
        },
      }
    }
    await sleep(260)
  }
  proc.kill('SIGKILL')
  throw new Error(`Timed out waiting for Vite server on ${baseUrl}`)
}

async function launchChrome(chromePath) {
  const port = await getFreePort()
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'insidor-resp-test-'))
  const proc = spawn(
    chromePath,
    [
      '--headless=new',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${userDataDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      '--disable-extensions',
      '--disable-background-networking',
      '--window-size=1280,800',
      'about:blank',
    ],
    { stdio: 'ignore' },
  )
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`)
      const targets = await res.json()
      const page = targets.find((t) => t.type === 'page')
      if (page?.webSocketDebuggerUrl) {
        return { proc, userDataDir, wsUrl: page.webSocketDebuggerUrl }
      }
    } catch {}
    await sleep(150)
  }
  proc.kill('SIGKILL')
  throw new Error('Headless Chrome CDP failed to start')
}

class CDP {
  constructor(wsUrl) {
    this.wsUrl = wsUrl
    this.id = 0
    this.pending = new Map()
    this.pageErrors = []
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl)
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true })
      this.ws.addEventListener('error', reject, { once: true })
    })
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data)
      if (msg.method === 'Runtime.exceptionThrown') {
        const desc =
          msg.params?.exceptionDetails?.exception?.description ||
          msg.params?.exceptionDetails?.text ||
          'Uncaught page exception'
        this.pageErrors.push(desc)
      }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id)
        this.pending.delete(msg.id)
        if (msg.error) reject(new Error(msg.error.message))
        else resolve(msg.result)
      }
    })
  }

  send(method, params = {}) {
    const id = ++this.id
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }

  async eval(code) {
    const res = await this.send('Runtime.evaluate', {
      expression: `(async () => { ${code} })()`,
      awaitPromise: true,
      returnByValue: true,
    })
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text)
    }
    return res.result?.value
  }

  async setViewport({ width, height, mobile, dpr }) {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: dpr,
      mobile,
    })
    await this.send('Emulation.setTouchEmulationEnabled', { enabled: mobile })
    await sleep(160)
  }

  async navigate(baseUrl, pathname, full = false) {
    if (full) {
      await this.send('Page.navigate', { url: `${baseUrl}${pathname}` })
      await sleep(750)
      await this.eval(`if (document.fonts) await document.fonts.ready;`)
      await sleep(260)
      return
    }
    await this.eval(`
      window.history.pushState(null, '', ${JSON.stringify(pathname)});
      window.dispatchEvent(new PopStateEvent('popstate'));
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    `)
    await sleep(260)
  }

  async pressEscape() {
    await this.send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 'Escape',
      code: 'Escape',
      windowsVirtualKeyCode: 27,
    })
    await this.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: 'Escape',
      code: 'Escape',
      windowsVirtualKeyCode: 27,
    })
    await sleep(320)
  }

  close() {
    try {
      this.ws.close()
    } catch {}
  }
}

const ROUTE_ASSERTION_SCRIPT = `
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const docOverflow = Math.round(document.documentElement.scrollWidth - vw);

  const isVisible = (el) => {
    let cur = el;
    while (cur && cur !== document.documentElement) {
      const st = getComputedStyle(cur);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.05) {
        return false;
      }
      cur = cur.parentElement;
    }
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };

  const header = document.querySelector('header');
  const headerOverflow = header && isVisible(header)
    ? Math.round(header.scrollWidth - header.clientWidth)
    : 0;

  const nav = [...document.querySelectorAll('nav[aria-label="Primary"]')].find(isVisible);
  const navItems = nav
    ? [...nav.querySelectorAll('a, button')].filter(isVisible).map((el) => {
        const r = el.getBoundingClientRect();
        return {
          label: (el.innerText || el.getAttribute('aria-label') || '').trim(),
          left: Math.round(r.left),
          right: Math.round(r.right),
          height: Math.round(r.height),
        };
      })
    : [];

  const clippedControls = [...document.querySelectorAll('header button, header a, nav button, nav a, main button, main a')]
    .filter((el) => isVisible(el) && !el.closest('[role="dialog"]'))
    .filter((el) => {
      const r = el.getBoundingClientRect();
      let p = el.parentElement;
      while (p && p !== document.body) {
        const ox = getComputedStyle(p).overflowX;
        if (ox === 'auto' || ox === 'scroll') return false;
        p = p.parentElement;
      }
      return r.right > vw + 2 || r.left < -2;
    })
    .map((el) => ({
      label: (el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 32),
      left: Math.round(el.getBoundingClientRect().left),
      right: Math.round(el.getBoundingClientRect().right),
    }))
    .slice(0, 5);

  return { vw, vh, docOverflow, headerOverflow, hasNav: Boolean(nav), navItems, clippedControls };
`

const DIALOG_ASSERTION_SCRIPT = `
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const docOverflow = Math.round(document.documentElement.scrollWidth - vw);
  const dialogs = [...document.querySelectorAll('[role="dialog"]')].map((d) => {
    const r = d.getBoundingClientRect();
    const badInputs = [...d.querySelectorAll('button, input, textarea')]
      .filter((el) => {
        const br = el.getBoundingClientRect();
        return br.width > 0 && (br.right > r.right + 2 || br.left < r.left - 2 || br.right > vw + 2);
      })
      .map((el) => (el.innerText || el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.tagName).trim().slice(0, 28));
    return {
      left: Math.round(r.left),
      right: Math.round(r.right),
      top: Math.round(r.top),
      bottom: Math.round(r.bottom),
      exceedsViewport: r.left < -1 || r.right > vw + 1 || r.top < -1 || r.bottom > vh + 1,
      overflowX: d.scrollWidth > d.clientWidth + 2,
      badInputs,
    };
  });
  return { vw, vh, docOverflow, dialogs };
`

async function main() {
  const chromePath = findChrome()
  const server = await ensureServer()
  const { proc, userDataDir, wsUrl } = await launchChrome(chromePath)
  const cdp = new CDP(wsUrl)
  const failures = []
  let totalChecks = 0

  try {
    await cdp.connect()
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    await cdp.navigate(server.baseUrl, '/', true)

    for (const vp of VIEWPORTS) {
      await cdp.setViewport(vp)
      for (const route of ROUTES) {
        await cdp.navigate(server.baseUrl, route, false)
        const res = await cdp.eval(ROUTE_ASSERTION_SCRIPT)
        totalChecks++
        const errs = []
        if (res.vw !== vp.width) errs.push(`viewport zoomed out (${res.vw} != ${vp.width})`)
        if (res.docOverflow > 1) errs.push(`document horizontal overflow (+${res.docOverflow}px)`)
        if (res.headerOverflow > 2) errs.push(`header overflow (+${res.headerOverflow}px)`)
        if (route !== '/@ayofadipe') {
          if (!res.hasNav || res.navItems.length === 0) {
            errs.push('primary navigation missing or empty')
          } else {
            for (const item of res.navItems) {
              if (item.right > vp.width + 2 || item.left < -2) {
                errs.push(`nav item "${item.label}" outside viewport`)
              }
              if (vp.width < 1024 && item.height < 44) {
                errs.push(`mobile nav item "${item.label}" tap height ${item.height}px < 44px`)
              }
            }
          }
        }
        if (res.clippedControls.length > 0) {
          errs.push(`clipped controls: ${JSON.stringify(res.clippedControls)}`)
        }
        if (errs.length > 0) {
          failures.push({ scope: `${vp.name} ${route}`, errs })
        }
      }
    }

    for (const vp of OVERLAY_VIEWPORTS) {
      await cdp.setViewport(vp)

      await cdp.navigate(server.baseUrl, '/', false)
      await sleep(550)
      await cdp.eval(`
        const btn = [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Auto buy');
        btn?.click();
      `)
      await sleep(400)
      const ab = await cdp.eval(DIALOG_ASSERTION_SCRIPT)
      totalChecks++
      if (ab.dialogs.length === 0) {
        failures.push({ scope: `${vp.name} auto-buy-overlay`, errs: ['dialog did not open'] })
      } else if (ab.dialogs.some((d) => d.exceedsViewport || d.overflowX || d.badInputs.length > 0)) {
        failures.push({ scope: `${vp.name} auto-buy-overlay`, errs: [JSON.stringify(ab.dialogs)] })
      }
      await cdp.pressEscape()
      const abAfter = await cdp.eval(`return document.querySelectorAll('[role="dialog"]').length`)
      if (abAfter !== 0) {
        failures.push({ scope: `${vp.name} auto-buy-escape`, errs: [`${abAfter} dialog(s) stayed open after Escape`] })
      }

      await cdp.navigate(server.baseUrl, '/wallet', false)
      await cdp.eval(`
        const btn = [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Deposit');
        btn?.click();
      `)
      await sleep(400)
      const dep = await cdp.eval(DIALOG_ASSERTION_SCRIPT)
      totalChecks++
      if (dep.dialogs.length === 0) {
        failures.push({ scope: `${vp.name} wallet-deposit-dialog`, errs: ['dialog did not open'] })
      } else if (dep.dialogs.some((d) => d.exceedsViewport || d.overflowX || d.badInputs.length > 0)) {
        failures.push({ scope: `${vp.name} wallet-deposit-dialog`, errs: [JSON.stringify(dep.dialogs)] })
      }
      await cdp.pressEscape()

      await cdp.navigate(server.baseUrl, '/profile', false)
      await cdp.eval(`document.querySelector('button[aria-label="Edit profile"]')?.click()`)
      await sleep(400)
      const edit = await cdp.eval(DIALOG_ASSERTION_SCRIPT)
      totalChecks++
      if (edit.dialogs.length === 0) {
        failures.push({ scope: `${vp.name} edit-profile-dialog`, errs: ['dialog did not open'] })
      } else if (edit.dialogs.some((d) => d.exceedsViewport || d.overflowX || d.badInputs.length > 0)) {
        failures.push({ scope: `${vp.name} edit-profile-dialog`, errs: [JSON.stringify(edit.dialogs)] })
      }
      await cdp.pressEscape()

      await cdp.navigate(server.baseUrl, '/', false)
      await cdp.eval(`
        const trigger = document.querySelector('button[aria-label="Search"], button[aria-label^="Search ("]')
          || document.querySelector('input[aria-label="Search"]');
        trigger?.click();
        trigger?.focus?.();
      `)
      await sleep(350)
      const srch = await cdp.eval(`
        return {
          docOverflow: Math.round(document.documentElement.scrollWidth - window.innerWidth),
          hasInput: Boolean(document.querySelector('input[type="search"], input[aria-label="Search"], input[placeholder*="Search"]')),
        };
      `)
      totalChecks++
      if (srch.docOverflow > 1 || !srch.hasInput) {
        failures.push({ scope: `${vp.name} search-interaction`, errs: [JSON.stringify(srch)] })
      }
      await cdp.pressEscape()
      if (vp.width < 768) {
        const searchStillOpen = await cdp.eval(`return Boolean(document.querySelector('[role="dialog"][aria-label="Search"]'))`)
        if (searchStillOpen) {
          failures.push({ scope: `${vp.name} search-escape`, errs: ['MobileSearch stayed open after Escape'] })
        }
      }
    }

    await cdp.setViewport(VIEWPORTS[0])
    await cdp.navigate(server.baseUrl, '/settings', false)
    await cdp.eval(`[...document.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Account')?.click()`)
    await sleep(160)
    await cdp.eval(`[...document.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Log out')?.click()`)
    await sleep(250)

    for (const vp of [VIEWPORTS[0], VIEWPORTS[5]]) {
      await cdp.setViewport(vp)
      await cdp.navigate(server.baseUrl, '/', false)
      const guest = await cdp.eval(ROUTE_ASSERTION_SCRIPT)
      totalChecks++
      if (guest.docOverflow > 1 || guest.headerOverflow > 2 || guest.clippedControls.length > 0) {
        failures.push({ scope: `${vp.name} guest-home`, errs: [JSON.stringify(guest)] })
      }
      await cdp.eval(`[...document.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Log in')?.click()`)
      await sleep(400)
      const auth = await cdp.eval(DIALOG_ASSERTION_SCRIPT)
      totalChecks++
      if (auth.dialogs.length === 0 || auth.dialogs.some((d) => d.exceedsViewport || d.overflowX)) {
        failures.push({ scope: `${vp.name} auth-prompt`, errs: [JSON.stringify(auth.dialogs)] })
      }
      await cdp.pressEscape()
    }

    if (cdp.pageErrors.length > 0) {
      failures.push({ scope: 'runtime-errors', errs: cdp.pageErrors })
    }

    console.log(
      `Responsive regression suite: ${totalChecks - failures.length}/${totalChecks} checks passed (${failures.length} failed)`,
    )
    if (failures.length > 0) {
      for (const f of failures) {
        console.error(`  FAIL [${f.scope}]: ${f.errs.join('; ')}`)
      }
      process.exitCode = 1
    }
  } finally {
    cdp.close()
    proc.kill('SIGTERM')
    await server.stop()
    await sleep(260)
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true })
    } catch {}
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
