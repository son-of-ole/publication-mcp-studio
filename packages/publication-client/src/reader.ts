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
const validSlug = (value: unknown) => typeof value === 'string' && /^[a-zA-Z0-9_-]+$/.test(value)
const strings = (value: unknown) => Array.isArray(value) && value.every((item) => typeof item === 'string')
const count = (value: number) => Number.isSafeInteger(value) && value >= 0
const timestamp = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value))

// Check the fields consumed by native views before returning a successful response.
// A proxy serving stale or partial JSON should become a retryable reader error.
function validCard(card: PublicationCard) {
  return (
    card &&
    typeof card === 'object' &&
    !('contentMarkdown' in card) &&
    validSlug(card.slug) &&
    typeof card.title === 'string' &&
    Boolean(card.title.trim()) &&
    typeof card.description === 'string' &&
    typeof card.subtitle === 'string' &&
    timestamp(card.publishedAt) &&
    timestamp(card.updatedAt) &&
    count(card.readingMinutes) &&
    (card.image === undefined || typeof card.image === 'string') &&
    (card.category === null || typeof card.category === 'string') &&
    strings(card.authors) &&
    strings(card.tags) &&
    strings(card.collections) &&
    typeof card.featured === 'boolean'
  )
}

function validAttachment(file: PublicationAttachment) {
  return (
    file &&
    typeof file === 'object' &&
    typeof file.id === 'string' &&
    typeof file.url === 'string' &&
    typeof file.fileName === 'string' &&
    typeof file.contentType === 'string' &&
    (file.sizeBytes === null || count(file.sizeBytes)) &&
    ['image', 'video', 'audio', 'document', 'other'].includes(file.kind) &&
    typeof file.label === 'string' &&
    typeof file.description === 'string' &&
    (file.textContent === undefined || typeof file.textContent === 'string')
  )
}

function validArticle(article: PublishedArticle, slug: string) {
  return (
    article?.status === 'published' &&
    article.slug === slug &&
    typeof article.id === 'string' &&
    typeof article.title === 'string' &&
    typeof article.contentMarkdown === 'string' &&
    strings(article.tags) &&
    (article.category === null || typeof article.category === 'string') &&
    timestamp(article.createdAt) &&
    timestamp(article.updatedAt) &&
    Array.isArray(article.metadata?.attachments) &&
    article.metadata.attachments.every(validAttachment) &&
    (article.metadata.publishedAt === undefined || timestamp(article.metadata.publishedAt))
  )
}

async function readJson<T>(response: Response): Promise<T> {
  try {
    return (await response.json()) as T
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    throw new PublicationReaderError(502, 'Expected valid JSON from the publication service.')
  }
}

function slugPath(slug: string) {
  if (!validSlug(slug)) throw new TypeError('Invalid publication slug.')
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
      const result = await readJson<PublicationCatalog>(res)
      if (
        !Array.isArray(result?.articles) ||
        !count(result.total) ||
        !count(result.limit) ||
        !count(result.offset) ||
        !strings(result.tags) ||
        !strings(result.collections) ||
        !strings(result.categories) ||
        !result.articles.every(validCard)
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
      const result = await readJson<{ article: PublishedArticle; card: PublicationCard }>(res)
      if (!validArticle(result?.article, slug) || !validCard(result.card) || result.card.slug !== slug)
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
