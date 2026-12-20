import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createLocalPublicationPlatform,
  createPublicationExpressHandler,
} from '../packages/publication-platform/dist/index.js'
import { createPublicationClient } from '../packages/publication-client/dist/index.js'
import { openBrowser } from './verify-reader-browser.mjs'

const output = 'output/playwright/v1'
await mkdir(output, { recursive: true })
const rootDir = await mkdtemp(join(tmpdir(), 'publication-review-browser-'))
const platform = createLocalPublicationPlatform({ rootDir, seedDemoContent: false })
const token = crypto.randomUUID()
const server = createServer(
  createPublicationExpressHandler({
    platform,
    basePath: '/api/publications',
    staticTokens: [token],
    requireReview: true,
  }),
)
let browser
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const client = createPublicationClient({ origin, token })
  const { article } = await client.createArticle({
    title: 'Winter light below the ice',
    slug: 'winter-light',
    metadata: {
      authors: ['Alex Lee', 'Jamie Chen'],
      abstract: 'Observations from six weeks on a frozen lake.',
    },
    body: '## Results\n\nThe measurements cover three stations.',
  })
  const first = await client.preparePublication(article.id)
  await client.publishArticle(article.id, { expectedDigest: first.digest })
  const { article: revision } = await client.createRevision(article.id)
  await client.updateArticle(revision.id, {
    body: '## Results\n\nThe measurements cover five stations. Snow depth varied along the northern shore, where trees cast long shadows over the ice.\n\n## Methods\n\nWe compared light readings at noon across all five sites. See the attached data for the original readings.',
  })
  const csv = 'Site,Depth\nNorth,48\nSouth,34\n'
  const { asset } = await client.uploadMedia({
    identifier: revision.id,
    fileName: 'readings.csv',
    data: new TextEncoder().encode(csv),
  })
  await client.attachMedia(revision.id, {
    url: asset.publicUrl,
    label: 'Lake readings',
    description: 'Station measurements in centimetres.',
  })
  const { digest, ready } = await client.preparePublication(revision.id)
  assert.equal(ready, true)
  const { reviewUrl } = await client.requestReview(revision.id, digest, { canDecide: true })
  const key = reviewUrl.split('.').pop()
  browser = await openBrowser()
  const page = await browser.newPage({
    viewport: { width: 1320, height: 960 },
    timezoneId: 'America/Los_Angeles',
  })
  page.setDefaultTimeout(7000)
  const errors = []
  const urls = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('request', (req) => urls.push(req.url()))
  const button = (name) => page.getByRole('button', { name, exact: true })
  const shot = (name) => page.screenshot({ path: join(output, name + '.png'), animations: 'disabled' })
  const fits = async () =>
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1))
  const firstOpen = await page.goto(reviewUrl)
  assert.match(firstOpen.headers()['cache-control'], /no-store/)
  assert.match(firstOpen.headers()['x-robots-tag'], /noindex/)
  await page.getByRole('heading', { name: article.title }).waitFor()
  assert.match(await page.locator('article').innerText(), /five stations/)
  await fits()
  await shot('review')
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: 'Lake readings' }).click(),
  ])
  assert.equal(await readFile(await file.path(), 'utf8'), csv)
  await button('Changes').click()
  assert.match(await page.locator('.removed').first().textContent(), /three stations/)
  assert.match(
    await page
      .locator('.added')
      .allTextContents()
      .then((a) => a.join('')),
    /five stations/,
  )
  await shot('review-diff')
  await button('Markdown').click()
  assert.match(await page.locator('#source').textContent(), /## Methods/)
  await button('Preview').click()
  await page.getByLabel('Your name').fill('Morgan')
  await page.getByLabel('Comment', { exact: true }).fill('Specify the time zone for the readings.')
  await page.getByText('Suggest an edit').click()
  await page.getByLabel('Original text').fill('at noon')
  await page.getByLabel('Suggested wording').fill('at noon Pacific time')
  await button('Add comment').click()
  await page.getByText('Comment saved.').waitFor()
  assert.equal(await page.locator('ins').innerText(), 'at noon Pacific time')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await page.locator('ins').waitFor()
  await fits()
  await shot('mobile-review')
  await button('Changes').click()
  await fits()
  await page.getByLabel('Your name').fill('Morgan')
  await button('Approve draft').click()
  await page.getByText('Decision saved.').waitFor()
  assert.equal((await client.getReview(revision.id)).review.status, 'approved')
  assert.equal(await button('Approve draft').isVisible(), false)
  assert.match((await client.getArticle(article.id)).article.contentMarkdown, /three stations/)
  await client.updateArticle(revision.id, { body: 'Updated wording for another review.' })
  await page.reload()
  await page.getByText(/expired or the draft has changed/).waitFor()
  assert.equal(await page.locator('#workspace').isVisible(), false)
  const refreshed = await client.preparePublication(revision.id)
  const commentOnly = await client.requestReview(revision.id, refreshed.digest)
  await page.goto(commentOnly.reviewUrl)
  await page.reload()
  await button('Add comment').waitFor()
  assert.equal(await button('Approve draft').isVisible(), false)
  await client.revokeReview(revision.id)
  await page.reload()
  await page.getByText(/expired or the draft has changed/).waitFor()
  assert.equal(
    urls.some((url) => url.includes(key) || !url.startsWith(origin + '/')),
    false,
  )
  assert.deepEqual(errors, [])
  console.log(
    'Private review passed desktop and mobile browser checks for preview, attachments, comparison, comments, approval, expiry, edits and revocation.',
  )
} finally {
  await browser?.close()
  server.close()
  server.closeAllConnections()
  await rm(rootDir, { recursive: true, force: true })
}
