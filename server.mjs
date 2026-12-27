import { engineServer } from './http.mjs'
import { createEngine } from './engine.mjs'
import { livePublicSearch } from './public-search.mjs'
import { readFileSync } from 'node:fs'

process.env.SEARCH_ENRICH ??= '1'
const index = process.env.SEARCH_INDEX
  ? JSON.parse(readFileSync(process.env.SEARCH_INDEX, 'utf8'))
  : []
const run = createEngine({ index, search: livePublicSearch(process.env) })
const port = Number(process.env.PORT || 8787)
const server = engineServer(run)
server.listen(port, '127.0.0.1', () =>
  console.log('Listening on 127.0.0.1:' + port),
)
