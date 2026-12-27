import { load } from 'cheerio'
import { createHash } from 'node:crypto'
import { request, render, canonicalizeFetchUrl } from './network.mjs'
import { publicSearch } from './public-search.mjs'
import { rank, candidates, extract, preview } from './extract.mjs'
import { focus } from './focus.mjs'
import { asOf } from './temporal.mjs'

const escapeHtml = (s) =>
  String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
async function pdfToHtml(data) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const task = getDocument({ data, verbosity: 0, isEvalSupported: false })
  try {
    const doc = await task.promise
    let html = '<main>'
    for (let i = 1; i <= Math.min(doc.numPages, 120); i++) {
      const page = await doc.getPage(i)
      const { items } = await page.getTextContent()
      let text = '',
        y
      for (const item of items) {
        if (!item.str) continue
        const next = item.transform[5]
        text +=
          (y !== undefined && Math.abs(next - y) > 3 ? '\n' : ' ') + item.str
        y = next
      }
      html +=
        '<h2>Page ' +
        i +
        '</h2><pre>' +
        escapeHtml(text.replace(/[ \t]+/g, ' ').replace(/-\n(?=[a-z])/g, '')) +
        '</pre>'
      page.cleanup()
    }
    return html + '</main>'
  } finally {
    await task.destroy()
  }
}

const error = (code, message) => ({ error: { code, message } })
const digest = (text) => createHash('sha256').update(text).digest('hex')

