import { PublicationApiError } from './errors'
import type { PublicationArticleRecord } from './types'

export type ReviewDecision = 'approved' | 'changes_requested' | 'rejected'
export type ReviewComment = {
  id: string
  author: string
  at: string
  message: string
  selection?: string
  suggestion?: string
}
export type PublicationReview = {
  id: string
  digest: string
  status: 'pending' | 'outdated' | ReviewDecision
  requestedBy: string
  requestedAt: string
  expiresAt: string
  canDecide: boolean
  decidedBy?: string
  decidedAt?: string
  scheduledFor?: string
  scheduledBy?: string
  comments: ReviewComment[]
}
export type PrivateReview = PublicationReview & { keyHash?: string }
export type ReviewEvent = {
  at: string
  actor: string
  action: string
  digest: string
  reviewId: string
  note?: string
  selection?: string
  suggestion?: string
  scheduledFor?: string
}
export function privateReview(article: PublicationArticleRecord) {
  return article.metadata.publicationReview as PrivateReview | undefined
}
export function reviewHistory(article: PublicationArticleRecord) {
  const entries = article.metadata.publicationHistory
  return Array.isArray(entries) ? (entries as ReviewEvent[]) : []
}
export function visibleReview(review: PrivateReview) {
  const { keyHash, ...visible } = review
  return visible
}
export function recordReview(
  article: PublicationArticleRecord,
  review: PrivateReview,
  event: Pick<ReviewEvent, 'at' | 'actor' | 'action' | 'note' | 'selection' | 'suggestion'>,
) {
  const entry: ReviewEvent = {
    ...event,
    digest: review.digest,
    reviewId: review.id,
    scheduledFor: review.scheduledFor,
  }
  const publicationHistory = [...reviewHistory(article), entry].slice(-100)
  return { ...article.metadata, publicationReview: review, publicationHistory }
}

/** A stale share and schedule must stay invalid even if the original text is restored later. */
export function invalidateReview(
  article: PublicationArticleRecord,
  metadata: Record<string, unknown>,
  actor: string,
) {
  const old = privateReview(article)
  const { publicationReview, publicationHistory, ...content } = metadata
  if (!old)
    return {
      ...content,
      ...(article.metadata.publicationHistory
        ? { publicationHistory: article.metadata.publicationHistory }
        : {}),
    }
  const { keyHash, scheduledBy, scheduledFor, decidedAt, decidedBy, ...previous } = old
  const changed = recordReview(
    article,
    { ...previous, status: 'outdated', canDecide: false },
    { at: new Date().toISOString(), action: 'outdated', actor },
  )
  return {
    ...content,
    publicationReview: changed.publicationReview,
    publicationHistory: changed.publicationHistory,
  }
}

export function assertApproval(
  article: PublicationArticleRecord,
  digest: string,
  required = false,
  scheduledFor?: string,
) {
  const review = privateReview(article)
  if (!required && !review && !scheduledFor) return
  if (!review || review.digest !== digest || review.status !== 'approved')
    throw new PublicationApiError(
      409,
      'approval_required',
      'Request approval for the current draft before publishing.',
    )
  if (review.scheduledFor !== scheduledFor)
    throw new PublicationApiError(
      409,
      'schedule_changed',
      'Cancel the active schedule before publishing manually.',
    )
}

export function closedMetadata(article: PublicationArticleRecord, actor: string, now: string) {
  const review = privateReview(article)
  const { publicationReview, ...metadata } = article.metadata
  if (!review) return metadata
  return {
    ...metadata,
    publicationHistory: recordReview(article, review, { action: 'published', at: now, actor })
      .publicationHistory,
  }
}

export function reviewReceipt(article: PublicationArticleRecord) {
  const review = privateReview(article)
  if (!review) return {}
  return {
    approval: {
      reviewId: review.id,
      digest: review.digest,
      by: review.decidedBy,
      at: review.decidedAt,
      scheduledFor: review.scheduledFor,
    },
  }
}
