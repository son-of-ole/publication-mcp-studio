import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { copyFile, cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { SUPABASE_PRIVATE_ENGINE_SQL } from '../../packages/publication-platform/dist/supabase.js'
import { root, exampleEnv, runCommand } from './packed-example.mjs'

// Only production entry points, public build outputs and blank settings ship.
// Pack before starting the test engine so its state can never enter an archive.
const services = {
  engine: {
    project: 'api-server',
    entry: 'dist/index.mjs',
    runtime: ['@aws-sdk/client-s3', 'nodemailer'],
    files: ['index', 'pino-file', 'pino-pretty', 'pino-worker', 'thread-stream-worker'].map(
      (name) => 'dist/' + name + '.mjs',
    ),
    intro: `Keep this engine private. Run one copy per local data volume. Use the SQL adapter and private storage instructions for shared deployments.

Set up storage and apply the included schema on a dedicated database before connecting a SQL adapter. For Supabase also apply supabase_private_engine.sql after the base schema. Review the operations guide in the release kit for policy, media, backup and migration steps. The engine and feed default to loopback on ports 8080 and 8081.

Copy .env.production.example outside this directory to a private configuration file. Set the intended adapter, origin, secrets and provider configuration. Start with the following command or inject the environment at runtime and use npm start.

\`\`\`sh
node --env-file=/private/path/to/engine.env dist/index.mjs
\`\`\`

Check /api/readyz on the private engine and /healthz on the read-only feed. Connect the website to the feed only. Do not make this directory a static website.`,
  },
  website: {
    project: 'publication-studio',
    entry: 'start-website.mjs',
    runtime: ['express', 'sharp'],
    files: [
      'server.mjs',
      'start-website.mjs',
      'website-env.mjs',
      'dist/public/assets',
      'dist/public/index.html',
      'dist/public/favicon.svg',
      'dist/public/logo.png',
      'dist/public/opengraph.jpg',
      'dist/server/entry-public.js',
      'dist/server/SERVER-NOTICES.md',
      'dist/server/BROWSER-NOTICES.md',
    ],
    intro: `Set PUBLICATION_SITE_URL to the canonical public website and PUBLICATION_PUBLISHED_ORIGIN to the direct read-only feed. Use bare origins and HTTPS outside loopback. Keep all credentials and engine state on the private host.

\`\`\`sh
PUBLICATION_SITE_URL=https://journal.example.com \\
PUBLICATION_PUBLISHED_ORIGIN=https://feed.example.com \\
PORT=19344 npm start
\`\`\`

Verify /healthz, /publications, /feed.xml, /feed.json and /sitemap.xml. A native Expo reader can use this website's public origin.`,
  },
}
const json = async (path) => JSON.parse(await readFile(path, 'utf8'))
const serialize = (data) => JSON.stringify(data, null, 2) + '\n'

export async function prepareServiceArtifacts(dir) {
  const env = { ...exampleEnv(), COPYFILE_DISABLE: '1' }
  const run = (cmd, args, cwd) => runCommand(cmd, args, cwd, env)
  const { version } = await json(join(root, 'package.json'))
  const archives = []
  const sites = {}
  for (const [kind, service] of Object.entries(services)) {
    const name = 'publication-' + kind + '-' + version
    const src = join(root, 'artifacts', service.project)
    const dest = join(dir, name)
    await mkdir(dest)
    for (const path of service.files) await cp(join(src, path), join(dest, path), { recursive: true })
    await copyFile(join(root, 'LICENSE'), join(dest, 'LICENSE'))
    if (kind === 'engine') {
      await writeFile(join(dest, 'supabase_private_engine.sql'), SUPABASE_PRIVATE_ENGINE_SQL)
      await copyFile(join(root, '.env.production.example'), join(dest, '.env.production.example'))
      await copyFile(
        join(root, 'packages/publication-platform/migrations/neon_schema.sql'),
        join(dest, 'neon_schema.sql'),
      )
    }
    const dependencies = {}
    const pkg = await json(join(src, 'package.json'))
    assert.equal(pkg.version, version)
    for (const dep of service.runtime) {
      assert.ok(pkg.dependencies[dep], 'Declare the runtime dependency ' + dep)
      dependencies[dep] = (await json(join(src, 'node_modules', dep, 'package.json'))).version
    }
    await writeFile(
      join(dest, 'package.json'),
      serialize({
        name: 'publication-' + kind,
        version,
        private: true,
        type: 'module',
        engines: { node: '>=24' },
        scripts: { start: 'node ' + service.entry },
        dependencies,
      }),
    )
    await writeFile(
      join(dest, 'README.md'),
      '# Publication MCP Studio ' +
        kind +
        ' ' +
        version +
        '\n\nUse Node.js 24 or later. In the extracted directory run `npm ci --omit=dev` on the target operating system and architecture.\n\n' +
        service.intro +
        '\n',
    )
    await run(
      'npm',
      [
        'install',
        '--package-lock-only',
        '--ignore-scripts',
        '--no-audit',
        '--no-fund',
        '--registry=https://registry.npmjs.org/',
      ],
      dest,
    )
    const lock = await json(join(dest, 'package-lock.json'))
    for (const [path, info] of Object.entries(lock.packages)) {
      if (!path) continue
      assert.ok(
        info.resolved?.startsWith('https://registry.npmjs.org/') && info.integrity,
        'Unexpected runtime source for ' + path,
      )
    }
    const file = name + '.tar.gz'
    await run('tar', ['-czf', file, name], dir)
    const bytes = await readFile(join(dir, file))
    archives.push({ file, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') })
    const installed = join(dir, kind + ' runtime')
    await mkdir(installed)
    await run('tar', ['-xzf', join(dir, file), '--strip-components', '1'], installed)
    await run('npm', ['ci', '--omit=dev', '--no-audit', '--no-fund'], installed)
    sites[kind] = { cwd: installed, entry: service.entry }
  }
  return {
    ...sites,
    async stage() {
      const source = (await run('git', ['rev-parse', 'HEAD'], root)).trim()
      const modified = !!(await run('git', ['status', '--porcelain'], root)).trim()
      const target = join(root, 'output', 'releases', 'v' + version, 'services')
      await mkdir(target, { recursive: true })
      for (const { file } of archives) await copyFile(join(dir, file), join(target, file))
      await writeFile(
        join(target, 'SHA256SUMS'),
        archives.map((a) => a.sha256 + '  ' + a.file + '\n').join(''),
      )
      await writeFile(
        join(target, 'manifest.json'),
        serialize({ version, source, modified, node: process.version, archives }),
      )
      console.log('Staged tested private engine and public website in ' + target)
    },
  }
}
