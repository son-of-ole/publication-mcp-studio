import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import { readerFixture, story } from './lib/reader-fixture.mjs'

const assets = new URL('../artifacts/publication-studio/dist/public/assets/', import.meta.url)
const file = (await readdir(assets)).find((name) => /^index-.*\.js$/.test(name))
const script = await readFile(new URL(file, assets))
assert.ok(script.length < 20_000, 'Initial reader JavaScript must stay below 20 KB')
const initialJs = script.length,
  compressedJs = gzipSync(script).length
console.log({ initialJs, compressedJs })
for (const total of [500, 5000]) {
  const body = 'Field observations near the lake. '.repeat(603).slice(0, 20_000)
  const records = Array.from({ length: total }, (_, i) => ({ ...story(i), contentMarkdown: body }))
  const { origin, writer, requests, close } = await readerFixture({ records })
  try {
    const load = async (path) => {
      const start = performance.now()
      const response = await fetch(origin + path)
      const text = await response.text()
      assert.equal(response.status, 200)
      return { text, ms: Math.round(performance.now() - start) }
    }
    const first = await load('/publications')
    assert.equal(requests.length, 1)
    assert.ok(requests[0].bytes < 20_000, 'Catalog feed exceeded its first-page budget')
    const htmlBytes = Buffer.byteLength(first.text)
    assert.ok(htmlBytes < 60_000)
    assert.doesNotMatch(first.text, /publication-data|contentMarkdown/)
    assert.equal([...first.text.matchAll(/class="story[ "]/g)].length, 12)
    const search = await load('/publications?q=journal+' + (total - 1))
    assert.ok(search.text.includes('journal-' + (total - 1)))
    assert.equal(requests.length, 2)
    const sitemap = await load('/sitemap.xml')
    assert.equal((sitemap.text.match(/<loc>/g) || []).length, total + 1)
    assert.ok(requests.slice(2).every((r) => r.route.startsWith('/locations') && r.bytes < 100_000))
    console.log({
      total,
      htmlBytes,
      feedBytes: requests[0].bytes,
      coldLocalMs: first.ms,
      warmSearchMs: search.ms,
      sitemapMs: sitemap.ms,
    })
    // A second adapter instance can withdraw a record between requests.
    await writer.updateArticle(records[total - 1].id, { status: 'draft' })
    assert.doesNotMatch(
      (await load('/publications?q=journal+' + (total - 1))).text,
      new RegExp('href="/publications/journal-' + (total - 1) + '"'),
    )
  } finally {
    await close()
  }
}
