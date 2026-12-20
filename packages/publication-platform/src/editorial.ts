import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { PublicationApiError } from './errors'
import {
  assertPublicationPermission,
  preparePublication,
  publicationContentDigest,
  publicationEvent,
  publishInitialArticle,
  publishPublicationRevision,
  updatePublicationIfUnchanged,
} from './lifecycle'
import {
  privateReview,
  reviewHistory,
  recordReview,
  visibleReview,
  type PrivateReview,
  type ReviewDecision,
  type ReviewComment,
} from './review-state'
import type { PublicationArticleRecord, PublicationAuthContext, PublicationPlatform } from './types'
import type { PublicationTokenScope } from './token-scopes'

export type EditorialNotification = {
  action: string
  articleId: string
  title: string
  actor: string
  at: string
  scheduledFor?: string
  reviewUrl?: string
}
export type EditorialOptions = {
  reviewUrl?: string
  notify?: (notification: EditorialNotification) => Promise<void>
  now?: () => Date
}
type Fields = Record<string, unknown>
type ToolSpec = { scope: PublicationTokenScope; description: string; properties: Fields; required: string[] }
const text = { type: 'string' }
const identifier = { identifier: text }
const digest = { ...identifier, expectedDigest: text }
const comment = { message: text, selection: text, suggestion: text }
const decision = { type: 'string', enum: ['approved', 'changes_requested', 'rejected'] }
const specs: Record<string, ToolSpec> = {
  request_review: {
    scope: 'articles:write',
    description:
      'Open a private review of the exact prepared digest. Only publishers may delegate decisions. Returns a private expiring link once.',
    properties: {
      ...digest,
      canDecide: { type: 'boolean' },
      expiresInHours: { type: 'integer', minimum: 1, maximum: 720 },
    },
    required: ['identifier', 'expectedDigest'],
  },
  get_review: {
    scope: 'articles:read',
    description: 'Read review status, comments, suggestions and event history.',
    properties: identifier,
    required: ['identifier'],
  },
  comment_review: {
    scope: 'articles:write',
    description: 'Comment on the current draft, optionally with a selection and proposed text.',
    properties: { ...digest, ...comment },
    required: ['identifier', 'expectedDigest', 'message'],
  },
  decide_review: {
    scope: 'articles:publish',
    description: 'Approve, request edits or reject the reviewed draft. This does not publish.',
    properties: { ...digest, decision, message: text },
    required: ['identifier', 'expectedDigest', 'decision'],
  },
  revoke_review: {
    scope: 'articles:publish',
    description: 'Revoke the share, approval and any scheduled publication.',
    properties: identifier,
    required: ['identifier'],
  },
  schedule_publication: {
    scope: 'articles:publish',
    description: 'Schedule the approved digest at a future ISO timestamp with explicit timezone.',
    properties: { ...digest, scheduledFor: text },
    required: ['identifier', 'expectedDigest', 'scheduledFor'],
  },
  cancel_schedule: {
    scope: 'articles:publish',
    description: 'Cancel a pending publication, keeping its review.',
    properties: identifier,
    required: ['identifier'],
  },
}
export const EDITORIAL_TOOLS = Object.entries(specs).map(([name, spec]) => ({
  name,
  description: spec.description,
  inputSchema: {
    type: 'object',
    properties: spec.properties,
    required: spec.required,
    additionalProperties: false,
  },
}))
export const editorialScope = (name: string) => (Object.hasOwn(specs, name) ? specs[name].scope : undefined)

function field(args: Fields, key: string, limit = 300, required = true) {
  const value = args[key]
  if (!required && (value == null || value === '')) return ''
  if (typeof value !== 'string' || (required && !value.trim()) || value.length > limit)
    throw new PublicationApiError(
      400,
      'invalid_arguments',
      key + ' must be text of at most ' + limit + ' characters.',
    )
  return value.trim()
}
function checkedSchedule(value: string, now: string) {
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    Date.parse(value) <= Date.parse(now) ||
    new Date(value.slice(0, 10) + 'T00:00:00Z').toISOString().slice(0, 10) !== value.slice(0, 10)
  )
    throw new PublicationApiError(
      400,
      'invalid_schedule',
      'Choose a future date and time with an explicit timezone.',
    )
  return new Date(value).toISOString()
}

