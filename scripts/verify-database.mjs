// PostgreSQL and PostgREST contract test. Always creates its own private, socket-only database.
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createPublicationClient } from '../packages/publication-client/dist/index.js'
import {
  createNeonPublicationPlatform,
  createSupabasePublicationPlatform,
  SUPABASE_PRIVATE_ENGINE_SQL,
  createPublicationFetchHandler,
  createPublishedPublicationFetchHandler,
  createPublishedMediaFetchHandler,
  reindexPublications,
  runDuePublications,
  publicationCursor,
} from '../packages/publication-platform/dist/index.js'

const { Pool } = createRequire(new URL('../lib/db/package.json', import.meta.url))('pg')
const root = await mkdtemp('/tmp/publication-pg-')
const dataDir = join(root, 'data')
const dbPort = 24917
const baseEnv = {
  PATH: process.env.PATH,
  LC_ALL: 'C',
  LANG: 'C',
  HOME: root,
  ...(process.env.PUBLICATION_TEST_LIBPQ ? { DYLD_LIBRARY_PATH: process.env.PUBLICATION_TEST_LIBPQ } : {}),
}
const pg = (cmd, ...args) =>
  execFileSync(cmd, args, { env: baseEnv, cwd: root, encoding: 'utf8', timeout: 45_000 })
const database = new Pool({
  host: root,
  user: 'publication_test',
  database: 'postgres',
  port: dbPort,
  ssl: false,
  max: 6,
})
let postgrest,
  started = false,
  logs = ''
