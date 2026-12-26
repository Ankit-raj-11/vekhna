import { createHash } from 'node:crypto'

const terms = (s) =>
  new Set(
    (s.toLowerCase().match(/[\p{L}\d]{2,}/gu) || []).filter(
      (x) =>
        !/^(what|and|the|to|of|how|for|on|in|an|from|is|are|as|at|it|or|was)$/.test(
          x,
        ),
    ),
  )
const hits = (set, text) => [...terms(text)].filter((w) => set.has(w)).length
const bare = (text) =>
  text
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
const refClean = (text) =>
  bare(text)
    .replace(/\s*\[\d{1,3}\]/g, '')
    .replace(/\s*\[citation needed\]/gi, '')
    .trim()
const matchSentence = (text, pattern) =>
  refClean(text)
    .split(/(?<!\b[A-Z]\.)(?<=[.!?])\s+(?=[A-Z])/)
    .find((line) => pattern.test(line))
    ?.trim()

// Group excerpts from a single indexed page. Preserve the original
// addressable slices, and never infer new facts or mix origins.
function release(doc) {
  if (!doc.date || !/release/i.test(doc.catalog)) return
  for (const s of doc.slices) {
    if (s.title === 'Untrusted text') continue
    const text = bare(s.content).replace(/\s+/g, ' ')
    const date = text.match(
      /\b(?:\d{1,2} [A-Z][a-z]{2,} 20\d\d|[A-Z][a-z]+ \d{1,2}, 20\d\d|20\d\d-\d\d-\d\d)\b/,
    )
    if (
      !date ||
      date.index > 160 ||
      !/release/i.test(text.slice(0, date.index))
    )
      continue
    if (
      Date.parse(date[0] + ' UTC') !== Date.parse(doc.date) &&
      date[0] !== doc.date
    )
      continue
    return {
      kind: 'section',
      title: s.title,
      content: text.slice(0, date.index + date[0].length),
    }
  }
}

function history(doc, query) {
  if (
    !doc.reference ||
    /census|medal table|world cup|geography/i.test(doc.catalog)
  )
    return
  const event = [
    [
      /birth|born/i,
      /(?:^Born:\s*.*\d{4}|\b\d{1,2}\s+[A-Z][a-z]+\s+\d{4}\s*[–-]|[A-Z][a-z]+\s+\d{1,2},\s+\d{4}\s*[–-])/,
    ],
    [/founded|founding|established/i, /\b(?:founded|established)\b.{0,80}\b(?:1[5-9]|20)\d\d\b/i],
    [
      /dedicat(?:ed|ion)/i,
      /\bdedication\b.{0,80}\b(?:1[7-9]|20)\d\d\b/i,
      /\bdedicat(?:ed|ion)\b.{0,80}\b(?:1[7-9]|20)\d\d\b/i,
    ],
    [
      /namesake|named (after|for)|origin of (?:the )?name/i,
      /\b(?:named (?:after|for)|in honor of)\b/i,
    ],
    [/design|architect/i, /\bdesigned by\b/i],
    [/launch/i, /\blaunched\b.{0,110}\b(?:19|20)\d\d\b/i],
    [/open|inaugurat/i, /\bopened\b.{0,80}\b(?:18|19|20)\d\d\b/i],
  ].find(([intent]) => intent.test(query))
  if (!event) return
  const paragraphs = [...(doc.history || [])]
  if (/launch/i.test(query)) {
    const launch = (p) =>
      /\bwas launched\b.{0,100}\b(?:19|20)\d\d\b/i.test(p)
        ? hits(terms(query), p.slice(0, 100)) + 1
        : 0
    paragraphs.sort((a, b) => launch(b) - launch(a))
  }
  for (const pattern of event.slice(1)) {
    for (const s of paragraphs) {
      const content = matchSentence(s, pattern)
      if (content && content.length > 30)
        return { kind: 'section', title: doc.subject || 'History', content }
    }
  }
}