export async function notifyEditorial(options: EditorialOptions, notice: EditorialNotification) {
  if (!options.notify) return 'disabled' as const
  try {
    await options.notify(notice)
    return 'sent' as const
  } catch {
    return 'failed' as const
  }
}
function privateHash(key: string) {
  return createHash('sha256').update(key).digest('hex')
}

export async function openSharedReview(
  platform: PublicationPlatform,
  id: string,
  key: string,
  options: EditorialOptions,
) {
  const article = await platform.publicationStore.getArticleByIdentifier(id)
  const review = article && privateReview(article)
  if (
    !article ||
    article.id !== id ||
    article.status !== 'draft' ||
    !review?.keyHash ||
    !/^[a-f0-9]{64}$/.test(review.keyHash) ||
    !timingSafeEqual(Buffer.from(privateHash(key)), Buffer.from(review.keyHash)) ||
    Date.parse(review.expiresAt) <= (options.now?.() ?? new Date()).getTime() ||
    review.digest !== publicationContentDigest(article)
  )
    throw new PublicationApiError(
      404,
      'review_unavailable',
      'This review has expired or the draft has changed. Ask for a new link.',
    )
  return { article, review }
}

export function reviewState(article: PublicationArticleRecord) {
  const review = privateReview(article)
  return { review: review ? visibleReview(review) : null, history: reviewHistory(article) }
}

async function save(
  platform: PublicationPlatform,
  article: PublicationArticleRecord,
  review: PrivateReview,
  actor: PublicationAuthContext,
  action: string,
  now: string,
  options: EditorialOptions,
  note?: string,
  reviewUrl?: string,
) {
  const last = review.comments.at(-1)
  const comment =
    last &&
    last.at === now &&
    last.message === note &&
    ['comment', 'approved', 'changes_requested', 'rejected'].includes(action)
      ? { selection: last.selection, suggestion: last.suggestion }
      : {}
  const metadata = recordReview(article, review, { actor: actor.label, at: now, action, note, ...comment })
  const event = publicationEvent('review.' + action, actor, {
    reviewId: review.id,
    digest: review.digest,
    scheduledFor: review.scheduledFor,
    note,
    ...comment,
  })
  // Review events live in the version log. They never change the public article timestamp.
  const saved = await updatePublicationIfUnchanged(platform.publicationStore, article, { metadata }, event)
  const notification = await notifyEditorial(options, {
    action,
    articleId: article.id,
    title: article.title,
    actor: actor.label,
    at: now,
    scheduledFor: review.scheduledFor,
    reviewUrl,
  })
  return { ...reviewState(saved), notification, ...(reviewUrl ? { reviewUrl } : {}) }
}

function match(article: PublicationArticleRecord, review: PrivateReview, args: Fields) {
  if (
    article.status !== 'draft' ||
    review.digest !== publicationContentDigest(article) ||
    field(args, 'expectedDigest') !== review.digest ||
    review.status === 'outdated'
  )
    throw new PublicationApiError(409, 'review_changed', 'The review is out of date. Request a new review.')
}
async function feedback(
  platform: PublicationPlatform,
  article: PublicationArticleRecord,
  review: PrivateReview,
  args: Fields,
  actor: PublicationAuthContext,
  deciding: boolean,
  options: EditorialOptions,
) {
  match(article, review, args)
  const now = (options.now?.() ?? new Date()).toISOString()
  if (review.status !== 'pending')
    throw new PublicationApiError(409, 'review_closed', 'This review already has a decision.')
  const message = field(args, 'message', 2000, !deciding)
  let updated = review
  if (message) {
    const comment: ReviewComment = {
      id: randomUUID(),
      at: now,
      author: actor.label,
      message,
      selection: field(args, 'selection', 1500, false) || undefined,
      suggestion: field(args, 'suggestion', 3000, false) || undefined,
    }
    const comments = [...review.comments, comment]
    if (comments.length > 100 || Buffer.byteLength(JSON.stringify(comments)) > 100_000)
      throw new PublicationApiError(413, 'review_full', 'Start a new review to continue commenting.')
    updated = { ...review, comments }
  }
  if (deciding) {
    const status = field(args, 'decision') as ReviewDecision
    if (!decision.enum.includes(status))
      throw new PublicationApiError(
        400,
        'invalid_decision',
        'Choose approved, changes_requested or rejected.',
      )
    updated = { ...updated, status, decidedAt: now, decidedBy: actor.label }
  }
  return save(platform, article, updated, actor, deciding ? updated.status : 'comment', now, options, message)
}

