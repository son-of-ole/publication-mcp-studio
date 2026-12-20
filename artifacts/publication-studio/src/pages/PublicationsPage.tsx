import { responsiveImage } from '@/lib/images'
import type { CSSProperties, ReactNode } from 'react'
import { ArrowLeft, ArrowRight, ChevronDown, Rss, Search } from 'lucide-react'
import type { PublicationBrand } from '../../brand.mjs'
import type {
  CatalogQuery,
  PublicationCard,
  PublicationCatalog,
} from '@publication-mcp-studio/platform/catalog'

const facets = ['tag', 'category', 'collection', 'author'] as const

export function archiveUrl(filters: Partial<CatalogQuery> = {}, page = 1) {
  const params = new URLSearchParams()
  if (filters.search) params.set('q', filters.search)
  for (const key of facets) if (filters[key]) params.set(key, filters[key]!)
  if (filters.recent) params.set('sort', 'recent')
  if (filters.limit) params.set('limit', String(filters.limit))
  if (page > 1) params.set('page', String(page))
  return '/publications' + (params.size ? '?' + params : '')
}
export function articlePath(slug: string) {
  return '/publications/' + encodeURIComponent(slug)
}
export function Byline({ card, full = false }: { card: PublicationCard; full?: boolean }) {
  const day = new Date(card.publishedAt).toLocaleDateString('en-US', {
    year: 'numeric',
    month: full ? 'long' : 'short',
    day: 'numeric',
    timeZone: 'UTC',
  })
  return (
    <div className="byline">
      {card.authors.length > 0 && (
        <span>
          {card.authors.map((author, i) => (
            <span key={author}>
              {i ? ', ' : ''}
              <a href={archiveUrl({ author })}>{author}</a>
            </span>
          ))}
        </span>
      )}
      <time dateTime={card.publishedAt}>{day}</time>
      <span>{card.readingMinutes} min read</span>
    </div>
  )
}

export function Page({ brand, children }: { brand: PublicationBrand; children: ReactNode }) {
  return (
    <div className={'site ' + brand.typeface} style={{ '--accent': brand.accent } as CSSProperties}>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="masthead">
        <a className="wordmark" href="/publications">
          <img alt="" width="38" height="38" src={brand.logo || '/favicon.svg'} />
          {brand.name}
        </a>
        <nav aria-label="Main">
          {brand.navigation.map((item) => (
            <a key={item.href} href={item.href}>
              {item.label}
            </a>
          ))}
          <a className="rss" href="/feed.xml">
            <Rss size={14} aria-hidden />
            RSS
          </a>
        </nav>
      </header>
      {children}
      <footer>
        <span>{brand.footer || brand.name}</span>
        <nav aria-label="Subscriptions">
          <a href="/feed.xml">RSS</a>
          <a href="/feed.json">JSON Feed</a>
          <a href="/sitemap.xml">Sitemap</a>
        </nav>
      </footer>
    </div>
  )
}

export function Story({
  card,
  lead = false,
  filtered = false,
}: {
  card: PublicationCard
  lead?: boolean
  filtered?: boolean
}) {
  const href = articlePath(card.slug)
  const topic = card.category || card.tags[0]
  const section = card.featured ? 'Featured' : filtered ? 'Top result' : 'Latest'
  return (
    <article className={'story' + (lead ? ' lead' : '') + (card.image ? ' illustrated' : '')}>
      <div className="story-copy">
        {(lead || topic) && (
          <div className="eyebrow">
            {lead && <span>{section}</span>}
            {topic && <a href={archiveUrl(card.category ? { category: topic } : { tag: topic })}>{topic}</a>}
          </div>
        )}
        <h2>
          <a href={href}>{card.title}</a>
        </h2>
        <Byline card={card} />
        {card.description && <p>{card.description}</p>}
        {lead && (
          <a className="read-link" href={href} aria-label={'Read ' + card.title}>
            Read article <ArrowRight aria-hidden size={17} />
          </a>
        )}
      </div>
      {card.image && (
        <a className="cover" href={href} aria-hidden tabIndex={-1}>
          <img
            src={card.image}
            srcSet={responsiveImage(card.image)}
            sizes="(min-width: 880px) 500px, 92vw"
            alt=""
            loading={lead ? 'eager' : 'lazy'}
          />
        </a>
      )}
    </article>
  )
}

