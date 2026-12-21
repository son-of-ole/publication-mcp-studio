import { createHash, randomBytes } from 'node:crypto'
import { copyFile, mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises'
import { constants } from 'node:fs'
import { dirname, resolve, join } from 'node:path'
import { parseArgs } from 'node:util'
import { createInterface } from 'node:readline/promises'
import { verifyPublicationToken } from './auth'
import type { PublicationPlatform } from './types'
import { reindexPublications } from './reindex'

const adapters = ['local', 'neon', 'supabase']
const binding = '127.0.0.1'

function port(value: string | undefined, fallback: number) {
  const number = value === undefined ? fallback : Number(value)
  if (!Number.isInteger(number) || number < 1 || number > 65535)
    throw new Error('Choose a port from 1 through 65535.')
  return number
}

function checkedOrigin(value: string) {
  const url = new URL(value)
  if (
    url.username ||
    url.password ||
    url.hash ||
    url.search ||
    url.pathname !== '/' ||
    (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)))
  )
    throw new Error('Choose an HTTPS origin, or HTTP on loopback, without a path or credentials.')
  return url.origin
}

export async function initPublications(args: string[]) {
  const { positionals, values } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      dir: { type: 'string' },
      name: { type: 'string' },
      adapter: { type: 'string' },
      archives: { type: 'string' },
      'site-url': { type: 'string' },
      'engine-port': { type: 'string' },
      'feed-port': { type: 'string' },
      'web-port': { type: 'string' },
      interactive: { type: 'boolean' },
      yes: { type: 'boolean', short: 'y' },
    },
  })
  if (positionals.length > 1 || (positionals.length && values.dir))
    throw new Error('Supply one destination directory.')
  if (values.interactive && !values.yes) {
    const terminal = createInterface({ input: process.stdin, output: process.stdout })
    try {
      if (!values.name) values.name = (await terminal.question('Publication name (Field Notes) ')).trim()
      if (!values.adapter)
        values.adapter = (await terminal.question('Storage adapter (local, neon, supabase) ')).trim()
    } finally {
      terminal.close()
    }
  }
  const adapter = values.adapter || 'local'
  if (!adapters.includes(adapter)) throw new Error('Use --adapter local, neon or supabase.')
  const name = values.name?.trim() || 'Field Notes'
  if (name.length > 100 || /[\r\n]/.test(name))
    throw new Error('Use a single-line name up to 100 characters.')
  const enginePort = port(values['engine-port'], 8080)
  const feedPort = port(values['feed-port'], 8081)
  const websitePort = port(values['web-port'], 8082)
  if (new Set([enginePort, feedPort, websitePort]).size !== 3)
    throw new Error('Choose three different server ports.')
  const siteUrl = checkedOrigin(values['site-url'] || 'http://' + binding + ':' + websitePort)
  const directory = resolve(values.dir || positionals[0] || 'my-publication')
  const source = new URL('../starter/', import.meta.url)
  const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  const issue = 'publication-mcp issue-token --env-file .env.engine --rotate --connection-file .private/'
  const project = {
    name: 'publication-website',
    version: '1.0.0',
    private: true,
    type: 'module',
    engines: { node: '>=24' },
    scripts: {
      dev: 'node dev.mjs',
      engine: 'node --env-file=.env.engine engine.mjs',
      website: 'node website.mjs',
      connect: 'npm run connect:writer && npm run connect:publisher',
      'connect:writer':
        issue +
        'writer.json --label Writer --scopes mcp:connect,articles:read,articles:write --skills seo,scientific',
      'connect:publisher':
        issue + 'publisher.json --label Publisher --scopes mcp:connect,articles:read,articles:publish',
      doctor: 'publication-mcp doctor --env-file .env.engine',
      reindex: 'publication-mcp reindex --env-file .env.engine',
      demo: 'node --env-file=.env.engine demo.mjs',
    },
    dependencies: Object.fromEntries(
      ['client', 'platform', 'reader'].map((pkg) => ['@publication-mcp-studio/' + pkg, version]),
    ),
  }
  // A local release can bootstrap a project before the registry has this version.
  const archives = new Map<string, Buffer>()
  if (values.archives !== undefined) {
    const source = resolve(values.archives)
    const checksums = (await readFile(join(source, 'SHA256SUMS'), 'utf8')).split(/\r?\n/)
    for (const name of Object.keys(project.dependencies)) {
      const file = name.slice(1).replace('/', '-') + '-' + version + '.tgz'
      const data = await readFile(join(source, file))
      const digest = createHash('sha256').update(data).digest('hex')
      if (!checksums.includes(digest + '  ' + file)) throw new Error('Checksum mismatch for ' + file)
      archives.set(file, data)
      project.dependencies[name] = 'file:sdk/' + file
    }
  }
  await mkdir(directory, { recursive: true, mode: 0o700 })
  if ((await readdir(directory)).some((entry) => entry !== '.git'))
    throw new Error('Use a new or empty directory. Existing files were left untouched.')
  if (archives.size) {
    await mkdir(join(directory, 'sdk'))
    for (const [file, data] of archives) await writeFile(join(directory, 'sdk', file), data, { flag: 'wx' })
  }
  const write = (file: string, body: string, mode = 0o644) =>
    writeFile(join(directory, file), body, { mode, flag: 'wx' })
  await write(
    '.gitignore',
    'node_modules/\n.private/\n.env*\n*.publication-backup\n.publication-mcp-studio/\n',
  )
  await write('package.json', JSON.stringify(project, null, 2) + '\n')
  await write(
    'publication.config.mjs',
    [
      'export const enginePort = ' + enginePort,
      'export const feedPort = ' + feedPort,
      'export const websitePort = ' + websitePort,
      'export const siteUrl = ' + JSON.stringify(siteUrl),
      'export const branding = ' +
        JSON.stringify(
          { name, description: 'Essays and observations', pageSize: 12, layout: 'list', accent: '#106658' },
          null,
          2,
        ),
    ].join('\n') + '\n',
  )
  await mkdir(join(directory, '.private'), { mode: 0o700 })
  await write(
    '.env.engine',
    [
      'PUBLICATION_PLATFORM_ADAPTER=' + adapter,
      'PUBLICATION_ENGINE_ORIGIN=http://' + binding + ':' + enginePort,
      'PUBLICATION_LOCAL_ROOT_DIR=.private/data',
      'PUBLICATION_LOCAL_SEED_DEMO_CONTENT=false',
      'PUBLICATION_REQUIRE_REVIEW=true',
      'PUBLICATION_REQUIRE_APPROVAL=true',
      'PUBLICATION_TOKEN_SECRET=' + randomBytes(48).toString('base64url'),
      ...(adapter === 'neon'
        ? [
            'NEON_DATABASE_URL=',
            'PUBLICATION_MEDIA_DRIVER=local',
            '# Configure private S3 storage for multiple hosts.',
          ]
        : []),
      ...(adapter === 'supabase' ? ['SUPABASE_URL=', 'SUPABASE_SERVICE_ROLE_KEY='] : []),
    ].join('\n') + '\n',
    0o600,
  )
  for (const filename of ['engine.mjs', 'website.mjs', 'dev.mjs', 'demo.mjs', 'README.md'])
    await copyFile(new URL(filename, source), join(directory, filename), constants.COPYFILE_EXCL)
  console.log('Created ' + name + ' in ' + directory + '.')
  if (adapter !== 'local')
    console.log('Configure the database and its private storage in .env.engine before connecting.')
  console.log('Run npm install, npm run connect, npm run doctor and npm run dev in that directory.')
}

