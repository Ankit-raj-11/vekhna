import { createServer } from 'node:http'
import { appendFileSync, mkdirSync } from 'node:fs'

const maskUrl = (raw) => {
  if (typeof raw !== 'string') return raw
  try {
    const u = new URL(raw)
    if (u.hostname.endsWith('.sites.hack.produck.dev')) {
      const site = u.hostname.split('-')[0] || 'site'
      u.hostname = site + '-redacted.sites.hack.produck.dev'
    }
    u.username = ''
    u.password = ''
    return u.href
  } catch {
    return '[invalid-url]'
  }
}

export function engineServer(run) {
  const tracePath =
    process.env.SEARCH_TRACE === '1'
      ? process.env.SEARCH_TRACE_FILE || '.local/trace.jsonl'
      : null
  if (tracePath) mkdirSync('.local', { recursive: true })
  return createServer(async (req, res) => {
    let reqBody = null
    const send = (data) => {
      if (res.writableEnded) return
      const endpoint = ['/find', '/inspect', '/open'].includes(req.url)
        ? req.url
        : 'other'
      if (process.env.SEARCH_METRICS === '1') {
        console.log(
          'metric',
          endpoint,
          data.error?.code ??
            data.results?.length ??
            data.outline?.length ??
            data.content?.length,
          data.warnings?.map((w) => w.code).join(',') || '-',
        )
      }
      if (tracePath) {
        try {
          const auth = Boolean(reqBody?.account)
          const entry = auth
            ? {
                t: Date.now(),
                endpoint,
                auth: true,
                warnings: data.warnings?.map((w) => w.code) || [],
                error: data.error?.code || null,
                count:
                  data.results?.length ??
                  data.outline?.length ??
                  data.content?.length ??
                  null,
              }
            : {
                t: Date.now(),
                endpoint,
                query: reqBody?.query ?? null,
                role: reqBody?.role ?? null,
                freshness: reqBody?.freshness ?? null,
                source: reqBody?.source?.search_url
                  ? maskUrl(reqBody.source.search_url)
                  : null,
                url: reqBody?.url ? maskUrl(reqBody.url) : null,
                slice_id: reqBody?.slice_id ?? null,
                error: data.error?.code || null,
                warnings: data.warnings || [],
                results: data.results?.map((r) => ({
                  url: maskUrl(r.url),
                  title: r.title,
                  date: r.date,
                  trust: r.trust,
                  why: r.why,
                })),
                outline: data.outline?.map((o) => ({
                  slice_id: o.slice_id,
                  kind: o.kind,
                  title: o.title,
                  tokens: o.tokens,
                })),
                contentLen: data.content?.length ?? null,
                content:
                  typeof data.content === 'string'
                    ? data.content.slice(0, 600)
                    : undefined,
                date: data.date ?? null,
              }
          appendFileSync(tracePath, JSON.stringify(entry) + '\n')
        } catch {}
      }
      res.writeHead(200, {
        'content-type': 'application/json',
        'cache-control': 'no-store',
      })
      res.end(JSON.stringify(data))
    }
    const fail = (code) =>
      send({ error: { code, message: 'Request could not be completed.' } })
    if (
      req.method !== 'POST' ||
      req.headers.origin ||
      !['localhost', '127.0.0.1'].includes(req.headers.host?.split(':')[0]) ||
      !req.headers['content-type']?.startsWith('application/json')
    )
      return fail('blocked')
    const signal = AbortSignal.timeout(17500)
    const timeout = () => fail('internal')
    signal.addEventListener('abort', timeout)
    try {
      const chunks = []
      let size = 0
      for await (const chunk of req) {
        if ((size += chunk.length) > 131072) return fail('unsupported')
        chunks.push(chunk)
      }
      reqBody = JSON.parse(Buffer.concat(chunks).toString())
      send(await run(req.url, reqBody, signal))
    } catch (e) {
      fail(
        e.message === 'login_required'
          ? 'blocked'
          : ['blocked', 'not_found', 'unsupported'].includes(e.message)
            ? e.message
            : e instanceof SyntaxError || e instanceof TypeError
              ? 'unsupported'
              : 'internal',
      )
    } finally {
      signal.removeEventListener('abort', timeout)
    }
  })
}
