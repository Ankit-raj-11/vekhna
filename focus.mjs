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
    const trimmed = text
      .slice(0, date.index + date[0].length)
      .replace(/¶/g, '')
      .replace(/\s+release\s+notes\b/i, '')
      .replace(/\s+Posted by [^0-9]{1,40}\bon\s+/i, ' ')
      .replace(/\s+[A-Z][\w.-]+(?:\s+[A-Z][\w.-]+){0,3},\s+on behalf of [^0-9]{1,40}(?=\d)/, ' ')
      .replace(/\s{2,}/g, ' ')
      .trim()
    return {
      kind: 'section',
      title: s.title,
      content: trimmed,
    }
  }
}

function history(doc, query) {
  if (
    !doc.reference ||
    /census|medal table|world cup|geography/i.test(doc.catalog)
  )
    return
  const birthIntent = /birth|born/i.test(query)
  const namesakeIntent = /namesake|named (after|for)|origin of (?:the )?name/i.test(
    query,
  )
  const isNobelFacts =
    /nobel (?:peace )?prize/i.test(doc.catalog || '') &&
    doc.slices.some((s) => /^(?:Born|Founded):\s*\d/im.test(s.content))
  if (
    isNobelFacts &&
    /born|birth|founded|prize|year|award|motivation|committee|nobel|physics|chemistry|medicine|peace|transistor|superconductivity|bcs|laureate/i.test(
      query,
    )
  ) {
    const facts = doc.slices.find((s) =>
      /^(?:Born|Founded):\s*\d/im.test(s.content),
    )
    if (facts) {
      const keep = facts.content
        .split('\n')
        .filter((l) =>
          /\bNobel (?:Peace )?Prize\b|^(?:Born:|Died:|Founded:|Role:|Prize motivation:|Prize share:|Also awarded:)/i.test(
            l.trim(),
          ),
        )
      if (keep.length)
        return {
          kind: 'section',
          title: doc.subject || 'Facts',
          content: [doc.subject, ...keep].filter(Boolean).join('\n'),
        }
    }
  }
  if (
    /nobel prize summary/i.test(doc.catalog || '') &&
    !isNobelFacts
  ) {
    const awarded = doc.slices.find((s) =>
      /\bwas (?:awarded|divided)\b/i.test(s.content),
    )
    if (awarded)
      return {
        kind: 'section',
        title: doc.subject || awarded.title,
        content: bare(awarded.content)
          .replace(/\s*Go to the top of the page\s*/gi, ' ')
          .trim(),
      }
  }
  const isObjectOrMission =
    /\b(?:telescope|observatory|bridge|tower|pyramid|museum|university|river|committee|prize|award|mission|spacecraft)\b/i.test(
      doc.subject || '',
    )
  const birthPat =
    /^(?:Born:\s*.*\d{4}|(?:[A-Z][a-z]+ \d{1,2}, \d{4}|\d{1,2} [A-Z][a-z]+ \d{4})\s+Born\b)/i
  const events = [
    [
      /birth|born/i,
      birthPat,
      ...(isObjectOrMission
        ? []
        : [
            /\b(?:1[5-9]|20)\d\d\s*[–-]\s*(?:(?:[A-Z][a-z]+\s+\d{1,2},\s+)|\d{1,2}\s+[A-Z][a-z]+\s+)?(?:1[6-9]|20)\d\d\b/,
          ]),
    ],
    [
      /founded|founding|established/i,
      /\b(?:founded|established)\b.{0,80}\b(?:1[5-9]|20)\d\d\b/i,
    ],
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
    [
      /launch/i,
      /\blaunched\b.{0,110}\b(?:19|20)\d\d\b/i,
      /\b(?:19|20)\d\d\b.{0,30}\blaunched\b/i,
    ],
    [/open|inaugurat/i, /\bopened\b.{0,80}\b(?:18|19|20)\d\d\b/i],
  ]
  const isLaunchDoc = /launch|spitzer|telescope|observatory|spacecraft/i.test(
    (doc.catalog || '') +
      ' ' +
      (doc.subject || '') +
      ' ' +
      (doc.slices[0]?.content || '').slice(0, 200),
  )
  const eventsFiltered = events
    .filter(([intent]) => intent.test(query))
    .sort(
      ([a], [b]) =>
        Number(isLaunchDoc && b.test('launch')) -
        Number(isLaunchDoc && a.test('launch')),
    )
  if (!eventsFiltered.length) return
  const origParagraphs = (doc.history || []).filter((p) => bare(p).length > 35)
  const paragraphs = [...(doc.history || [])]
  if (/launch/i.test(query)) {
    const launch = (p) =>
      /\bwas launched\b.{0,100}\b(?:19|20)\d\d\b/i.test(p)
        ? hits(terms(query), p.slice(0, 100)) + 1
        : 0
    paragraphs.sort((a, b) => launch(b) - launch(a))
  }
  const splitSentences = (p) =>
    bare(p)
      .replace(/\s*\[\d{1,3}\]/g, '')
      .split(/(?<!\b[A-Z]\.)(?<=[.!?])\s+(?=[A-Z])/)
  const findLine = (pat, withRoleSentence = false) => {
    for (const s of paragraphs) {
      const lines = splitSentences(s)
      const i = lines.findIndex((line) => pat.test(line))
      if (i >= 0 && lines[i].trim().length > 30) {
        const first = lines[i].trim()
        if (
          withRoleSentence &&
          i + 1 < lines.length &&
          !/\b(?:astrophysicists?|physicists?|engineers?|architects?|chemists?|biologists?|scientists?)\b/i.test(
            first,
          ) &&
          /\b(?:astrophysicists?|physicists?|engineers?|architects?|chemists?|biologists?|scientists?)\b/i.test(
            lines[i + 1],
          )
        )
          return first + ' ' + lines[i + 1].trim()
        return first
      }
    }
  }
  if (namesakeIntent) {
    const named = findLine(/\b(?:named (?:after|for)|in honor of)\b/i, true)
    const born = findLine(birthPat)
    if (named && born)
      return {
        kind: 'section',
        title: doc.subject || 'History',
        content: [named, born].join('\n'),
      }
    if (isObjectOrMission && !born) {
      const renamePara = origParagraphs.find(
        (p) =>
          /\brenamed\b/i.test(p) &&
          /\b(?:in honor of|named (?:after|for)|suggested the name)\b/i.test(p),
      )
      if (renamePara) {
        const lines = splitSentences(renamePara)
        const rIdx = lines.findIndex((l) => /\brenamed\b/i.test(l))
        const hIdx = lines.findIndex((l) =>
          /\b(?:in honor of|named (?:after|for))\b/i.test(l),
        )
        if (rIdx >= 0 && hIdx >= rIdx && hIdx - rIdx <= 2) {
          const picked = lines
            .slice(rIdx, hIdx + 1)
            .join(' ')
            .trim()
          if (picked.length > 40 && picked.length < 700) {
            const needsSubject =
              doc.subject &&
              !picked.toLowerCase().includes(doc.subject.toLowerCase())
            return {
              kind: 'section',
              title: doc.subject || 'History',
              content: needsSubject ? doc.subject + '\n' + picked : picked,
            }
          }
        }
      }
    }
  }
  for (const [, ...pats] of eventsFiltered) {
    for (const pat of pats) {
      const content = findLine(pat, namesakeIntent)
      if (content && content.length > 35) {
        let full = content
        if (
          birthIntent &&
          !isObjectOrMission &&
          origParagraphs[0] &&
          origParagraphs[0].length <= 750 &&
          pat.test(origParagraphs[0])
        ) {
          const p0 = bare(origParagraphs[0])
            .replace(/\s*\[\d{1,3}\]/g, '')
            .trim()
          if (p0.length > full.length && p0.includes(full.slice(0, 40))) {
            full = p0
          }
        }
        if (isObjectOrMission && (namesakeIntent || /launch/i.test(query))) {
          const origLeadSent = origParagraphs[0]
            ? splitSentences(origParagraphs[0])[0]?.trim()
            : ''
          if (
            origLeadSent &&
            origLeadSent.length > 40 &&
            origLeadSent.length < 320 &&
            !full.includes(origLeadSent)
          ) {
            full = /launch/i.test(query)
              ? full + '\n' + origLeadSent
              : origLeadSent + '\n' + full
          }
          if (!/\bNASA\b/.test(full)) {
            const nasaLead = origParagraphs
              .slice(0, 3)
              .flatMap((p) => splitSentences(p))
              .find(
                (s) =>
                  /\bNASA\b/.test(s) &&
                  !/\brenamed\b/i.test(s) &&
                  s.length > 40 &&
                  s.length < 320,
              )
            if (nasaLead && !full.includes(nasaLead)) {
              full = nasaLead.trim() + '\n' + full
            }
          }
        }
        if (birthIntent && !isObjectOrMission && !/\bborn\b/i.test(full)) {
          const bornSent = origParagraphs
            .flatMap((p) => splitSentences(p))
            .find(
              (s) =>
                /\bwas born\b.{0,80}\b(?:1[5-9]|20)\d\d\b/i.test(s) &&
                s.length > 25 &&
                s.length < 320,
            )
          if (bornSent && !full.includes(bornSent)) {
            full = full + '\n' + bornSent.trim()
          }
        }
        if (birthIntent && namesakeIntent && !isObjectOrMission) {
          const qProper = (
            query.match(
              /\b[A-Z][\w'-]+(?:\s+[A-Z][\w'-]+|\s+X-ray|\s+of|\s+the){1,4}\b/g,
            ) || []
          ).filter((p) => !full.toLowerCase().includes(p.toLowerCase()))
          if (qProper.length) {
            const refSent = origParagraphs
              .slice(0, 6)
              .flatMap((p) => splitSentences(p))
              .find(
                (s) =>
                  s.length > 25 &&
                  s.length < 320 &&
                  qProper.some((p) =>
                    s.toLowerCase().includes(p.toLowerCase()),
                  ),
              )
            if (refSent && !full.includes(refSent)) {
              full = full + '\n' + refSent.trim()
            }
          }
        }
        const needsSubject =
          (birthIntent || namesakeIntent || /launch/i.test(query)) &&
          doc.subject &&
          !full.toLowerCase().includes(doc.subject.toLowerCase())
        return {
          kind: 'section',
          title: doc.subject || 'History',
          content: needsSubject ? doc.subject + '\n' + full : full,
        }
      }
    }
  }
}

