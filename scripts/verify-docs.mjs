import assert from 'node:assert/strict'
import { access, readFile, mkdtemp, rm, readdir } from 'node:fs/promises'
import { join, resolve, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import SwaggerParser from '@apidevtools/swagger-parser'
import Ajv from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import { createPublicationClient } from '../packages/publication-client/dist/index.js'
import { createPublicationReader } from '../packages/publication-client/dist/reader.js'
import {
  createLocalPublicationPlatform,
  createPublicationFetchHandler,
  createPublishedPublicationFetchHandler,
  EDITORIAL_TOOLS,
  PUBLICATION_TOKEN_SCOPES,
} from '../packages/publication-platform/dist/index.js'
import { root } from './lib/packed-example.mjs'

const read = (name) => readFile(join(root, name), 'utf8')
const api = await SwaggerParser.validate(join(root, 'docs/openapi.yaml'), { resolve: { external: false } })
const routeFile = await read('artifacts/api-server/src/routes/publications.ts')
for (const [, method, pattern] of routeFile.matchAll(
  /router\.(get|post|patch|delete|all)\('(\/publications\/[^']+)'/g,
)) {
  const path = '/api' + pattern.replace(/:(\w+)/g, '{$1}')
  for (const verb of method === 'all' ? ['get', 'post'] : [method]) {
    assert.ok(api.paths[path]?.[verb], verb + ' ' + path + ' missing from docs/openapi.yaml')
  }
}
for (const { name } of EDITORIAL_TOOLS) assert.ok(api.paths['/api/publications/reviews/' + name]?.post, name)
const operations = new Map()
for (const [path, methods] of Object.entries(api.paths)) {
  for (const [method, op] of Object.entries(methods)) {
    if (!['get', 'post', 'patch', 'delete', 'head'].includes(method)) continue
    assert.ok(
      op.operationId && !operations.has(op.operationId),
      'Missing or repeated operationId for ' + path,
    )
    for (const scope of op['x-required-scopes'] || [])
      assert.ok(PUBLICATION_TOKEN_SCOPES.includes(scope), 'Unknown scope ' + scope)
    if (!path.startsWith('/api/')) {
      assert.deepEqual(op.security, [])
      assert.ok(method === 'get' || method === 'head')
      assert.ok(methods.servers[0].url.startsWith('https://'))
    }
    operations.set(op.operationId, op)
  }
}
const packages = ['platform', 'client', 'react', 'reader'].map((name) => 'packages/publication-' + name)
for (const path of [
  '.',
  'artifacts/api-server',
  'artifacts/publication-studio',
  'examples/expo',
  'examples/web',
  ...packages,
]) {
  assert.equal(
    JSON.parse(await read(join(path, 'package.json'))).version,
    api.info.version,
    path + ' release version',
  )
}
const ajv = addFormats(new Ajv({ strict: true, allowUnionTypes: true }))
let checked = 0
function check(name, data, code = 200) {
  const op = operations.get(name)
  const schema = op.responses[code]?.content?.['application/json']?.schema
  assert.ok(schema, 'No JSON schema for ' + name)
  const test = ajv.compile(schema)
  assert.ok(test(data), name + ' ' + ajv.errorsText(test.errors))
  checked++
}
const dir = await mkdtemp(join(tmpdir(), 'publication-spec-'))
try {
  const platform = createLocalPublicationPlatform({ rootDir: dir, seedDemoContent: false })
  const token = 'test-only'
  const privateApi = createPublicationFetchHandler({
    platform,
    staticTokens: [token],
    basePath: '/api/publications',
    requireReview: true,
    requireApproval: true,
  })
  const feed = createPublishedPublicationFetchHandler(platform.publicationStore)
  const client = createPublicationClient({
    origin: 'https://engine.example.com',
    token,
    fetch: (url, options) => privateApi(new Request(url, options)),
  })
  const reader = createPublicationReader({
    origin: 'https://feed.example.com',
    feedPath: '',
    fetch: (url, options) => feed(new Request(url, options)),
  })
  check('health', await client.health())
  check('mcpRequest', await client.listTools())
  check('listVerifiers', await client.listVerifiers())
  const draft = await client.createArticle({
    title: 'Lake ice',
    slug: 'ice',
    body: 'A test observation.',
    category: 'Ecology',
    tags: ['Water'],
  })
  check('createArticle', draft, 201)
  const { id } = draft.article
  check('getArticle', await client.getArticle(id))
  check('listArticles', await client.listArticles({ status: 'draft' }))
  check('updateArticle', await client.updateArticle(id, { body: 'A second observation.' }))
  const { digest } = await client.preparePublication(id)
  check('request_review', await client.requestReview(id, digest))
  check('get_review', await client.getReview(id))
  check('comment_review', await client.commentReview(id, digest, { message: 'Looks good.' }))
  check('decide_review', await client.decideReview(id, digest, 'approved'))
  check(
    'schedule_publication',
    await client.schedulePublication(id, digest, new Date(Date.now() + 3600000).toISOString()),
  )
  check('cancel_schedule', await client.cancelSchedule(id))
  check('publishArticle', await client.publishArticle(id, { expectedDigest: digest }))
  const listing = await reader.listArticles()
  assert.equal(listing.total, 1)
  const edition = await reader.getArticle('ice')
  for (const service of ['feed', 'reader']) {
    check(service + 'Catalog', listing)
    check(service + 'Article', edition)
  }
  check('feedLocations', await (await feed(new Request('https://feed.example.com/locations'))).json())
  check('unpublishArticle', await client.unpublishArticle(id))
  const history = await client.listArticleVersions(id)
  check('listArticleVersions', history)
  check('restoreArticleVersion', await client.restoreArticleVersion(id, history.versions.at(-1).id))
  check('deleteArticle', await client.deleteArticle(id))
} finally {
  await rm(dir, { recursive: true, force: true })
}
console.log(
  'Validated OpenAPI ' +
    api.info.version +
    ' with ' +
    operations.size +
    ' operations and ' +
    checked +
    ' real response samples.',
)

const documents = [
  'README.md',
  'replit.md',
  'CHANGELOG.md',
  ...packages.flatMap((path) => [path + '/README.md', path + '/CHANGELOG.md']),
  'packages/publication-platform/PUBLISHING.md',
  'packages/publication-platform/starter/README.md',
  'examples/expo/README.md',
  'examples/web/README.md',
  ...(await readdir(join(root, 'docs')))
    .filter((name) => name.endsWith('.md') && !name.startsWith('release-0.'))
    .map((name) => 'docs/' + name),
]
let links = 0
for (const name of documents) {
  const body = (await read(name)).replace(/^```[\s\S]*?^```/gm, '')
  for (const [, url] of body.matchAll(/\[[^\]\n]*\]\(([^)\s]+)\)/g)) {
    const local = url.replace(
      /^https:\/\/github.com\/son-of-ole\/publication-mcp-studio\/(?:tree|blob)\/main\//,
      '/',
    )
    if (/^([a-z]+:|#)/i.test(local)) continue
    const path = decodeURIComponent(local.split(/[?#]/)[0])
    const target = path.startsWith('/') ? join(root, path) : resolve(root, dirname(name), path)
    await access(target).catch(() => assert.fail(name + ' has a missing link to ' + url))
    links++
  }
}
console.log(
  'Verified ' + links + ' repository links in ' + documents.length + ' guides and release documents.',
)
