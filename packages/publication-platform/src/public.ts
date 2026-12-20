import {
  publicationCard,
  parseCatalogQuery,
  readCatalog,
  readLocations,
  publicationDate,
  type PublicationCatalog,
  type CatalogQuery,
} from './catalog'
import { formatArticleFrontmatter, parseArticleFrontmatter } from './frontmatter'
import { publicationMarkdownWithAttachments, getPublicationAttachments } from './attachments'
import { createPublishedMediaFetchHandler } from './published-media'
import type { MediaStore } from './types'
import type { PublicationArticleRecord, PublicationStore } from './types'

export type PublicPublicationMetadata = {
  title: string
  description: string
  canonicalUrl: string
  markdownUrl: string
  authors: string[]
  image?: string
  publishedAt: string
  modifiedAt: string
}

export type PublicPublicationOptions = {
  store: Pick<PublicationStore, 'getArticleByIdentifier' | 'listArticles' | 'listCatalog' | 'listSitemap'>
  siteUrl: string
  siteName?: string
  description?: string
  pageSize?: number
  redirects?: Record<string, string>
  socialImage?: (article: PublicationArticleRecord) => string
  includeBootstrap?: boolean
  renderCatalog?: (page: PublicationCatalog, query: CatalogQuery) => string | Promise<string>
  favicon?: string
  mediaStore?: MediaStore
  publicationsPath?: string
  /** Trusted host markup, such as stylesheet and module-script tags. */
  headHtml?: string
  renderArticle?: (
    article: PublicationArticleRecord,
    metadata: PublicPublicationMetadata,
  ) => string | Promise<string>
  renderDirectory?: (articles: PublicationArticleRecord[]) => string | Promise<string>
}

/** A capability-limited JSON feed for a separate reader website. Never uses auth. */
export function publicArticle(article: PublicationArticleRecord): PublicationArticleRecord {
  const { publishedAt } = article.metadata
  return {
    ...article,
    metadata: {
      attachments: getPublicationAttachments(article),
      ...(typeof publishedAt === 'string' ? { publishedAt } : {}),
    },
  }
}

export function createPublishedPublicationFetchHandler(store: PublicPublicationOptions['store']) {
  return async (request: Request): Promise<Response> => {
    const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
    const json = (body: unknown, status = 200) => Response.json(body, { status, headers })
    if (!['GET', 'HEAD'].includes(request.method))
      return new Response('Read-only published feed', {
        status: 405,
        headers: { ...headers, Allow: 'GET, HEAD' },
      })
    let result: Response
    try {
      const url = new URL(request.url)
      if (url.pathname === '/articles') {
        result = json(await readCatalog(store, parseCatalogQuery(url.searchParams)))
      } else if (url.pathname === '/locations') {
        const offset = parseCatalogQuery(url.searchParams).offset
        result = json({ locations: await readLocations(store, offset, 500) })
      } else {
        const match = /^\/articles\/([^/]+)$/.exec(url.pathname)
        const slug = match ? decodeURIComponent(match[1]) : null
        const article = slug ? await store.getArticleByIdentifier(slug) : null
        result =
          article?.status === 'published' && article.slug === slug
            ? json({ article: publicArticle(article), card:publicationCard(article) })
            : json({ error: 'Not found' }, 404)
      }
    } catch (error) {
      result =
        error instanceof URIError
          ? json({ error: 'Not found' }, 404)
          : json({ error: 'Published content unavailable' }, 503)
    }
    return request.method === 'HEAD'
      ? new Response(null, { status: result.status, headers: result.headers })
      : result
  }
}

export function escapePublicationHtml(value: string) {
  return value.replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!,
  )
}

export function serializePublicPublicationData(value: unknown) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

function httpUrl(value: string, base: string) {
  try {
    const url = new URL(value, base)
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : undefined
  } catch {
    return undefined
  }
}

export function getPublicPublicationMetadata(
  article: PublicationArticleRecord,
  siteUrl: string,
  publicationsPath = '/publications',
): PublicPublicationMetadata {
  const { frontmatter } = parseArticleFrontmatter(article.contentMarkdown)
  const text = (key: string) => (typeof frontmatter[key] === 'string' ? (frontmatter[key] as string) : '')
  const articleUrl = new URL(`${publicationsPath}/${encodeURIComponent(article.slug)}`, siteUrl).href
  const authorValue = frontmatter.authors
  const published = text('published')
  return {
    title: text('title') || article.title,
    description: publicationCard(article).description || article.title,
    canonicalUrl: httpUrl(text('canonicalUrl') || articleUrl, siteUrl) || articleUrl,
    markdownUrl: `${articleUrl}.md`,
    authors: Array.isArray(authorValue) ? authorValue : typeof authorValue === 'string' ? [authorValue] : [],
    image:
      text('heroImage') || text('imageUrl')
        ? httpUrl(text('heroImage') || text('imageUrl'), articleUrl)
        : undefined,
    publishedAt: publicationDate(article, published),
    modifiedAt: article.updatedAt,
  }
}

