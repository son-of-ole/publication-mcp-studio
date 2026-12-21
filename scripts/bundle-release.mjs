import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, posix } from 'node:path'
import { exampleEnv, root, runCommand } from './lib/packed-example.mjs'
import { verifyStarterExpo } from './lib/starter-expo.mjs'
import { verifyStarter } from './lib/installed-starter.mjs'

// Assemble from a fixed list. Never package a checkout, user environment or engine data.
const env = { ...exampleEnv(), COPYFILE_DISABLE: '1' }
const run = (command, args, cwd) => runCommand(command, args, cwd, env)
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const json = async (path) => JSON.parse(await readFile(path, 'utf8'))
const { version } = await json(join(root, 'package.json'))
const name = 'publication-mcp-studio-' + version
const out = join(root, 'output/releases/v' + version)
const manifest = await json(join(out, 'manifest.json'))
const source = (await run('git', ['rev-parse', 'HEAD'], root)).trim()
assert.equal(manifest.version, version)
assert.equal(manifest.source, source, 'Restage packages from this commit with pnpm stage:sdk')
assert.ok(
  manifest.modified === false && !(await run('git', ['status', '--porcelain'], root)).trim(),
  'Use a clean commit and stage the SDKs again before making a release ZIP.',
)
const sdks = ['client', 'platform', 'react', 'reader']
const files = sdks.map((sdk) => 'publication-mcp-studio-' + sdk + '-' + version + '.tgz')
const projects = ['expo', 'web'].map((host) => 'publication-' + host + '-' + version + '.tar.gz')
const archives = [...files, ...projects]
const receipts = [...manifest.archives, ...manifest.examples]
assert.deepEqual(receipts.map((item) => item.file).sort(), [...archives].sort())
const guides = [
  'LICENSE',
  '.env.production.example',
  'CHANGELOG.md',
  'docs/metadata-conventions.md',
  'docs/openapi.yaml',
  'docs/publication-integration-guide.md',
  'docs/publication-rest-contract.md',
  'docs/publications-agent-workflows.md',
  'docs/release-' + version + '.md',
  'docs/secure-operations.md',
  'packages/publication-platform/migrations/neon_schema.sql',
  ...sdks.flatMap((sdk) =>
    ['README.md', 'CHANGELOG.md'].map((path) => 'packages/publication-' + sdk + '/' + path),
  ),
]
const scratch = await mkdtemp(join(tmpdir(), 'publication-kit-'))
const stage = join(scratch, name)
const zip = name + '.zip'
const contents = [
  ...guides,
  ...archives,
  'SHA256SUMS',
  'manifest.json',
  'package.json',
  'package-lock.json',
  'README.md',
]

async function verifyFiles(dir) {
  const sums = (await readFile(join(dir, 'SHA256SUMS'), 'utf8')).trim().split(/\r?\n/)
  assert.equal(sums.length, archives.length)
  for (const item of receipts) {
    const data = await readFile(join(dir, item.file))
    assert.equal(data.length, item.bytes, item.file)
    assert.equal(hash(data), item.sha256, item.file)
    assert.ok(sums.includes(item.sha256 + '  ' + item.file), item.file + ' checksum missing')
  }
}

