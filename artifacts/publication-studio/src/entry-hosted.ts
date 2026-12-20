import { handlePublicRequest } from './entry-public'
import { readerBrand, type PublicationBrand } from '../brand.mjs'
import { createPublishedContentReader } from '../content-reader.mjs'

declare const __PUBLICATION_HEAD__: string

const headers = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; media-src 'self' https:; font-src 'self' data:; connect-src 'self'; frame-src 'self' https:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
}

/** A Fetch handler for Expo Router API routes and similar server runtimes. */
export function createPublicationWebsiteHandler(options: {
  publishedOrigin: string
  siteUrl: string
  branding?: Partial<PublicationBrand> | string
  fallbackImage?: string
}) {
  const origin = new URL(options.siteUrl)
  if (
    !['https:', 'http:'].includes(origin.protocol) ||
    origin.username ||
    origin.password ||
    origin.pathname !== '/' ||
    origin.search ||
    origin.hash
  )
    throw new TypeError('Set siteUrl to an HTTP(S) website origin.')
  const brand = readerBrand(options.branding)
  brand.logo ||= '/publication-assets/favicon.svg'
  const read = createPublishedContentReader(options.publishedOrigin)
  return async function handle(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const { pathname } = url
    const head = request.method === 'HEAD'
    const respond = (body: string, status: number, extra: Record<string, string> = {}) =>
      new Response(head ? null : body, { status, headers: { ...headers, ...extra } })
    if (request.method !== 'GET' && !head) return respond('Read-only website', 405, { Allow: 'GET, HEAD' })
    if (pathname === '/') return respond('', 302, { Location: '/publications' + url.search })
    try {
      const media = /^\/__publication-(?:local\/media|assets)\/[\w-]+\/[\w.-]+$/.test(pathname)
      if (media || /^\/content\/articles(?:\/[\w-]+)?$/.test(pathname) || pathname === '/healthz') {
        const path = media || pathname === '/healthz' ? pathname : pathname.slice('/content'.length)
        const response = await read(path + url.search)
        const outgoing = new Headers(headers)
        outgoing.set(
          'Content-Type',
          media
            ? response.headers.get('content-type') || 'application/octet-stream'
            : 'application/json; charset=utf-8',
        )
        if (media) {
          outgoing.set('Content-Security-Policy', "default-src 'none'; sandbox")
          const disposition = response.headers.get('content-disposition')
          if (disposition) outgoing.set('Content-Disposition', disposition)
        } else outgoing.set('X-Robots-Tag', 'noindex')
        if (head) await response.body?.cancel()
        return new Response(head ? null : response.body, { headers: outgoing, status: response.status })
      }
      const page = await handlePublicRequest(request, {
        siteUrl: origin.origin,
        publishedOrigin: options.publishedOrigin,
        brand,
        headHtml: __PUBLICATION_HEAD__,
        fallbackImage: options.fallbackImage || '/publication-assets/cover.png',
      })
      if (!page) return respond('Not found', 404, { 'X-Robots-Tag': 'noindex' })
      const outgoing = new Headers(headers)
      page.headers.forEach((value, key) => outgoing.set(key, value))
      return new Response(head ? null : page.body, { status: page.status, headers: outgoing })
    } catch {
      return respond('Publication temporarily unavailable', 503, { 'X-Robots-Tag': 'noindex' })
    }
  }
}
