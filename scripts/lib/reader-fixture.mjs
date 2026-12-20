import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createPublicationWebsite } from '../../artifacts/publication-studio/server.mjs'
import { createLocalPublicationPlatform } from '../../packages/publication-platform/dist/local.js'
import { createPublishedPublicationFetchHandler } from '../../packages/publication-platform/dist/public.js'
import { createPublishedMediaFetchHandler } from '../../packages/publication-platform/dist/assets.js'

const names = [
  'How winter light shapes the daily rhythms of a northern lake',
  'Mapping the shoreline after spring runoff',
  'What a quiet forest tells us about snow cover',
]
const leads = [
  'We followed the changing rhythm of light below a frozen surface across six weeks of winter. The instruments recorded a distinct shift after the first snowfall.',
  'A season of field notes from three northern watersheds.',
  'Snow depth changed most quickly along the forest edge.',
]
export function story(index) {
  const date = '2026-12-0' + Math.max(1, 7 - index)
  const title = names[index] || 'Field journal ' + index
  const topic = ['Ecology, Lakes, Fieldwork', 'Lakes, Water', 'Fieldwork, Forestry'][index] || 'Journal'
  return {
    id: crypto.randomUUID(),
    slug: ['winter-light', 'shoreline', 'snow-cover'][index] || 'journal-' + index,
    title,
    status: 'published',
    category: 'Research',
    tags: topic.split(', '),
    metadata: { privateNote: 'Keep this private' },
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: date + 'T16:20:00.000Z',
    contentMarkdown: `---
title: "${title}"
authors: ["Alex Lee", "Jamie Chen"]
tags: [${topic}]
published: "${date}"
collections: ["Field Notes"]
featured: "${index === 0}"
---

## Overview

${leads[index] || 'A field survey of seasonal change at station ' + index + '.'}

## Field observations

A simple equation, $x^2+y^2=z^2$, and a summary table.

| Site | Depth (cm) | Light (%) |
| --- | ---: | ---: |
| North | 48 | 12 |
| South | 34 | 23 |

${index === 1 ? '::chart{title="Snow depth" labels="North|South" series="Depth:48,34"}' : ''}

## Methods

We recorded temperatures at the same time each morning and compared results across the lake.

## Next steps

Read [the field notes](/publications/shoreline) for a second perspective.`,
  }
}

const url = (server) => 'http://127.0.0.1:' + server.address().port
export async function readerFixture({
  records = Array.from({ length: 15 }, (_, i) => story(i)),
  branding = {},
  siteUrl,
  feedPort = 0,
  webPort = 0,
} = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'publication-reader-'))
  const platform = createLocalPublicationPlatform({ rootDir: root, seedDemoContent: false })
  const store = platform.publicationStore
  const dir = path.join(root, '.publication-mcp-studio')
  await mkdir(dir, { mode: 0o700 })
  await writeFile(
    path.join(dir, 'state.json'),
    JSON.stringify({ articles: records, versions: [], tokens: [], media: [], audit: [] }),
    { mode: 0o600 },
  )
  const handler = createPublishedPublicationFetchHandler(store)
  const media = createPublishedMediaFetchHandler(platform)
  const requests = []
  const feed = createServer(async (req, res) => {
    const request = new Request('http://localhost' + req.url, { method: req.method })
    const response =
      req.url === '/healthz'
        ? Response.json({ status: 'ready' })
        : req.url.startsWith('/__publication-')
          ? await media(request)
          : await handler(request)
    const bytes = Buffer.from(await response.arrayBuffer())
    requests.push({ route: req.url, bytes: bytes.length })
    res.writeHead(response.status, Object.fromEntries(response.headers))
    res.end(bytes)
  })
  const web = createServer()
  const close = async () => {
    for (const server of [web, feed])
      if (server.listening) {
        const closed = once(server, 'close')
        server.close()
        server.closeAllConnections()
        await closed
      }
    await rm(root, { recursive: true, force: true })
  }
  try {
    feed.listen(feedPort, '127.0.0.1')
    await once(feed, 'listening')
    web.listen(webPort, '127.0.0.1')
    await once(web, 'listening')
    const origin = url(web)
    const publishedOrigin = url(feed)
    web.on('request', createPublicationWebsite({ siteUrl: siteUrl || origin, publishedOrigin, branding }))
    const writer = createLocalPublicationPlatform({ rootDir: root, seedDemoContent: false }).publicationStore
    return { web, feed, origin, publishedOrigin, requests, platform, store, writer, close }
  } catch (e) {
    await close()
    throw e
  }
}
