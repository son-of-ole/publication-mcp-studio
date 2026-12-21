import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { createRoot } from 'react-dom/client'
import { act, createElement } from 'react'
import { usePublishedArticle, usePublicationCatalog, usePublicationMarkdown } from '../dist/reader.js'
import { useArticle, useArticles } from '../dist/index.js'

test('public hooks cancel stale loads, clear withdrawn content and support refresh in React', async (t) => {
  const window = new JSDOM('<div id="root"></div>').window
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const root = createRoot(document.getElementById('root'))
  t.after(async () => {
    await act(() => root.unmount())
    window.close()
    delete globalThis.window
    delete globalThis.document
    delete globalThis.IS_REACT_ACT_ENVIRONMENT
  })
  const result = (slug) => {
    const date = '2026-01-01T00:00:00Z'
    const shared = { slug, title: 'Title', category: null, tags: [], updatedAt: date }
    return Response.json({
      article: {
        ...shared,
        id: slug,
        createdAt: date,
        metadata: { attachments: [] },
        status: 'published',
        contentMarkdown: 'Text',
      },
      card: {
        ...shared,
        subtitle: '',
        description: '',
        publishedAt: date,
        readingMinutes: 1,
        authors: [],
        collections: [],
        featured: false,
      },
    })
  }
  let latest,
    oldSignal,
    resolveOld,
    withdrawn = false
  const options = {
    origin: 'https://publisher.example',
    fetch: async (url, init) => {
      const slug = url.split('/').pop()
      if (slug === 'first') {
        oldSignal = init.signal
        return new Promise((resolve) => (resolveOld = resolve))
      }
      if (withdrawn) return new Response(null, { status: 404 })
      if (slug.endsWith('.md'))
        return new Response('## Hello', { headers: { 'content-type': 'text/markdown' } })
      if (slug.startsWith('articles'))
        return Response.json({
          articles: [],
          offset: 0,
          total: 0,
          count: 0,
          limit: 12,
          tags: [],
          categories: [],
          collections: [],
        })
      return result(slug)
    },
  }
  function Reader({ slug, enabled = true }) {
    latest = usePublishedArticle(slug, { ...options, enabled })
    return createElement('div', null, latest.data?.article.slug || latest.error?.message)
  }
  const render = async (slug, enabled) => act(() => root.render(createElement(Reader, { slug, enabled })))
  await render('first')
  assert.equal(latest.isLoading, true)
  await render('second')
  assert.ok(oldSignal.aborted)
  await act(async () => resolveOld(result('first')))
  assert.equal(latest.data.article.slug, 'second')
  withdrawn = true
  await act(() => latest.refetch())
  assert.equal(latest.data, null)
  assert.equal(latest.error.status, 404)
  await render('second', false)
  assert.equal(latest.isLoading, false)
  assert.equal(latest.error, null)
  withdrawn = false
  function Rest() {
    latest = [
      usePublicationCatalog(options),
      usePublicationMarkdown('test', options),
      useArticles(options),
      useArticle('demo', options),
    ]
    return null
  }
  await act(() => root.render(createElement(Rest)))
  for (const result of latest) assert.ifError(result.error)
  assert.equal(latest[0].data.total, 0)
  assert.equal(latest[1].data, '## Hello')
  assert.equal(latest[2].data.count, 0)
  assert.equal(latest[3].data.article.status, 'published')
})
