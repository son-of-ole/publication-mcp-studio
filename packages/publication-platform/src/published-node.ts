import type { IncomingMessage, ServerResponse } from 'node:http'
import type { PublicationPlatform } from './types'
import { createPublishedPublicationFetchHandler } from './public'
import { createPublishedMediaFetchHandler } from './published-media'

/** Separate, read-only HTTP listener for use behind a publication website. */
export function createPublishedNodeHandler(platform: {
  publicationStore: Pick<
    PublicationPlatform['publicationStore'],
    'listArticles' | 'getArticleByIdentifier' | 'listCatalog' | 'listSitemap'
  >
  mediaStore: PublicationPlatform['mediaStore']
}) {
  const articles = createPublishedPublicationFetchHandler(platform.publicationStore)
  const media = createPublishedMediaFetchHandler(platform)
  return async function feed(req: IncomingMessage, res: ServerResponse) {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    try {
      const method = req.method || 'GET'
      if (method !== 'GET' && method !== 'HEAD') {
        res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'Read-only published feed' }))
        return
      }
      const request = new Request('http://feed.invalid' + (req.url?.startsWith('/') ? req.url : '/'), {
        method,
      })
      const path = new URL(request.url).pathname
      let response: Response
      if (path === '/healthz') {
        if (platform.publicationStore.listSitemap) await platform.publicationStore.listSitemap(0, 1)
        else await platform.publicationStore.listArticles({ status: 'published', limit: 1 })
        response = Response.json({ status: 'ready', service: 'published-content' })
      } else response = await (path.startsWith('/__publication-') ? media : articles)(request)
      const data = method === 'HEAD' ? undefined : Buffer.from(await response.arrayBuffer())
      res.statusCode = response.status
      response.headers.forEach((value, key) => res.setHeader(key, value))
      res.end(data)
    } catch {
      res.writeHead(503, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: 'Published content unavailable' }))
    }
  }
}