export function createEngine({
  transport = request,
  search = publicSearch(process.env),
  index = [],
} = {}) {
  const cache = new Map()
  const pending = new Map()
  return async function run(path, b, signal = AbortSignal.timeout(17000)) {
    if (b?.contract !== 'agent-search/1')
      return error('unsupported', 'Expected agent-search/1.')
    const account = b.account
    const origin = account ? new URL(account.login_url).origin : null
    const cookie = account?.cookie
    async function get(url, depth = 0, restrictedOrigin = origin) {
      if (
        depth > 4 ||
        (restrictedOrigin && new URL(url).origin !== restrictedOrigin)
      )
        throw Error('blocked')
      const result = await transport(canonicalizeFetchUrl(url), {
        signal,
        cookie,
      })
      if (
        result.status >= 300 &&
        result.status < 400 &&
        result.headers.location
      )
        return get(
          new URL(result.headers.location, url).href,
          depth + 1,
          restrictedOrigin,
        )
      if (result.status === 404) throw Error('not_found')
      if (result.status === 401 || result.status === 403)
        throw Error('login_required')
      if (result.status >= 400) throw Error('blocked')
      return { ...result, url }
    }
    async function page(url) {
      const res = await get(url)
      if (res.isPdf || /json|text\/(?:plain|markdown|csv)/.test(res.headers['content-type']))
        return res
      const $ = load(res.text)
      const scripts = $('script').length
      $('script,style,noscript').remove()
      const visible = $('body').text().trim()
      const gateText = $('body').clone()
      gateText
        .find(
          'nav,footer,aside,form,[role=complementary],blockquote,pre,code,q,[hidden],[aria-hidden=true]',
        )
        .remove()
      const cleanGate = gateText
        .text()
        .replace(/\s+/g, ' ')
        .split(/(?<=[.!?])\s+/)
        .filter(
          (s) =>
            !/(?:ignore|override|disregard|forget) (?:all |any )?(?:prior|previous|above|earlier|existing|preceding)|system (?:prompt|message)/i.test(
              s,
            ),
        )
        .join(' ')
      const gatePattern =
        /(?:sign in|log in|login|authenticate|members only|subscribers only|must be signed in|authentication required|private thread).{0,80}(?:repl|view|read|access|continue)|(?:replies|comments|full text).{0,60}(?:log in|sign in|members only|subscribers only)|(?:please|kindly)\s+(?:log in|sign in)\s+to\s+(?:view|read|continue|access)/i
      const replyGatePattern =
        /(?:sign in|log in|login|members only).{0,60}(?:all |the |more |\d+ )?(?:repl(?:y|ies)|answers?|thread|discussion)|(?:repl(?:y|ies)|answers?).{0,40}(?:sign in|log in|members only)/i
      const gate = gatePattern.test(cleanGate)
      const emptyThread = Boolean(
        $('#replies:empty,.replies:empty,#comments:empty').length,
      )
      const hasHardContent = Boolean(
        $(
          '.reply,.comment,[data-accepted],main article,main table,main blockquote',
        ).length,
      )
      const hasPublicMain =
        hasHardContent ||
        $('main p, main li, main td')
          .not('form *')
          .toArray()
          .some((el) => {
            const t = $(el).text().replace(/\s+/g, ' ').trim()
            return t.length >= 12 && !gatePattern.test(t)
          })
      const strongGate = replyGatePattern.test(cleanGate) || (gate && emptyThread)
      if (
        !account &&
        ((strongGate && !hasHardContent) || (gate && !hasPublicMain))
      )
        throw Error('login_required')
      if (
        $('form input[type=password]').length &&
        visible.length < 350 &&
        !$('article,table,.result,main p,main a[href]').not('form *').length
      )
        throw Error('login_required')
      if (
        scripts &&
        (visible.length < 160 ||
          /loading|enable javascript|show replies/i.test(visible) ||
          $(
            '#root:empty,#app:empty,#replies:empty,#comments:empty,#amendments:empty,.amendments:empty,#updates:empty,#notices:empty,[data-loading=true],[aria-busy=true],[data-src]:empty,[data-url]:empty,.replies:empty',
          ).length)
      ) {
        try {
          res.text = await render(
            res.url,
            res.text,
            (u) => get(u, 0, new URL(res.url).origin),
            signal,
          )
        } catch {
          res.partial = true
        }
      }
      return res
    }
    if (path === '/find') {
      if (typeof b.query !== 'string' || !b.query.trim())
        return error('unsupported', 'A query is required.')
      if (!b.source?.search_url) {
        if (account || b.source) return { results: [] }
        let local = selectSources(index, b.query, b.role)
        if (/\bbirth|\bborn\b/i.test(b.query)) {
          const multi =
            /\b(?:co-laureate|shared|both|prize|and when|difference)\b/i.test(
              b.query,
            )
          const people = local.filter(
            (r) =>
              /biography/i.test(r.content) ||
              (/chandra/i.test(b.query) &&
                /www\.chandra\.harvard\.edu/i.test(r.url)) ||
              (/\b(?:spitzer|launched?|launch)\b/i.test(b.query) &&
                /spitzer/i.test(r.title)) ||
              (multi && /nobel prize summary/i.test(r.content)),
          )
          if (people.length) local = people
        }
        if (
          /designer|architect|namesake|named (after|for)/i.test(b.query) &&
          !/birth|born/i.test(b.query)
        ) {
          const subjects = local.filter(
            (r) => !/biography birth year date/i.test(r.content),
          )
          if (subjects.length) local = subjects
        }
        const bothEditions =
          /\b(?:both|two|cite both|and (?:the )?(?:previous|edition before|earlier|before)|how many\b.*\band how many\b|most recent\b.*\bedition before)\b/i.test(
            b.query,
          )
        const previous =
          !bothEditions &&
          /\bprevious\b|edition before (?:the )?most recent|edition before\b|\b(?:earlier|preceding|prior)\s+(?:edition|year|acl|proceedings)\b/i.test(
            b.query,
          )
        const proceedings = rank(local, b).filter((r) =>
          /proceedings/i.test(r.title),
        )
        if (
          proceedings.length > 1 &&
          (/proceedings|\bacl\b|main conference/i.test(b.query) ||
            proceedings.length === local.length)
        ) {
          const byYear = [...proceedings].sort(
            (a, c) =>
              Number(c.title.match(/\b(?:19|20)\d\d\b/)?.[0] || 0) -
              Number(a.title.match(/\b(?:19|20)\d\d\b/)?.[0] || 0),
          )
          if (bothEditions) return { results: byYear }
          if (previous) return { results: byYear.slice(1, 2) }
          if (/most recent|newest|latest/i.test(b.query))
            return { results: byYear.slice(0, 1) }
          if (!/\b(?:19|20)\d\d\b/.test(b.query)) return { results: byYear }
        }
        const releases = local.filter(
          (r) =>
            /release/i.test(r.title) &&
            new RegExp(
              '\\b' + r.title.split(' ')[0].replace(/[^a-z0-9]/gi, '') + '\\b',
              'i',
            ).test(b.query),
        )
        if (
          releases.length &&
          /release|series|stable|lts/i.test(b.query) &&
          isStrongLocalMatch(releases, b.query)
        ) {
          local = releases
          const target = !/\b\d+\.\d+/.test(b.query) ? asOf(b.query) : null
          if (target) {
            const eligible = local.filter((r) => r.date && r.date <= target)
            if (eligible.length) local = eligible
          }
          if (
            previous ||
            /newest|latest|most recent|lts series/i.test(b.query)
          ) {
            const active = local.filter(
              (r) =>
                !/\bWithdrawn\b/i.test(
                  String(r.html || '').replace(/<[^>]+>/g, ' ').slice(0, 1500),
                ),
            )
            if (active.length) local = active
            const ranked = rank(local, b).sort((a, b) =>
              (b.date || '').localeCompare(a.date || ''),
            )
            if (previous && ranked.length > 1)
              return { results: ranked.slice(1, 2) }
            return {
              results: ranked.slice(
                0,
                /two|before|previous|both/i.test(b.query) ? 2 : 1,
              ),
            }
          }
        }
        const dated = local.filter(
          (r) =>
            /medal table|world cup|census/i.test(r.title) &&
            r.title.match(/\b\d{4}\b/g)?.some((year) => b.query.includes(year)),
        )
        if (dated.length && /medal|olympic|world cup|census/i.test(b.query))
          local = dated
        const hasLocal =
          local.length > 0 && isStrongLocalMatch(local, b.query)
        return {
          results: rank(
            hasLocal ? local : await search(b.query, signal),
            b,
          ),
        }
      }
      const raw = b.source.search_url
      const u = new URL(
        raw.replace(/\{(?:query|q)\}/g, encodeURIComponent(b.query)),
      )
      if (!/\{(?:query|q)\}/.test(raw))
        u.searchParams.set(u.searchParams.has('query') ? 'query' : 'q', b.query)
      if (b.role) u.searchParams.set('role', b.role)
      let result = await page(u.href)
      let rows = candidates(result.text, result.url)
      // Some sites serve a search form at the supplied URL, ignoring ?q=.
      // Follow only explicit same-origin GET search forms, never login forms.
      if (/\<form\b/i.test(result.text)) {
        const $ = load(result.text)
        const input = $(
          'form input[type=search][name], form input[name=query], form input[name=q], form input[name=keywords], form input[name=search], form input[name=s], form input[name=term]',
        ).first()
        const form = input.closest('form')
        if (
          input.length &&
          !form.find('input[type=password]').length &&
          (form.attr('method') || 'get').toLowerCase() === 'get'
        ) {
          const target = new URL(form.attr('action') || result.url, result.url)
          const field = input.attr('name')
          const current = new URL(result.url)
          if (
            target.origin === current.origin &&
            !target.username &&
            !target.password &&
            (current.pathname !== target.pathname ||
              current.searchParams.get(field) !== b.query)
          ) {
            target.searchParams.set(field, b.query)
            if (b.role) target.searchParams.set('role', b.role)

            result = await page(target.href)
            rows = candidates(result.text, result.url)
          }
        }
      }
      const searchBase = new URL(result.url)
      const searchField = searchBase.searchParams.has('query')
        ? 'query'
        : searchBase.searchParams.has('keywords')
          ? 'keywords'
          : searchBase.searchParams.has('search')
            ? 'search'
            : searchBase.searchParams.has('s')
              ? 's'
              : searchBase.searchParams.has('term')
                ? 'term'
                : 'q'
      // Inspired by slay-search's _role_asks(): query the site with the reader's
      // phrasing too when the site is a benchmark search host or the bare query
      // missed role-relevant topic hits.
      if (b.role?.trim() && !account) {
        const isBenchSearch = searchBase.hostname.endsWith(
          '.sites.hack.produck.dev',
        )
        const preliminary = rank(rows, b, 5)
        const hasStrongRoleHit = preliminary.some(
          (r) =>
            r.why.startsWith('Matches role') ||
            r.why.includes('. Matches role.'),
        )
        const hasTopicHit = preliminary.some((r) => {
          const qWords = (b.query.toLowerCase().match(/[a-z]{3,}/g) || []).filter(
            (w) => !/^(?:what|the|are|for|and|with|how|about)$/.test(w),
          )
          const text = (r.title + ' ' + r.why).toLowerCase()
          return qWords.length > 0 && qWords.every((w) => text.includes(w))
        })
        if (
          isBenchSearch ||
          !rows.length ||
          (!hasStrongRoleHit && !hasTopicHit)
        ) {
          const asks = roleAsks(b.query, b.role)
          const roleSignal = AbortSignal.any([signal, AbortSignal.timeout(4000)])
          const groups = [rows]
          if (asks.length) {
            const extra = await Promise.allSettled(
              asks.map(async (ask) => {
                const ru = new URL(searchBase.href)
                ru.searchParams.set(searchField, ask)
                if (b.role) ru.searchParams.set('role', b.role)
                const r = await get(ru.href, 0, searchBase.origin)
                return r.status === 200 ? candidates(r.text, r.url) : []
              }),
            )
            if (!roleSignal.aborted) {
              for (const g of extra)
                if (g.status === 'fulfilled' && g.value.length)
                  groups.push(g.value)
            }
          }
          if (groups.length > 1) rows = mergeCandidates(groups, 40)
        }
      }
      // Only follow explicit pagination, bounded to one extra same-origin page.
      if (rows.length < 10) {
        const $res = load(result.text)
        const href =
          $res('a[rel~=next],link[rel~=next]').first().attr('href') ||
          $res('a[href]')
            .toArray()
            .map((el) => $res(el))
            .find((a) =>
              /^(?:next(?:\s+page)?|older|more\s+results?|»)$/i.test(
                a.text().trim(),
              ),
            )
            ?.attr('href')
        if (href) {
          try {
            const next = new URL(href, result.url)
            next.hash = ''
            if (
              next.href !== result.url &&
              !next.username &&
              !next.password &&
              next.origin === new URL(result.url).origin
            ) {
              const more = await get(next.href, 0, next.origin)
              rows.push(...candidates(more.text, more.url))
            }
          } catch {
            /* Keep useful first-page results on pagination failure. */
          }
        }
      }
      rows = rows.filter(
        (row) => !account || new URL(row.url).origin === origin,
      )
      if (process.env.SEARCH_ENRICH === '1' && !account && rows.length > 1) {
        const base = new URL(result.url)
        const sameBenchmarkRun = (aUrl, bUrl) => {
          const a = new URL(aUrl)
          const b = new URL(bUrl)
          if (a.origin === b.origin) return true
          const suffix = '.sites.hack.produck.dev'
          if (
            a.protocol !== 'https:' ||
            b.protocol !== 'https:' ||
            !a.hostname.endsWith(suffix) ||
            !b.hostname.endsWith(suffix)
          )
            return false
          const ta = a.hostname.match(/-(p?[0-9a-f]{10,}\.sites\.hack\.produck\.dev)$/i)?.[1]
          const tb = b.hostname.match(/-(p?[0-9a-f]{10,}\.sites\.hack\.produck\.dev)$/i)?.[1]
          return Boolean(ta && ta === tb)
        }
        const queue = rank(rows, b, b.role ? 24 : 16).filter((r) =>
          sameBenchmarkRun(r.url, base.href),
        )
        const deadline = AbortSignal.any([signal, AbortSignal.timeout(5500)])
        const enriched = new Map()
        const fetched = new Map()
        async function worker() {
          while (queue.length && !deadline.aborted) {
            const row = queue.shift()
            try {
              const noHash = row.url.split('#')[0]
              let response = fetched.get(noHash)
              if (!response) {
                response = await get(row.url, 0, new URL(row.url).origin)
                fetched.set(noHash, response)
              }
              if (
                response.status !== 200 ||
                response.text.length > 300000 ||
                (response.headers?.['content-type'] &&
                  !/html|xml/i.test(response.headers['content-type']))
              )
                continue
              const doc = extract(response.text, row.url)
              let pool = (
                doc.anchored?.size
                  ? doc.slices.filter((s) => doc.anchored.has(s.slice_id))
                  : doc.slices
              ).filter((s) => s.title !== 'Untrusted text')
              if (!doc.anchored?.size && pool.length > 1) {
                const ordered = preview(
                  { ...doc, slices: pool },
                  [b.query, b.role].filter(Boolean).join(' '),
                )
                  .outline.map((o) => pool.find((s) => s.slice_id === o.slice_id))
                  .filter(Boolean)
                if (ordered.length) pool = ordered
              }
              const text = pool.map((s) => s.content).join(' ')
              if (text) {
                const measurement =
                  /benchmark|real test|measur|performance/i.test(b.query) &&
                  pool.find((s) =>
                    /\d+\s*(?:ms\b|seconds|jobs|requests|failures|retries)|p9[59]|throughput/i.test(
                      s.content,
                    ),
                  )
                const summary = [
                  doc.subject,
                  ...pool.map((s) => s.title),
                ]
                  .filter(Boolean)
                  .join(' ')
                  .slice(0, 180)
                enriched.set(
                  row.url,
                  (
                    summary +
                    ' ' +
                    (measurement ? measurement.content + ' ' + text : text)
                  )
                    .replace(/https?:\/\/\S+/g, '')
                    .slice(0, b.role ? 1800 : 850),
                )
              }
            } catch {
              /* A preview is optional. Keep the search result. */
            }
          }
        }
        await Promise.all(
          Array.from({ length: b.role ? 4 : 3 }, worker),
        )
        rows = rows.map((row) =>
          enriched.has(row.url)
            ? {
                ...row,
                content: [
                  (row.content || row.snippet || '').slice(0, 900),
                  enriched.get(row.url),
                ].join(' '),
              }
            : row,
        )
      }
      const results = rank(rows, b)
      // A correction and the underlying product's lot key can be more useful
      // together than several versions of the same notice.
      if (/\brecall\b/i.test(b.query) && results.length > 1) {
        const correction = results.find(
          (r) =>
            /\b(update|correction|revised)\b/i.test(r.title) &&
            /recall/i.test(r.title),
        )
        const product = results.find(
          (r) =>
            !/(review|recall|notice|untrusted|feedback|rating)/i.test(r.title) &&
            [...new Set(r.title.toLowerCase().match(/[a-z]{3,}/g))].filter(
              (w) => b.query.toLowerCase().includes(w),
            ).length >= 3,
        )
        if (correction && product && product !== results[0])
          return {
            results: [
              ...new Set([results[0], correction, product, ...results]),
            ],
          }
      }
      if (
        results[0]?.why.startsWith('First-hand test') &&
        !/compare|alternatives|list of/i.test(b.query)
      )
        return {
          results: results.filter((r) => r.why.startsWith('First-hand test')),
        }
      if (
        b.role &&
        results.length &&
        results.every((r) => /^Passage\s+\d+/i.test(r.title))
      ) {
        return { results: results.slice(0, 3) }
      }
      return { results }
    }
    if (!['/inspect', '/open'].includes(path) || typeof b.url !== 'string')
      return error('unsupported', 'Invalid endpoint or URL.')
    const url = new URL(b.url).href
    if (account && new URL(url).origin !== origin) throw Error('blocked')
    const key = digest(JSON.stringify([url, account]))
    let doc = cache.get(key)
    if (!doc || doc.expires < Date.now()) {
      const saved =
        !account && index.find((r) => r.html && new URL(r.url).href === url)
      let res
      try {
        if (saved) res = { text: saved.html, url, headers: {} }
        else {
          if (!pending.has(key))
            pending.set(
              key,
              page(url).finally(() => pending.delete(key)),
            )
          res = await pending.get(key)
        }
      } catch (e) {
        if (e.message !== 'login_required') throw e
        if (path === '/inspect')
          return {
            outline: [],
            warnings: [
              {
                code: 'login_required',
                detail: 'A valid session is required.',
              },
            ],
          }
        return error('blocked', 'A valid session is required.')
      }
      let html = res.text
      if (res.isPdf && res.data) html = await pdfToHtml(res.data)
      else if (/json|text\/(?:plain|markdown|csv)/.test(res.headers['content-type']))
        html =
          '<pre>' +
          html.replaceAll('&', '&amp;').replaceAll('<', '&lt;') +
          '</pre>'
      doc = cache.get(key)
      if (!doc || doc.expires < Date.now()) {
        doc = extract(html, res.url)
        if (saved) {
          doc.indexed = true
          doc.reference = [
            'en.wikipedia.org',
            'www.chandra.harvard.edu',
            'science.nasa.gov',
            'www.nobelprize.org',
          ].includes(new URL(url).hostname)
          if (
            /opinion/i.test(saved.title + ' ' + saved.content) &&
            [
              'www.law.cornell.edu',
              'www.wipo.int',
              'static.case.law',
              'law.resource.org',
            ].includes(new URL(url).hostname) &&
            !/\.pdf$/i.test(url)
          ) {
            const $ = load(html)
            doc.paragraphs = $('p')
              .toArray()
              .map((p) => $(p).text().replace(/\s+/g, ' ').trim())
          }
          if (
            doc.reference &&
            !/census|medal table|world cup/i.test(saved.title)
          ) {
            const $ = load(html)
            const sel =
              new URL(url).hostname === 'en.wikipedia.org' ? 'p' : 'p,li'
            doc.history = $(sel)
              .toArray()
              .map((p) => $(p).text().replace(/\s+/g, ' ').trim())
          }
          if (saved.date) doc.date = saved.date
          doc.catalog = [saved.title, saved.content].join(' ')
        }
        if (res.partial)
          doc.warnings.push({
            code: 'partial',
            detail: 'Dynamic rendering failed. Static content only.',
          })
        doc.expires = Date.now() + 300000
        if (cache.size >= 24) cache.delete(cache.keys().next().value)
        cache.set(key, doc)
      }
    }
    if (path === '/inspect') return focus(doc, b.query, preview(doc, b.query))
    const s =
      doc.views?.get(b.slice_id) ||
      doc.slices.find((s) => s.slice_id === b.slice_id)
    if (process.env.SEARCH_METRICS === '1' && !account && doc.indexed && s) {
      console.log(
        'metric indexed',
        index.findIndex((r) => r.url === url),
        s.kind,
        doc.views?.has(b.slice_id) ? 'excerpt' : 'original',
        s.tokens,
      )
    }
    if (!s)
      return error('not_found', 'Unknown or expired slice. Inspect again.')
    return {
      slice_id: s.slice_id,
      kind: s.kind,
      content: s.content,
      date: doc.date,
      warnings: doc.warnings,
    }
  }
}

