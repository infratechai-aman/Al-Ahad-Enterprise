import { PGlite } from '@electric-sql/pglite'
import { Hono } from 'hono'
import { columns } from '../../../server/auth.ts'
import type { AppEnv, Config } from '../../../server/context.ts'
import { embedded, parsers } from '../../../server/engine.ts'
import { onError, shopRoutes } from '../../../server/shop.ts'
import { getBusiness } from '../../../server/store/settings.ts'
import { todayIST } from '../../../shared/format.ts'
import type { Session, User } from '../../../shared/types.ts'
import type { Answer, Question } from './client.ts'
import { moveDates } from './dates.ts'
import { loadFonts } from './fonts.ts'

/** Filled in by scripts/build-demo.ts: two files, and the day the sample data was made. */
declare const DEMO: { shop: string; system: string; day: string }

async function file(url: string) {
  const response = await fetch(url)
  if (!response.ok) throw new Error('Missing demo file')
  return response
}

async function open() {
  const [sample, system] = await Promise.all([
    file(DEMO.shop).then(r => r.arrayBuffer()),
    file(DEMO.system).then(r => new Response(r.body!.pipeThrough(new DecompressionStream('gzip'))).blob()),
  ])
  const db = embedded(new PGlite({ parsers, fsBundle: system,
    loadDataDir: new Blob([sample], { type: 'application/gzip' }) }))
  await moveDates(db, Math.round((Date.parse(todayIST()) - Date.parse(DEMO.day)) / 86400000))
  const config: Config = { port: 0, host: '', databaseUrl: null, databaseCaFile: null, dataDir: '', backupDir: '',
    publicUrl: null, setupToken: null }
  const app = new Hono<AppEnv>().basePath('/api')
  app.onError(onError)
  app.use('*', async (c, next) => {
    const [owner] = await db.query<User>(`SELECT ${columns} FROM users u WHERE username='demo'`)
    c.set('user', owner!)
    await next()
  })
  app.get('/session', async c => c.json({ state: 'signed_in', user: c.get('user'), business: await getBusiness(db),
    storage: 'demo', publicUrl: null } satisfies Session))
  app.route('/', shopRoutes({ db, config }))
  return app
}

let shop: ReturnType<typeof open> | undefined
self.onmessage = async ({ data: { id, url, method, body } }: MessageEvent<Question>) => {
  let answer: Answer = { id, status: 0, headers: [], body: null }
  try {
    const app = await (shop ??= open())
    if (/\/pdf(\?|$)/.test(url)) await loadFonts()
    const response = await app.request(new URL(url, location.origin), {
      method, body: body as BodyInit | undefined, headers: body ? { 'Content-Type': 'application/json' } : {},
    })
    answer = { id, status: response.status, headers: [...response.headers], body: response.body && await response.arrayBuffer() }
  } catch (error) {
    console.error(error)
    shop = undefined // Try again on the next request.
  }
  self.postMessage(answer, { transfer: answer.body ? [answer.body] : [] })
}
