import { createHash, randomUUID } from 'node:crypto'
import { requirePublishable } from './article'
import { PublicationApiError } from './errors'
import type { PublicationArticleRecord, PublicationAuthContext, PublicationStore, MediaStore, PublicationEvent } from './types'
import type { PublicationTokenScope } from './token-scopes'

export function assertPublicationPermission(actor: Pick<PublicationAuthContext, 'scopes'> | undefined, scopes: PublicationTokenScope[]) {
  if (!actor) throw new PublicationApiError(401, 'unauthorized', 'Authenticated engine authority is required.')
  if (!actor.scopes.includes('*') && scopes.some(scope => !actor.scopes.includes(scope))) throw new PublicationApiError(403, 'insufficient_scope', `Required scopes: ${scopes.join(', ')}.`)
}

export function assertPublicationMutation(actor: Pick<PublicationAuthContext, 'scopes'> | undefined, existing: PublicationArticleRecord | null, nextStatus: string) {
  assertPublicationPermission(actor, ['articles:write'])
  if (nextStatus === 'published' || existing?.status === 'published') assertPublicationPermission(actor, ['articles:publish'])
  if (existing?.status === 'published') throw new PublicationApiError(409, 'published_article_requires_revision', 'Create a private revision to edit a live article, or use the explicit unpublish operation.')
  if (nextStatus === 'published' && existing?.metadata.publicationRevision) throw new PublicationApiError(409, 'revision_requires_publish_revision', 'Use publish_revision with the reviewed digest.')
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object') return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, val]) => `${JSON.stringify(key)}:${canonical(val)}`).join(',')}}`
  return JSON.stringify(value) ?? 'null'
}

/** Digest binds review to all publication content, not database timestamp precision. */
export function publicationContentDigest(article: PublicationArticleRecord, includeWorkflow = false) {
  const { id, title, slug, contentMarkdown, status, metadata, category, tags } = article
  const { publicationReview, publicationHistory, ...content } = metadata
  return createHash('sha256').update(canonical({ id, title, slug, contentMarkdown, status, metadata: includeWorkflow ? metadata : content, category, tags })).digest('hex')
}

export function publicationEvent(sourceAction: string, actor?: PublicationAuthContext, metadata?: Record<string, unknown>): PublicationEvent {
  return { sourceAction, actorLabel: actor?.label || null, actorType: actor?.tokenType || null, metadata }
}

export async function updatePublicationIfUnchanged(store: PublicationStore, expected: PublicationArticleRecord, updates: Partial<PublicationArticleRecord>, event?: PublicationEvent) {
  if (!store.updateArticleIfMatches) throw new PublicationApiError(501, 'conditional_publication_unavailable', 'This adapter must implement atomic conditional mutation.')
  const article = await store.updateArticleIfMatches(expected, updates, event)
  if (!article) throw new PublicationApiError(409, 'article_changed', 'Article changed during this operation. Read it again before retrying.')
  return article
}

export async function createPublicationRevision(store: PublicationStore, identifier: string, actor: PublicationAuthContext) {
  assertPublicationPermission(actor, ['articles:read', 'articles:write'])
  const original = await store.getArticleByIdentifier(identifier)
  if (!original) throw new PublicationApiError(404, 'article_not_found', 'Article not found.')
  if (original.status !== 'published') throw new PublicationApiError(409, 'article_not_published', 'Edit an existing private draft directly.')
  const id = randomUUID(), now = new Date().toISOString()
  return store.createArticle({ ...original, id, slug: `${original.slug}-revision-${id.slice(0, 8)}`, status: 'draft', createdAt: now, updatedAt: now,
    metadata: { ...original.metadata, publicationRevision: { articleId: original.id, baseDigest: publicationContentDigest(original) } },
  }, publicationEvent('revision.create',actor))
}

