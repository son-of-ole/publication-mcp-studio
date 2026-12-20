// Server code used exclusively by Expo Router API routes. No engine credentials.
import { createPublicationWebsiteHandler } from '@publication-mcp-studio/reader'

export function publicationRoute(request: Request) {
  const publishedOrigin = process.env.PUBLICATION_PUBLISHED_ORIGIN
  if (!publishedOrigin)
    return new Response('Configure PUBLICATION_PUBLISHED_ORIGIN on the server.', {
      status: 503,
      headers: { 'Cache-Control': 'no-store' },
    })
  try {
    const handle = createPublicationWebsiteHandler({
      publishedOrigin,
      siteUrl: process.env.PUBLICATION_SITE_URL || new URL(request.url).origin,
      branding: process.env.PUBLICATION_BRAND,
    })
    return handle(request)
  } catch {
    return new Response('Publication website is not configured.', {
      status: 503,
      headers: { 'Cache-Control': 'no-store' },
    })
  }
}
