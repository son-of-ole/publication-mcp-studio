import assert from 'node:assert/strict'
import test from 'node:test'
import { createPublicationReader } from '../src/reader'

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
      if (url.endsWith('/clouds'))
        return Response.json({
          article: { status: 'published', slug: 'clouds', contentMarkdown: '## Article' },
          card: { slug: 'clouds' },
        })
      return Response.json({ articles: [], total: 0, offset: 0, limit: 12 })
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