export async function sharedFeedback(
  platform: PublicationPlatform,
  id: string,
  key: string,
  args: Fields,
  options: EditorialOptions,
) {
  const { article, review } = await openSharedReview(platform, id, key, options)
  if (args.decision !== undefined && !review.canDecide)
    throw new PublicationApiError(403, 'comment_only', 'This link permits comments only.')
  const actor: PublicationAuthContext = {
    tokenType: 'static',
    label: 'Shared link · ' + field(args, 'name', 90),
    scopes: [],
    enabledSkillIds: [],
  }
  const result = await feedback(platform, article, review, args, actor, args.decision !== undefined, options)
  return { review: result.review, notification: result.notification }
}

export async function editorialAction(
  platform: PublicationPlatform,
  name: string,
  args: Fields,
  actor: PublicationAuthContext,
  options: EditorialOptions = {},
) {
  const scope = editorialScope(name)
  if (!scope) throw new PublicationApiError(404, 'unknown_editorial_action', 'No matching review operation.')
  assertPublicationPermission(actor, ['articles:read', scope])
  const id = field(args, 'identifier')
  const store = platform.publicationStore
  const article = await store.getArticleByIdentifier(id)
  if (!article) throw new PublicationApiError(404, 'article_not_found', 'Article not found.')
  if (name === 'get_review') return reviewState(article)
  if (article.status !== 'draft')
    throw new PublicationApiError(409, 'not_a_draft', 'Create a private revision to review this article.')
  const review = privateReview(article)
  const now = (options.now?.() ?? new Date()).toISOString()
  if (name === 'request_review') {
    if (args.canDecide === true) assertPublicationPermission(actor, ['articles:publish'])
    if (review?.scheduledFor)
      throw new PublicationApiError(409, 'already_scheduled', 'Cancel the existing schedule first.')
    const prepared = await preparePublication(store, id, actor, platform.mediaStore)
    if (!prepared.ready) throw new PublicationApiError(409, prepared.issue!.code, prepared.issue!.message)
    if (
      field(args, 'expectedDigest') !== prepared.digest ||
      prepared.digest !== publicationContentDigest(article)
    )
      throw new PublicationApiError(409, 'draft_changed', 'Prepare and review the latest draft.')
    const hours = args.expiresInHours ?? 168
    if (typeof hours !== 'number' || !Number.isSafeInteger(hours) || hours < 1 || hours > 720)
      throw new PublicationApiError(400, 'invalid_expiry', 'Review links may last 1 to 720 hours.')
    const key = randomBytes(32).toString('base64url')
    const next: PrivateReview = {
      id: randomUUID(),
      digest: prepared.digest,
      status: 'pending',
      keyHash: privateHash(key),
      requestedBy: actor.label,
      requestedAt: now,
      expiresAt: new Date(Date.parse(now) + hours * 3600_000).toISOString(),
      canDecide: args.canDecide === true,
      comments: [],
    }
    const share =
      (options.reviewUrl || '/api/publications/review') + '#' + encodeURIComponent(article.id) + '.' + key
    return save(platform, article, next, actor, 'requested', now, options, undefined, share)
  }
  if (!review) throw new PublicationApiError(409, 'review_required', 'Open a review first.')
  if (name === 'revoke_review') {
    const { keyHash, scheduledFor, scheduledBy, ...rest } = review
    return save(
      platform,
      article,
      { ...rest, status: 'outdated', canDecide: false },
      actor,
      'revoked',
      now,
      options,
    )
  }
  if (name === 'cancel_schedule') {
    if (!review.scheduledFor)
      throw new PublicationApiError(409, 'not_scheduled', 'There is no scheduled publication.')
    const { scheduledFor, scheduledBy, ...rest } = review
    return save(platform, article, rest, actor, 'cancelled', now, options, scheduledFor)
  }
  if (name === 'schedule_publication') {
    if (!store.listDue || (article.metadata.publicationRevision && !store.publishRevisionIfMatches))
      throw new PublicationApiError(
        501,
        'schedule_unavailable',
        'Scheduling requires a compatible publication store.',
      )
    match(article, review, args)
    if (review.status !== 'approved')
      throw new PublicationApiError(409, 'approval_required', 'Only approved drafts may be scheduled.')
    if (review.scheduledFor)
      throw new PublicationApiError(409, 'already_scheduled', 'Cancel the existing schedule first.')
    const prepared = await preparePublication(store, id, actor, platform.mediaStore)
    if (!prepared.ready) throw new PublicationApiError(409, prepared.issue!.code, prepared.issue!.message)
    const scheduledFor = checkedSchedule(field(args, 'scheduledFor'), now)
    return save(
      platform,
      article,
      { ...review, scheduledFor, scheduledBy: actor.label },
      actor,
      'scheduled',
      now,
      options,
    )
  }
  return feedback(platform, article, review, args, actor, name === 'decide_review', options)
}