export async function preparePublication(store: PublicationStore, identifier: string, actor: PublicationAuthContext, media?: MediaStore) {
  assertPublicationPermission(actor, ['articles:read'])
  const article = await store.getArticleByIdentifier(identifier)
  if (!article) throw new PublicationApiError(404, 'article_not_found', 'Article not found.')
  const digest = publicationContentDigest(article)
  try {
    if (article.status !== 'draft') throw new PublicationApiError(409, 'not_a_draft', 'Prepare a private draft.')
    const revision = article.metadata.publicationRevision as { articleId?: string; baseDigest?: string } | undefined
    const original = revision?.articleId ? await store.getArticleByIdentifier(revision.articleId) : null
    if (revision && (!original || original.status !== 'published' || publicationContentDigest(original) !== revision.baseDigest))
      throw new PublicationApiError(409, 'publication_changed', 'The published edition changed. Create a fresh revision.')
    await requirePublishable(article, original?.slug || article.slug, media)
    return { article, digest, ready: true }
  } catch (error) {
    if (!(error instanceof PublicationApiError)) throw error
    return { article, digest, ready: false, issue: { code: error.code, message: error.message } }
  }
}

export function checkFirstReview(article: PublicationArticleRecord, expectedDigest?: unknown, required = false) {
  if (article.metadata.publicationRevision) throw new PublicationApiError(409, 'revision_requires_publish_revision', 'Use publish_revision with the reviewed digest.')
  if (required && !expectedDigest) throw new PublicationApiError(409, 'review_required', 'Prepare and review the saved draft, then pass expectedDigest.')
  if (expectedDigest !== undefined && expectedDigest !== publicationContentDigest(article)) throw new PublicationApiError(409, 'draft_changed', 'Draft changed since review. Prepare and review it again.')
}

export function requireDraftMutation(status: string | undefined, reviewRequired: boolean) {
  if (status === 'published' && reviewRequired) throw new PublicationApiError(409, 'review_required', 'Save a draft and publish it with the reviewed digest.')
}

export async function publishInitialArticle(store: PublicationStore, existing: PublicationArticleRecord, options: {
  actor?: PublicationAuthContext; expectedDigest?: unknown; requireReview?: boolean; media?: MediaStore; contentMarkdown?: string
} = {}) {
  checkFirstReview(existing, options.expectedDigest, options.requireReview)
  if (existing.status === 'published') return existing
  await requirePublishable(existing, existing.slug, options.media)
  const now = new Date().toISOString()
  return updatePublicationIfUnchanged(store, existing, {
    status: 'published', contentMarkdown: options.contentMarkdown ?? existing.contentMarkdown,
    metadata: { ...existing.metadata, publishedAt: existing.metadata.publishedAt ?? now, publicationEpoch: randomUUID() }, updatedAt: now,
  }, publicationEvent('publish',options.actor))
}

export async function publishPublicationRevision(store: PublicationStore, identifier: string, expectedDigest: string, actor: PublicationAuthContext, media?: MediaStore) {
  assertPublicationPermission(actor, ['articles:read', 'articles:publish'])
  const draft = await store.getArticleByIdentifier(identifier)
  if (!draft) throw new PublicationApiError(404, 'article_not_found', 'Revision not found.')
  if (!expectedDigest || publicationContentDigest(draft) !== expectedDigest) throw new PublicationApiError(409, 'revision_changed', 'Revision changed since review. Prepare and review it again.')
  const revision = draft.metadata.publicationRevision as { articleId?: string; baseDigest?: string } | undefined
  if (draft.status !== 'draft' || !revision?.articleId || !revision.baseDigest) throw new PublicationApiError(409, 'not_a_revision', 'A private revision is required.')
  const original = await store.getArticleByIdentifier(revision.articleId)
  if (!original || original.status !== 'published' || publicationContentDigest(original) !== revision.baseDigest) throw new PublicationApiError(409, 'publication_changed', 'Live article changed or was withdrawn. Create a fresh revision.')
  if (!store.updateArticleIfMatches) throw new PublicationApiError(501, 'conditional_publication_unavailable', 'This adapter must implement atomic conditional publication.')
  await requirePublishable(draft, original.slug, media)
  const { publicationRevision: _revision, publicationEpoch: _epoch, publicationReview: _review, publicationHistory: _history, ...metadata } = draft.metadata
  const published = await store.updateArticleIfMatches(original, {
    title: draft.title, contentMarkdown: draft.contentMarkdown, metadata: { ...metadata, publicationEpoch: randomUUID() }, category: draft.category, tags: draft.tags,
    status: 'published', updatedAt: new Date().toISOString(),
  }, publicationEvent('revision.publish',actor))
  if (!published) throw new PublicationApiError(409, 'publication_changed', 'Live article changed during publication. Create a fresh revision.')
  // Retain the private revision for history. Its old base digest prevents replay.
  return published
}
