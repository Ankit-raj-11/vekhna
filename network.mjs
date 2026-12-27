import http from 'node:http'
import https from 'node:https'
import { lookup } from 'node:dns/promises'
import ipaddr from 'ipaddr.js'
import { chromium } from 'playwright-core'

export function publicAddress(address) {
  return ipaddr.process(address).range() === 'unicast'
}

export function canonicalizeFetchUrl(raw) {
  const u = new URL(raw)
  u.hash = ''
  if (
    /(?:^|\.)sec\.gov$/i.test(u.hostname) &&
    /^\/ix(?:\/index\.html)?$/i.test(u.pathname)
  ) {
    const doc = u.searchParams.get('doc')
    if (doc && doc.startsWith('/Archives/edgar/'))
      return 'https://www.sec.gov' + doc
  }
  const rfcInfo =
    /(?:^|\.)rfc-editor\.org$/i.test(u.hostname) &&
    u.pathname.match(/^\/info\/rfc(\d{3,5})\/?$/i)
  if (rfcInfo) return `https://www.rfc-editor.org/rfc/rfc${rfcInfo[1]}.html`
  return u.href
}

export async function request(
  url,
  { cookie, body, type, signal, timeoutMs = 8000 } = {},
) {
  const u = new URL(canonicalizeFetchUrl(url))
  if (!/^https?:$/.test(u.protocol) || u.username || u.password)
    throw Error('blocked')
  const host = u.hostname.replace(/^\[|\]$/g, '')
  const ips = await lookup(host, { all: true })
  if (!ips.length || !ips.every((ip) => publicAddress(ip.address)))
    throw Error('blocked')
  const { address, family } = ips[0]
  const reqSignal = signal
    ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
    : AbortSignal.timeout(timeoutMs)
  return new Promise((resolve, reject) => {
    const headers = {
      'user-agent': 'Vekhna/1.0 (+https://github.com/Ankit-raj-11/vekhna)',
      'accept-encoding': 'identity',
    }
    if (cookie) headers.cookie = cookie
    if (body)
      headers['content-type'] = type || 'application/x-www-form-urlencoded'
    const client = u.protocol === 'https:' ? https : http
    const req = client.request(
      u,
      {
        agent: false,
        signal: reqSignal,
        headers,
        method: body ? 'POST' : 'GET',
        autoSelectFamily: false,
        lookup: (_, opts, cb) => cb(null, address, family),
      },
      async (res) => {
        try {
          const chunks = []
          let size = 0
          for await (const chunk of res) {
            if ((size += chunk.length) > 12_000_000) throw Error('unsupported')
            chunks.push(chunk)
          }
          const buf = Buffer.concat(chunks)
          const ct = String(res.headers['content-type'] || '').toLowerCase()
          const isPdf =
            /application\/pdf/.test(ct) ||
            (buf.length >= 5 && buf.subarray(0, 5).toString() === '%PDF-')
          resolve({
            status: res.statusCode,
            headers: res.headers,
            text: isPdf ? '' : buf.toString(),
            ...(isPdf ? { isPdf: true, data: new Uint8Array(buf) } : {}),
          })
        } catch (e) {
          reject(e)
        }
      },
    )
    req.on('error', reject)
    req.end(body)
  })
}

export async function render(url, html, load, signal) {
  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || 'msedge',
    chromiumSandbox: true,
    timeout: 5000,
    args: [
      '--disable-background-networking',
      '--disable-quic',
      '--proxy-server=http://127.0.0.1:1',
      '--proxy-bypass-list=<-loopback>',
    ],
  })
  const close = () => browser.close().catch(() => {})
  signal.addEventListener('abort', close, { once: true })
  try {
    signal.throwIfAborted()
    const page = await browser.newPage({
      serviceWorkers: 'block',
      acceptDownloads: false,
    })
    await page.routeWebSocket('**/*', (ws) => ws.close())
    let remaining = 24
    await page.route('**/*', async (route) => {
      const r = route.request()
      try {
        if (
          --remaining < 0 ||
          r.method() !== 'GET' ||
          new URL(r.url()).origin !== new URL(url).origin
        )
          return await route.abort()
        if (r.isNavigationRequest()) {
          if (
            r.frame() !== page.mainFrame() ||
            r.url() !== new URL(url).href.split('#')[0]
          )
            return await route.abort()
          return await route.fulfill({ contentType: 'text/html', body: html })
        }
        if (!['fetch', 'xhr', 'script'].includes(r.resourceType()))
          return await route.abort()
        const result = await load(r.url())
        await route.fulfill({
          body: result.text,
          status: result.status,
          contentType: result.headers['content-type'] || 'text/plain',
        })
      } catch {
        await route.abort().catch(() => {})
      }
    })
    await page.goto(url, { timeout: 5000, waitUntil: 'domcontentloaded' })
    const pending =
      '#replies:empty,#comments:empty,.replies:empty,#root:empty,#app:empty,[aria-busy=true],[data-loading=true]'
    if (await page.locator(pending).count()) {
      await page
        .waitForFunction(
          (selector) =>
            [...document.querySelectorAll(selector)].every((el) =>
              el.shadowRoot?.textContent.trim(),
            ),
          pending,
          { timeout: 3500 },
        )
        .catch(() => {})
    }
    await page
      .waitForLoadState('networkidle', { timeout: 2500 })
      .catch(() => {})
    // page.content() alone drops open shadow trees. Copy their rendered
    // children into an inert snapshot, leaving the running page unchanged.
    return await page.evaluate(() => {
      const snapshot = document.documentElement.cloneNode(true)
      function expand(source, copy) {
        const originals = source.querySelectorAll('*')
        const clones = copy.querySelectorAll('*')
        originals.forEach((node, i) => {
          if (!node.shadowRoot) return
          const fragment = document.createDocumentFragment()
          for (const child of node.shadowRoot.childNodes)
            fragment.append(child.cloneNode(true))
          expand(node.shadowRoot, fragment)
          clones[i].append(fragment)
        })
      }
      expand(document.documentElement, snapshot)
      return snapshot.outerHTML
    })
  } finally {
    signal.removeEventListener('abort', close)
    await close()
  }
}