const listen = async () => {
  const server = createServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = server.address().port
  await new Promise((resolve) => server.close(resolve))
  return port
}
async function startPostgrest() {
  const port = await listen()
  const url = 'http://127.0.0.1:' + port
  const secret = randomBytes(40).toString('hex')
  // Only the short-lived service role for this throwaway cluster is accepted.
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const message =
    encode({ alg: 'HS256', typ: 'JWT' }) +
    '.' +
    encode({ role: 'service_role', exp: Math.floor(Date.now() / 1000) + 600 })
  const serviceRoleKey = message + '.' + createHmac('sha256', secret).update(message).digest('base64url')
  postgrest = spawn('postgrest', [], {
    cwd: root,
    env: {
      ...baseEnv,
      PGRST_DB_URI:
        'postgresql://publication_test@/postgres?host=' + encodeURIComponent(root) + '&port=' + dbPort,
      PGRST_DB_ANON_ROLE: 'anon',
      PGRST_JWT_SECRET: secret,
      PGRST_SERVER_HOST: '127.0.0.1',
      PGRST_SERVER_PORT: String(port),
      PGRST_DB_SCHEMAS: 'public',
      PGRST_LOG_LEVEL: 'warn',
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  postgrest.on('error', (err) => {
    logs += err.message
  })
  postgrest.stderr.on('data', (chunk) => {
    logs = (logs + chunk).slice(-3000)
  })
  for (let i = 0; i < 100; i++) {
    if (postgrest.exitCode !== null || postgrest.signalCode || !postgrest.pid) break
    const response = await fetch(url + '/articles?select=id&limit=1', {
      headers: { Authorization: 'Bearer ' + serviceRoleKey },
    }).catch(() => null)
    if (response?.ok) return { url, serviceRoleKey }
    if (response) logs = await response.text()
    await delay(100)
  }
  throw new Error('PostgREST did not become ready. ' + logs)
}
function supabaseLocal({ url, serviceRoleKey }) {
  const files = new Map()
  return createSupabasePublicationPlatform({
    url,
    serviceRoleKey,
    fetch: async (input, init) => {
      const request = new Request(input, init)
      const target = new URL(request.url)
      assert.equal(target.origin, url)
      if (target.pathname.startsWith('/rest/v1/')) {
        target.pathname = target.pathname.slice('/rest/v1'.length)
        return fetch(new Request(target, request))
      }
      // The storage service is simulated. Database requests above always go to real PostgREST.
      if (target.pathname === '/storage/v1/bucket/article-assets')
        return Response.json({ id: 'article-assets', name: 'article-assets', public: false })
      if (target.pathname === '/storage/v1/object/list/article-assets') {
        const { prefix } = await request.json()
        return Response.json(
          [...files.entries()]
            .filter(([key]) => key.startsWith(prefix + '/'))
            .map(([key, f]) => ({
              name: key.split('/').pop(),
              metadata: { mimetype: f.type, size: f.data.length },
            })),
        )
      }
      const key = target.pathname.split('/article-assets/').at(1)
      if (key && request.method === 'POST') {
        files.set(key, {
          data: Buffer.from(await request.arrayBuffer()),
          type: request.headers.get('content-type'),
        })
        return Response.json({ Key: key })
      }
      if (key && files.has(key)) {
        const file = files.get(key)
        if (target.pathname.includes('/object/info/'))
          return Response.json({ name: key, content_type: file.type, size: file.data.length })
        return new Response(file.data, { headers: { 'Content-Type': file.type } })
      }
      throw new Error('Unexpected storage request: ' + request.method + ' ' + target.pathname)
    },
  })
}

async function exercise(platform) {
  const name = platform.kind
  const store = platform.publicationStore
  const timestamp = '2026-11-03T01:02:03.123456Z'
  const record = {
    createdAt: timestamp,
    updatedAt: timestamp,
    category: name,
    tags: ['Water', 'Ice'],
    title: 'Tied article',
    contentMarkdown: 'Survey',
    status: 'draft',
    metadata: {},
  }
  const ids = new Set()
  for (let index = 0; index < 50; index++) {
    const item = await store.createArticle({ ...record, id: randomUUID(), slug: name + '-tie-' + index })
    assert.equal(item.createdAt, timestamp)
    ids.add(item.id)
  }
  const query = { category: name, tags: ['Water', 'Ice'], status: 'draft', search: 'Tied article' }
  assert.equal(await store.countArticles(query), 50)
  let cursor
  for (let i = 0; i < 5; i++) {
    const rows = await store.listArticles({ ...query, cursor, limit: 10 })
    assert.equal(rows.length, 10)
    for (const article of rows) assert.ok(ids.delete(article.id), 'Repeated article')
    cursor = publicationCursor(rows.at(-1))
  }
  assert.equal(ids.size, 0)
  assert.equal((await store.listArticles({ ...query, cursor, limit: 10 })).length, 0)
  console.log(name + ' delivered each of 50 tied records exactly once in 5 cursor pages.')
  const legacy = await store.createArticle({
    ...record,
    id: randomUUID(),
    slug: name + '-legacy',
    category: null,
    tags: [],
    contentMarkdown:
      '---\npublicationLabel: Science\ntags: ["Fieldwork", "Water"]\nauthors: ["Morgan Lee"]\n---\n\nResults',
  })
  await database.query('UPDATE articles SET publication_card=NULL WHERE id=$1', [legacy.id])
  const preview = await reindexPublications(store, { pageSize: 10 })
  assert.equal(preview.changed, 1, JSON.stringify(preview))
  assert.equal((await store.getArticleByIdentifier(legacy.id)).category, null)
  const apply = await reindexPublications(store, { pageSize: 10, apply: true })
  assert.equal(apply.updated, 1)
  assert.equal((await reindexPublications(store)).changed, 0)
  const saved = await store.getArticleByIdentifier(legacy.id)
  assert.equal(saved.category, 'Science')
  assert.deepEqual(saved.tags, ['Fieldwork', 'Water'])
  assert.equal(saved.updatedAt, legacy.updatedAt)
  assert.equal(saved.contentMarkdown, legacy.contentMarkdown)
  const token = randomUUID()
  const engine = createPublicationFetchHandler({
    platform,
    staticTokens: [token],
    basePath: '/api/publications',
    requireApproval: true,
  })
  const client = createPublicationClient({
    origin: 'http://engine.invalid',
    token,
    fetch: (url, init) => engine(new Request(url, init)),
  })
  const feed = createPublishedPublicationFetchHandler(store)
  const media = createPublishedMediaFetchHandler(platform)
  const slug = name + '-field-study'
  const read = () => feed(new Request('http://site.invalid/articles/' + slug))
  const { article } = await client.createArticle({
    title: 'Study',
    slug,
    metadata: { authors: ['Morgan Lee'], tags: ['Lake', 'Water'], publicationLabel: name },
    body: 'Study details',
  })
  const csv = new TextEncoder().encode('Depth\n48\n')
  const { asset } = await client.uploadMedia({ identifier: article.id, fileName: 'depth.csv', data: csv })
  const file = () => media(new Request('http://site.invalid' + asset.publicUrl))
  await client.attachMedia(article.id, { url: asset.publicUrl, label: 'Depth' })
  assert.equal((await file()).status, 404)
  const { digest, ready } = await client.preparePublication(article.id)
  assert.equal(ready, true)
  await client.requestReview(article.id, digest)
  await client.decideReview(article.id, digest, 'approved')
  await database.query(
    "ALTER TABLE publication_article_versions ADD CONSTRAINT fail_test_snapshot CHECK (source_action <> 'publish') NOT VALID",
  )
  await assert.rejects(client.publishArticle(article.id, { expectedDigest: digest }))
  assert.equal((await read()).status, 404)
  assert.equal((await file()).status, 404)
  assert.equal((await client.getReview(article.id)).review.status, 'approved')
  await database.query('ALTER TABLE publication_article_versions DROP CONSTRAINT fail_test_snapshot')
  await client.publishArticle(article.id, { expectedDigest: digest })
  assert.equal((await read()).status, 200)
  assert.deepEqual(new Uint8Array(await (await file()).arrayBuffer()), csv)
  const revision = (await client.createRevision(article.id)).article
  await client.updateArticle(revision.id, { body: 'Updated study details' })
  const next = await client.preparePublication(revision.id)
  assert.equal(next.ready, true)
  await client.requestReview(revision.id, next.digest)
  await client.decideReview(revision.id, next.digest, 'approved')
  const when = new Date(Date.now() + 60000)
  await client.schedulePublication(revision.id, next.digest, when.toISOString())
  const dispatch = () => runDuePublications(platform, { now: () => when })
  const due = await Promise.all([dispatch(), dispatch()])
  assert.equal(due.flat().filter((x) => x.status === 'published').length, 1)
  const versions = await platform.versionStore.listVersions(article.id)
  assert.equal(versions.filter((v) => v.sourceAction === 'publish').length, 1)
  assert.equal(versions.filter((v) => v.sourceAction === 'revision.publish').length, 1)
  const edition = await (await read()).json()
  assert.match(edition.article.contentMarkdown, /Updated study details/)
  assert.doesNotMatch(JSON.stringify(edition), /publicationReview|publicationHistory|keyHash/)
  const catalog = { category: name, author: 'Morgan Lee', tag: 'Water', offset: 0, limit: 10 }
  assert.equal((await store.listCatalog(catalog)).total, 1)
  await client.unpublishArticle(article.id)
  assert.equal((await read()).status, 404)
  assert.equal((await file()).status, 404)
  assert.equal((await store.listCatalog(catalog)).total, 0)
  assert.equal((await store.listSitemap(0, 100)).length, 0)
  console.log(
    name +
      ' passed index repair, media, approval, failed history rollback, concurrent schedule, revision, withdrawal and sitemap checks.',
  )
}
try {
  pg(
    'initdb',
    '-D',
    dataDir,
    '--locale=C',
    '-E',
    'UTF8',
    '--username=publication_test',
    '--auth-local=trust',
    '--auth-host=reject',
  )
  pg(
    'pg_ctl',
    '-D',
    dataDir,
    '-o',
    "-h '' -k " + root + ' -p ' + dbPort,
    '-l',
    join(root, 'pg.log'),
    '-w',
    'start',
  )
  started = true
  const neon = createNeonPublicationPlatform({
    sql: database,
    rootDir: root,
    mediaStorage: { driver: 'local' },
  })
  await neon.ensureSchema()
  await neon.ensureSchema()
  await database.query(`CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
   CREATE SCHEMA storage; CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint);
   CREATE TABLE storage.objects(bucket_id text);`)
  await database.query(SUPABASE_PRIVATE_ENGINE_SQL)
  await database.query(SUPABASE_PRIVATE_ENGINE_SQL)
  console.log(
    'Isolated database running PostgreSQL ' +
      (await database.query('SHOW server_version')).rows[0].server_version,
  )
  await exercise(neon)
  const connection = await startPostgrest()
  await exercise(supabaseLocal(connection))
} finally {
  if (postgrest?.pid && postgrest.exitCode === null && !postgrest.signalCode) {
    const exit = once(postgrest, 'exit')
    postgrest.kill('SIGTERM')
    await exit
  }
  await database.end()
  if (started) pg('pg_ctl', '-D', dataDir, '-m', 'fast', '-w', 'stop')
  await rm(root, { recursive: true, force: true })
}
