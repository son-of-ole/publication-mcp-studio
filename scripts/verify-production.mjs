import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { port } from './lib/packed-example.mjs'
import { prepareServiceArtifacts } from './lib/service-artifacts.mjs'
import { mailCapture } from './lib/mail-capture.mjs'
import { createPublicationClient } from '../packages/publication-client/dist/index.js'
import { createPublicationReader } from '../packages/publication-client/dist/reader.js'

const directory = await mkdtemp(join(tmpdir(), 'publication-production-'))
const mail = await mailCapture()
const host = '127.0.0.1'
const endpoint = (port) => 'http://' + host + ':' + port
const ports = new Set()
while (ports.size < 3) ports.add(await port())
const [enginePort, feedPort, webPort] = ports
const [origin, feed, website] = [...ports].map(endpoint)
const canonical = 'https://journal.example'
const engineOrigin = 'https://engine.example'
const login = { email: 'owner@example.invalid', password: crypto.randomUUID() }
const messages = []
const env = {
  NODE_ENV: 'production',
  HOST: host,
  PATH: process.env.PATH,
  TMPDIR: tmpdir(),
  HOME: directory,
  LOG_LEVEL: 'warn',
}
const engineEnv = {
  ...env,
  PORT: String(enginePort),
  PUBLICATION_FEED_PORT: String(feedPort),
  PUBLICATION_FEED_HOST: host,
  PUBLICATION_PLATFORM_ADAPTER: 'local',
  PUBLICATION_LOCAL_ROOT_DIR: directory,
  PUBLICATION_LOCAL_SEED_DEMO_CONTENT: 'false',
  PUBLICATION_ENGINE_ORIGIN: engineOrigin,
  PUBLICATION_ALLOW_LOCAL_PRODUCTION: 'true',
  PUBLICATION_ADMIN_EMAIL: login.email,
  PUBLICATION_ADMIN_PASSWORD: login.password,
  PUBLICATION_API_SECRET: crypto.randomUUID(),
  PUBLICATION_REQUIRE_REVIEW: 'true',
  PUBLICATION_REQUIRE_APPROVAL: 'true',
  PUBLICATION_SMTP_URL: mail.url,
  PUBLICATION_REVIEW_EMAIL_FROM: 'editor@example.invalid',
  PUBLICATION_REVIEW_EMAIL_TO: 'desk@example.invalid',
}
const start = ({ cwd, entry }, environment) => {
  const child = spawn(process.execPath, [entry], {
    env: environment,
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  for (const stream of [child.stdout, child.stderr])
    stream.on('data', (chunk) => messages.push(String(chunk)))
  return child
}
const stop = async (child) => {
  if (!child || child.exitCode !== null || child.signalCode !== null) return
  const stopped = once(child, 'exit')
  child.kill('SIGTERM')
  const timer = setTimeout(() => child.kill('SIGKILL'), 12000)
  try {
    const [exit, signal] = await stopped
    assert.ok(exit === 0 || signal === 'SIGTERM', 'Unclean shutdown')
  } finally {
    clearTimeout(timer)
  }
}
async function ready(child, url, expected = 200) {
  for (let attempt = 0; attempt < 160; attempt++) {
    if (child.exitCode !== null || child.signalCode !== null)
      throw new Error('Listener exited before readiness. ' + url)
    const res = await fetch(url, { signal: AbortSignal.timeout(2000) }).catch(() => null)
    await res?.body?.cancel()
    if (res?.status === expected) return
    await delay(75)
  }
  throw new Error('Service did not reach ' + expected + ' at ' + url)
}
let engine, site
try {
  const services = await prepareServiceArtifacts(directory)
  const bootEngine = () => start(services.engine, engineEnv)
  engine = bootEngine()
  await ready(engine, origin + '/api/readyz')
  await ready(engine, origin + '/api/healthz')
  await ready(engine, feed + '/healthz')
  site = start(services.website, {
    ...env,
    PORT: String(webPort),
    PUBLICATION_SITE_URL: canonical,
    PUBLICATION_PUBLISHED_ORIGIN: feed,
    PUBLICATION_BRAND: '{"name":"The Observation Post"}',
  })
  await ready(site, website + '/healthz')
  const owner = await createPublicationClient({ origin }).adminLogin(login)
  const client = createPublicationClient({ origin, token: owner.token.token })
  const reader = createPublicationReader({ origin: website })
  const { article } = await client.createArticle({
    title: 'Ice returns',
    slug: 'ice-returns',
    metadata: { authors: ['Jamie Chen'], privateNote: 'Editorial note only' },
    body: '## Field notes\n\nIce covered the lake.',
  })
  const { asset } = await client.uploadMedia({
    identifier: article.id,
    fileName: 'evidence.csv',
    data: new TextEncoder().encode('site,depth\nNorth,48'),
  })
  await client.attachMedia(article.id, { url: asset.publicUrl, label: 'Observations' })
  const { digest, ready: canSubmit, article: checked } = await client.preparePublication(article.id)
  assert.ok(canSubmit)
  await assert.rejects(client.publishArticle(article.id), { code: 'review_required' })
  await assert.rejects(client.publishArticle(article.id, { expectedDigest: digest }), {
    code: 'approval_required',
  })
  const invite = await client.requestReview(article.id, digest, { canDecide: true })
  assert.equal(invite.notification, 'sent')
  assert.ok(invite.reviewUrl.startsWith(engineOrigin + '/api/publications/review#'))
  assert.equal(mail.messages.length, 1)
  assert.match(mail.messages[0], /To: desk@example\.invalid/i)
  assert.ok(mail.messages[0].includes(invite.reviewUrl), 'Missing review URL in local capture')
  assert.doesNotMatch(mail.messages[0], /Editorial note only|Ice covered the lake/)
  await client.decideReview(article.id, digest, 'approved')
  const releaseTime = Date.now() + 2000
  await client.schedulePublication(article.id, digest, new Date(releaseTime).toISOString())
  await assert.rejects(reader.getArticle(article.slug), { status: 404 })
  assert.equal((await fetch(website + asset.publicUrl)).status, 404)
  // A process restart must pick up a persisted job without a second scheduling request.
  await stop(engine)
  await delay(Math.max(0, releaseTime - Date.now()) + 20)
  engine = bootEngine()
  await ready(engine, origin + '/api/readyz')
  await ready(site, website + '/publications/' + article.slug)
  const { article: published } = await reader.getArticle(article.slug)
  assert.equal(published.contentMarkdown, checked.contentMarkdown)
  assert.doesNotMatch(JSON.stringify(published), /Editorial note only|publicationReview/)
  const page = await (await fetch(website + '/publications/' + article.slug)).text()
  assert.ok(page.includes(canonical + '/publications/' + article.slug))
  assert.match(page, /The Observation Post/)
  const social = await fetch(website + '/social/ice-returns.png')
  assert.equal(social.status, 200)
  assert.equal(social.headers.get('content-type'), 'image/png')
  const card = Buffer.from(await social.arrayBuffer())
  assert.equal(card.readUInt32BE(16), 1200)
  assert.equal(card.readUInt32BE(20), 630)
  for (const extension of ['js', 'css']) {
    const path = page.match(new RegExp('(/assets/[^" ]+\\.' + extension + ')'))?.[1]
    assert.ok(path, 'Missing built ' + extension + ' link')
    const asset = await fetch(website + path)
    assert.equal(asset.status, 200)
    assert.ok((await asset.arrayBuffer()).byteLength > 100)
  }
  assert.match(await reader.getMarkdown(article.slug), /Observations/)
  assert.match(await (await fetch(website + asset.publicUrl)).text(), /North,48/)
  assert.equal(
    (await client.listArticleVersions(article.id)).versions.filter((v) => v.sourceAction === 'publish')
      .length,
    1,
  )
  for (let i = 0; i < 80 && mail.messages.length < 4; i++) await delay(50)
  assert.equal(mail.messages.length, 4, 'Expected request, approval, schedule and release notifications')
  await client.unpublishArticle(article.id)
  assert.equal((await reader.listArticles()).total, 0)
  for (const path of [
    '/publications/ice-returns',
    '/content/articles/ice-returns',
    '/publications/ice-returns.md',
    '/social/ice-returns.png',
    asset.publicUrl,
  ])
    assert.equal((await fetch(website + path)).status, 404, path)
  for (const text of [login.password, engineEnv.PUBLICATION_API_SECRET, owner.token.token, invite.reviewUrl])
    assert.ok(!messages.join('').includes(text))
  if (process.argv.includes('--stage')) await services.stage()
  console.log(
    'Installed engine and reader passed strict approval, four loopback email captures, scheduled release after restart, exact source, media and withdrawal.',
  )
} catch (error) {
  console.error(
    messages
      .join('')
      .slice(-2500)
      .replaceAll(login.password, '[redacted]')
      .replaceAll(engineEnv.PUBLICATION_API_SECRET, '[redacted]'),
  )
  throw error
} finally {
  try {
    await Promise.all([stop(site), stop(engine)])
  } finally {
    await mail.close()
    await rm(directory, { recursive: true, force: true })
  }
}
