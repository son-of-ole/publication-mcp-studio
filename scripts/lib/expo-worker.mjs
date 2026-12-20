import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'

// Use the actual Metro server bundle and workerd. The entry shim only dispatches the API method.
export async function exerciseExpoWorker(project, fixture) {
  const dir = join(project, 'dist/server')
  const routes = JSON.parse(await readFile(join(dir, '_expo/routes.json'), 'utf8'))
  const js = await readFile(join(dir, routes.apiRoutes[0].file), 'utf8')
  const website = 'https://edition.example'
  const feed = 'https://feed.example'
  const requests = []
  const worker = new Miniflare(
    convertV4MiniflareOptions({
      cf: false,
      compatibilityDate: '2026-10-01',
      compatibilityFlags: ['nodejs_compat'],
      modules: [
        {
          type: 'ESModule',
          path: 'index.mjs',
          contents: `import route from './route.cjs'
        export default {fetch(request){return route[request.method](request)}}`,
        },
        { type: 'CommonJS', path: 'route.cjs', contents: js },
      ],
      bindings: {
        PUBLICATION_SITE_URL: website,
        PUBLICATION_PUBLISHED_ORIGIN: feed,
        PUBLICATION_BRAND: JSON.stringify({ name: 'The Island Record' }),
      },
      outboundService: async (request) => {
        const url = new URL(request.url)
        assert.equal(url.origin, feed)
        assert.equal(request.headers.has('authorization'), false)
        assert.equal(request.headers.has('cookie'), false)
        requests.push(url.pathname)
        if (url.pathname === '/articles/redirected')
          return new Response(null, { status: 302, headers: { location: 'https://wrong.example' } })
        const source = await fetch(fixture.publishedOrigin + url.pathname + url.search)
        return new Response(await source.arrayBuffer(), {
          status: source.status,
          headers: { 'content-type': source.headers.get('content-type') || 'application/json' },
        })
      },
    }),
  )
  try {
    const get = (path, method = 'GET') =>
      worker.dispatchFetch(website + path, {
        method,
        headers: { authorization: 'Bearer synthetic-reader', cookie: 'example=1' },
      })
    const directory = await get('/publications')
    const body = await directory.text()
    assert.equal(directory.status, 200, body.slice(0, 400))
    assert.match(body, /The Island Record/)
    assert.match(body, /winter-light/)
    assert.doesNotMatch(body, /Keep this private/)
    const article = await get('/publications/winter-light')
    const html = await article.text()
    assert.equal(article.status, 200, html.slice(0, 400))
    assert.match(html, /Field observations/)
    assert.match(html, /katex/)
    assert.match(html, /https:\/\/edition.example\/publications\/winter-light/)
    assert.match(await (await get('/publications/winter-light.md')).text(), /## Overview/)
    assert.equal((await (await get('/content/articles/winter-light')).json()).article.status, 'published')
    for (const path of ['/feed.json', '/feed.xml', '/robots.txt', '/sitemap.xml'])
      assert.equal((await get(path)).status, 200)
    assert.equal(await (await get('/publications', 'HEAD')).text(), '')
    assert.equal((await get('/api/publications/mcp')).status, 404)
    assert.equal((await get('/publications/redirected')).status, 503)
    assert.equal((await get('/content/articles/redirected')).status, 503)
    assert.ok(requests.includes('/articles') && requests.includes('/articles/winter-light'))
    console.log(
      'Exported Expo Router API passed workerd checks for public SSR, math, Markdown, JSON, discovery and isolation.',
    )
  } finally {
    await worker.dispose()
  }
}
