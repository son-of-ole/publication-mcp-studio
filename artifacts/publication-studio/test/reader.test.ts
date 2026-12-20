import { test } from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { readerFixture, story } from '../../../scripts/lib/reader-fixture.mjs'

test('brand, search, feeds, redirects, social art and resized media stay publication-gated', async (t) => {
  const record = story(0)
  const branding = {
    name: 'Field & Forest',
    description: 'Independent science',
    accent: '#862639',
    typeface: 'sans',
    layout: 'list',
    pageSize: 2,
    navigation: [{ label: 'About', href: '/about' }],
    footer: 'Distributed under CC BY',
    redirects: { archive: 'winter-light' },
  }
  const { platform, writer, origin } = await readerFixture({
    branding,
    records: [record, story(1), story(2)],
  }).then((f) => {
    t.after(f.close)
    return f
  })
  const get = (route: string) => fetch(origin + route, { redirect: 'manual' })
  const text = async (route: string) => {
    const result = await get(route)
    assert.equal(result.status, 200)
    return result.text()
  }
  const home = await get('/?tag=Lakes')
  assert.equal(home.status, 302)
  assert.equal(home.headers.get('location'), '/publications?tag=Lakes')
  const directory = await text('/publications')
  for (const part of [
    'Field &amp; Forest',
    'Independent science',
    'site sans',
    'stories list',
    'About',
    'Distributed under CC BY',
    '--accent:#862639',
    'Page 1 of 2',
  ])
    assert.ok(directory.includes(part), part)
  const cards = JSON.parse(
    await text('/content/articles?collection=Field+Notes&author=Alex+Lee&tag=Lakes&category=Research'),
  )
  assert.equal(cards.total, 2)
  assert.equal(cards.articles[0].slug, record.slug)
  assert.doesNotMatch(JSON.stringify(cards), /contentMarkdown|Keep this private|\| Site/)
  const detail = await text('/content/articles/winter-light')
  assert.match(detail, /contentMarkdown/)
  assert.doesNotMatch(detail, /Keep this private/)
  assert.match(await text('/publications?q=lake'), /noindex, follow/)
  assert.match(await text('/publications?author=No+one'), /No matching articles/)
  assert.match(await text('/publications/winter-light'), /social\/winter-light.png/)
  for (const suffix of ['', '.md']) {
    const result = await get('/publications/archive' + suffix)
    assert.equal(result.status, 308)
    assert.equal(result.headers.get('location'), origin + '/publications/winter-light' + suffix)
  }
  const rss = await text('/feed.xml')
  assert.match(rss, /Field &amp; Forest/)
  assert.match(rss, /winter-light/)
  const feed = JSON.parse(await text('/feed.json'))
  assert.equal(feed.items[0].url, origin + '/publications/winter-light')
  assert.equal(feed.items[0].authors[0].name, 'Alex Lee')
  const social = await get('/social/winter-light.png')
  assert.equal(social.status, 200)
  const png = Buffer.from(await social.arrayBuffer())
  const meta = await sharp(png).metadata()
  assert.deepEqual([meta.width, meta.height, meta.format], [1200, 630, 'png'])
  const asset = await platform.mediaStore.uploadMedia({
    articleSlug: record.slug,
    fileName: 'sample.png',
    contentType: 'image/png',
    kind: 'image',
    data: png,
    embedMarkdown: '',
  })
  const resized = asset.publicUrl + '?width=400'
  assert.equal((await get(resized)).status, 404)
  await writer.updateArticle(record.id, {
    contentMarkdown: record.contentMarkdown.replace(
      'featured:',
      `heroImage: "${asset.publicUrl}"\nfeatured:`,
    ),
  })
  assert.match(await text('/publications'), /width=800 800w/)
  const response = await get(resized)
  assert.equal(response.headers.get('content-type'), 'image/webp')
  assert.equal((await sharp(Buffer.from(await response.arrayBuffer())).metadata()).width, 400)
  await writer.updateArticle(record.id, { status: 'draft' })
  for (const route of [
    '/social/winter-light.png',
    resized,
    '/publications/archive',
    '/content/articles/winter-light',
  ])
    assert.equal((await get(route)).status, 404, route)
  for (const route of ['/feed.xml', '/feed.json', '/publications', '/sitemap.xml'])
    assert.doesNotMatch(await text(route), /winter-light/)
})
