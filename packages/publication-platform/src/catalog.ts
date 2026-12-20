import { parseArticleFrontmatter } from './frontmatter'
import type { PublicationArticleRecord, PublicationStore } from './types'

export type PublicationLocation = { slug: string; updatedAt: string }
export type PublicationCard = PublicationLocation & {
  title: string
  subtitle: string
  description: string
  publishedAt: string
  readingMinutes: number
  image?: string
  authors: string[]
  category: string | null
  tags: string[]
  collections: string[]
  featured: boolean
}
export type CatalogQuery = {
  offset: number
  limit: number
  search?: string
  category?: string
  tag?: string
  author?: string
  collection?: string
  exclude?: string
  recent?: boolean
}
export type PublicationCatalog = {
  articles: PublicationCard[]
  total: number
  offset: number
  limit: number
  tags: string[]
  categories: string[]
  collections: string[]
}
type CatalogStore = Pick<PublicationStore, 'listArticles' | 'listCatalog' | 'listSitemap'>

export function publicationDate(article: PublicationArticleRecord, date?: string) {
  const stamp = typeof article.metadata.publishedAt === 'string' ? article.metadata.publishedAt : ''
  const valid = (value?: string) =>
    value && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : ''
  // An explicitly backdated article keeps its calendar date. Preserve the first
  // publication time for same-day ordering when the date comes from the engine.
  return (
    (date && date === stamp.slice(0, 10) ? valid(stamp) : valid(date)) ||
    valid(stamp) ||
    valid(article.createdAt) ||
    new Date(0).toISOString()
  )
}

export function publicationCard(article: PublicationArticleRecord): PublicationCard {
  const { frontmatter, body } = parseArticleFrontmatter(article.contentMarkdown)
  const text = (key: string) => (typeof frontmatter[key] === 'string' ? frontmatter[key].trim() : '')
  const list = (key: string, fallback: string[] = []) => {
    const value = frontmatter[key] ?? fallback
    const entries = Array.isArray(value) ? value : [value]
    return [...new Set(entries.map((v) => v.trim().slice(0, 100)).filter(Boolean))].slice(0, 24)
  }
  // Only prose from the opening paragraph belongs in cards, social metadata and feeds.
  const prose = body
    .replace(/^(?:```|~~~)[^\n]*\n[\s\S]*?^(?:```|~~~)[^\n]*$/gm, '')
    .replace(/^\$\$[\s\S]*?^\$\$\s*$/gm, '')
    .split(/\r?\n\s*\r?\n/)
    .map((part) =>
      part
        .replace(/^\s*(?:#{1,6}\s|::|\||---|!\[|<|```|~~~).*$/gm, '')
        .replace(/\[([^\]\n]+)\]\([^)]+\)/g, '$1')
        .replace(/\$([^$\n]+)\$/g, '$1')
        .replace(/[#*`_>]/g, '')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter(Boolean)
  const lead = text('abstract') || text('description') || text('subtitle') || prose[0] || ''
  return {
    slug: article.slug,
    title: (text('title') || article.title).slice(0, 400),
    subtitle: text('subtitle').slice(0, 300),
    description: lead.length > 260 ? lead.slice(0, 257).replace(/\s+\S*$/, '') + '…' : lead,
    publishedAt: publicationDate(article, text('published')),
    updatedAt: article.updatedAt,
    readingMinutes: Math.max(1, Math.ceil((body.match(/\S+/g)?.length || 0) / 225)),
    image: (text('heroImage') || text('imageUrl')).slice(0, 2048) || undefined,
    authors: list('authors'),
    category: (text('publicationLabel') || article.category || text('category') || '').slice(0, 100) || null,
    tags: list('tags', article.tags),
    collections: list('collections'),
    featured: text('featured').toLowerCase() === 'true',
  }
}

export function parseCatalogQuery(search: URLSearchParams, defaultLimit = 12): CatalogQuery {
  const integer = (key: string, fallback: number, min: number, max: number) => {
    const value = Number(search.get(key) ?? fallback)
    return Number.isSafeInteger(value) ? Math.min(max, Math.max(min, value)) : fallback
  }
  const limit = integer('limit', defaultLimit, 1, 100)
  const page = integer('page', 1, 1, 1_000_000)
  const value = (key: string) => search.get(key)?.trim().slice(0, 150) || undefined
  return {
    limit,
    offset: integer('offset', (page - 1) * limit, 0, 100_000_000),
    search: value('q') || value('search'),
    author: value('author'),
    tag: value('tag'),
    category: value('category'),
    collection: value('collection'),
    exclude: value('exclude'),
    recent: value('sort') === 'recent',
  }
}

export function filterCatalog(cards: PublicationCard[], query: CatalogQuery): PublicationCatalog {
  const terms = query.search?.toLowerCase()
  const unique = (items: string[]) => [...new Set(items)].sort().slice(0, 60)
  const matches = cards
    .filter((card) => {
      if (
        card.slug === query.exclude ||
        (query.tag && !card.tags.includes(query.tag)) ||
        (query.author && !card.authors.includes(query.author)) ||
        (query.category && card.category !== query.category) ||
        (query.collection && !card.collections.includes(query.collection))
      )
        return false
      if (!terms) return true
      return [
        card.title,
        card.subtitle,
        card.description,
        card.category,
        ...card.authors,
        ...card.collections,
        ...card.tags,
      ]
        .join(' ')
        .toLowerCase()
        .includes(terms)
    })
    .sort(
      (a, b) =>
        (!query.recent && Number(b.featured) - Number(a.featured)) ||
        b.publishedAt.localeCompare(a.publishedAt) ||
        a.slug.localeCompare(b.slug),
    )
  return {
    articles: matches.slice(query.offset, query.offset + query.limit),
    total: matches.length,
    offset: query.offset,
    limit: query.limit,
    tags: unique(cards.flatMap((a) => a.tags)),
    collections: unique(cards.flatMap((a) => a.collections)),
    categories: unique(cards.flatMap((a) => (a.category ? [a.category] : []))),
  }
}

// Portable custom stores may use the fallback. Built-in adapters project at the store.
async function* published(store: CatalogStore) {
  const seen = new Set<string>()
  for (let offset = 0; ; offset += 100) {
    const page = await store.listArticles({ status: 'published', offset, limit: 100 })
    for (const record of page) {
      if (seen.has(record.id)) throw new Error('Publication store must support stable pagination.')
      seen.add(record.id)
      if (record.status === 'published') yield record
    }
    if (page.length < 100) break
  }
}
export async function readCatalog(store: CatalogStore, query: CatalogQuery): Promise<PublicationCatalog> {
  if (store.listCatalog) return store.listCatalog(query)
  const cards: PublicationCard[] = []
  for await (const record of published(store)) cards.push(publicationCard(record))
  return filterCatalog(cards, query)
}

export async function readLocations(
  store: CatalogStore,
  offset: number,
  limit: number,
): Promise<PublicationLocation[]> {
  if (store.listSitemap) return store.listSitemap(offset, limit)
  const rows: PublicationLocation[] = []
  let count = 0
  for await (const { slug, updatedAt } of published(store)) {
    if (count++ < offset) continue
    rows.push({ slug, updatedAt })
    if (rows.length >= limit) break
  }
  return rows
}