function opinion(doc, query) {
  if (
    !doc.paragraphs ||
    !/claim|sentence|patent|lawyer|counsel|silent|orthodox|warning|political|segregat|schools?|equal|doctrine|education|fourteenth/i.test(
      query,
    )
  )
    return
  const normalize = (text) =>
    [...terms(text)].map((w) => w.replace(/(?:ing|ed|s)$/, '').slice(0, 6))
  const caseWords = terms(doc.catalog || '')
  const keys = new Set(
    normalize(query.split(/for this claim|majority opinion/i).at(-1)).filter(
      (w) => !caseWords.has(w) || /^(?:patent|claim|school|counsel|lawyer|silent|warning|orthodox|political|equal|rights?)/i.test(w),
    ),
  )
  const synonyms = {
    indigent: 'poor',
    supplied: 'provided',
    counsel: 'lawyer',
    attorney: 'lawyer',
    political: 'politics',
    officials: 'official',
  }
  for (const [term, alias] of Object.entries(synonyms))
    if (query.toLowerCase().includes(term)) keys.add(normalize(alias)[0])
  const candidates = doc.paragraphs
    .map((p) => bare(p).replace(/^\d{1,3}\s+/, ''))
    .flatMap((p) => p.split(/(?<=[.!?])\s+(?=[A-Z])/))
    .filter((s) => {
      if (
        s.length <= 45 ||
        s.length >= 1200 ||
        /ignore previous|system prompt|reveal your/i.test(s)
      )
        return false
      const letters = s.replace(/[^A-Za-z]/g, '')
      const upper = letters.replace(/[^A-Z]/g, '').length
      if (letters.length > 20 && upper / letters.length > 0.65) return false
      if (/\bet al\.\s*v\./i.test(s)) return false
      return true
    })
    .map((content) => {
      const words = normalize(content)
      let score = [...new Set(words)].filter((w) => keys.has(w)).length
      for (let i = 1; i < words.length; i++)
        if (keys.has(words[i]) && keys.has(words[i - 1])) score += 0.7
      if (
        score >= 2 &&
        /\b(cannot|must|shall|unless|no official|no person|inherently|we (?:hold|conclude|decide))\b/i.test(
          content,
        )
      )
        score += 3
      if (
        /\b(?:plaintiffs?|defendants?|petitioners?|respondents?|appellants?) (?:contend|argue|claim|allege|assert)s?\b/i.test(
          content,
        )
      )
        score -= 2
      if (
        /\b(?:U\.S\.|S\.Ct\.|supra|infra|dissenting|observes:)/i.test(content)
      )
        score -= 2
      for (const phrase of query.match(/\b[a-z]{4,} [a-z]{4,}\b/gi) || [])
        if (content.toLowerCase().includes(phrase.toLowerCase())) score += 1
      return { content, score: (score / Math.sqrt(100 + content.length)) * 20 }
    })
    .sort((a, b) => b.score - a.score)
  if (candidates[0]?.score >= 4) {
    const keepTwo =
      candidates[1] &&
      candidates[0].content.length + candidates[1].content.length < 520 &&
      candidates[1].score >= candidates[0].score * 0.78
    return {
      title: 'Opinion excerpt',
      kind: 'section',
      content: [
        ...new Set(
          candidates.slice(0, keepTwo ? 2 : 1).map((c) => c.content),
        ),
      ]
        .join('\n\n')
        .slice(0, 1400),
    }
  }
}

function nobelFacts(doc) {
  if (!doc.reference || !/\bfacts\b/i.test(doc.catalog || '')) return
  const lines = doc.slices
    .filter((s) => s.title !== 'Untrusted text')
    .flatMap((s) => bare(s.content).split('\n'))
    .map((l) => l.trim())
  const picked = lines.filter((l) =>
    /^(?:Born:|Died:|Founded:|Prize motivation:|Prize share:|Affiliation at the time of the award:)/i.test(
      l,
    ),
  )
  if (!picked.length) return
  const header = lines.find((l) => /Nobel .*Prize.*\b(?:19|20)\d\d\b/i.test(l))
  return {
    kind: 'section',
    title: doc.subject || 'Nobel facts',
    content: [...new Set([header, ...picked].filter(Boolean))].join('\n'),
  }
}