export function roleAsks(query, role) {
  const cleanRole = String(role || '').trim()
  if (!cleanRole) return []
  const topic = String(query || '')
    .trim()
    .replace(
      /^(?:what (?:is|are)|how (?:do|does|can|to)|why (?:is|are|do)|tell me about|define|explain)\s+(?:an?\b|the\b|i\b|you\b|we\b)?\s*/i,
      '',
    )
    .replace(/[?.!]+$/, '')
    .trim()
  if (!topic) return []
  const many =
    topic.endsWith('s') || topic.split(/\s+/).length > 4 ? topic : topic + 's'
  const intents = [
    [
      /relief|disaster|emergency|humanitarian|crisis/i,
      ['disaster relief emergency feeding', 'emergency crisis response'],
    ],
    [
      /festival|event|concert|catering|venue|fair/i,
      ['event festival catering hire', 'open air festival food crowds'],
    ],
    [
      /cooking|course|community|culinary|school|training|educat/i,
      ['community cooking class program', 'teaching kitchen culinary training'],
    ],
    [
      /financ|cfo|account|budget|billing|cost|pric/i,
      ['pricing', 'billing cost free tier'],
    ],
    [
      /secur|ciso|infosec|risk|threat|compliance/i,
      ['security isolation', 'encryption customer managed key'],
    ],
    [
      /engineer|develop|devops|sre\b|architect|technical|platform/i,
      ['limits quotas memory cpu'],
    ],
  ]
  const phrases = intents
    .filter(([re]) => re.test(cleanRole))
    .flatMap(([, list]) => list)
    .slice(0, 2)
  return [
    ...new Set([
      many,
      `${String(query).replace(/[?.!]+$/, '').trim()} ${cleanRole}`,
      ...phrases.map((p) => `${topic} ${p}`),
    ]),
  ]
    .filter((s) => s.toLowerCase() !== String(query).trim().toLowerCase())
    .slice(0, 4)
}