export async function saveConnection(
  platform: PublicationPlatform,
  secret: string,
  file: string,
  token: string,
  rotate: boolean,
) {
  const origin = checkedOrigin(process.env.PUBLICATION_ENGINE_ORIGIN || 'http://127.0.0.1:8080')
  const url = origin + '/api/publications/mcp'
  const destination = resolve(file)
  const temporary = destination + '.' + randomBytes(8).toString('hex') + '.tmp'
  await mkdir(dirname(destination), { recursive: true, mode: 0o700 })
  let previousId: string | undefined
  if (rotate) {
    try {
      const old = JSON.parse(await readFile(destination, 'utf8')).mcpServers?.publicationEngine
      if (old?.url !== url || typeof old.headers?.Authorization !== 'string')
        throw new Error('Refusing to replace an unrelated connection file.')
      const check = verifyPublicationToken({
        token: old.headers.Authorization.replace(/^Bearer /, ''),
        secrets: [secret],
      })
      if (check.ok) previousId = check.payload.jti
      else if (check.reason !== 'expired')
        throw new Error('Existing connection was signed by a different engine. Choose a new file.')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  }
  const content =
    JSON.stringify(
      { mcpServers: { publicationEngine: { url, headers: { Authorization: 'Bearer ' + token } } } },
      null,
      2,
    ) + '\n'
  if (previousId || rotate) {
    try {
      await writeFile(temporary, content, { flag: 'wx', mode: 0o600, flush: true })
      await rename(temporary, destination)
    } finally {
      await unlink(temporary).catch(() => {})
    }
  } else await writeFile(destination, content, { flag: 'wx', mode: 0o600, flush: true })
  if (previousId) {
    try {
      await platform.tokenStore.revokeTokenRecord(previousId)
    } catch {
      process.exitCode = 1
      console.error(
        'New connection saved, but the previous token could not be revoked. Check the private token inventory.',
      )
    }
  }
  console.log('Saved the private connection to ' + destination)
}

export async function inspectStore(command: string, args: string[], platform: PublicationPlatform) {
  const { values } = parseArgs({ args, options: { apply: { type: 'boolean' }, json: { type: 'boolean' } } })
  const env = process.env
  if (command === 'reindex') {
    if (platform.kind === 'local') {
      const path = resolve(env.PUBLICATION_LOCAL_ROOT_DIR || '.', '.publication-mcp-studio/state.json')
      const { access } = await import('node:fs/promises')
      await access(path)
    }
    const report = await reindexPublications(platform.publicationStore, {
      apply: values.apply,
      onChange: (change) => console.log(JSON.stringify(change)),
    })
    console.log(JSON.stringify(report))
    if (report.conflicts || report.reviewPending) process.exitCode = 2
    return
  }
  if (values.apply) throw new Error('Use --apply with reindex only.')
  const checks: { check: string; ok: boolean; detail: string }[] = []
  const check = (name: string, ok: boolean, detail: string) => checks.push({ check: name, ok, detail })
  const secret = env.PUBLICATION_TOKEN_SECRET || env.PUBLICATION_API_SECRET
  check('runtime', Number(process.versions.node.split('.')[0]) >= 24, 'Node ' + process.versions.node)
  check(
    'token-signing',
    (secret?.length ?? 0) >= 32,
    'Set a private signing secret of at least 32 characters.',
  )
  check(
    'conditional-writes',
    Boolean(
      platform.publicationStore.updateArticleIfMatches && platform.publicationStore.publishRevisionIfMatches,
    ),
    platform.kind,
  )
  check(
    'scheduling',
    Boolean(platform.publicationStore.listDue),
    'A private worker must run to dispatch scheduled articles.',
  )
  try {
    if (platform.kind === 'local') {
      const { access } = await import('node:fs/promises')
      await access(resolve(env.PUBLICATION_LOCAL_ROOT_DIR || '.', '.publication-mcp-studio/state.json'))
    }
    const store = platform.publicationStore
    await store.listArticles({ limit: 1 })
    await store.listCatalog?.({ limit: 1, offset: 0 })
    await platform.versionStore.listVersions('00000000-0000-4000-8000-000000000000')
    check('store', true, 'Read article, catalog and version tables.')
  } catch {
    check(
      'store',
      false,
      'Check the adapter configuration and migrations. Initialize a new local store with the connect command.',
    )
  }
  if (env.PUBLICATION_ENGINE_ORIGIN) {
    try {
      checkedOrigin(env.PUBLICATION_ENGINE_ORIGIN)
      check('engine-origin', true, 'Valid engine origin.')
    } catch {
      check('engine-origin', false, 'Use HTTPS or localhost for development.')
    }
  }
  const ok = checks.every((c) => c.ok)
  if (values.json) console.log(JSON.stringify({ adapter: platform.kind, ok, checks }))
  else
    for (const item of checks)
      console.log(
        (item.ok ? 'OK   ' : 'FAIL ') +
          item.check +
          (item.ok && item.check === 'token-signing' ? '' : ' · ' + item.detail),
      )
  if (!ok) process.exitCode = 1
}
