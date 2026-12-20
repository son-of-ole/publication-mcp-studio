import test from 'node:test'
import assert from 'node:assert/strict'
import { createPublicationWebsiteHandler } from '../dist/index.js'
import { createPublishedPublicationFetchHandler } from '../../publication-platform/dist/public.js'
import { createPublicationReader } from '../../publication-client/dist/reader.js'

test('worker renders a complete website from the read-only feed with no Node server or admin API', async (t) => {
  const date = '2026-12-06T12:00:00Z'
  const article = {
    id: crypto.randomUUID(),
    slug: 'field-notes',
    title: 'Field notes',
    metadata: { privateNote: 'editor only' },
    category: null,
    tags: [],
    status: 'published',
    createdAt: date,
    updatedAt: date,
    contentMarkdown: '---\nauthors: ["Ada"]\n---\n\n## A measurement\n\nThe depth is $x^2$.',
  }
  const handler = createPublishedPublicationFetchHandler({
    getArticleByIdentifier: async (slug) => (slug === article.slug ? article : null),
    listArticles: async () => [article],
  })
  const origin = 'https://journal.example',
    publishedOrigin = 'https://feed.example'
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const req = new Request(url, init)
    assert.equal(new URL(req.url).origin, publishedOrigin)
    assert.equal(req.headers.has('authorization'), false)
    return handler(req)
  })
  const serve = createPublicationWebsiteHandler({
    siteUrl: origin,
    publishedOrigin,
    branding: { name: 'Observations' },
  })
  const get = (path, method = 'GET') =>
    serve(new Request(origin + path, { method, headers: { authorization: 'not-forwarded' } }))
  const sdk = createPublicationReader({ origin, fetch: (url, init) => serve(new Request(url, init)) })
  assert.equal((await sdk.listArticles()).total, 1)
  assert.deepEqual((await sdk.getArticle('field-notes')).card.authors, ['Ada'])
  assert.match(await sdk.getMarkdown('field-notes'), /measurement/)
  assert.equal((await get('/publications', 'POST')).status, 405)
  for (const path of ['/api/publications/mcp', '/admin', '/content/tokens', '/articles'])
    assert.equal((await get(path)).status, 404)
  const markup = await (await get('/publications/field-notes')).text()
  for (const match of [
    '<h1>Field notes',
    'class="katex"',
    'https://journal.example/publications/field-notes',
    'Observations',
    '/publication-assets/',
  ])
    assert.ok(markup.includes(match), match)
  assert.doesNotMatch(markup, /editor only/)
  assert.equal(await (await get('/feed.xml', 'HEAD')).text(), '')
  article.status = 'draft'
  assert.equal((await get('/publications/field-notes')).status, 404)
  await assert.rejects(sdk.getArticle('field-notes'), { status: 404 })
  assert.equal((await sdk.listArticles()).total, 0)
})
