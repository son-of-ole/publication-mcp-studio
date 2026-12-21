import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile, rm, readdir, copyFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve, join, basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { stageExamples } from './lib/packed-example.mjs'
import { verifyStarter } from './lib/installed-starter.mjs'
import { spawnSync } from 'node:child_process'
const root = fileURLToPath(new URL('..', import.meta.url))
const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const stage = process.argv.includes('--stage')
const temporary = await mkdtemp(join(tmpdir(), 'publication-sdk-release-'))
function run(command, args, cwd = root) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
  if (result.status !== 0 || result.error)
    throw new Error(result.error?.message || result.stdout + result.stderr)
  return result.stdout
}
try {
  for (const name of [
    'publication-client',
    'publication-platform',
    'publication-react',
    'publication-reader',
  ])
    run('pnpm', ['pack', '--pack-destination', temporary], resolve(root, 'packages', name))
  const tarballs = (await readdir(temporary))
    .filter((name) => name.endsWith('.tgz'))
    .map((name) => join(temporary, name))
  assert.equal(tarballs.length, 4, 'Missing SDK archives')
  const archives = []
  for (const file of tarballs) {
    const entries = new Set(run('tar', ['-tzf', file]).trim().split('\n'))
    for (const name of entries) {
      assert.match(
        name,
        /^package\/(?:bin\/publication-mcp\.mjs$|dist\/|migrations\/|starter\/|package\.json$|README\.md$|CHANGELOG\.md$|LICENSE(?:\.md)?$)/,
      )
    }
    for (const name of ['package.json', 'README.md', 'CHANGELOG.md', 'LICENSE']) {
      assert.ok(entries.has('package/' + name), basename(file) + ' is missing ' + name)
    }
    const extract = (path) => run('tar', ['-xOzf', file, 'package/' + path])
    const pkg = JSON.parse(extract('package.json'))
    assert.equal(pkg.version, version)
    assert.equal(basename(file), pkg.name.slice(1).replace('/', '-') + '-' + version + '.tgz')
    assert.equal(pkg.license, 'MIT')
    const targets = [
      pkg.main,
      pkg.types,
      ...Object.values(pkg.bin || {}),
      ...Object.values(pkg.exports).flatMap((target) =>
        typeof target === 'string' ? [target] : Object.values(target),
      ),
    ]
    for (const target of targets) {
      assert.ok(entries.has('package/' + target.replace(/^\.\//, '')), pkg.name + ' misses ' + target)
    }
    if (pkg.name.endsWith('/react')) {
      for (const entry of ['index', 'reader'])
        assert.match(extract('dist/' + entry + '.js'), /^["']use client["']/)
    }
    if (pkg.name.endsWith('/reader')) {
      for (const name of ['BROWSER-NOTICES.md', 'SERVER-NOTICES.md'])
        assert.ok(entries.has('package/dist/' + name))
    }
    if (pkg.name.endsWith('/platform')) assert.ok(entries.has('package/migrations/neon_schema.sql'))
    const bytes = await readFile(file)
    archives.push({
      name: pkg.name,
      version,
      file: basename(file),
      bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      exports: Object.keys(pkg.exports),
    })
  }
  await writeFile(
    join(temporary, 'package.json'),
    JSON.stringify({ name: 'publication-release-consumer', private: true, type: 'module' }),
  )
  run(
    'pnpm',
    [
      'add',
      '--ignore-scripts',
      'react@19.1.0',
      'react-dom@19.1.0',
      '@types/node@24',
      '@types/react@19',
      ...tarballs,
    ],
    temporary,
  )
  await writeFile(
    join(temporary, 'consumer.mjs'),
    `
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createLocalPublicationPlatform, createPublicationFetchHandler } from '@publication-mcp-studio/platform'
import { createPublicPublicationFetchHandler } from '@publication-mcp-studio/platform/public'
import { publicationMarkdownWithAttachments } from '@publication-mcp-studio/platform/attachments'
import { runPublicationMcpStdio } from '@publication-mcp-studio/platform/stdio'
import { createPublicationAssetTools } from '@publication-mcp-studio/platform/assets'
import { createPublicationClient } from '@publication-mcp-studio/client'
import { createPublicationReader } from '@publication-mcp-studio/client/reader'
import { useArticle } from '@publication-mcp-studio/react'
import { usePublicationCatalog,usePublishedArticle } from '@publication-mcp-studio/react/reader'
import { createPublicationWebsiteHandler } from '@publication-mcp-studio/reader'
import { createPublicationWebsiteNodeHandler } from '@publication-mcp-studio/reader/node'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
assert.equal(typeof useArticle,'function')
assert.equal(typeof createPublicationWebsiteHandler,'function')
assert.equal(typeof createPublicationWebsiteNodeHandler,'function')
assert.equal(createPublicationReader({origin:'https://site.invalid'}).articleUrl('example'),'https://site.invalid/publications/example')
function Listing(){
 const list=usePublicationCatalog({origin:'https://site.invalid'})
 const article=usePublishedArticle('example',{origin:'https://site.invalid'})
 return createElement('p',null,list.data||article.data?'Loaded':'Loading')
}
assert.equal(renderToStaticMarkup(createElement(Listing)),'<p>Loading</p>')
const root = await mkdtemp(join(tmpdir(), 'pub-installed-'))
try {
 const cliEnv={...process.env,PUBLICATION_PLATFORM_ADAPTER:'local',PUBLICATION_LOCAL_ROOT_DIR:root,PUBLICATION_LOCAL_SEED_DEMO_CONTENT:'false',PUBLICATION_API_SECRET:'test-only-cli-signing-secret-at-least-thirty-two-characters'}
 const cli=spawnSync(process.execPath,['node_modules/@publication-mcp-studio/platform/dist/cli.js','issue-token','--json'],{encoding:'utf8',env:cliEnv})
 assert.equal(cli.status,0,cli.stderr)
 const cliIssued=JSON.parse(cli.stdout);assert.ok(cliIssued.token.scopes.includes('articles:publish'));assert.ok(!cliIssued.token.scopes.includes('tokens:write'))
 const invalid=spawnSync(process.execPath,['node_modules/@publication-mcp-studio/platform/dist/cli.js','issue-token','--scope','typo'],{encoding:'utf8',env:cliEnv})
 assert.equal(invalid.status,1)
 const platform=createLocalPublicationPlatform({rootDir:root,seedDemoContent:false})
 const handler=createPublicationFetchHandler({platform,basePath:'/api/publications',staticTokens:['test-only-consumer']})
 const client=createPublicationClient({origin:'http://engine.invalid',token:'test-only-consumer',fetch:(url,init)=>handler(new Request(url,init))})
 const {article}=await client.createArticle({title:'Installed SDK',slug:'installed-sdk',body:'Content from installed packages.'})
 const {asset}=await client.uploadMedia({identifier:article.id,fileName:'evidence.pdf',data:new TextEncoder().encode('%PDF-test')})
 await client.attachMedia(article.id,{url:asset.publicUrl,label:'Evidence',textContent:'Readable attachment text.'})
 await client.publishArticle(article.id)
 const publicHandler=createPublicPublicationFetchHandler({store:platform.publicationStore,mediaStore:platform.mediaStore,siteUrl:'https://publisher.invalid'})
 const response=await publicHandler(new Request('https://publisher.invalid/publications/installed-sdk.md'))
 assert.equal(response.status,200);assert.match(await response.text(),/Readable attachment text/)
 const revision=await client.createRevision(article.id);const review=await client.preparePublication(revision.article.id);await client.publishRevision(revision.article.id,review.digest)
 await client.unpublishArticle(article.id);assert.equal((await publicHandler(new Request('https://publisher.invalid'+asset.publicUrl))).status,404)
 assert.equal(typeof publicationMarkdownWithAttachments,'function');assert.equal(typeof runPublicationMcpStdio,'function');assert.equal(typeof createPublicationAssetTools,'function')
} finally {await rm(root,{recursive:true,force:true})}
`,
  )
  run(process.execPath, ['consumer.mjs'], temporary)
  await writeFile(
    join(temporary, 'consumer.mts'),
    `import { createPublicationClient, PUBLICATION_AGENT_SCOPES } from '@publication-mcp-studio/client';\nimport { createLocalPublicationPlatform, createPublicationFetchHandler, type PublicationAttachment } from '@publication-mcp-studio/platform';\nimport { publicationMarkdownWithAttachments } from '@publication-mcp-studio/platform/attachments';\nconst client = createPublicationClient({origin:'https://engine.invalid'});\nconst platform = createLocalPublicationPlatform({seedDemoContent:false});\nconst handler = createPublicationFetchHandler({platform});\nvoid client.uploadMedia({identifier:'draft',fileName:'test.pdf',data:new Uint8Array(1)});\nvoid client.createRevision('live');void client.attachMedia('draft',{url:'/asset',textContent:'text'});void PUBLICATION_AGENT_SCOPES;void handler;void publicationMarkdownWithAttachments;\nconst attachment: PublicationAttachment | undefined = undefined;void attachment;\n`,
  )
  await writeFile(
    join(temporary, 'types.mts'),
    `
import {createPublicationReader} from '@publication-mcp-studio/client/reader'
import {usePublicationCatalog,usePublishedArticle,usePublicationMarkdown} from '@publication-mcp-studio/react/reader'
import {createPublicationWebsiteHandler} from '@publication-mcp-studio/reader'
import {createPublicationWebsiteNodeHandler} from '@publication-mcp-studio/reader/node'
import {createPublishedNodeHandler,createLocalPublicationPlatform} from '@publication-mcp-studio/platform'
import {createPublicationClient} from '@publication-mcp-studio/client'
const site={siteUrl:'https://example.invalid',publishedOrigin:'https://feed.invalid',branding:{name:'Trial'}}
createPublicationWebsiteNodeHandler(site)
createPublicationWebsiteHandler(site)
createPublishedNodeHandler(createLocalPublicationPlatform({seedDemoContent:false}))
const reader=createPublicationReader({origin:site.siteUrl})
void reader.listArticles({tag:'Water'})
const client=createPublicationClient({origin:'https://engine.invalid'})
void client.requestReview('article','digest',{canDecide:true})
void client.decideReview('article','digest','approved')
void client.schedulePublication('article','digest',new Date().toISOString())
void usePublicationCatalog({origin:site.siteUrl}).data?.articles[0]?.tags
void usePublishedArticle('example').data?.article.contentMarkdown
void usePublicationMarkdown(null).data?.trim()
`,
  )
  run(
    process.execPath,
    [
      resolve(root, 'node_modules/typescript/bin/tsc'),
      '--noEmit',
      '--strict',
      '--module',
      'nodenext',
      '--target',
      'ES2022',
      '--lib',
      'ES2022,DOM,DOM.Iterable',
      'consumer.mts',
      'types.mts',
    ],
    temporary,
  )
  const help = run('pnpm', ['exec', 'publication-mcp', '--help'], temporary)
  assert.match(help, /publication-mcp init/)
  const checksums = archives.map(({ sha256, file }) => sha256 + '  ' + file + '\n').join('')
  await writeFile(join(temporary, 'SHA256SUMS'), checksums)
  await verifyStarter(temporary, tarballs)
  if (stage) {
    const examples = await stageExamples(temporary, version)
    const out = join(root, 'output', 'releases', 'v' + version)
    await mkdir(out, { recursive: true })
    for (const archive of [...archives, ...examples])
      await copyFile(join(temporary, archive.file), join(out, archive.file))
    const manifest = {
      version,
      source: run('git', ['rev-parse', 'HEAD']).trim(),
      modified: !!run('git', ['status', '--porcelain']).trim(),
      node: process.version,
      archives,
      examples,
    }
    await writeFile(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
    await writeFile(
      join(out, 'SHA256SUMS'),
      checksums + examples.map(({ sha256, file }) => sha256 + '  ' + file + '\n').join(''),
    )
    console.log('Staged verified SDK archives in ' + out)
  }
  console.log(
    'SDK release verification passed: real tarballs, clean consumer install, runtime publishing/attachments/revisions and TypeScript declarations.',
  )
} finally {
  await rm(temporary, { recursive: true, force: true })
}