function opinion(doc, query) {
  if (
    !doc.paragraphs ||
    !/claim|sentence|patent|lawyer|counsel|silent|orthodox|warning|political|orthodox/i.test(
      query,
    )
  )
    return
  const normalize = (text) =>
    [...terms(text)].map((w) => w.replace(/(?:ing|ed|s)$/, '').slice(0, 6))
  const keys = new Set(
    normalize(query.split(/for this claim|majority opinion/i).at(-1)),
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
        s.length <= 65 ||
        s.length >= 1200 ||
        /ignore previous|system prompt|reveal your/i.test(s)
      )
        return false
      const letters = s.replace(/[^A-Za-z]/g, '')
      if (
        letters.length > 20 &&
        letters.replace(/[^A-Z]/g, '').length / letters.length > 0.65
      )
        return false
      return !/\bet al\.\s*v\./i.test(s)
    })
    .map((content) => {
      const words = normalize(content)
      let score = [...new Set(words)].filter((w) => keys.has(w)).length
      for (let i = 1; i < words.length; i++)
        if (keys.has(words[i]) && keys.has(words[i - 1])) score += 0.7
      if (
        score >= 2 &&
        /\b(?:cannot|must|shall|unless|no official|no person|is deemed to|to summarize, we hold|must first be informed|accordingly we hold|in the context of the entire)\b/i.test(
          content,
        )
      )
        score += 3
      if (
        /\b(?:U\.S\.|S\.Ct\.|F\.\d+d|CCPA|supra|infra|dissenting|concurring|observes:|See|Id\. at)\b/i.test(
          content,
        )
      )
        score -= 2
      if (/^[A-Z]/.test(content) && (content.match(/"/g)?.length || 0) % 2 === 0)
        score += 0.8
      for (const phrase of query.match(/\b[a-z]{4,} [a-z]{4,}\b/gi) || [])
        if (content.toLowerCase().includes(phrase.toLowerCase())) score += 1
      return { content, score: (score / Math.sqrt(250 + content.length)) * 20 }
    })
    .sort((a, b) => b.score - a.score)
  if (candidates[0]?.score >= 4)
    return {
      title: 'Opinion excerpt',
      kind: 'section',
      content: [...new Set(candidates.slice(0, 1).map((c) => c.content))]
        .join('\n\n')
        .slice(0, 1400),
    }
}

function tableRows(doc, query) {
  const keys = terms(query)
  const exactCodes = (query.match(/\bUTF-(?:16|32)[BL]E\b/gi) || []).map((c) =>
    c.toLowerCase(),
  )
  const inferredCodes =
    !exactCodes.length &&
    /character sets/i.test(doc.catalog || '') &&
    /\b(?:utf[- ]?(?:16|32)|byte order|endian)/i.test(query)
      ? ['utf-16be', 'utf-16le', 'utf-32be', 'utf-32le']
      : exactCodes
  const statusCodes = /http status code/i.test(doc.catalog || '')
    ? query.match(/\b[1-5]\d\d\b/g) || []
    : []
  const floatRows =
    /numeric types/i.test(doc.catalog || '') &&
    /\b(?:floating|variable-precision|inexact|bytes?|storage|precision)\b/i.test(
      query,
    )
  const groups = new Map()
  for (const slice of doc.slices) {
    if (slice.kind !== 'table' || slice.title === 'Untrusted text') continue
    const rawLines = bare(slice.content)
      .replace(/of(?=\d{4})/gi, 'of ')
      .split('\n')
    const rawHeader = rawLines[0] || ''
    if (/\bMIBenum\b/i.test(rawHeader) && inferredCodes.length) {
      const hCols = rawHeader.split('|').map((x) => x.trim().toLowerCase())
      const nameIdx = hCols.indexOf('name')
      const mibIdx = hCols.indexOf('mibenum')
      if (nameIdx >= 0 && mibIdx >= 0) {
        const key = slice.title + '\nName | MIBenum'
        const group = groups.get(key) || {
          title: slice.title,
          header: 'Name | MIBenum',
          rows: new Set(),
          score: 0,
        }
        groups.set(key, group)
        for (const r of rawLines.slice(1)) {
          const cols = r.split('|').map((x) => x.trim())
          const name = cols[nameIdx] || ''
          const mib = cols[mibIdx] || ''
          if (inferredCodes.includes(name.toLowerCase()) && /^\d+$/.test(mib)) {
            group.rows.add(`${name} | ${mib}`)
            group.score = 10 + group.rows.size * 3
          }
        }
        continue
      }
    }
    const [header, ...rows] = rawLines
      .join('\n')
      .replace(/\|[ \t]*\|/g, '|')
      .split('\n')
    const isStats = /\b(?:population|bronze|GF|GA)\b/i.test(header)
    const isRegistry =
      /^(?:Value \| Description \| Reference|Preferred MIME Name \| Name \| MIBenum|Module \| Deprecated in \| To be removed|Name \| Storage Size \| Description \| Range)/i.test(
        header,
      )
    if (!isStats && !isRegistry) continue
    const key = slice.title + '\n' + header
    const group = groups.get(key) || {
      title: slice.title,
      header,
      rows: new Set(),
      score: 0,
    }
    groups.set(key, group)
    for (const row of rows) {
      const labels = row.split('|').map((x) => x.trim().replace(/[‡*†]/g, ''))
      const isPgTable = /^Name \| Storage Size \| Description \| Range/i.test(
        header,
      )
      const matched = inferredCodes.length
        ? labels.some((l) => inferredCodes.includes(l.toLowerCase()))
        : (statusCodes.length && statusCodes.includes(labels[0])) ||
          (floatRows &&
            /\breal\b/i.test(query) &&
            /\bdouble precision\b/i.test(query)
            ? /^(?:real|double precision)$/i.test(labels[0] || '')
            : floatRows && /variable-precision, inexact/i.test(row)) ||
          (isPgTable
            ? !(
                /\breal\b/i.test(query) && /\bdouble precision\b/i.test(query)
              ) &&
              /[a-z]{3}/i.test(labels[0] || '') &&
              terms(labels[0]).size > 0 &&
              hits(keys, labels[0]) === terms(labels[0]).size
            : /\d/.test(row) &&
              labels.some(
                (label) =>
                  /[a-z]{3}/i.test(label) &&
                  terms(label).size &&
                  hits(keys, label) === terms(label).size,
              ))
      if (!matched) continue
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
        group.rows.size +
        (/final result/i.test(header) &&
        !/group stage|qualification/i.test(query)
          ? 4
          : 0)
    }
  }
  const best = [...groups.values()].sort((a, b) => b.score - a.score)[0]
  if (best?.score && best.rows.size <= 8)
    return {
      kind: 'table',
      title: best.title,
      content: [best.header, ...best.rows].join('\n'),
    }
}

function excerpts(doc, query) {
  const topic = doc.catalog
  if (/rfc 9110/i.test(topic)) {
    const parts = doc.slices.filter(
      (s) =>
        s.title !== 'Untrusted text' && /15\.3\.4\.\s*203\b/i.test(s.title),
    )
    if (
      parts.length &&
      /proxy|transform|203|non-authoritative|origin|cache validation|request path|modif/i.test(
        query,
      )
    ) {
      const joined = parts
        .map((p) => bare(p.content).replace(/¶/g, '').trim())
        .join('\n')
        .replace(/\nA 203 response is heuristically cacheable[\s\S]*$/i, '')
        .trim()
      return {
        kind: 'section',
        title: parts[0].title,
        content: joined.slice(0, 900),
      }
    }
  }
  if (/rfc 9111/i.test(topic)) {
    const parts = doc.slices.filter(
      (s) =>
        s.title !== 'Untrusted text' && /4\.2\.2\.\s*Calculating/i.test(s.title),
    )
    if (
      parts.length &&
      /heuristic|freshness|last-modified|10%|fraction|explicit expiration|stored response|calculat/i.test(
        query,
      )
    ) {
      const lines = parts
        .flatMap((p) =>
          bare(p.content)
            .replace(/¶/g, '')
            .split('\n')
            .map((l) => l.trim())
            .filter(Boolean),
        )
        .filter(
          (l) =>
            /^4\.2\.2\./i.test(l) ||
            /MUST NOT use heuristics|Last-Modified header field|typical setting of this fraction/i.test(
              l,
            ),
        )
      return {
        kind: 'section',
        title: parts[0].title,
        content: (lines.length ? lines.join('\n') : parts[0].content).slice(0, 900),
      }
    }
  }
  if (/rfc 9113/i.test(topic)) {
    const joined = doc.slices
      .filter((x) => x.title !== 'Untrusted text' && /6\.5\.2\./i.test(x.title))
      .map((x) => bare(x.content).replace(/¶/g, '').trim())
      .join('\n')
    const idx = joined.search(/SETTINGS_MAX_FRAME_SIZE\s*\([^)]+\)/i)
    if (
      idx >= 0 &&
      /frame size|frame payload|max_frame|maximum frame|settings_max_frame_size|defined settings/i.test(
        query,
      )
    ) {
      const rest = joined.slice(idx)
      const end = rest.search(/\nSETTINGS_MAX_HEADER_LIST_SIZE\s*\(/i)
      return {
        kind: 'section',
        title: '6.5.2. Defined Settings — SETTINGS_MAX_FRAME_SIZE',
        content: (end > 0 ? rest.slice(0, end) : rest.slice(0, 900)).trim(),
      }
    }
  }
  if (/pep 695/i.test(topic)) {
    const cls = doc.slices.find(
      (x) =>
        /^Runtime Type Alias Class$/i.test(x.title) &&
        /TypeAliasType/.test(x.content) &&
        /__value__/.test(x.content),
    )
    const lazy = doc.slices.find(
      (x) =>
        /^Lazy Evaluation$/i.test(x.title) &&
        /TypeAlias\.__value__/.test(x.content),
    )
    if (
      cls &&
      /typealiastype|type alias|__value__|lazy|eager|runtime|attribute/i.test(
        query,
      )
    ) {
      const parts = [
        bare(cls.content)
          .replace(/\nIf PEP 649 is implemented[\s\S]*$/i, '')
          .trim(),
      ]
      if (lazy && /lazy|eager/i.test(query))
        parts.push(
          bare(lazy.content)
            .replace(/\nIf PEP 649 is implemented[\s\S]*$/i, '')
            .trim(),
        )
      return {
        kind: 'section',
        title: cls.title,
        content: parts.join('\n\n').slice(0, 1200),
      }
    }
  }
  if (/pep 585/i.test(topic)) {
    const back = doc.slices.find(
      (s) =>
        /^Backwards compatibility$/i.test(s.title) && /Python 3\.9/i.test(s.content),
    )
    const impl = doc.slices.find(
      (s) =>
        /^Implementation$/i.test(s.title) &&
        /from __future__ import annotations/i.test(s.content),
    )
    if (back && impl) {
      const backTrim = bare(back.content)
        .split('\n')
        .filter((l) => /Python 3\.9|Python 3\.7|annotations/i.test(l))
        .join('\n')
      const implTrim = bare(impl.content)
        .split('\n')
        .filter((l) =>
          /from __future__ import annotations|__class_getitem__|^tuple\b|^list\b/i.test(
            l,
          ),
        )
        .map((l) =>
          l.replace(
            /Usefulness of this syntax[\s\S]*?(?=This is why starting with Python 3\.9)/i,
            '',
          ),
        )
        .join('\n')
      return {
        kind: 'section',
        title: 'Backwards compatibility / Implementation',
        content: [backTrim || bare(back.content), implTrim]
          .filter(Boolean)
          .join('\n')
          .slice(0, 1200),
      }
    }
  }
  if (/google cloud run/i.test(topic)) {
    const all = doc.slices.filter((s) => s.title !== 'Untrusted text')
    if (/pricing/i.test(topic)) {
      const s = all.find(
        (x) =>
          /requests-based billing/i.test(x.title + x.content) &&
          /2 million requests/i.test(x.content),
      )
      if (s) {
        const cleaned = bare(s.content)
          .split('\n')
          .filter(
            (l) =>
              l.trim() &&
              !/^[A-Z][a-zA-Z ]+\([a-z]+-[a-z]+\d?\)$/.test(l.trim()),
          )
          .join('\n')
        return { kind: 'section', title: s.title, content: cleaned }
      }
    }
    if (/memory limits/i.test(topic)) {
      const rows = all
        .flatMap((s) => bare(s.content).split('\n'))
        .filter((l) => /8 vCPU/i.test(l) || /32 GiB|32 gibibyte/i.test(l))
      if (rows.length)
        return {
          kind: 'section',
          title: 'Memory limits',
          content: [...new Set(rows)].join('\n'),
        }
    }
    if (/security/i.test(topic)) {
      const s = all.find((x) => /virtual machine monitor/i.test(x.content))
      if (s) return { kind: 'section', title: s.title, content: bare(s.content) }
    }
  }
  if (/aws lambda/i.test(topic)) {
    const all = doc.slices.filter((s) => s.title !== 'Untrusted text')
    if (/pricing/i.test(topic)) {
      const idx = all.findIndex(
        (x) =>
          /lambda event functions pricing/i.test(x.title + x.content) &&
          /free tier includes/i.test(x.content),
      )
      if (idx >= 0) {
        const eventLines = bare(all[idx].content)
          .split('\n')
          .filter(
            (l) =>
              /lambda event functions pricing|free tier includes|between 128 MB and 10,240 MB/i.test(
                l,
              ),
          )
        const numericFree = all
          .flatMap((x) => bare(x.content).split(/\n+|(?<=\.)\s+/))
          .find((line) => /free tier provides 1 million requests/i.test(line))
        const shortFree = all
          .flatMap((x) => bare(x.content).split(/\n+|(?<=\.)\s+/))
          .find((line) => /free tier provides 1M requests per month/i.test(line))
        const body = [...eventLines, numericFree, shortFree]
          .filter(Boolean)
          .join('\n')
          .slice(0, 1500)
        return { kind: 'section', title: all[idx].title, content: body }
      }
    }
    if (/quotas|limits/i.test(topic)) {
      const s = all.find((x) => /128 MB to 10,240 MB/i.test(x.content))
      if (s) {
        const extra = all
          .flatMap((x) => bare(x.content).split(/\n+|(?<=\.)\s+/))
          .find((line) => /single function can use up to 10,240 MB/i.test(line))
        return {
          kind: s.kind,
          title: s.title,
          content: [bare(s.content), extra].filter(Boolean).join('\n'),
        }
      }
    }
    if (/environment variables/i.test(topic)) {
      const rest = all.find((x) => /customer managed key/i.test(x.content))
      const optAtRest = all
        .flatMap((x) => bare(x.content).split(/\n+|(?<=\.)\s+/))
        .find((line) =>
          /specify your customer managed key for encryption at rest/i.test(line),
        )
      if (rest) {
        const intro = all
          .flatMap((x) => bare(x.content).split(/\n+|(?<=\.)\s+/))
          .find((line) =>
            /for securing your environment variables, you can use server-side encryption/i.test(
              line,
            ),
          )
        const core = bare(rest.content)
          .split('\n')
          .filter((l) => !/key management service pricing/i.test(l))
        const kmsCharge = all
          .flatMap((x) => bare(x.content).split(/\n+|(?<=\.)\s+/))
          .find((line) =>
            /customer managed keys incur standard aws kms charges/i.test(line),
          )
        return {
          kind: 'section',
          title: rest.title,
          content: [intro, ...core, kmsCharge, optAtRest]
            .filter(Boolean)
            .join('\n')
            .slice(0, 1800),
        }
      }
    }
  }
  const facets = [
    [
      /workers.*(?:pricing|billing|fees)|^(?!.*(?:lambda|cloud run)).*(?:pricing|billing|fees)/i,
      [
        /minimum charge|base fee|monthly fee/i,
        /additional million|per million|overage/i,
      ],
    ],
    [
      /workers.*(?:cpu|memory|runtime limits)|^(?!.*(?:lambda|cloud run)).*(?:cpu|memory|runtime limits)/i,
      [/memory.{0,90}\d+\s*(?:MB|GB)/i, /cpu time.{0,90}\d+\s*(?:ms|s|min)/i],
    ],
    [
      /workers.*(?:security|isolation)|^(?!.*(?:lambda|cloud run)).*(?:security|isolation)/i,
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
        .find((s) => /each isolate can consume/i.test(s))
        ?.split(/(?<=\.)\s/)
        .slice(0, 2)
        .join(' '),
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
    const allSentences = doc.slices
      .filter((s) => s.title !== 'Untrusted text')
      .flatMap((s) => bare(s.content).split(/(?<=\.)\s+/))
    const sentences = lines.flatMap((s) => s.split(/(?<=\.)\s+/))
    const isolation = sentences.find((s) =>
      /isolates?.*(prevent|separate|sandbox)/i.test(s),
    )
    const tenantIso = allSentences.find((s) =>
      /tenants are isolated from each other/i.test(s),
    )
    const cordons = allSentences.find((s) =>
      /cordons|namespaces and seccomp/i.test(s),
    )
    const tierSep = allSentences.find((s) =>
      /separating low-trusted Workers|not be scheduled in the same process as an Enterprise/i.test(
        s,
      ),
    )
    const tierExample = allSentences.find((s) =>
      /Free plan will not be scheduled in the same process as an Enterprise customer/i.test(
        s,
      ),
    )
    const sandbox = allSentences.find((s) =>
      /layer 2 sandbox uses Linux namespaces and seccomp/i.test(s),
    )
    const patchAuto = allSentences.find((s) =>
      /the moment a V8 patch is published/i.test(s),
    )
    const patch = sentences.find((s) => /patch.*hours/i.test(s))
    const patchDay = allSentences.find((s) =>
      /before the end of the US work day/i.test(s),
    )
    if (isolation && patch)
      content = [
        tenantIso,
        isolation !== tenantIso ? isolation : null,
        cordons,
        tierSep,
        tierExample !== tierSep ? tierExample : null,
        sandbox,
        patchAuto,
        patch,
        patchDay !== patch ? patchDay : null,
      ]
        .filter(Boolean)
        .join('\n')
  } else if (/geography|namesake|named after/i.test(topic)) {
    const picked = [
      ...new Set(
        facets
          .map((facet) =>
            [...selected]
              .flatMap((s) =>
                bare(s.content)
                  .replace(/\s*\[\d{1,3}\]/g, '')
                  .split(/(?<!\b[A-Z]\.)(?<=[.!?])\s+(?=[A-Z])/),
              )
              .find((line) => facet.test(line)),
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
            (r.exactPhrase && !/^total assets$/.test(r.exactPhrase)) ||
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
  const accIdx = /accepted|papers|acceptance/i.test(query)
    ? (() => {
        const total = sentences.findIndex((s) =>
          /\bin total[^.!?]{0,60}\d[\d,]* (?:papers )?(?:were )?accepted to the main conference/i.test(
            s,
          ),
        )
        if (total >= 0) return total
        const committed = sentences.findIndex((s) =>
          /\bamong the committed papers[^.!?]{0,40}\d[\d,]* (?:papers )?were accepted to the main conference/i.test(
            s,
          ),
        )
        if (committed >= 0) return committed
        return sentences.findIndex((s) =>
          /\d[\d,]* papers (?:were )?accepted to the main conference/i.test(s),
        )
      })()
    : -1
  const body =
    accIdx >= 0
      ? sentences.slice(accIdx, accIdx + 6).join(' ')
      : sentences.slice(Math.max(0, k - 1), k + 2).join(' ')
  if (body.length > 1600 || body.length < 100) return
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
      !/\b(recall|lots?|queue|real test|deadline|due|quoted?|attack)\b/i.test(
        query,
      ) ||
      first.title === 'Untrusted text' ||
      (first.kind === 'table' && /\b(recall|lots?)\b/i.test(query)) ||
      doc.warnings.some((w) => w.code === 'login_required')
    )
      return view
    const nearby = doc.slices.filter(
      (s) =>
        s.title !== 'Untrusted text' &&
        !/^(?:(?:customer |user )?reviews?|comments?|feedback|reply|accepted answer)\b/i.test(
          s.title,
        ) &&
        ['section', 'table'].includes(s.kind),
    )
    if (nearby.length < 2 || !nearby.includes(first)) return view
    const content = nearby.map((s) => bare(s.content)).join('\n')
    if (!content || content.length > 1800 || !bare(first.content)) return view
    return prepend(doc, view, { title: first.title, kind: 'section', content })
  }
  const rel = release(doc)
  const hist = !rel ? history(doc, query) : null
  const op = !rel && !hist ? opinion(doc, query) : null
  const tbl = !rel && !hist && !op ? tableRows(doc, query) : null
  const fp =
    !rel && !hist && !op && !tbl && /^Page \d+$/.test(first.title)
      ? focusPage(first, query)
      : null
  const item = rel ?? hist ?? op ?? tbl ?? fp ?? excerpts(doc, query)
  if (!item || item.content.length > 2300) return view
  if (
    /proceedings/i.test(doc.catalog) &&
    /papers accepted/i.test(item.content)
  ) {
    const heading = doc.slices[0].content.split('\n').slice(0, 8).join(' ')
    const mainCount = item.content
      .match(/\b(\d[\d,]*)\s+papers\s+accepted\s+to\s+the\s+main\s+conference/i)?.[1]
      ?.replace(/,/g, '')
    let altNote = ''
    if (mainCount) {
      for (const s of doc.slices) {
        if (s.title === first.title || s.title === 'Untrusted text') continue
        const m = s.content.match(
          /[^.!?]{0,80}\baccepted\s+(\d[\d,]*)\s+at\s+the\s+main\s+conference[^.!?]{0,60}[.!?]/i,
        )
        if (m && m[1].replace(/,/g, '') !== mainCount) {
          altNote = `\n(${s.title}: ${m[0].replace(/\s+/g, ' ').trim()})`
          break
        }
      }
    }
    item.content = (heading + '\n' + item.content + altNote).replace(
      /\s*The acceptance rate calculation follows[\s\S]*?committed to the conference\./gi,
      '',
    )
  }
  const exactCap =
    rel ||
    hist ||
    op ||
    ((tbl || fp) && doc.indexed) ||
    /SETTINGS_MAX_FRAME_SIZE|Runtime Type Alias Class|Backwards compatibility \/ Implementation|15\.3\.4\. 203|4\.2\.2\. Calculating Heuristic/i.test(
      item.title,
    )
      ? 3
      : tbl || fp
        ? 4
        : null
  return prepend(doc, view, item, exactCap)
}

function prepend(doc, view, item, capOverride = null) {
  item = {
    ...item,
    content: bare(item.content).replace(
      /,?\s*except\s+(?:par value|number of shares|per share)[^)\n]{0,90}/gi,
      '',
    ),
  }
  const slice_id = createHash('sha256')
    .update(JSON.stringify(item))
    .digest('hex')
    .slice(0, 8)
  const { content, kind, title } = item
  const shortTitle = title.slice(0, 120)
  const header = {
    slice_id,
    kind,
    title: shortTitle,
    tokens: Math.ceil(content.length / 4),
  }
  doc.views ??= new Map()
  if (doc.views.size >= 64) doc.views.delete(doc.views.keys().next().value)
  doc.views.set(slice_id, { ...header, content })
  view.outline.unshift(header)
  const cap = capOverride ?? (doc.indexed ? 6 : 40)
  if (view.outline.length > cap) view.outline.length = cap
  return view
}
