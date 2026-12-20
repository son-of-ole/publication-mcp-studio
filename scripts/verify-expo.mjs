import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { exampleEnv, port, prepareExample } from './lib/packed-example.mjs'
import { setTimeout as delay } from 'node:timers/promises'
import { readerFixture, story } from './lib/reader-fixture.mjs'
import { exerciseExpoWorker } from './lib/expo-worker.mjs'
import { exerciseReader, openBrowser } from './verify-reader-browser.mjs'

const project = await mkdtemp(join(tmpdir(), 'publication-expo-consumer-'))
const env = exampleEnv()
let fixture, server, browser
try {
  console.log('Installing Expo in a clean directory with the packed client, React and reader SDKs')
  const run = await prepareExample(project, 'expo', ['app.json', 'tsconfig.json', 'src'], env)
  const webPort = await port()
  const origin = 'http://127.0.0.1:' + webPort
  env.EXPO_PUBLIC_PUBLICATION_ORIGIN = origin
  await run('npm', ['run', 'typecheck'])
  const output = await run('npm', ['run', 'export', '--', '--max-workers', '3'])
  assert.match(output, /Exported: dist/)
  const routes = JSON.parse(await readFile(join(project, 'dist/server/_expo/routes.json'), 'utf8'))
  assert.equal(routes.apiRoutes.length, 1)
  for (const platform of ['ios', 'android']) {
    const dir = join(project, 'dist/_expo/static/js', platform)
    const filename = (await readdir(dir)).find((s) => s.endsWith('.hbc'))
    assert.ok(filename, 'Missing ' + platform + ' Hermes bundle')
    const bundle = await readFile(join(dir, filename))
    assert.ok(bundle.length > 10_000)
    for (const marker of [
      'PUBLICATION_PUBLISHED_ORIGIN',
      'PUBLICATION_API_SECRET',
      '/api/publications/mcp',
      'issue-token',
    ])
      assert.ok(!bundle.includes(marker), 'Unexpected engine/server dependency in ' + platform)
    console.log(platform, filename, bundle.length, 'bytes')
  }
  const records = Array.from({ length: 15 }, (_, i) => story(i))
  fixture = await readerFixture({ records })
  await exerciseExpoWorker(project, fixture)
  server = spawn(process.execPath, ['node_modules/expo/bin/cli', 'serve', '--port', String(webPort)], {
    cwd: project,
    env: { ...env, PUBLICATION_SITE_URL: origin, PUBLICATION_PUBLISHED_ORIGIN: fixture.publishedOrigin },
    stdio: ['ignore', 'inherit', 'inherit'],
  })
  for (let count = 0; count < 80; count++) {
    const ready = await fetch(origin + '/healthz').catch(() => null)
    if (ready?.ok) break
    if (server.exitCode !== null || count === 79) throw new Error('Expo server did not become ready.')
    await delay(250)
  }
  const get = (path, method = 'GET') => fetch(origin + path, { method, redirect: 'manual' })
  assert.equal((await get('/?tag=Lakes')).headers.get('location'), '/publications?tag=Lakes')
  assert.equal((await get('/publications', 'POST')).status, 405)
  assert.equal((await get('/api/publications/mcp')).status, 404)
  assert.equal((await get('/content/articles')).status, 200)
  assert.deepEqual((await (await get('/content/articles/winter-light')).json()).card.tags, records[0].tags)
  for (const endpoint of [
    '/publications/winter-light',
    '/publications/winter-light.md',
    '/publications/winter-light/raw',
    '/feed.xml',
    '/feed.json',
    '/sitemap.xml',
    '/robots.txt',
    '/publication-assets/cover.png',
  ]) {
    assert.equal((await get(endpoint)).status, 200, endpoint)
    const head = await get(endpoint, 'HEAD')
    assert.equal(head.status, 200, endpoint)
    assert.equal(await head.text(), '')
  }
  const html = await (await get('/publications/winter-light')).text()
  assert.ok(html.includes('href="' + origin + '/publications/winter-light"'))
  assert.doesNotMatch(html, /Keep this private/)
  browser = await openBrowser()
  await exerciseReader(browser, origin, 'output/playwright/v1/expo')
  const asset = await fixture.platform.mediaStore.uploadMedia({
    articleSlug: 'winter-light',
    fileName: 'field.csv',
    data: Buffer.from('site,depth\nNorth,48'),
    contentType: 'text/csv',
    kind: 'document',
    embedMarkdown: '',
  })
  const record = records[0]
  await fixture.writer.updateArticle(record.id, {
    contentMarkdown: record.contentMarkdown + '\n\n[Field observations](' + asset.publicUrl + ')',
  })
  assert.equal((await get(asset.publicUrl)).status, 200)
  await fixture.writer.updateArticle(record.id, { status: 'draft' })
  for (const route of [
    asset.publicUrl,
    '/publications/winter-light',
    '/publications/winter-light.md',
    '/content/articles/winter-light',
  ])
    assert.equal((await get(route)).status, 404, route)
  for (const route of ['/feed.xml', '/feed.json', '/sitemap.xml', '/publications'])
    assert.doesNotMatch(await (await get(route)).text(), /winter-light/)
  console.log('Passed Expo server delivery, assets, withdrawal, browser and native exports')
} finally {
  await browser?.close()
  if (server && server.exitCode === null) {
    const exited = once(server, 'exit')
    server.kill('SIGTERM')
    await exited
  }
  await fixture?.close()
  await rm(project, { recursive: true, force: true })
}
