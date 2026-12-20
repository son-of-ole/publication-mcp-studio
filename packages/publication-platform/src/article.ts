import { PublicationApiError } from './errors'
import { formatArticleFrontmatter, parseArticleFrontmatter } from './frontmatter'
import type { PublicationArticleRecord, PublicationPlatform } from './types'
import { getPublicationAttachments } from './attachments'

type Fields = { category?: unknown; tags?: unknown; metadata?: Record<string, unknown>; customFrontmatter?: Record<string, unknown> }
const strings = (input: unknown) => Array.isArray(input) ? [...new Set(input.map(String).map(item => item.trim()).filter(Boolean))] : []
const category = (input: unknown) => typeof input === 'string' ? input.trim() || null : null

/** Top-level fields override metadata and frontmatter, including explicit clears. */
export function articleFields(input: Fields, markdown: string, fallback?: Pick<PublicationArticleRecord, 'tags'|'category'>) {
  const { frontmatter } = parseArticleFrontmatter(markdown)
  const meta = input.metadata
  const label = [input.category, meta?.publicationLabel, meta?.category, input.customFrontmatter?.publicationLabel,
    input.customFrontmatter?.category, frontmatter.publicationLabel, frontmatter.category, fallback?.category].find(value => value !== undefined)
  const tags = input.tags ?? meta?.tags ?? input.customFrontmatter?.tags ?? frontmatter.tags ?? fallback?.tags
  return { category: category(label), tags: strings(typeof tags === 'string' ? tags.split(',') : tags) }
}

export function alignedMarkdown(input: Fields, markdown: string, fields: Pick<PublicationArticleRecord,'category'|'tags'>) {
  const { frontmatter, body } = parseArticleFrontmatter(markdown)
  let changed = false
  if (input.tags !== undefined || input.metadata?.tags !== undefined) {
    frontmatter.tags = fields.tags
    changed = true
  }
  if (input.category !== undefined || input.metadata?.category !== undefined || input.metadata?.publicationLabel !== undefined) {
    delete frontmatter.category
    frontmatter.publicationLabel = fields.category || ''
    changed = true
  }
  return changed ? formatArticleFrontmatter(frontmatter, body) : markdown
}

export function publicationSummary(article: PublicationArticleRecord) {
  const { contentMarkdown: _markdown, metadata, ...fields } = article
  // Lists should remain bounded even with large transcripts or private reviews.
  return { ...fields, metadata: { attachmentCount: getPublicationAttachments(article).length } }
}

export function assertArticleSlug(slug: string) {
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(slug) || /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(slug))
    throw new PublicationApiError(400,'invalid_slug','Use a non-UUID slug with letters, digits, underscores or dashes (up to 200 characters).')
}

export async function assertSlugChange(platform: PublicationPlatform, article: PublicationArticleRecord, slug: string) {
  if (article.slug === slug) return
  assertArticleSlug(slug)
  if (article.metadata.publicationRevision) {
    throw new PublicationApiError(409, 'revision_slug_fixed', 'A revision keeps the original public slug.')
  }
  if (getPublicationAttachments(article).length || (await platform.mediaStore.listMedia(article.slug, 1)).length) {
    throw new PublicationApiError(409, 'media_slug_fixed', 'This slug owns uploaded files. Keep the slug or create a new draft and upload the files there.')
  }
}

export function validatePublicationBody(article: PublicationArticleRecord) {
  return Boolean(article.title.trim() && parseArticleFrontmatter(article.contentMarkdown).body.trim())
}

export async function validatePublicationFiles(article: PublicationArticleRecord, slug: string, media?: PublicationPlatform['mediaStore']) {
  const attachments = getPublicationAttachments(article)
  if (Array.isArray(article.metadata.attachments) && attachments.length !== article.metadata.attachments.length)
    throw new PublicationApiError(400, 'invalid_attachments', 'Repair invalid attachment metadata before publishing.')
  const urls = new Set([...attachments.map(file => file.url), ...(article.contentMarkdown.match(/\/__publication-(?:local\/media|assets)\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_.-]+/g) ?? [])])
  if (urls.size > 100) throw new PublicationApiError(400, 'too_many_assets', 'Reference at most 100 managed files per article.')
  for (const url of urls) {
    const file = await media?.getMediaByPublicUrl?.(url)
    if (!file || file.articleSlug !== slug || !media?.readMedia) throw new PublicationApiError(409, 'media_unavailable', 'A referenced file is missing or belongs to another article. Repair it before publishing.')
    try {
      const bytes = await media.readMedia(file)
      if (file.sizeBytes != null && file.sizeBytes !== bytes.byteLength) throw new Error('Unexpected file size')
    } catch {
      throw new PublicationApiError(409, 'media_unavailable', 'A referenced file could not be read. Repair it before publishing.')
    }
  }
}

export async function requirePublishable(article: PublicationArticleRecord, slug: string, media?: PublicationPlatform['mediaStore']) {
  if (!validatePublicationBody(article)) throw new PublicationApiError(400, 'empty_publication', 'Title and non-empty body text are required before publishing.')
  await validatePublicationFiles(article, slug, media)
}

export function publicationMetadataForWrite(input: Record<string, unknown>, existing?: PublicationArticleRecord) {
  // Platform-owned workflow state and attachments are changed only by their dedicated operations.
  const internal = ['publicationRevision','publicationEpoch','publicationReview','publicationHistory','publishedAt','attachments']
  const metadata = { ...input }
  for (const key of internal) {
    delete metadata[key]
    if (existing && Object.hasOwn(existing.metadata, key)) metadata[key] = existing.metadata[key]
  }
  return metadata
}
