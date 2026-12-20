import { diffLines } from 'diff'
import { Marked } from 'marked'
import sanitize from 'sanitize-html'
import {
  editorialAction,
  editorialScope,
  openSharedReview,
  sharedFeedback,
  type EditorialOptions,
} from './editorial'
import { reviewCss, reviewHtml, reviewJs } from './review-page'
import { visibleReview } from './review-state'
import { getPublicationAttachments, publicationMarkdownWithAttachments } from './attachments'
import { publicationCard } from './catalog'
import { parseArticleFrontmatter } from './frontmatter'
import { readPublicationJson } from './limits'
import { PublicationApiError } from './errors'
import { escapePublicationHtml } from './public'
import type { PublicationAuthContext, PublicationPlatform, PublicationArticleRecord } from './types'
import type { PublicationTokenScope } from './token-scopes'

const markdown = new Marked({ renderer: { html: ({ text }) => escapePublicationHtml(text) } })
const managed = /^\/__publication-(?:assets|local\/media)\/[\w-]+\/[\w.-]+$/
function previewHtml(body: string) {
  return sanitize(markdown.parse(body, { async: false }), {
    allowedTags: [
      'p',
      'strong',
      'em',
      'del',
      'pre',
      'code',
      'hr',
      'img',
      'a',
      'ul',
      'ol',
      'li',
      'br',
      'blockquote',
      'h1',
      'h2',
      'h3',
      'h4',
      'h5',
      'h6',
      'table',
      'thead',
      'tbody',
      'tr',
      'td',
      'th',
      'sup',
      'sub',
    ],
    allowedAttributes: { a: ['href', 'rel', 'target', 'data-file'], img: ['alt', 'data-file'] },
    allowedSchemes: ['https', 'http', 'mailto'],
    allowProtocolRelative: false,
    transformTags: {
      a: (_tag, a) => {
        const target: Record<string, string> = {}
        if (managed.test(a.href)) target['data-file'] = a.href
        else if (/^(?:https?:\/\/|mailto:)/i.test(a.href))
          Object.assign(target, { href: a.href, target: '_blank', rel: 'noreferrer noopener' })
        return { tagName: 'a', attribs: target }
      },
      img: (_tag, a) => {
        const attrs: Record<string, string> = { alt: a.alt || '' }
        if (managed.test(a.src)) attrs['data-file'] = a.src
        return { tagName: 'img', attribs: attrs }
      },
    },
  })
}

async function comparison(platform: PublicationPlatform, article: PublicationArticleRecord) {
  const id = (article.metadata.publicationRevision as { articleId?: string } | undefined)?.articleId
  const original = id ? await platform.publicationStore.getArticleByIdentifier(id) : null
  const before = original?.status === 'published' ? publicationMarkdownWithAttachments(original) : ''
  const after = publicationMarkdownWithAttachments(article)
  const changes =
    before === after
      ? []
      : (diffLines(before, after, { maxEditLength: 500, timeout: 100 }) ?? [
          { removed: true, value: before },
          { added: true, value: after },
        ])
  return {
    comparison: before ? 'Compared with the current public edition.' : 'New article. All text is new.',
    changes,
  }
}
export type ReviewRouteOptions = EditorialOptions & {
  platform: PublicationPlatform
  authenticate: (scopes: PublicationTokenScope[]) => Promise<PublicationAuthContext>
}
export async function handleReviewRequest(request: Request, route: string, options: ReviewRouteOptions) {
  const headers = {
    'Cache-Control': 'no-store, private',
    'X-Robots-Tag': 'noindex, nofollow',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy':
      "default-src 'none'; script-src 'self'; style-src 'self'; img-src blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  }
  const json = (body: unknown, status = 200) => Response.json(body, { status, headers })
  const file = (text: string, type: string) =>
    new Response(request.method === 'HEAD' ? null : text, {
      headers: { ...headers, 'Content-Type': type + '; charset=utf-8' },
    })
  const platform = options.platform
  try {
    if (['GET', 'HEAD'].includes(request.method)) {
      if (route === '/review') return file(reviewHtml, 'text/html')
      if (route === '/review.css') return file(reviewCss, 'text/css')
      if (route === '/review.js') return file(reviewJs, 'text/javascript')
    }
    const action = /^\/reviews\/([a-z_]+)$/.exec(route)?.[1]
    if (request.method === 'POST' && action && editorialScope(action)) {
      const actor = await options.authenticate(['articles:read', editorialScope(action)!])
      const data = await editorialAction(platform, action, await readPublicationJson(request), actor, options)
      return json(data)
    }
    if (request.method !== 'POST' || !['/review/feedback', '/review/file', '/review/details'].includes(route))
      return json({ error: 'Not found', code: 'not_found' }, 404)
    const key = /^Review ([\w-]{43})$/.exec(request.headers.get('authorization') || '')?.[1]
    if (!key) return json({ error: 'Open the full private review link.', code: 'review_link_required' }, 401)
    const body = await readPublicationJson(request)
    const id = typeof body.identifier === 'string' ? body.identifier : ''
    if (route === '/review/feedback') return json(await sharedFeedback(platform, id, key, body, options))
    const { article, review } = await openSharedReview(platform, id, key, options)
    if (route === '/review/file') {
      const url = typeof body.url === 'string' ? body.url : ''
      const targetId = (article.metadata.publicationRevision as { articleId?: string } | undefined)?.articleId
      const owner = targetId ? await platform.publicationStore.getArticleByIdentifier(targetId) : article
      const referenced =
        getPublicationAttachments(article).some((item) => item.url === url) ||
        (
          article.contentMarkdown.match(/\/__publication-(?:assets|local\/media)\/[\w-]+\/[\w.-]+/g) ||
          ([] as string[])
        ).includes(url)
      if (!referenced || !managed.test(url) || !owner) return json({ error: 'File unavailable' }, 404)
      const asset = await platform.mediaStore.getMediaByPublicUrl?.(url)
      if (!asset || asset.articleSlug !== owner.slug || !platform.mediaStore.readMedia)
        return json({ error: 'File unavailable' }, 404)
      const type = /^image\/(?:png|webp|avif|gif|jpeg)$/.test(asset.contentType)
        ? asset.contentType
        : 'application/octet-stream'
      return new Response(new Uint8Array(await platform.mediaStore.readMedia(asset)), {
        headers: { ...headers, 'Content-Type': type, 'Content-Disposition': 'attachment' },
      })
    }
    const card = publicationCard(article)
    const source = publicationMarkdownWithAttachments(article)
    const { frontmatter, body: prose } = parseArticleFrontmatter(source)
    return json({
      title: card.title,
      authors: card.authors,
      abstract: frontmatter.abstract || card.subtitle,
      markdown: source,
      html: previewHtml(prose),
      review: visibleReview(review),
      ...(await comparison(platform, article)),
    })
  } catch (error) {
    if (error instanceof PublicationApiError && error.status < 500)
      return json({ error: error.message, code: error.code }, error.status)
    return json({ error: 'Review service unavailable.', code: 'review_unavailable' }, 503)
  }
}
