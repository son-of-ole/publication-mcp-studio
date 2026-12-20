import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { createPublicationWebsiteHandler } from './index.js'

const types = new Map([
  ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml'],
  ['.woff2', 'font/woff2'],
  ['.woff', 'font/woff'],
  ['.ttf', 'font/ttf'],
])

/** Serve the same website and bundled browser assets from node:http or Express. */
export function createPublicationWebsiteNodeHandler(options) {
  const handler = createPublicationWebsiteHandler(options)
  const origin = new URL(options.siteUrl).origin
  return async function website(req, res) {
    try {
      const method = req.method || 'GET'
      const request = new Request(origin + (req.url?.startsWith('/') ? req.url : '/'), { method })
      const { pathname } = new URL(request.url)
      const asset = /^\/publication-assets\/([a-zA-Z0-9_-][a-zA-Z0-9._-]*)$/.exec(pathname)?.[1]
      if (asset && types.has(extname(asset)) && ['GET', 'HEAD'].includes(method)) {
        try {
          const data = await readFile(new URL('./public/' + asset, import.meta.url))
          res.setHeader('Content-Type', types.get(extname(asset)))
          res.setHeader('X-Content-Type-Options', 'nosniff')
          res.setHeader(
            'Cache-Control',
            /-(?:[a-zA-Z0-9_-]{8})\.\w+$/.test(asset)
              ? 'public, max-age=31536000, immutable'
              : 'public, max-age=3600',
          )
          res.setHeader('Content-Length', data.byteLength)
          res.end(method === 'HEAD' ? undefined : data)
          return
        } catch (error) {
          if (error.code !== 'ENOENT') throw error
        }
      }
      const response = await handler(request)
      const bytes = method === 'HEAD' ? undefined : Buffer.from(await response.arrayBuffer())
      res.statusCode = response.status
      response.headers.forEach((value, key) => res.setHeader(key, value))
      res.end(bytes)
    } catch {
      res.writeHead(503, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' })
      res.end('Publication temporarily unavailable')
    }
  }
}