export function getPublicPublicationMarkdown(
  article: PublicationArticleRecord,
  metadata: PublicPublicationMetadata,
) {
  const { frontmatter, body } = parseArticleFrontmatter(publicationMarkdownWithAttachments(article))
  const absolute = (url: string) =>
    url.startsWith('#') ? url : httpUrl(url, metadata.markdownUrl.slice(0, -3)) || url
  // Preserve prose/code; normalize Markdown link/image targets, reference targets
  // and publication media-directive URLs for an independently fetched document.
  const markdown = body
    .split(/(`{3,}[\s\S]*?`{3,}|~{3,}[\s\S]*?~{3,}|`+[^`]*`+)/g)
    .map((part, index) =>
      index % 2
        ? part
        : part
            .replace(
              /(!?\[[^\]\n]*\]\()([^\s)]+)([^)\n]*\))/g,
              (_all, before, url, after) => `${before}${absolute(url)}${after}`,
            )
            .replace(/^(\s*\[[^\]\n]+\]:\s*)(\S+)/gm, (_all, before, url) => `${before}${absolute(url)}`)
            .replace(/\b(src|href|url|poster)="([^"]+)"/g, (_all, key, url) => `${key}="${absolute(url)}"`),
    )
    .join('')
  return `${formatArticleFrontmatter(
    {
      ...frontmatter,
      title: metadata.title,
      authors: metadata.authors,
      canonicalUrl: metadata.canonicalUrl,
      published: metadata.publishedAt,
      revised: metadata.modifiedAt,
    },
    markdown,
  )}\n`
}

/** Public GET/HEAD delivery. Cookies and API tokens never grant draft access. */
export function createPublicPublicationFetchHandler(options: PublicPublicationOptions) {
  const site = new URL(options.siteUrl)
  if (
    !['http:', 'https:'].includes(site.protocol) ||
    site.username ||
    site.password ||
    site.pathname !== '/' ||
    site.search ||
    site.hash
  ) {
    throw new Error('siteUrl must be an absolute HTTP(S) origin without credentials or a path.')
  }
  const basePath = `/${(options.publicationsPath || '/publications').replace(/^\/+|\/+$/g, '')}`
  const directoryUrl = new URL(basePath, site).href
  const siteName = options.siteName || 'Publication MCP Studio'
  const escape = escapePublicationHtml

  function document(title: string, head: string, body: string, data?: unknown) {
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="icon" href="${escape(options.favicon || '/favicon.svg')}"><title>${escape(title)}</title><link rel="alternate" type="application/rss+xml" href="/feed.xml"><link rel="alternate" type="application/feed+json" href="/feed.json">${head}${options.headHtml || ''}</head><body><div id="root">${body}</div>${options.includeBootstrap && data ? `<script id="publication-data" type="application/json">${serializePublicPublicationData(data)}</script>` : ''}</body></html>`
  }

  return async function publicPublicationHandler(request: Request): Promise<Response | null> {
    const path = new URL(request.url).pathname.replace(/\/$/, '') || '/'
    if (options.mediaStore && path.startsWith('/__publication-')) {
      try {
        return await createPublishedMediaFetchHandler({
          publicationStore: options.store as PublicationStore,
          mediaStore: options.mediaStore,
        })(request)
      } catch {
        return new Response('Media unavailable', { status: 503, headers: { 'Cache-Control': 'no-store' } })
      }
    }
    const isDirectory = path === basePath
    const isDiscovery = ['/sitemap.xml', '/robots.txt', '/feed.xml', '/feed.json'].includes(path)
    if (!isDirectory && !isDiscovery && !path.startsWith(`${basePath}/`)) return null
    const respond = (body: string, type: string, status = 200, extra: Record<string, string> = {}) =>
      new Response(request.method === 'HEAD' ? null : body, {
        status,
        headers: {
          'content-type': `${type}; charset=utf-8`,
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          ...extra,
        },
      })
    if (!['GET', 'HEAD'].includes(request.method))
      return respond('Method not allowed', 'text/plain', 405, { allow: 'GET, HEAD' })
    const notFound = () =>
      respond(
        document(
          'Publication not found',
          '<meta name="robots" content="noindex, nofollow">',
          `<main class="missing"><h1>Publication not found</h1><a href="${escape(basePath)}">Browse publications</a></main>`,
        ),
        'text/html',
        404,
        { 'x-robots-tag': 'noindex, nofollow' },
      )
    try {
      if (path === '/robots.txt') {
        return respond(
          `User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /api/\nSitemap: ${new URL('/sitemap.xml', site).href}\n`,
          'text/plain',
        )
      }
      if (path === '/sitemap.xml') {
        const entries = [`<url><loc>${escape(directoryUrl)}</loc></url>`]
        const seen = new Set<string>()
        for (let offset = 0; ; offset += 500) {
          const page = await readLocations(options.store, offset, 500)
          for (const { slug, updatedAt } of page) {
            if (seen.has(slug)) throw new Error('Unstable sitemap order.')
            seen.add(slug)
            const loc = new URL(`${basePath}/${encodeURIComponent(slug)}`, site).href
            const lastmod = Number.isFinite(Date.parse(updatedAt))
              ? `<lastmod>${new Date(updatedAt).toISOString()}</lastmod>`
              : ''
            entries.push(`<url><loc>${escape(loc)}</loc>${lastmod}</url>`)
          }
          if (page.length < 500) break
        }
        return respond(
          `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries.join('')}</urlset>`,
          'application/xml',
        )
      }
      if (path === '/feed.xml' || path === '/feed.json') {
        const { articles } = await readCatalog(options.store, { offset: 0, limit: 25, recent: true })
        const items = articles.map((card) => {
          const url = new URL(`${basePath}/${encodeURIComponent(card.slug)}`, site).href
          return {
            id: url,
            url,
            title: card.title,
            content_text: card.description || card.title,
            date_published: card.publishedAt,
            date_modified: card.updatedAt,
            authors: card.authors.map((name) => ({ name })),
            tags: card.tags,
            image: card.image ? httpUrl(card.image, url) : undefined,
          }
        })
        if (path === '/feed.json')
          return respond(
            JSON.stringify({
              version: 'https://jsonfeed.org/version/1.1',
              title: siteName,
              home_page_url: directoryUrl,
              feed_url: new URL(path, site).href,
              items,
            }),
            'application/feed+json',
          )
        const list = items
          .map(
            (item) =>
              `<item><title>${escape(item.title)}</title><link>${escape(item.url)}</link><guid>${escape(item.url)}</guid><pubDate>${new Date(item.date_published).toUTCString()}</pubDate><description>${escape(item.content_text)}</description></item>`,
          )
          .join('')
        return respond(
          `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>${escape(siteName)}</title><link>${escape(directoryUrl)}</link><description>${escape(options.description || siteName)}</description>${list}</channel></rss>`,
          'application/rss+xml',
        )
      }
      if (isDirectory) {
        const requestUrl = new URL(request.url)
        const query = parseCatalogQuery(requestUrl.searchParams, options.pageSize || 12)
        const catalog = await readCatalog(options.store, query)
        const params = new URLSearchParams()
        if (query.search) params.set('q', query.search)
        for (const field of ['author', 'category', 'tag', 'collection'] as const)
          if (query[field]) params.set(field, query[field]!)
        if (query.offset) params.set('page', String(Math.floor(query.offset / query.limit) + 1))
        if (query.limit !== (options.pageSize || 12)) params.set('limit', String(query.limit))
        if (query.recent) params.set('sort', 'recent')
        const canonical = directoryUrl + (params.size ? '?' + params : '')
        const title =
          query.author ||
          query.category ||
          query.tag ||
          query.collection ||
          (query.search ? 'Search results' : 'Publications')
        const description = options.description || 'Browse published articles.'
        let body: string
        if (options.renderCatalog) body = await options.renderCatalog(catalog, query)
        else if (options.renderDirectory) {
          const records = await Promise.all(
            catalog.articles.map((card) => options.store.getArticleByIdentifier(card.slug)),
          )
          body = await options.renderDirectory(
            records.filter((row): row is PublicationArticleRecord => row?.status === 'published'),
          )
        } else {
          const pageLink = (offset: number, label: string) => {
            const next = new URL(canonical)
            next.searchParams.set('page', String(Math.floor(offset / query.limit) + 1))
            return `<a href="${escape(next.href)}">${label}</a>`
          }
          body = `<main><h1>${escape(title)}</h1><ul>${catalog.articles.map((card) => `<li><a href="${escape(basePath + '/' + encodeURIComponent(card.slug))}">${escape(card.title)}</a></li>`).join('')}</ul>${query.offset ? pageLink(Math.max(0, query.offset - query.limit), 'Previous') : ''} ${query.offset + query.limit < catalog.total ? pageLink(query.offset + query.limit, 'Next') : ''}</main>`
        }
        return respond(
          document(
            title === siteName ? title : `${title} | ${siteName}`,
            `<link rel="canonical" href="${escape(canonical)}"><meta name="description" content="${escape(description)}">${query.search ? '<meta name="robots" content="noindex, follow">' : ''}`,
            body,
            { kind: 'directory', ...catalog },
          ),
          'text/html',
        )
      }
      const rawPath = path.slice(basePath.length + 1)
      const markdown = rawPath.endsWith('.md') || rawPath.endsWith('/raw')
      const slug = decodeURIComponent(markdown ? rawPath.replace(/(?:\.md|\/raw)$/, '') : rawPath)
      if (!slug || slug.includes('/') || slug.includes('\\')) return notFound()
      const record = await options.store.getArticleByIdentifier(slug)
      if (!record && options.redirects && Object.hasOwn(options.redirects, slug)) {
        const target = options.redirects[slug]
        const redirected = await options.store.getArticleByIdentifier(target)
        if (redirected?.status === 'published' && redirected.slug === target)
          return respond('', 'text/plain', 308, {
            location: new URL(basePath + '/' + encodeURIComponent(target) + (markdown ? '.md' : ''), site)
              .href,
          })
      }
      if (!record || record.status !== 'published' || record.slug !== slug) return notFound()
      const article = publicArticle(record)
      const meta = getPublicPublicationMetadata(article, site.href, basePath)
      if (!meta.image && options.socialImage) meta.image = httpUrl(options.socialImage(article), site.href)
      if (markdown)
        return respond(getPublicPublicationMarkdown(article, meta), 'text/markdown', 200, {
          'content-disposition': `inline; filename*=UTF-8''${encodeURIComponent(article.slug)}.md`,
          link: `<${meta.canonicalUrl}>; rel="canonical"`,
          'x-robots-tag': 'noindex',
        })
      const data = {
        '@context': 'https://schema.org',
        '@type': 'Article',
        headline: meta.title,
        description: meta.description,
        url: meta.canonicalUrl,
        datePublished: meta.publishedAt,
        dateModified: meta.modifiedAt,
        author: meta.authors.map((name) => ({ '@type': 'Person', name })),
        image: meta.image,
        encoding: { '@type': 'MediaObject', encodingFormat: 'text/markdown', contentUrl: meta.markdownUrl },
        associatedMedia: getPublicationAttachments(article).map((asset) => ({
          '@type': 'MediaObject',
          name: asset.label,
          description: asset.description,
          encodingFormat: asset.contentType,
          contentUrl: new URL(asset.url, site).href,
        })),
      }
      const head =
        `<meta name="description" content="${escape(meta.description)}"><link rel="canonical" href="${escape(meta.canonicalUrl)}"><link rel="alternate" type="text/markdown" href="${escape(meta.markdownUrl)}">` +
        `<meta property="og:type" content="article"><meta property="og:title" content="${escape(meta.title)}"><meta property="og:description" content="${escape(meta.description)}"><meta property="og:url" content="${escape(meta.canonicalUrl)}">` +
        `<meta property="article:published_time" content="${escape(meta.publishedAt)}"><meta property="article:modified_time" content="${escape(meta.modifiedAt)}">` +
        `<meta name="twitter:card" content="${meta.image ? 'summary_large_image' : 'summary'}"><meta name="twitter:title" content="${escape(meta.title)}"><meta name="twitter:description" content="${escape(meta.description)}">` +
        (meta.image
          ? `<meta property="og:image" content="${escape(meta.image)}"><meta name="twitter:image" content="${escape(meta.image)}">`
          : '') +
        `<script type="application/ld+json">${serializePublicPublicationData(data)}</script>`
      const body = options.renderArticle
        ? await options.renderArticle(article, meta)
        : `<main><article><h1>${escape(meta.title)}</h1><pre>${escape(parseArticleFrontmatter(publicationMarkdownWithAttachments(article)).body)}</pre><a href="${escape(meta.markdownUrl)}">Read Markdown</a></article></main>`
      return respond(
        document(`${meta.title} | ${siteName}`, head, body, { kind: 'article', article }),
        'text/html',
        200,
        {
          link: `<${meta.markdownUrl}>; rel="alternate"; type="text/markdown"`,
        },
      )
    } catch (error) {
      if (error instanceof URIError) return notFound()
      // Fail closed on store/render errors; never expose internal exceptions.
      return respond('Publication temporarily unavailable', 'text/plain', 503, { 'x-robots-tag': 'noindex' })
    }
  }
}