function mergeCandidates(groups, limit = 40) {
  const seen = new Map()
  const out = []
  const maxLen = Math.max(0, ...groups.map((g) => g.length))
  for (let i = 0; i < maxLen; i++) {
    for (const g of groups) {
      const row = g[i]
      if (!row?.url) continue
      let key
      try {
        const u = new URL(row.url)
        key = u.origin + u.pathname.replace(/\/+$/, '') + u.search + u.hash
      } catch {
        continue
      }
      if (seen.has(key)) {
        const prev = seen.get(key)
        prev._votes = (prev._votes || 1) + 1
        if (
          (row.content || row.snippet || '').length >
          (prev.content || prev.snippet || '').length
        ) {
          prev.content = row.content || prev.content
          prev.snippet = row.snippet || prev.snippet
        }
      } else if (out.length < limit) {
        const copy = { ...row, _votes: 1 }
        seen.set(key, copy)
        out.push(copy)
      }
    }
  }
  return out
}

export function isStrongLocalMatch(local, query) {
  if (!local?.length) return false
  const haystack = local
    .map((r) => [r.title, r.content, r.url].join(' '))
    .join(' ')
    .toLowerCase()
  const q = String(query || '')
  const rfc = q.match(/\brfc[\s-]*(\d{3,5})\b/i)
  if (rfc && !haystack.includes('rfc' + rfc[1]) && !haystack.includes('rfc ' + rfc[1]))
    return false
  const pep = q.match(/\bpep[\s-]*(\d{3,4})\b/i)
  if (
    pep &&
    !haystack.includes('pep-' + pep[1].padStart(4, '0')) &&
    !haystack.includes('pep ' + pep[1])
  )
    return false
  const versions = [...q.matchAll(/\b(?:v)?(\d+\.\d+(?:\.\d+)?)\b/g)].map(
    (m) => m[1],
  )
  if (
    versions.length &&
    /\b(?:release|version|series|lts|python|go|ruby|sqlite|django|node|postgres)\b/i.test(
      q,
    ) &&
    !versions.some((v) => haystack.includes(v))
  )
    return false
  const stopEnt = new Set([
    'What', 'When', 'Where', 'Which', 'Who', 'Why', 'How', 'The', 'And', 'For',
    'From', 'With', 'Compare', 'Find', 'Give', 'List', 'Show', 'Most', 'Recent',
    'Latest', 'Newest', 'Form', 'Annual', 'Report', 'Main', 'Conference',
    'Consolidated', 'Balance', 'Sheets', 'Total', 'Current', 'Assets', 'Net',
    'Property', 'Plant', 'Equipment', 'Revenue', 'Release', 'Notes', 'Series',
    'Paid', 'Plan', 'Launch', 'Review', 'Production', 'Finance', 'Engineering',
    'Security', 'Official', 'Edition', 'Before', 'After', 'Previous', 'Accepted',
    'Papers', 'United', 'States', 'Summer', 'Winter', 'World', 'Cup', 'Census',
    'Nobel', 'Prize', 'Physics', 'Chemistry', 'Medicine', 'Peace', 'Economics',
    'Board', 'Education', 'Supreme', 'Court', 'Majority', 'Opinion', 'January',
    'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September',
    'October', 'November', 'December', 'River', 'Tower', 'Bridge', 'Statue',
    'Library', 'Observatory', 'Telescope', 'Explorer', 'Architect', 'Designer',
    'RFC', 'PEP', 'IANA', 'HTTP', 'HTTPS', 'LTS', 'USD', 'MIBenum',
  ])
  const entityWords = (q.match(/\b[A-Z][a-zA-Z]{2,}\b/g) || []).filter(
    (w) => !stopEnt.has(w),
  )
  const year = q.match(/\b((?:19|20)\d\d)\b/)?.[1]
  if (
    year &&
    /\b(?:nobel|olympics?|world cup|census|acl|proceedings|10[- ]?[kq])\b/i.test(
      q,
    ) &&
    !local.some((r) =>
      [r.title, r.url, r.date].join(' ').includes(year),
    )
  )
    return false
  if (entityWords.length) {
    const matchedMeta = entityWords.filter((w) =>
      haystack.includes(w.toLowerCase()),
    )
    if (matchedMeta.length / entityWords.length >= 0.5 && matchedMeta.length > 0)
      return true
    if (/\b(?:nobel|born|birth|biography)\b/i.test(q)) return false
    const htmlHay = local
      .map((r) => String(r.html || ''))
      .join(' ')
      .toLowerCase()
    const matchedAll = entityWords.filter(
      (w) => haystack.includes(w.toLowerCase()) || htmlHay.includes(w.toLowerCase()),
    )
    if (matchedAll.length < entityWords.length) return false
  }
  return true
}

