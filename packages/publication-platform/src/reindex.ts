import { isDeepStrictEqual } from 'node:util'
import { articleFields } from './article'
import { publicationCard } from './catalog'
import { PublicationApiError } from './errors'
import { publicationEvent } from './lifecycle'
import { publicationCursor } from './pagination'
import { privateReview } from './review-state'
import type { PublicationStore, PublicationArticleRecord } from './types'

type IndexFields = Pick<PublicationArticleRecord, 'category' | 'tags'>
export type PublicationIndexChange = {
  id: string
  slug: string
  before: IndexFields
  after: IndexFields
  refreshCard: boolean
  outcome: 'planned' | 'updated' | 'review_pending' | 'conflict'
}

/** Compare persisted columns with saved frontmatter. Never regenerate the article text or its URL. */
export async function reindexPublications(
  store: PublicationStore,
  options: {
    apply?: boolean
    pageSize?: number
    onChange?: (change: PublicationIndexChange) => void
  } = {},
) {
  const report = {
    scanned: 0,
    changed: 0,
    updated: 0,
    conflicts: 0,
    reviewPending: 0,
    mode: options.apply ? 'apply' : 'dry-run',
  }
  if (options.apply && !store.updateArticleIfMatches)
    throw new PublicationApiError(
      501,
      'conditional_publication_unavailable',
      'Reindexing requires conditional writes.',
    )
  const limit = Math.max(1, Math.min(100, options.pageSize || 50))
  let cursor: string | undefined
  for (;;) {
    const articles = await store.listArticles({ status: 'all', limit, cursor })
    if (!articles.length) break
    const cards = await store.readIndexCards?.(articles.map((a) => a.id))
    for (const article of articles) {
      report.scanned++
      const before = { category: article.category, tags: article.tags }
      const legacy = articleFields({ metadata: article.metadata }, '')
      const after = articleFields({}, article.contentMarkdown, {
        category: before.category || legacy.category,
        tags: before.tags.length ? before.tags : legacy.tags,
      })
      const fieldsChanged = !isDeepStrictEqual(before, after)
      const expected = JSON.parse(JSON.stringify(publicationCard({ ...article, ...after }))) as ReturnType<
        typeof publicationCard
      >
      const stored = cards?.get(article.id)
      // Both database adapters use the article's actual update time when returning a card.
      const refreshCard = Boolean(
        cards && (!stored || !isDeepStrictEqual({ ...stored, updatedAt: expected.updatedAt }, expected)),
      )
      if (!fieldsChanged && !refreshCard) continue
      report.changed++
      const change: PublicationIndexChange = {
        id: article.id,
        slug: article.slug,
        before,
        after,
        refreshCard,
        outcome: 'planned',
      }
      const review = privateReview(article)
      if (fieldsChanged && review && review.status !== 'outdated') {
        report.reviewPending++
        change.outcome = 'review_pending'
      } else if (options.apply) {
        const updated = await store.updateArticleIfMatches!(
          article,
          after,
          fieldsChanged ? publicationEvent('index.rebuild', undefined, { before, after }) : undefined,
        )
        if (updated) {
          report.updated++
          change.outcome = 'updated'
        } else {
          report.conflicts++
          change.outcome = 'conflict'
        }
      }
      options.onChange?.(change)
    }
    const next = publicationCursor(articles.at(-1))
    if (!next || next === cursor)
      throw new PublicationApiError(
        500,
        'invalid_pagination',
        'The store did not advance its article cursor.',
      )
    cursor = next
    if (articles.length < limit) break
  }
  return report
}
