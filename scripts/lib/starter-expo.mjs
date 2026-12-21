import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { exampleEnv, port, prepareExample } from './packed-example.mjs'
import { startExpoServer } from './expo-server.mjs'

// The release kit is the only input. Use the generated writer, publisher, feed and
// Node reader with the extracted Expo web project. No direct writes to the store.
export async function verifyStarterExpo(release, { feed, site, writer, publisher, createPublicationReader }) {
  const project = join(release, 'Expo website')
  await mkdir(project)
  const env = exampleEnv()
  const run = await prepareExample(project, 'expo', env, release)
  await run('npm', ['run', 'web', '--', '--max-workers', '3'])
  const webPort = await port()
  const expo = 'http://127.0.0.1:' + webPort
  const server = await startExpoServer(project, webPort, {
    ...env,
    PUBLICATION_PUBLISHED_ORIGIN: feed,
    PUBLICATION_SITE_URL: expo,
    PUBLICATION_BRAND: JSON.stringify({ name: 'The Island Record' }),
  })
  const sites = [site, expo].map((origin) => createPublicationReader({ origin }))
  const slug = 'shore-survey'
  const path = '/publications/' + slug
  const csv = 'bank,depth\nEast,34\nWest,41\n'
  const original = 'We measured the eastern bank.'
  const update = 'We confirmed the depth along both banks.'
  const publish = async (id, revision = false) => {
    const { digest, ready, issue } = await publisher.preparePublication(id)
    assert.ok(ready, issue?.message)
    await writer.requestReview(id, digest)
    await publisher.decideReview(id, digest, 'approved')
    if (revision) await publisher.publishRevision(id, digest)
    else await publisher.publishArticle(id, { expectedDigest: digest })
  }
  try {
    const { article } = await writer.createArticle({ slug, title: 'Shore survey', body: original })
    const { asset } = await writer.uploadMedia({
      identifier: article.id,
      fileName: 'banks.csv',
      contentType: 'text/csv',
      data: new TextEncoder().encode(csv),
    })
    await writer.attachMedia(article.id, { url: asset.publicUrl, label: 'Depth readings', textContent: csv })
    async function unavailable() {
      for (const reader of sites) {
        assert.equal((await reader.listArticles({ search: 'Shore survey' })).total, 0)
        await assert.rejects(reader.getArticle(slug), { status: 404 })
        for (const route of [path, path + '.md', asset.publicUrl]) {
          assert.equal((await fetch(reader.origin + route)).status, 404, route)
        }
        for (const route of ['/sitemap.xml', '/feed.json', '/feed.xml']) {
          const response = await fetch(reader.origin + route)
          assert.equal(response.status, 200)
          assert.ok(!(await response.text()).includes(slug))
        }
      }
    }
    async function available(text) {
      for (const reader of sites) {
        assert.equal((await reader.listArticles({ search: 'Shore survey' })).total, 1)
        const { article: published } = await reader.getArticle(slug)
        assert.ok(published.contentMarkdown.includes(text))
        const html = await (await fetch(reader.articleUrl(slug))).text()
        assert.ok(html.includes(text))
        assert.ok(html.includes('The Island Record'))
        assert.ok(html.includes(reader.articleUrl(slug)))
        assert.ok(html.includes('Depth readings'))
        assert.ok((await reader.getMarkdown(slug)).includes(text))
        assert.equal(await (await fetch(reader.origin + asset.publicUrl)).text(), csv)
        for (const route of ['/sitemap.xml', '/feed.json', '/feed.xml']) {
          const response = await fetch(reader.origin + route)
          assert.equal(response.status, 200)
          assert.ok((await response.text()).includes(slug))
        }
      }
    }
    await unavailable()
    await publish(article.id)
    await available(original)
    const { article: revision } = await writer.createRevision(article.id)
    await writer.updateArticle(revision.id, { body: update })
    await available(original)
    await publish(revision.id, true)
    await available(update)
    await publisher.unpublishArticle(article.id)
    await unavailable()
    console.log(
      'The installed starter and Expo web export followed the same approved publication, revision, attachment and withdrawal without rebuilding.',
    )
  } finally {
    await server.close()
  }
}
