import { publicationCard } from './catalog'
import type { PublicationArticleRecord } from './types'

export function articleRecordToColumns(input: PublicationArticleRecord) {
  return {
    id: input.id,
    title: input.title,
    slug: input.slug,
    content_markdown: input.contentMarkdown,
    publication_card: publicationCard(input),
    metadata: input.metadata ?? {},
    category: input.category ?? null,
    tags: input.tags ?? [],
    status: input.status,
    created_at: input.createdAt,
    updated_at: input.updatedAt,
  }
}