export function PublicationsView({
  brand,
  catalog,
  query,
}: {
  brand: PublicationBrand
  catalog: PublicationCatalog
  query: CatalogQuery
}) {
  const filters = { ...query, limit: query.limit === brand.pageSize ? undefined : query.limit }
  const active = Boolean(query.search || facets.some((key) => query[key]))
  const current = Math.floor(catalog.offset / catalog.limit) + 1
  const pages = Math.ceil(catalog.total / catalog.limit)
  const title =
    query.author ||
    query.collection ||
    query.category ||
    query.tag ||
    (query.search ? 'Search results' : brand.description)
  const links = (field: (typeof facets)[number], items: string[]) =>
    items.map((name) => (
      <a
        key={field + name}
        aria-current={query[field] === name ? 'page' : undefined}
        href={archiveUrl({ ...filters, [field]: query[field] === name ? undefined : name })}
      >
        {name}
      </a>
    ))
  return (
    <Page brand={brand}>
      <main id="main" className="archive">
        <div className="archive-top">
          <h1>{title}</h1>
          <form role="search" action="/publications" method="get" className="search">
            {facets.map(
              (field) =>
                query[field] && <input key={field} type="hidden" name={field} value={query[field]} />,
            )}
            {filters.limit && <input type="hidden" name="limit" value={filters.limit} />}
            {query.recent && <input type="hidden" name="sort" value="recent" />}
            <label htmlFor="search">Search</label>
            <input
              id="search"
              type="search"
              name="q"
              defaultValue={query.search}
              maxLength={150}
              aria-label="Search titles, authors or topics"
              placeholder="Titles, authors or topics"
            />
            <button aria-label="Search" type="submit">
              <Search size={18} />
            </button>
          </form>
        </div>
        <div className="filters">
          <nav className="topics" aria-label="Topics">
            <a href="/publications" aria-current={!active ? 'page' : undefined}>
              All
            </a>
            {links('tag', catalog.tags.slice(0, 4))}
            {facets.map(
              (key) =>
                query[key] &&
                (key !== 'tag' || !catalog.tags.slice(0, 4).includes(query[key])) &&
                links(key, [query[key]]),
            )}
            {catalog.tags.length > 4 || catalog.categories.length || catalog.collections.length ? (
              <details className="more-topics">
                <summary>
                  Browse <ChevronDown size={14} aria-hidden />
                </summary>
                <div>
                  {catalog.tags.length > 0 && (
                    <>
                      <b>Topics</b>
                      {links('tag', catalog.tags)}
                    </>
                  )}
                  {catalog.categories.length > 0 && (
                    <>
                      <b>Categories</b>
                      {links('category', catalog.categories)}
                    </>
                  )}
                  {catalog.collections.length > 0 && (
                    <>
                      <b>Collections</b>
                      {links('collection', catalog.collections)}
                    </>
                  )}
                </div>
              </details>
            ) : null}
          </nav>
          <div role="status">
            {catalog.total.toLocaleString('en-US')} {catalog.total === 1 ? 'article' : 'articles'}{' '}
            {active && <a href="/publications">Clear filters</a>}
          </div>
        </div>
        {catalog.articles.length > 0 ? (
          <div className={'stories ' + brand.layout}>
            {catalog.articles.map((card, i) => (
              <Story
                key={card.slug}
                card={card}
                lead={i === 0 && current === 1 && brand.layout === 'grid'}
                filtered={active}
              />
            ))}
          </div>
        ) : (
          <div className="empty">
            <h2>{active || current > 1 ? 'No matching articles' : 'The first issue is on its way'}</h2>
            {active || current > 1 ? (
              <a href="/publications">Browse all articles</a>
            ) : (
              <p>
                Follow <a href="/feed.xml">the RSS feed</a> to see new articles when they appear.
              </p>
            )}
          </div>
        )}
        {pages > 1 && (
          <nav className="pages" aria-label="Archive pages">
            {current > 1 ? (
              <a rel="prev" href={archiveUrl(filters, current - 1)}>
                <ArrowLeft size={15} /> Previous
              </a>
            ) : (
              <span />
            )}
            <span>
              Page {current} of {pages}
            </span>
            {current < pages ? (
              <a rel="next" href={archiveUrl(filters, current + 1)}>
                Next <ArrowRight size={15} />
              </a>
            ) : (
              <span />
            )}
          </nav>
        )}
      </main>
    </Page>
  )
}
