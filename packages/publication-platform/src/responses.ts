import { publicationSummary } from './article'
import type { PublicationArticleRecord } from './types'

/** The dedicated review operations are the sole source of review feedback and history. */
export function publicationApiArticle(article: PublicationArticleRecord) {
  const { publicationReview, publicationHistory, publicationEpoch, ...metadata } = article.metadata
  return { ...article, metadata }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Project private records at the transport boundary, leaving the saved records and CAS digests intact. */
export function publicationApiPayload(value: unknown): unknown {
  if (!isObject(value)) return value
  if (isObject(value.article) && isObject(value.article.metadata)) {
    return { ...value, article: publicationApiArticle(value.article as PublicationArticleRecord) }
  }
  if (Array.isArray(value.articles)) {
    return { ...value, articles: value.articles.map(publicationApiArticle) }
  }
  return value
}

export function publicationToolResult(name: string, data: unknown) {
  const structuredContent = publicationApiPayload(data)
  // Clients that support structuredContent already receive the complete typed result.
  // Avoid repeating large documents or private links in the text fallback.
  const summary = [
    'list_articles',
    'list_article_versions',
    'get_document_ir',
    'run_skill_workflow',
    'request_review',
  ].includes(name)
  const serialized = summary ? '' : JSON.stringify(structuredContent)
  const text =
    !serialized || serialized.length > 16384
      ? name + ' completed. Read the result in structuredContent.'
      : serialized
  return { structuredContent, content: [{ type: 'text', text }] }
}

export function publicationToolArticle(article: PublicationArticleRecord, includeContent: boolean) {
  return includeContent ? publicationApiArticle(article) : publicationSummary(article)
}