function guideLink(file, url) {
  const github = 'https://github.com/son-of-ole/publication-mcp-studio/'
  const link = url.match(
    /^https:\/\/github.com\/son-of-ole\/publication-mcp-studio\/(?:tree|blob)\/main\/(.*)$/,
  )
  if (!link && /^(?:[a-z]+:|#)/i.test(url)) return url
  const dir = posix.dirname(file)
  const [target, fragment] = (link?.[1] || url).split('#')
  const path = link ? target : posix.normalize(posix.join(dir, target))
  const archive = /^examples\/(expo|web)(?:\/|$)/.exec(path)
  if (archive) return posix.relative(dir, 'publication-' + archive[1] + '-' + version + '.tar.gz')
  const result = contents.includes(path) ? posix.relative(dir, path) : github + 'blob/main/' + path
  return result + (fragment ? '#' + fragment : '')
}

try {
  await verifyFiles(out)
  await mkdir(stage)
  for (const file of [...archives, 'manifest.json', 'SHA256SUMS'])
    await copyFile(join(out, file), join(stage, file))
  for (const file of guides) {
    await mkdir(join(stage, posix.dirname(file)), { recursive: true })
    let text = await readFile(join(root, file), 'utf8')
    if (file.endsWith('.md'))
      text = text.replace(/\]\(([^)\s]+)\)/g, (_, url) => '](' + guideLink(file, url) + ')')
    await writeFile(join(stage, file), text)
  }
  const installer = {
    name: 'publication-mcp-studio-release',
    version,
    private: true,
    engines: { node: '>=24' },
    scripts: { create: 'publication-mcp init --archives .' },
    dependencies: { '@publication-mcp-studio/platform': 'file:./' + files[1] },
  }
  await writeFile(join(stage, 'package.json'), JSON.stringify(installer, null, 2) + '\n')
  await writeFile(
    join(stage, 'README.md'),
    `# Publication MCP Studio ${version}

This kit contains the four SDKs, a CLI installer and two ready-to-build example projects. Use Node.js 24 or later with npm. The SDKs are included. npm downloads third-party dependencies.

## Create a publication

From this extracted directory, verify the six archives with \`shasum -a 256 -c SHA256SUMS\` on macOS or \`sha256sum -c SHA256SUMS\` on Linux. Pick a new directory for your project.

\`\`\`sh
npm ci
npm run create -- ../journal --name "Field Notes"
cd ../journal
npm install
npm run connect
npm run doctor
npm run dev
\`\`\`

From a second terminal in the new \`journal\` directory run \`npm run demo\`. Open [the sample story](http://127.0.0.1:8082/publications/first-observation). Edit \`publication.config.mjs\` to set your brand and site address. Keep the generated \`.private\` directory and \`.env.engine\` on the authoring host.

The writer and publisher roles have separate credentials. The starter requires the saved digest and approval. Read [the editorial guide](docs/publications-agent-workflows.md) before connecting a writing assistant.

## Use Expo or another website

Extract [the Expo project](${projects[0]}) or [the Next.js, Astro, Express and React examples](${projects[1]}) and open the README inside. Both archives include a lockfile and the exact reader SDKs. The starter publishes the feed at \`http://127.0.0.1:8081\`. Choose an unused web port if you also run the starter's website on 8082.

Expo Hosting needs a reachable HTTPS published feed. Native apps connect to the public website. Keep engine credentials off all reader hosts. You can deploy the reader separately from the authoring engine.

## Reference services

If you have the separate operator archives, see [the independent deployment guide](docs/publication-integration-guide.md#deploy-the-reference-processes-independently). For Expo Hosting you can use the published feed directly.

## Reference

- [Installing SDKs in an existing application](docs/publication-integration-guide.md)
- [REST and MCP contract](docs/publication-rest-contract.md) and [OpenAPI](docs/openapi.yaml)
- [Release notes](docs/release-${version}.md) and [upgrading existing stores](docs/secure-operations.md)
- [Platform](packages/publication-platform/README.md), [client](packages/publication-client/README.md), [React](packages/publication-react/README.md) and [reader](packages/publication-reader/README.md)

Commands that use pnpm and reference workspace files require a source checkout. The [manifest](manifest.json) records the source commit for this kit. [MIT license](LICENSE).
`,
  )
  await run(
    'npm',
    [
      'install',
      '--package-lock-only',
      '--ignore-scripts',
      '--no-fund',
      '--no-audit',
      '--registry=https://registry.npmjs.org/',
    ],
    stage,
  )
  const lock = await json(join(stage, 'package-lock.json'))
  for (const entry of Object.values(lock.packages)) {
    if (!entry.resolved) continue
    assert.ok(
      entry.resolved === 'file:' + files[1] || entry.resolved.startsWith('https://registry.npmjs.org/'),
      'Unexpected installer dependency source',
    )
    assert.ok(entry.integrity, 'Missing npm installer integrity')
  }
  await run('zip', ['-q', '-X', zip, ...contents.map((file) => name + '/' + file)], scratch)
  const extracted = join(scratch, 'extract here')
  await run('unzip', ['-q', zip, '-d', extracted], scratch)
  const test = join(extracted, name)
  for (const file of contents)
    assert.deepEqual(await readFile(join(test, file)), await readFile(join(stage, file)))
  await verifyFiles(test)
  await run('npm', ['ci', '--no-audit', '--no-fund'], test)
  await verifyStarter(
    test,
    files.map((file) => join(test, file)),
    { useBootstrap: true, checkSites: (connections) => verifyStarterExpo(test, connections) },
  )
  const bytes = await readFile(join(scratch, zip))
  await writeFile(join(out, zip), bytes)
  await writeFile(join(out, zip + '.sha256'), hash(bytes) + '  ' + zip + '\n')
  console.log(
    'Verified release ZIP, locked npm installation and creation from the extracted kit:',
    zip,
    bytes.length,
    'bytes',
  )
} finally {
  await rm(scratch, { recursive: true, force: true })
}