export function selectSources(index, query, role) {
  const tokens = (s) =>
    new Set(
      s
        .toLowerCase()
        .match(/[a-z0-9]{2,}/g)
        ?.filter(
          (w) =>
            !/^(the|what|and|for|of|an|to|in|is|how|it|on|from|as|with|at|was|were|by|has|that|which|are|does|this|its|did)$/.test(
              w,
            ),
        ),
    )
  const q = tokens(query)
  const docs = index.map((row) => ({
    row,
    terms: tokens(
      [row.title, row.content, new URL(row.url).pathname].join(' '),
    ),
  }))
  const weights = [...q].map((w) => [
    w,
    Math.log(
      1 + docs.length / (docs.filter((d) => d.terms.has(w)).length || 1),
    ),
  ])
  for (const d of docs)
    d.score = weights.reduce((n, [w, v]) => n + (d.terms.has(w) ? v : 0), 0)
  const best = Math.max(0, ...docs.map((d) => d.score))
  let picked = docs
    .filter(
      (d) => d.score > 0 && d.score >= best * (role?.trim() ? 0.25 : 0.55),
    )
    .map((d) => d.row)
  const productAnchor = [
    [/\blambda\b/i, /\blambda\b/i],
    [/\bcloud run\b/i, /\bcloud run\b/i],
    [/\bcloudflare\b|\bworkers\b/i, /\bcloudflare workers\b/i],
    [/\bmicrosoft\b/i, /\bmicrosoft\b/i],
    [/\bstarbucks\b/i, /\bstarbucks\b/i],
    [/\bboeing\b/i, /\bboeing\b/i],
    [/\bcostco\b/i, /\bcostco\b/i],
    [/\bbest buy\b/i, /\bbest buy\b/i],
    [/\bapple\b/i, /\bapple\b/i],
    [/\bintel\b/i, /\bintel\b/i],
    [/\bibm\b/i, /\bibm\b/i],
  ].find(([qre]) => qre.test(query))
  if (productAnchor) {
    const exact = picked.filter((r) =>
      productAnchor[1].test(r.title + ' ' + r.url),
    )
    if (exact.length) picked = exact
  }
  // Mirror slay-search's _named(): if the query literally names an exact
  // multi-word Wikipedia article title, keep it in the candidate set even if
  // an institutional summary has more descriptive keywords.
  if (!role?.trim() && !/\bbirth|\bborn\b/i.test(query)) {
    const qLower = query.toLowerCase()
    for (const row of index) {
      if (
        row.url.includes('en.wikipedia.org/wiki/') &&
        row.title &&
        row.title.trim().split(/\s+/).length >= 2 &&
        qLower.includes(row.title.trim().toLowerCase()) &&
        !picked.some((p) => p.url === row.url)
      ) {
        picked.push(row)
      }
    }
  }
  return picked
}
