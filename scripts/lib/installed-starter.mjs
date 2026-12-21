import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { spawn, execFileSync } from 'node:child_process'
import { createServer } from 'node:net'
import { join, basename } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

async function ports() {
  const servers = await Promise.all(
    [0, 1, 2].map(async () => {
      const s = createServer().listen(0, '127.0.0.1')
      await once(s, 'listening')
      return s
    }),
  )
  const available = servers.map((server) => server.address().port)
  await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))))
  return available
}

export async function verifyStarter(root, tarballs, { useBootstrap = false, checkSites } = {}) {
  const [engine, feed, web] = await ports()
  const cli = join(root, 'node_modules/@publication-mcp-studio/platform/dist/cli.js')
  const dir = join(root, 'test project')
  const env = { ...process.env }
  for (const key of Object.keys(env))
    if (/^(?:PUBLICATION_|SUPABASE_|NEXT_PUBLIC_SUPABASE_|AWS_|NEON_|DATABASE_URL|POSTGRES_)/.test(key))
      delete env[key]
  const run = (exe, args, cwd = dir, input) =>
    execFileSync(exe, args, {
      cwd,
      input,
      env,
      encoding: 'utf8',
      timeout: 120_000,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
  const options = [
    dir,
    '--yes',
    '--name',
    'The Island Record',
    '--engine-port',
    String(engine),
    '--feed-port',
    String(feed),
    '--web-port',
    String(web),
  ]
  const init = () =>
    useBootstrap
      ? run('npm', ['run', 'create', '--', ...options], root)
      : run(process.execPath, [cli, 'init', '--archives', root, ...options], root)
  const sums = join(root, 'SHA256SUMS')
  const valid = await readFile(sums)
  await writeFile(sums, '')
  assert.throws(init, /Checksum mismatch/)
  await assert.rejects(stat(dir), { code: 'ENOENT' })
  await writeFile(sums, valid)
  init()
  assert.throws(init, /new or empty directory/)
  const config = await readFile(join(dir, 'publication.config.mjs'), 'utf8')
  const secret = (await readFile(join(dir, '.env.engine'), 'utf8')).match(
    /^PUBLICATION_TOKEN_SECRET=(.+)/m,
  )[1]
  assert.equal((await stat(join(dir, '.env.engine'))).mode & 0o777, 0o600)
  assert.equal(config.includes(secret), false)
  const pkg = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'))
  const version = JSON.parse(
    await readFile(join(root, 'node_modules/@publication-mcp-studio/platform/package.json'), 'utf8'),
  ).version
  for (const key of Object.keys(pkg.dependencies)) {
    const entry = tarballs.find(
      (file) => basename(file) === key.slice(1).replace('/', '-') + '-' + version + '.tgz',
    )
    assert.ok(entry, 'No archive for ' + key + '@' + pkg.dependencies[key])
    const filename = basename(entry)
    assert.equal(pkg.dependencies[key], 'file:sdk/' + filename)
    assert.deepEqual(await readFile(join(dir, 'sdk', filename)), await readFile(entry))
  }
  run('npm', ['install', '--ignore-scripts', '--no-fund', '--no-audit'])
  const connect = () => run('npm', ['run', 'connect'])
  assert.doesNotMatch(connect(), /Bearer /)
  const doctor = JSON.parse(run('npm', ['run', '--silent', 'doctor', '--', '--json']))
  assert.equal(doctor.ok, true)
  assert.equal(doctor.adapter, 'local')
  const url = (port) => 'http://127.0.0.1:' + port
  const engineUrl = url(engine)
  const site = url(web)
  await writeFile(
    join(dir, 'reader-test.mjs'),
    "export {createPublicationClient} from '@publication-mcp-studio/client'\nexport {createPublicationReader} from '@publication-mcp-studio/client/reader'\n",
  )
  const { createPublicationClient, createPublicationReader } = await import(
    pathToFileURL(join(dir, 'reader-test.mjs'))
  )
  async function author(role) {
    const path = join(dir, '.private', role + '.json')
    assert.equal((await stat(path)).mode & 0o777, 0o600)
    const { headers } = JSON.parse(await readFile(path, 'utf8')).mcpServers.publicationEngine
    return createPublicationClient({
      origin: engineUrl,
      token: headers.Authorization.slice('Bearer '.length),
    })
  }
  const dev = spawn(process.execPath, ['dev.mjs'], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] })
  let logs = ''
  for (const stream of [dev.stdout, dev.stderr])
    stream.on('data', (chunk) => {
      logs += String(chunk).replaceAll(secret, '[private]')
    })
  try {
    for (let i = 0; i < 100; i++) {
      if (dev.exitCode !== null) throw new Error(logs)
      if ((await fetch(site + '/healthz').catch(() => null))?.ok) break
      await delay(100)
    }
    const health = await fetch(site + '/healthz')
    assert.equal(health.status, 200, logs)
    assert.equal((await health.json()).status, 'ready')
    for (const origin of [url(feed), site]) {
      assert.equal((await fetch(origin + '/api/publications/mcp')).status, 404)
      assert.equal((await fetch(origin + '/articles', { method: 'POST' })).status, 405)
    }
    const oldWriter = await author('writer')
    assert.equal((await oldWriter.listArticles()).total, 0)
    assert.doesNotMatch(connect(), /Bearer /)
    await assert.rejects(oldWriter.listArticles(), (err) => [401, 403].includes(err.status))
    const writer = await author('writer')
    const publisher = await author('publisher')
    const demo = run('npm', ['run', 'demo'])
    assert.match(demo, /first-observation/)
    assert.match(run('npm', ['run', 'demo']), /left unchanged/)
    const page = await fetch(site + '/publications/first-observation')
    assert.equal(page.status, 200)
    const html = await page.text()
    assert.match(html, /The day the ice melted/)
    assert.match(html, /The Island Record/)
    assert.ok(!html.includes(secret))
    for (const ext of ['css', 'js']) {
      const file = html.match(new RegExp('(/publication-assets/[^" ]+\\.' + ext + ')'))?.[1]
      assert.ok(file, 'Missing ' + ext + ' reference')
      const resource = await fetch(site + file)
      assert.equal(resource.status, 200)
      assert.match(resource.headers.get('content-type'), ext === 'js' ? /javascript/ : /css/)
    }
    const reader = createPublicationReader({ origin: site })
    assert.equal((await reader.listArticles({ tag: 'Water' })).total, 1)
    assert.equal((await reader.getArticle('first-observation')).card.authors[0], 'Field team')
    assert.match(await reader.getMarkdown('first-observation'), /Morning/)
    await assert.rejects(writer.unpublishArticle('first-observation'), { status: 403 })
    await assert.rejects(publisher.createArticle({ title: 'Restricted' }), { status: 403 })
    const messages =
      [
        { jsonrpc: '2.0', id: 1, method: 'initialize' },
        { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      ]
        .map((m) => JSON.stringify(m))
        .join('\n') + '\n'
    const replies = run(
      process.execPath,
      [cli, 'stdio', '--connection-file', join(dir, '.private/writer.json')],
      dir,
      messages,
    )
      .trim()
      .split('\n')
      .map((row) => JSON.parse(row))
    assert.equal(replies[0].result.serverInfo.version, version)
    const names = replies[1].result.tools.map((tool) => tool.name)
    assert.ok(names.includes('request_review') && !names.includes('publish_article'))
    const dryRun = run('npm', ['run', '--silent', 'reindex'])
    assert.match(dryRun, /"changed":0/)
    assert.match(dryRun, /"mode":"dry-run"/)
    await checkSites?.({ feed: url(feed), site, writer, publisher, createPublicationReader })
    await publisher.unpublishArticle('first-observation')
    assert.match(run('npm', ['run', 'demo']), /left unchanged/)
    assert.equal((await fetch(site + '/publications/first-observation')).status, 404)
    await assert.rejects(reader.getArticle('first-observation'), { status: 404 })
    assert.equal((await reader.listArticles()).total, 0)
    console.log(
      'Starter verified from packed SDKs with npm, rotating writer and publisher credentials, stdio, HTML, assets, Markdown and withdrawal.',
    )
  } finally {
    if (dev.exitCode === null && !dev.signalCode) {
      const exited = once(dev, 'exit')
      dev.kill('SIGTERM')
      await exited
    }
  }
}