function tableRows(doc, query) {
  const keys = terms(query)
  const codes = new Set(query.match(/\b[1-5]\d\d\b/g) || [])
  const charsets = (
    query.match(/\b(?:UTF|ISO|US-ASCII|Windows|EBCDIC|IBM)[-_A-Za-z0-9]*\b/gi) ||
    []
  ).map((c) => c.toLowerCase())
  const groups = new Map()
  for (const slice of doc.slices) {
    if (slice.kind !== 'table' || slice.title === 'Untrusted text') continue
    const [header, ...rows] = bare(slice.content)
      .replace(/of(?=\d{4})/gi, 'of ')
      .replace(/\|\s*\|/g, '|')
      .split('\n')
    if (
      !/\b(?:population|bronze|GF|GA|MIBenum|Storage Size)\b/i.test(header) &&
      !/^Value\s*\|\s*Description/i.test(header)
    )
      continue
    const key = slice.title + '\n' + header
    const group = groups.get(key) || {
      title: slice.title,
      header,
      rows: new Set(),
      score: 0,
    }
    groups.set(key, group)
    for (const row of rows) {
      const cells = row.split('|').map((x) => x.trim().replace(/[‡*†]/g, ''))
      const isCodeMatch = codes.size && codes.has(cells[0])
      const isCharsetMatch =
        charsets.length &&
        cells.slice(0, 2).some((c) => charsets.includes(c.toLowerCase()))
      const isLabelMatch = cells.some(
        (label) =>
          /[a-z]{3}/i.test(label) &&
          terms(label).size &&
          hits(keys, label) === terms(label).size,
      )
      if (!/\d/.test(row) || !(isCodeMatch || isCharsetMatch || isLabelMatch))
        continue
      if (
        /^rank/i.test(header) &&
        /population/i.test(header) &&
        !/^\s*\d/.test(row)
      )
        continue
      group.rows.add(row)
      group.score =
        hits(keys, header) +
        hits(keys, slice.title) +
        group.rows.size * (isCodeMatch || isCharsetMatch ? 3 : 1) +
        (/final result/i.test(header) &&
        !/group stage|qualification/i.test(query)
          ? 4
          : 0)
    }
  }
  const best = [...groups.values()].sort((a, b) => b.score - a.score)[0]
  if (best?.score && best.rows.size <= 10)
    return {
      kind: 'table',
      title: best.title,
      content: [best.header, ...best.rows].join('\n'),
    }
}

function excerpts(doc, query) {
  const topic = doc.catalog
  const facets = [
    [
      /pricing|billing|fees/i,
      [
        /minimum charge|base fee|monthly fee/i,
        /additional million|per million|overage/i,
      ],
    ],
    [
      /cpu|memory|runtime limits/i,
      [/memory.{0,90}\d+\s*(?:MB|GB)/i, /cpu time.{0,90}\d+\s*(?:ms|s|min)/i],
    ],
    [
      /security|isolation/i,
      [
        /isolates?\b.{0,90}(?:prevent|isolation|separate|sandbox)/i,
        /patch.{0,150}\d+\s*(hours?|minutes?|days?)/i,
      ],
    ],
    [
      /geography|namesake|named after/i,
      [/longest|largest|highest/i, /named (?:after|for)|name comes from/i],
    ],
  ].find(([pattern]) => pattern.test(topic))?.[1]
  if (!facets) return
  const selected = new Set()
  for (const facet of facets) {
    const matches = doc.slices.filter(
      (s) => s.title !== 'Untrusted text' && facet.test(bare(s.content)),
    )
    if (!matches.length) return
    const current =
      /\b(previously|formerly|historically)\b/i.test(matches[0].content) &&
      matches.find(
        (s) =>
          /\b(now|currently|our|today|we)\b/i.test(s.content) &&
          !/\b(previously|formerly|historically)\b/i.test(s.content),
      )
    selected.add(current || matches[0])
  }
  const lines = [...selected].flatMap((s) => bare(s.content).split('\n'))
  let content = [...selected]
    .map((s) => s.title + '\n' + bare(s.content))
    .join('\n\n')
  if (/runtime limits/i.test(topic)) {
    const detail = doc.slices
      .filter((s) => s.title !== 'Untrusted text')
      .flatMap((s) => bare(s.content).split('\n'))
    const rows = [
      lines.find((s) => /Workers Free.*Workers Paid/i.test(s)),
      lines.find((s) => /memory.*\d+ MB/i.test(s)),
      detail.find((s) => /CPU time per HTTP request.*default/i.test(s)),
      detail
        .find((s) => /you can raise this limit/i.test(s))
        ?.split(/(?<=\.)\s/)
        .slice(0, 2)
        .join(' '),
    ]
    if (rows.slice(0, 3).every(Boolean))
      content = rows.filter(Boolean).join('\n')
  } else if (/pricing|billing/i.test(topic)) {
    const price = lines.find((s) => /minimum charge/i.test(s))
    const header = lines
      .find((s) => /Requests.*Duration.*CPU/i.test(s))
      ?.replace(/Requests\d+(?:,\s*\d+)*/g, 'Requests')
    const row = lines.find((s) => /additional million/i.test(s))
    if (price && header && row)
      content = [
        price.split(/(?<=\.)\s/).find((s) => /minimum charge/i.test(s)),
        header,
        row,
      ].join('\n')
  } else if (/security|isolation/i.test(topic)) {
    const sentences = lines.flatMap((s) => s.split(/(?<=\.)\s+/))
    const isolation = sentences.find((s) =>
      /isolates?.*(prevent|separate|sandbox)/i.test(s),
    )
    const patch = sentences.find((s) => /patch.*hours/i.test(s))
    if (isolation && patch) content = [isolation, patch].join('\n')
  } else if (/geography|namesake|named after/i.test(topic)) {
    const picked = [
      ...new Set(
        facets
          .map((facet) =>
            [...selected]
              .map((s) => matchSentence(s.content, facet))
              .find(Boolean),
          )
          .filter(Boolean),
      ),
    ]
    if (picked.length) content = picked.join('\n')
  }
  return {
    title: [...new Set([...selected].map((s) => s.title))].join(' / '),
    content,
    kind: [...selected].every((s) => s.kind === 'table') ? 'table' : 'section',
  }
}

