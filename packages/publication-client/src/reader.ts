import type { PublicationAttachment } from './index'

/** Public data only. This entry has no Node, DOM, React or engine runtime imports. */
export type PublicationCard = {
  slug: string
  title: string
  subtitle: string
  description: string
  publishedAt: string
  updatedAt: string
  readingMinutes: number
  image?: string
  authors: string[]
  category: string | null
  tags: string[]
  collections: string[]
  featured: boolean
}

export interface PublicationCatalog {
  articles: PublicationCard[]
  total: number
  offset: number
  limit: number
  tags: string[]
  categories: string[]
  collections: string[]
}

export interface PublishedArticle {
  id: string
  slug: string
  title: string
  contentMarkdown: string
  metadata: { publishedAt?: string; attachments: PublicationAttachment[] }
  tags: string[]
  category: string | null
  status: 'published'
  createdAt: string
  updatedAt: string
}

export type PublicationReaderOptions = {
  /** Public website origin, for example https://journal.example. Required outside a browser. */
  origin?: string
  /** Defaults to /content on the website. Use '' with the standalone published feed. */
  feedPath?: string
  /** Optional public website for links if origin points at the feed. */
  siteUrl?: string
  fetch?: typeof globalThis.fetch
}
export type PublicationCatalogQuery = {
  search?: string
  tag?: string
  author?: string
  category?: string
  collection?: string
  exclude?: string
  sort?: 'recent' | 'featured'
  limit?: number
  offset?: number
  page?: number
  signal?: AbortSignal
}

export class PublicationReaderError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message)
    this.name = 'PublicationReaderError'
  }
}

function originOf(value: string | undefined) {
  if (!value) throw new TypeError('Set a public publication origin for server or native reads.')
  const url = new URL(value)
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  )
    throw new TypeError('Expected a public HTTP(S) origin without a path, query or credentials.')
  return url.origin
}
function slugPath(slug: string) {
  if (!/^[a-zA-Z0-9_-]+$/.test(slug)) throw new TypeError('Invalid publication slug.')
  return '/publications/' + encodeURIComponent(slug)
}
function catalogSearch(query: PublicationCatalogQuery) {
  const args = new URLSearchParams()
  for (const key of [
    'search',
    'tag',
    'category',
    'author',
    'collection',
    'sort',
    'exclude',
    'limit',
    'offset',
    'page',
  ] as const) {
    const value = query[key]
    if (value !== undefined && String(value).trim()) args.set(key === 'search' ? 'q' : key, String(value))
  }
  return args.toString() ? '?' + args : ''
}

export function createPublicationReader(options: PublicationReaderOptions = {}) {
  const origin = originOf(options.origin ?? globalThis.location?.origin)
  const site = options.siteUrl ? originOf(options.siteUrl) : origin
  const path = (options.feedPath ?? '/content').replace(/\/+$/, '')
  if (path && !/^(?:\/[\w-]+)+$/.test(path)) throw new TypeError('Invalid published feed path.')
  const transport = options.fetch || globalThis.fetch
  const articleUrl = (slug: string) => site + slugPath(slug)
  async function get(url: string, signal?: AbortSignal, markdown = false) {
    const res = await transport(url, {
      method: 'GET',
      credentials: 'omit',
      signal,
      headers: { Accept: markdown ? 'text/markdown' : 'application/json' },
    })
    if (!res.ok)
      throw new PublicationReaderError(
        res.status,
        res.status === 404 ? 'This publication is unavailable.' : 'The publication service is unavailable.',
      )
    if (
      !res.headers
        .get('content-type')
        ?.toLowerCase()
        .startsWith(markdown ? 'text/markdown' : 'application/json')
    )
      throw new PublicationReaderError(
        502,
        'Expected a publication response. Check the website origin and feed path.',
      )
    return res
  }
  return {
    origin,
    site,
    articleUrl,
    markdownUrl: (slug: string) => articleUrl(slug) + '.md',
    directoryUrl: (query: PublicationCatalogQuery = {}) => site + '/publications' + catalogSearch(query),
    /** Resolve managed media, images and public links, including relative article links. */
    resolveUrl(value: string, slug?: string) {
      const url = new URL(value, slug ? articleUrl(slug) : site + '/')
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
        throw new TypeError('Expected an HTTP(S) link.')
      return url.href
    },
    async listArticles(query: PublicationCatalogQuery = {}): Promise<PublicationCatalog> {
      const res = await get(origin + path + '/articles' + catalogSearch(query), query.signal)
      const result = (await res.json()) as PublicationCatalog
      if (
        !Array.isArray(result?.articles) ||
        !Number.isInteger(result.total) ||
        !Number.isInteger(result.limit) ||
        !Number.isInteger(result.offset) ||
        result.articles.some((card) => !card.slug || !card.title || 'contentMarkdown' in card)
      )
        throw new PublicationReaderError(502, 'Expected the published catalog. Check the feed version.')
      return result
    },
    async getArticle(
      slug: string,
      init: { signal?: AbortSignal } = {},
    ): Promise<{ article: PublishedArticle; card: PublicationCard }> {
      slugPath(slug)
      const res = await get(origin + path + '/articles/' + encodeURIComponent(slug), init.signal)
      const result = (await res.json()) as { article: PublishedArticle; card: PublicationCard }
      if (
        result?.article?.status !== 'published' ||
        result.article.slug !== slug ||
        typeof result.article.contentMarkdown !== 'string' ||
        result.card?.slug !== slug
      )
        throw new PublicationReaderError(502, 'Expected a published article matching this slug.')
      return result
    },
    async getMarkdown(slug: string, init: { signal?: AbortSignal } = {}): Promise<string> {
      const res = await get(articleUrl(slug) + '.md', init.signal, true)
      return res.text()
    },
  }
}

export type PublicationReader = ReturnType<typeof createPublicationReader>
