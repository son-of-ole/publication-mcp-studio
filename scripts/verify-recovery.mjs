import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import {
  backupLocalPublications,
  restoreLocalPublications,
  createLocalPublicationPlatform,
  createPublicationFetchHandler,
  createPublishedMediaFetchHandler,
  createPublishedPublicationFetchHandler,
  issuePublicationToken,
  runDuePublications,
  reindexPublications,
} from '../packages/publication-platform/dist/index.js'
import { createPublicationClient } from '../packages/publication-client/dist/index.js'

const run = promisify(execFile)
const root = await mkdtemp(join(tmpdir(), 'publication-drill-'))
const restored = join(root, 'restored')
const destination = join(root, 'snapshot.publication-backup')
const passphrase = randomBytes(32).toString('hex')
const secret = randomBytes(32).toString('hex')
const origin = 'http://127.0.0.1'
const open = (rootDir) => createLocalPublicationPlatform({ rootDir, seedDemoContent: false })
const engine = (platform) =>
  createPublicationFetchHandler({
    platform,
    basePath: '/api/publications',
    tokenSecrets: [secret],
    requireReview: true,
  })
const identity = async (platform) => {
  const inventory = await platform.tokenStore.createTokenRecord({
    label: 'Test publisher',
    scopes: ['articles:read', 'articles:write', 'articles:publish', 'mcp:connect'],
    issuedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  })
  return issuePublicationToken({ ...inventory, tokenId: inventory.id, secret }).token
}
const client = (platform, token) => {
  const api = engine(platform)
  return createPublicationClient({ origin, token, fetch: (url, init) => api(new Request(url, init)) })
}
try {
  const before = open(root)
  const token = await identity(before)
  const author = client(before, token)
  const { article } = await author.createArticle({
    title: 'River',
    slug: 'river',
    body: 'Public observations',
  })
  const csv = 'day,depth\n1,45\n'
  const { asset } = await author.uploadMedia({
    identifier: article.id,
    fileName: 'river.csv',
    data: new TextEncoder().encode(csv),
  })
  await author.attachMedia(article.id, { url: asset.publicUrl, label: 'Depth' })
  await author.publishArticle(article.id, {
    expectedDigest: (await author.preparePublication(article.id)).digest,
  })
  const { article: revision } = await author.createRevision(article.id)
  await author.updateArticle(revision.id, { body: 'Private field notes.' })
  const { digest } = await author.preparePublication(revision.id)
  const { reviewUrl } = await author.requestReview(revision.id, digest, { canDecide: true })
  await author.decideReview(revision.id, digest, 'approved')
  await author.schedulePublication(revision.id, digest, new Date(Date.now() + 60_000).toISOString())
  const versionIds = async (p) => (await p.versionStore.listVersions(article.id)).map((item) => item.id)
  const originalVersions = await versionIds(before)
  const snapshot = await backupLocalPublications({ rootDir: root, destination, passphrase })
  assert.equal(snapshot.mediaFiles, 1)
  assert.equal((await stat(destination)).mode & 0o777, 0o600)
  await author.revokeReview(revision.id)
  await author.unpublishArticle(article.id)
  const result = await restoreLocalPublications({
    backupFile: destination,
    destinationRoot: restored,
    passphrase,
  })
  assert.equal(result.invalidatedReviews, 1)
  assert.equal(result.revokedTokens, 1)
  const after = open(restored)
  await assert.rejects(client(after, token).listArticles(), (e) => e.status === 401 || e.status === 403)
  const review = await engine(after)(
    new Request(origin + '/api/publications/review/details', {
      method: 'POST',
      headers: { authorization: 'Review ' + reviewUrl.split('.').pop() },
      body: JSON.stringify({ identifier: revision.id }),
    }),
  )
  assert.equal(review.status, 404)
  const editor = client(after, await identity(after))
  assert.equal((await editor.getReview(revision.id)).review.status, 'outdated')
  assert.deepEqual(await runDuePublications(after, { now: () => new Date(Date.now() + 3600_000) }), [])
  assert.deepEqual(await versionIds(after), originalVersions)
  const publicFeed = createPublishedPublicationFetchHandler(after.publicationStore)
  const media = createPublishedMediaFetchHandler(after)
  const file = () => media(new Request(origin + asset.publicUrl))
  const live = () => publicFeed(new Request(origin + '/articles/river'))
  const visible = await (await live()).json()
  assert.match(visible.article.contentMarkdown, /Public observations/)
  assert.doesNotMatch(JSON.stringify(visible), /Private field notes|publicationHistory|publicationReview/)
  assert.equal((await publicFeed(new Request(origin + '/articles/' + revision.slug))).status, 404)
  assert.equal(await (await file()).text(), csv)
  await editor.unpublishArticle('river')
  assert.equal((await live()).status, 404)
  assert.equal((await file()).status, 404)
  assert.equal((await before.publicationStore.getArticleByIdentifier('river')).status, 'draft')
  console.log(
    'Encrypted recovery retained the public edition, draft, media bytes and ' +
      originalVersions.length +
      ' versions. Prior tokens, private links and schedules stayed inactive.',
  )
  // Each child opens its own store. Exercise actual cross-process writes.
  const sdk = new URL('../packages/publication-platform/dist/index.js', import.meta.url).href
  await Promise.all(
    Array.from({ length: 4 }, (_, worker) =>
      run(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `
   import { createLocalPublicationPlatform } from ${JSON.stringify(sdk)}
   const {publicationStore:store}=createLocalPublicationPlatform({rootDir:process.argv[1],seedDemoContent:false})
   for(let i=0;i<10;i++)await store.createArticle({
     id:crypto.randomUUID(),slug:'worker-${worker}-'+i,title:'Legacy',contentMarkdown:'---\\npublicationLabel: Fieldwork\\ntags: [Water]\\n---\\n\\nSurvey',
     category:null,tags:[],status:'draft',metadata:{},createdAt:'2026-12-01T00:00:00.000Z',updatedAt:'2026-12-01T00:00:00.000Z'
   })
 `,
          restored,
        ],
        { timeout: 30_000 },
      ),
    ),
  )
  const store = after.publicationStore
  assert.equal(await store.countArticles(), 42)
  const preview = await reindexPublications(store, { pageSize: 4 })
  assert.equal(preview.changed, 40)
  assert.equal(await store.countArticles({ category: 'Fieldwork' }), 0)
  const apply = await reindexPublications(store, { pageSize: 4, apply: true })
  assert.equal(apply.updated, 40)
  assert.equal(await store.countArticles({ category: 'Fieldwork', tag: 'Water' }), 40)
  assert.equal((await reindexPublications(store)).changed, 0)
  console.log('Four writers retained all 40 new articles. Reindex dry run, repair and second run passed.')
} finally {
  await rm(root, { recursive: true, force: true })
}
