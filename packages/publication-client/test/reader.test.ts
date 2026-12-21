import assert from 'node:assert/strict'
import test from 'node:test'
import { createPublicationReader, type PublicationCard, type PublishedArticle } from '../src/reader'

const date = '2026-01-01T00:00:00.000Z'
const article: PublishedArticle = {
  id: 'story',
  slug: 'clouds',
  title: 'Clouds',
  status: 'published',
  contentMarkdown: '## Article',
  metadata: { attachments: [] },
  tags: [],
  category: null,
  createdAt: date,
  updatedAt: date,
}
const card: PublicationCard = {
  slug: article.slug,
  title: article.title,
  subtitle: '',
  description: '',
  publishedAt: date,
  updatedAt: date,
  readingMinutes: 1,
  authors: [],
  category: null,
  tags: [],
  collections: [],
  featured: false,
}
const catalog = {
  articles: [card],
  total: 1,
  offset: 0,
  limit: 12,
  tags: [],
  categories: [],
  collections: [],
}

test('reader handles distinct feed and website origins, public URLs, omitted cookies and aborts', async () => {
  const requests: { url: string; init?: RequestInit }[] = []
  const reader = createPublicationReader({
    origin: 'https://feed.example/',
    siteUrl: 'https://journal.example',
    feedPath: '',
    fetch: async (input, init) => {
      const url = String(input)
      requests.push({ url, init })
      if (url.endsWith('.md'))
        return new Response('## Article', { headers: { 'content-type': 'text/markdown; charset=utf-8' } })
      if (url.endsWith('/missing')) return new Response('', { status: 404 })
      if (url.endsWith('/draft'))
        return Response.json({ article: { status: 'draft', slug: 'draft', contentMarkdown: 'hidden' } })
      if (url.endsWith('/clouds')) return Response.json({ article, card })
      return Response.json(catalog)
    },
  })
  const controller = new AbortController()
  await reader.listArticles({
    search: 'a & b',
    author: 'Ada',
    tag: 'Sky',
    limit: 12,
    offset: 0,
    signal: controller.signal,
  })
  assert.equal(
    requests[0].url,
    'https://feed.example/articles?q=a+%26+b&tag=Sky&author=Ada&limit=12&offset=0',
  )
  assert.equal(requests[0].init?.signal, controller.signal)
  assert.equal((await reader.getArticle('clouds')).article.contentMarkdown, '## Article')
  assert.equal(await reader.getMarkdown('clouds'), '## Article')
  assert.equal(requests[2].url, 'https://journal.example/publications/clouds.md')
  assert.ok(
    requests.every(
      (r) => r.init?.credentials === 'omit' && !new Headers(r.init?.headers).has('Authorization'),
    ),
  )
  assert.equal(
    reader.resolveUrl('/__publication-assets/clouds/a.png'),
    'https://journal.example/__publication-assets/clouds/a.png',
  )
  assert.equal(reader.resolveUrl('land', 'clouds'), 'https://journal.example/publications/land')
  await assert.rejects(reader.getArticle('missing'), { status: 404 })
  await assert.rejects(reader.getArticle('draft'), { status: 502 })
  await assert.rejects(reader.getArticle('bad/slug'), TypeError)
  assert.throws(() => createPublicationReader({ origin: 'https://journal.example/api/publications' }))
})

test('a partial feed reports a reader error before native or React views receive broken fields', async () => {
  let payload: unknown
  const reader = createPublicationReader({
    origin: 'https://journal.example',
    fetch: async () =>
      payload === undefined
        ? new Response('{', { headers: { 'content-type': 'application/json' } })
        : Response.json(payload),
  })
  const expected = { name: 'PublicationReaderError', status: 502 }
  for (payload of [
    undefined,
    null,
    { ...catalog, tags: undefined },
    { ...catalog, offset: -1 },
    { ...catalog, articles: [null] },
    { ...catalog, articles: [{ ...card, authors: {} }] },
    { ...catalog, articles: [{ ...card, publishedAt: 'yesterday' }] },
    { ...catalog, articles: [{ ...card, slug: 'a b' }] },
    { ...catalog, articles: [{ ...card, contentMarkdown: 'old schema' }] },
  ])
    await assert.rejects(reader.listArticles(), expected)
  for (payload of [
    undefined,
    null,
    { article, card: null },
    { article, card: { ...card, slug: 'other' } },
    { article: { ...article, metadata: null }, card },
    { article: { ...article, metadata: { attachments: [null] } }, card },
    { article: { ...article, metadata: { attachments: [{ id: 'test', label: 42 }] } }, card },
  ])
    await assert.rejects(reader.getArticle('clouds'), expected)
  payload = { article, card }
  assert.equal((await reader.getArticle('clouds')).article.id, article.id)
})
