import { PublicationApiError } from './errors'
import { getPublicationAttachments } from './attachments'
import { PUBLICATION_MEDIA_LIMIT } from './limits'
import type { PublicationPlatform } from './types'

/** Public delivery always rechecks the article; credentials cannot expand access. */
export function createPublishedMediaFetchHandler(platform: {
  publicationStore: Pick<PublicationPlatform['publicationStore'], 'getArticleByIdentifier'>
  mediaStore: PublicationPlatform['mediaStore']
}) {
  return async (request: Request): Promise<Response> => {
    const headers = {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    }
    if (!['GET', 'HEAD'].includes(request.method))
      return new Response('Read-only media', { status: 405, headers: { ...headers, Allow: 'GET, HEAD' } })
    const pathname = new URL(request.url).pathname
    const match = /^\/__publication-(?:local\/media|assets)\/([a-zA-Z0-9_-]+)\/([a-zA-Z0-9_.-]+)$/.exec(
      pathname,
    )
    const missing = () => new Response('Not found', { status: 404, headers })
    if (!match) return missing()
    const article = await platform.publicationStore.getArticleByIdentifier(match[1])
    if (
      article?.status !== 'published' ||
      article.slug !== match[1] ||
      (!article.contentMarkdown.includes(pathname) &&
        !getPublicationAttachments(article).some((asset) => asset.url === pathname))
    )
      return missing()
    const asset = await platform.mediaStore.getMediaByPublicUrl?.(pathname)
    if (!asset || asset.articleSlug !== article.slug || !platform.mediaStore.readMedia) return missing()
    const inline = /^(?:image\/(?:png|jpeg|webp|gif|avif)|video\/mp4|audio\/mpeg)$/.test(asset.contentType)
    const responseHeaders = {
      ...headers,
      'Content-Type': asset.contentType,
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${asset.fileName.replace(/[^a-zA-Z0-9_.-]/g, '_')}"`,
    }
    if (request.method === 'HEAD') return new Response(null, { headers: responseHeaders })
    const bytes = await platform.mediaStore.readMedia(asset)
    if (bytes.byteLength > PUBLICATION_MEDIA_LIMIT)
      throw new PublicationApiError(413, 'payload_too_large', 'Stored media exceeds delivery limit.')
    return new Response(new Uint8Array(bytes), { headers: responseHeaders })
  }
}
