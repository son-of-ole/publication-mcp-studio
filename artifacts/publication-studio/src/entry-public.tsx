import { renderToStaticMarkup } from 'react-dom/server'
import { createPublicPublicationFetchHandler } from '@publication-mcp-studio/platform/public'
import {
  publicationCard,
  type CatalogQuery,
  type PublicationCatalog,
} from '@publication-mcp-studio/platform/catalog'
import type { PublicationArticleRecord } from '@publication-mcp-studio/platform/types'
import { ArticleView } from './pages/ArticlePage'
import { PublicationsView } from './pages/PublicationsPage'
import { createPublishedContentReader } from '../content-reader.mjs'
import { readerBrand, type PublicationBrand } from '../brand.mjs'

export async function handlePublicRequest(
  request: Request,
  options: { siteUrl: string; publishedOrigin: string; headHtml: string; brand?: PublicationBrand; fallbackImage?:string },
) {
  const brand = options.brand || readerBrand()
  const read = createPublishedContentReader(options.publishedOrigin)
  async function api(path: string) {
    const response = await read(path)
    if (response.status === 404 || response.status === 403) return null
    if (!response.ok) throw new Error('Public article store unavailable')
    return response.json()
  }
  async function listCatalog(query: CatalogQuery): Promise<PublicationCatalog> {
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(query)) {
      if (key === 'recent') {
        if (value) params.set('sort', 'recent')
      } else if (value !== undefined) params.set(key, String(value))
    }
    const result = await api('/articles?' + params)
    if (!Array.isArray(result?.articles) || typeof result.total !== 'number')
      throw new Error('Missing published catalog')
    return result
  }
  const handler = createPublicPublicationFetchHandler({
    siteUrl: options.siteUrl,
    siteName: brand.name,
    favicon: brand.logo,
    description: brand.description,
    redirects: brand.redirects,
    pageSize: brand.pageSize,
    socialImage: (article) => options.fallbackImage || '/social/' + encodeURIComponent(article.slug) + '.png',
    headHtml: options.headHtml,
    store: {
      async getArticleByIdentifier(slug) {
        const result = await api('/articles/' + encodeURIComponent(slug))
        return (result?.article as PublicationArticleRecord) ?? null
      },
      async listArticles() {
        throw new Error('The website only requests compact catalog pages.')
      },
      listCatalog,
      async listSitemap(offset) {
        const result = await api('/locations?offset=' + offset)
        if (!Array.isArray(result?.locations)) throw new Error('Missing sitemap')
        return result.locations
      },
    },
    renderArticle: async (article, meta) => {
      const card = publicationCard(article)
      const related = await (async () => {
        const base = { limit: 3, offset: 0, exclude: article.slug }
        for (const tag of card.tags.slice(0, 2)) {
          const matches = await listCatalog({ ...base, tag })
          if (matches.articles.length) return matches
        }
        return card.category ? listCatalog({ ...base, category: card.category }) : null
      })().catch(() => null)
      return renderToStaticMarkup(
        <ArticleView
          brand={brand}
          article={article}
          card={card}
          meta={meta}
          related={related?.articles || []}
        />,
      )
    },
    renderCatalog: (page, query) =>
      renderToStaticMarkup(<PublicationsView brand={brand} catalog={page} query={query} />),
  })
  return handler(request)
}
