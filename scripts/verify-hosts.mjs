import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { exampleEnv, port, prepareExample } from './lib/packed-example.mjs'
import { readerFixture, story } from './lib/reader-fixture.mjs'
import { openBrowser } from './verify-reader-browser.mjs'

const project = await mkdtemp(join(tmpdir(), 'publication-web-consumer-'))
const env = exampleEnv()
const hosts = [
  ['Express', ['express.mjs']],
  ['Next', ['node_modules/next/dist/bin/next', 'start', 'next', '--hostname', '127.0.0.1']],
  ['Astro', ['astro/dist/server/entry.mjs']],
]

async function checkReact(browser, origin) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  try {
    await page.goto(origin + '/explore/')
    const count = page.getByRole('status')
    await count.getByText('15 results').waitFor()
    assert.equal(await page.getByRole('article').count(), 6)
    await page.getByRole('link', { name: 'Next', exact: true }).click()
    await page.getByRole('link', { name: 'Previous', exact: true }).waitFor()
    await page.getByRole('searchbox').fill('winter')
    await page.getByRole('button', { name: 'Search' }).click()
    await count.getByText('1 result').waitFor()
    assert.equal(await page.getByRole('article').count(), 1)
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth))
    await page.getByRole('link', { name: /How winter light/ }).click()
    await page.waitForURL(origin + '/publications/winter-light')
    await page.locator('article h1').waitFor()
    assert.deepEqual(errors, [])
  } finally {
    await page.close()
  }
}

async function checkHost(name, args, browser) {
  const records = Array.from({ length: 15 }, (_, i) => story(i))
  const fixture = await readerFixture({ records })
  const number = await port()
  const origin = 'http://127.0.0.1:' + number
  const child = spawn(process.execPath, args, {
    cwd: project,
    env: {
      ...env,
      HOST: '127.0.0.1',
      PORT: String(number),
      PUBLICATION_SITE_URL: origin,
      PUBLICATION_PUBLISHED_ORIGIN: fixture.publishedOrigin,
      PUBLICATION_BRAND: JSON.stringify({ name: 'Water Almanac' }),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let logs = ''
  for (const stream of [child.stdout, child.stderr])
    stream.on('data', (chunk) => {
      logs += String(chunk)
    })
  const get = (path, method = 'GET') =>
    fetch(origin + path, { redirect: 'manual', method, signal: AbortSignal.timeout(10000) })
  try {
    let ready
    for (let i = 0; i < 100; i++) {
      ready = await get('/healthz').catch(() => null)
      if (ready || child.exitCode !== null) break
      await delay(100)
    }
    assert.equal(ready?.status, 200, name + ' health')
    assert.equal((await get('/api/publications/mcp')).status, 404)
    assert.equal((await get('/publications', 'POST')).status, 405)
    assert.equal((await get('/')).headers.get('location'), '/publications')
    const listing = await (await get('/publications?q=winter')).text()
    assert.match(listing, /Water Almanac/)
    assert.match(listing, /How winter light/)
    assert.doesNotMatch(listing, /Mapping the shoreline/)
    assert.equal((await (await get('/content/articles')).json()).total, 15)
    const article = await (await get('/publications/winter-light')).text()
    assert.ok(article.includes(origin + '/publications/winter-light'))
    assert.doesNotMatch(article, /Keep this private/)
    assert.match(article, /katex/)
    const assets = Array.from(
      article.matchAll(/(?:src|href)="(\/publication-assets\/[^"]+\.(?:js|css))"/g),
      (m) => m[1],
    )
    assert.ok(assets.length >= 2, 'Missing browser assets')
    for (const path of [
      ...assets,
      '/publication-assets/cover.png',
      '/publications/winter-light.md',
      '/feed.xml',
      '/feed.json',
      '/sitemap.xml',
      '/robots.txt',
      '/content/articles/winter-light',
    ]) {
      assert.equal((await get(path)).status, 200, name + ' ' + path)
      const head = await get(path, 'HEAD')
      assert.equal(head.status, 200, name + ' HEAD ' + path)
      assert.equal(await head.text(), '')
    }
    if (name === 'Express') await checkReact(browser, origin)
    await fixture.writer.updateArticle(records[0].id, { status: 'draft' })
    for (const path of [
      '/publications/winter-light',
      '/publications/winter-light.md',
      '/content/articles/winter-light',
    ]) {
      assert.equal((await get(path)).status, 404, name + ' withdrawal ' + path)
    }
    for (const path of ['/publications', '/feed.xml', '/feed.json', '/sitemap.xml'])
      assert.doesNotMatch(await (await get(path)).text(), /winter-light/)
    console.log(
      name +
        ' verified SSR, assets, public data, discovery and withdrawal' +
        (name === 'Express' ? ' plus the React/Vite catalog in Chromium.' : '.'),
    )
  } catch (error) {
    console.error(name + ' server log\n' + logs.slice(-3000))
    throw error
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const done = once(child, 'exit')
      child.kill('SIGTERM')
      const timer = setTimeout(() => child.kill('SIGKILL'), 5000)
      try {
        await done
      } finally {
        clearTimeout(timer)
      }
    }
    await fixture.close()
  }
}

let browser
try {
  const run = await prepareExample(
    project,
    'web',
    [
      'config.mjs',
      'express.mjs',
      'vite/index.html',
      'vite/main.jsx',
      'vite/style.css',
      'next/app',
      'astro/astro.config.mjs',
      'astro/src',
    ],
    env,
  )
  await run('npm', ['run', 'build'])
  browser = await openBrowser()
  for (const [name, args] of hosts) await checkHost(name, args, browser)
} finally {
  await browser?.close()
  await rm(project, { recursive: true, force: true })
}