/** Invoke from a private worker only. The store conditionally commits each approved edition once. */
export async function runDuePublications(
  platform: PublicationPlatform,
  options: EditorialOptions & { limit?: number } = {},
) {
  const store = platform.publicationStore
  if (!store.listDue)
    throw new PublicationApiError(501, 'schedule_unavailable', 'Store cannot enumerate due publications.')
  const now = (options.now?.() ?? new Date()).toISOString()
  const due = await store.listDue(now, Math.min(50, Math.max(1, options.limit || 10)))
  const results: {
    id: string
    status: 'published' | 'skipped' | 'failed'
    code?: string
    notification?: string
  }[] = []
  for (const article of due) {
    const review = privateReview(article)
    if (
      !review?.scheduledFor ||
      review.scheduledFor > now ||
      !review.scheduledBy ||
      article.status !== 'draft'
    )
      continue
    const actor: PublicationAuthContext = {
      tokenType: 'static',
      label: 'Scheduled by ' + review.scheduledBy,
      scopes: ['articles:read', 'articles:publish'],
      enabledSkillIds: [],
    }
    const context = { requireApproval: true, scheduledFor: review.scheduledFor, now }
    try {
      const published = article.metadata.publicationRevision
        ? await publishPublicationRevision(store, article.id, review.digest, actor, platform.mediaStore, {
            ...context,
            reviewId: review.id,
          })
        : await publishInitialArticle(store, article, {
            ...context,
            actor,
            expectedDigest: review.digest,
            media: platform.mediaStore,
            stampDate: true,
          })
      const notification = await notifyEditorial(options, {
        action: 'published',
        articleId: published.id,
        title: published.title,
        at: now,
        actor: actor.label,
      })
      results.push({ id: published.id, status: 'published', notification })
    } catch (error) {
      if (!(error instanceof PublicationApiError) || error.status >= 500) throw error
      const { scheduledFor, scheduledBy, keyHash, ...rest } = review
      try {
        const result = await save(
          platform,
          article,
          { ...rest, status: 'outdated', canDecide: false },
          actor,
          'schedule_failed',
          now,
          options,
          error.code,
        )
        results.push({
          id: article.id,
          status: 'failed',
          code: error.code,
          notification: result.notification,
        })
      } catch (conflict) {
        if (!(conflict instanceof PublicationApiError) || conflict.code !== 'article_changed') throw conflict
        results.push({ id: article.id, status: 'skipped', code: conflict.code })
      }
    }
  }
  return results
}
