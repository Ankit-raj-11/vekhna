// Only explicitly approved public queries may leave via Tavily.
export function publicSearch(env, send = fetch) {
  const key = env.TAVILY_API_KEY
  const allowed = new Set(
    (env.PUBLIC_QUERIES || '')
      .split('|')
      .map((q) => q.trim())
      .filter(Boolean),
  )
  let remaining = 100
  const cache = new Map()
  return async (query, signal) => {
    if (!key || env.TAVILY_ENABLED !== 'true' || !allowed.has(query)) return []
    if (cache.get(query)?.expires > Date.now()) return cache.get(query).rows
    if (remaining <= 0) return []
    remaining--
    const res = await send('https://api.tavily.com/search', {
      method: 'POST',
      redirect: 'error',
      signal,
      headers: {
        Authorization: 'Bearer ' + key,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        query,
        search_depth: 'basic',
        max_results: 10,
        include_answer: false,
      }),
    })
    if (!res.ok) throw Error('blocked')
    const { results } = await res.json()
    cache.set(query, { rows: results, expires: Date.now() + 300000 })
    return results
  }
}

function parseExaText(text) {
  const rows = []
  const blocks = String(text || '').split(/(?=^Title:\s+)/m)
  for (const block of blocks) {
    const title = block.match(/^Title:\s*(.+)$/m)?.[1]?.trim()
    const url = block.match(/^URL:\s*(https?:\/\/\S+)$/m)?.[1]?.trim()
    const date = block.match(/^Published Date:\s*(.+)$/m)?.[1]?.trim() || null
    const snippet = block
      .replace(/^(?:Title|URL|Published Date|Author|ID):.*$/gm, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 600)
    if (url && /^https?:\/\//.test(url))
      rows.push({ url, title: title || url, date, snippet })
  }
  return rows
}

// Keyless live open-web discovery for unindexed queries (Exa MCP + Wikipedia API).
// Opt-in Tavily still takes precedence when explicitly configured and allowlisted.
export function livePublicSearch(env = process.env, send = fetch) {
  const tavily = publicSearch(env, send)
  const cache = new Map()
  const ua = 'Vekhna/1.0 (+https://github.com/Ankit-raj-11/vekhna)'
  const minGapMs = Number(env.EXA_MIN_GAP_MS || 450)
  let exaQueue = Promise.resolve()
  let lastExaAt = 0

  function scheduleExa(fn) {
    const task = exaQueue.then(async () => {
      const wait = Math.max(0, lastExaAt + minGapMs - Date.now())
      if (wait > 0) await new Promise((r) => setTimeout(r, wait))
      try {
        return await fn()
      } finally {
        lastExaAt = Date.now()
      }
    })
    exaQueue = task.catch(() => {})
    return task
  }

  async function exaSearchOnce(query, signal) {
    const res = await send('https://mcp.exa.ai/mcp', {
      method: 'POST',
      signal,
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'user-agent': ua,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'web_search_exa',
          arguments: { query, numResults: 8 },
        },
      }),
    })
    if (res.status === 429) return { rows: [], rateLimited: true }
    if (!res.ok) return { rows: [], rateLimited: false }
    const raw = await res.text()
    if (/"ai\.exa\/rateLimited"\s*:\s*true|hit Exa's free MCP rate limit/i.test(raw))
      return { rows: [], rateLimited: true }
    const jsonText = raw.includes('\ndata:')
      ? raw
          .split('\n')
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trim())
          .pop() || '{}'
      : raw
    const payload = JSON.parse(jsonText)
    const contentText = (payload?.result?.content || [])
      .map((c) => c?.text || '')
      .join('\n')
    return { rows: parseExaText(contentText), rateLimited: false }
  }

  async function exaSearch(query, signal) {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (signal.aborted) return []
      const { rows, rateLimited } = await scheduleExa(() =>
        exaSearchOnce(query, signal),
      ).catch(() => ({ rows: [], rateLimited: false }))
      if (rows.length) return rows
      if (!rateLimited || attempt === 2) return []
      const delay = 1500 * (attempt + 1)
      await new Promise((resolve) => {
        const t = setTimeout(resolve, delay)
        signal.addEventListener(
          'abort',
          () => {
            clearTimeout(t)
            resolve()
          },
          { once: true },
        )
      })
    }
    return []
  }

  async function wikiSearch(query, signal) {
    const u = new URL('https://en.wikipedia.org/w/api.php')
    u.searchParams.set('action', 'query')
    u.searchParams.set('list', 'search')
    u.searchParams.set('format', 'json')
    u.searchParams.set('srlimit', '5')
    u.searchParams.set('srsearch', query)
    const res = await send(u.href, {
      signal,
      headers: { 'user-agent': ua, accept: 'application/json' },
    })
    if (!res.ok) return []
    const data = await res.json()
    return (data?.query?.search || []).map((item) => ({
      url:
        'https://en.wikipedia.org/wiki/' +
        encodeURIComponent(String(item.title || '').replace(/ /g, '_')),
      title: item.title,
      date: item.timestamp ? String(item.timestamp).slice(0, 10) : null,
      snippet: String(item.snippet || '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&quot;/g, '"')
        .replace(/&amp;/g, '&')
        .replace(/\s+/g, ' ')
        .trim(),
    }))
  }

  return async (query, signal) => {
    const q = String(query || '').trim()
    if (!q) return []
    const tavilyRows = await tavily(q, signal).catch(() => [])
    if (tavilyRows.length) return tavilyRows
    if (env.LIVE_SEARCH === 'false') return []
    if (cache.get(q)?.expires > Date.now()) return cache.get(q).rows
    const timeout = AbortSignal.any([
      signal,
      AbortSignal.timeout(Number(env.LIVE_SEARCH_TIMEOUT_MS || 12000)),
    ])
    const [exaOut, wikiOut] = await Promise.allSettled([
      exaSearch(q, timeout),
      wikiSearch(q, timeout),
    ])
    const seen = new Map()
    for (const outcome of [exaOut, wikiOut]) {
      if (outcome.status !== 'fulfilled') continue
      for (const row of outcome.value) {
        if (!row?.url) continue
        if (!seen.has(row.url)) seen.set(row.url, row)
      }
    }
    const rows = [...seen.values()]
    // Only cache when Exa succeeded so a transient 429 doesn't poison cache with Wikipedia-only noise
    if (exaOut.status === 'fulfilled' && exaOut.value.length)
      cache.set(q, { rows, expires: Date.now() + 300000 })
    return rows
  }
}