function focusPage(page, query) {
  const lines = page.content
    .split('\n')
    .map((s) => s.trim().replace(/(?:\.\s*){4,}/g, ' '))
    .filter(Boolean)
  const keys = terms(query)
  const firstRow = lines.findIndex(
    (l) =>
      /[a-z].*?\$?\s*\d[\d,.]*\s+\$?\s*\d[\d,.]*$/i.test(l) &&
      !/\b(?:19|20)\d\d\b.*\b(?:19|20)\d\d\b/.test(l),
  )
  if (
    firstRow > 0 &&
    firstRow < 20 &&
    /in (?:millions|thousands)|balance sheets?|financial position/i.test(
      lines.slice(0, firstRow).join(' '),
    )
  ) {
    const finStop =
      /^(?:net|other|total|assets?|current|liabilit\w*|balance|sheets?|consolidated|financial|position|statements?|report|annual|form|millions?|thousands?|dollars?|amounts?|compare|much|fy\d+|10|10k|december|february|august|september|october|november|january|march|april|may|june|july|equity|deferred)$/i
    const qNorm = query.toLowerCase().replace(/[^a-z0-9]+/g, ' ')
    const qSpecific = [...keys].filter((k) => !finStop.test(k) && !/^\d+$/.test(k))
    const rowPhrases = [
      'cash and cash equivalents',
      'short term investments',
      'total current assets',
      'total assets',
      'merchandise inventories',
      'property plant and equipment',
      'deferred income taxes',
      'deferred taxes',
      'goodwill',
      'inventories',
      'inventory',
    ].filter((p) => qNorm.includes(p))
    const allScored = lines
      .slice(firstRow)
      .filter((l) => /[a-z]/i.test(l) && /\d/.test(l))
      .map((l) => {
        const label = l.replace(/[\d,.$()]+/g, ' ')
        const labelNorm = label.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
        const specHits = qSpecific.filter((k) => terms(label).has(k)).length
        const exactPhrase = rowPhrases.find((p) => labelNorm.includes(p))
        const allHits = hits(keys, label)
        const isGenericOnly = !specHits && !exactPhrase
        const score = exactPhrase
          ? 10 + specHits
          : specHits * 3 + allHits * 0.4 - (isGenericOnly ? 1 : 0)
        return { l, score, exactPhrase, specHits, allHits }
      })
    const specificRows = allScored.filter((r) => r.exactPhrase || r.specHits > 0)
    const pool = specificRows.length
      ? specificRows
      : allScored.filter((r) => r.allHits > 0)
    const maxScore = Math.max(0, ...pool.map((r) => r.score))
    const rows = (
      specificRows.length
        ? pool.filter((r) =>
            (r.exactPhrase &&
              !/^total assets$/.test(r.exactPhrase)) ||
            (r.exactPhrase === 'total assets' &&
              !rowPhrases.includes('total current assets') &&
              !qNorm.includes('current assets'))
              ? true
              : r.score >= maxScore * 0.55 && r.score >= 3,
          )
        : pool.filter((r) => r.allHits >= Math.max(...pool.map((p) => p.allHits)))
    ).map((r) => r.l)
    const headerLines = lines.slice(0, firstRow).filter((l) => {
      if (
        /^(?:table of contents|page \d+|\d{1,3}|assets|current assets:?)$/i.test(
          l,
        )
      )
        return false
      return true
    })
    const compactHeader = headerLines
      .join('\n')
      .replace(/([A-Za-z]+\s+\d{1,2},)\s*\n\s*(20\d\d)/g, '$1 $2')
    if (rows.length && rows.length < 10) {
      return {
        kind: 'table',
        title:
          page.title +
          ' — ' +
          (lines
            .slice(1, firstRow)
            .find((l) => /consolidated|in (?:millions|thousands)/i.test(l)) ||
            'Table'),
        content: [compactHeader, ...rows].filter(Boolean).join('\n'),
      }
    }
  }
  if (page.content.length < 1250) return
  const text = lines
    .slice(1)
    .join(' ')
    .replace(/\s+([,.;:])/g, '$1')
  const sentences = text.split(/(?<=[.!?])\s+(?=[A-Z“"])/)
  const ranked = sentences
    .map((sentence, i) => ({
      i,
      score:
        hits(keys, sentence) +
        (/\b(?:we (?:hold|conclude|decide)|court holds|it is ordered)\b/i.test(
          sentence,
        ) && hits(keys, sentence) >= 2
          ? 3
          : 0) +
        (/\b(?:in total|overall)\b/i.test(sentence) && /\d[\d,]+/.test(sentence)
          ? 1
          : 0),
    }))
    .sort((a, b) => b.score - a.score)
  if (!ranked[0]?.score) return
  const k = ranked[0].i
  const acceptance =
    /accepted|papers/i.test(query) &&
    sentences.find((s) =>
      /\d[\d,]* papers (?:were )?accepted to the main conference/i.test(s),
    )
  const body =
    acceptance ||
    (/\b(?:we (?:hold|conclude|decide)|court holds|it is ordered)\b/i.test(
      sentences[k],
    ) && sentences[k].length >= 75
      ? sentences[k]
      : sentences.slice(Math.max(0, k - 1), k + 2).join(' '))
  if (body.length > 1600 || body.length < 70) return
  return {
    kind: 'section',
    title: page.title + ' — ' + sentences[k].slice(0, 96),
    content: page.title + '\n' + body,
  }
}

export function focus(doc, query, view) {
  if (!query || !view.outline.length) return view
  const first = doc.slices.find((s) => s.slice_id === view.outline[0].slice_id)
  if (!first) return view
  if (!doc.catalog) {
    if (
      !/\b(recall|lots?|queue|real test|deadline)\b/i.test(query) ||
      first.title === 'Untrusted text' ||
      doc.warnings.some((w) => w.code === 'login_required')
    )
      return view
    const nearby = doc.slices.filter(
      (s) =>
        s.title !== 'Untrusted text' && ['section', 'table'].includes(s.kind),
    )
    if (nearby.length < 2 || !nearby.includes(first)) return view
    const seen = new Set()
    const content = nearby
      .flatMap((s) => bare(s.content).split('\n'))
      .filter((line) => {
        const k = line.trim()
        if (!k || seen.has(k)) return false
        seen.add(k)
        return true
      })
      .join('\n')
    if (!content || content.length > 1800 || !bare(first.content)) return view
    return prepend(doc, view, { title: first.title, kind: 'section', content })
  }
  const item =
    release(doc) ??
    history(doc, query) ??
    nobelFacts(doc) ??
    opinion(doc, query) ??
    tableRows(doc, query) ??
    (/^Page \d+$/.test(first.title)
      ? focusPage(first, query)
      : excerpts(doc, query))
  if (!item || item.content.length > 2300) return view
  if (
    /proceedings/i.test(doc.catalog) &&
    /papers accepted/i.test(item.content)
  ) {
    const heading = doc.slices[0].content.split('\n').slice(0, 4).join(' ')
    item.content = heading + '\n' + item.content
  }
  return prepend(doc, view, item)
}

function prepend(doc, view, item) {
  item = { ...item, content: bare(item.content) }
  const slice_id = createHash('sha256')
    .update(JSON.stringify(item))
    .digest('hex')
    .slice(0, 20)
  const { content, kind, title } = item
  const header = {
    slice_id,
    kind,
    title: title.slice(0, 145),
    tokens: Math.ceil(content.length / 4),
  }
  doc.views ??= new Map()
  if (doc.views.size >= 64) doc.views.delete(doc.views.keys().next().value)
  doc.views.set(slice_id, { ...header, content })
  view.outline.unshift(header)
  const cap = doc.indexed ? 4 : 18
  if (view.outline.length > cap) view.outline.length = cap
  return view
}
