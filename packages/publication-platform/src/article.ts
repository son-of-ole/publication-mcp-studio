import { PublicationApiError } from './errors'
import {
  formatArticleFrontmatter,
  parseArticleFrontmatter,
  KNOWN_METADATA_KEYS,
  type PublicationFrontmatter,
} from './frontmatter'
import type { PublicationArticleRecord, PublicationPlatform } from './types'
import { getPublicationAttachments } from './attachments'

type Fields = {
  category?: unknown
  tags?: unknown
  metadata?: Record<string, unknown>
  customFrontmatter?: Record<string, unknown>
}
const strings = (input: unknown) =>
  Array.isArray(input)
    ? [
        ...new Set(
          input
            .map(String)
            .map((item) => item.trim())
            .filter(Boolean),
        ),
      ]
    : []
const category = (input: unknown) => (typeof input === 'string' ? input.trim() || null : null)

/** Top-level fields override metadata and frontmatter, including explicit clears. */
export function articleFields(
  input: Fields,
  markdown: string,
  fallback?: Pick<PublicationArticleRecord, 'tags' | 'category'>,
) {
  const { frontmatter } = parseArticleFrontmatter(markdown)
  const meta = input.metadata
  const label = [
    input.category,
    meta?.publicationLabel,
    meta?.category,
    input.customFrontmatter?.publicationLabel,
    input.customFrontmatter?.category,
    frontmatter.publicationLabel,
    frontmatter.category,
    fallback?.category,
  ].find((value) => value !== undefined)
  const tags = input.tags ?? meta?.tags ?? input.customFrontmatter?.tags ?? frontmatter.tags ?? fallback?.tags
  return { category: category(label), tags: strings(typeof tags === 'string' ? tags.split(',') : tags) }
}

const publicFields = new Set<string>([
  ...KNOWN_METADATA_KEYS,
  'category',
  'imageUrl',
  'description',
  'collections',
  'featured',
])
function documentField(key: string, value: unknown) {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'boolean' || typeof value === 'number') return String(value)
  if (value === null) return ''
  if (Array.isArray(value) && value.every((v) => typeof v === 'string')) return strings(value)
  throw new PublicationApiError(400, 'invalid_frontmatter', key + ' must contain text or a list of strings.')
}

function objectFields(value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

/** A body patch preserves the saved frontmatter. A full Markdown document replaces it. */
export function publicationDocumentForWrite(
  input: Record<string, unknown>,
  existing?: PublicationArticleRecord,
) {
  const metadata = objectFields(input.metadata)
  const custom = objectFields(input.customFrontmatter ?? input.custom_frontmatter)
  const raw = input.contentMarkdown ?? input.content_markdown
  if (
    (raw !== undefined && typeof raw !== 'string') ||
    (input.body !== undefined && typeof input.body !== 'string')
  )
    throw new PublicationApiError(400, 'invalid_markdown', 'Markdown and body must be strings.')
  const source = typeof raw === 'string' ? raw : (existing?.contentMarkdown ?? '')
  const parsed = parseArticleFrontmatter(source)
  const frontmatter: PublicationFrontmatter = { ...parsed.frontmatter }
  let changed = false
  for (const [key, value] of [
    ...Object.entries(custom),
    ...Object.entries(metadata).filter(([k]) => publicFields.has(k)),
  ]) {
    if (!/^[a-zA-Z0-9_-]+$/.test(key) || ['__proto__', 'prototype', 'constructor'].includes(key))
      throw new PublicationApiError(400, 'invalid_frontmatter', 'Use a simple frontmatter key.')
    frontmatter[key] = documentField(key, value)
    changed = true
  }
  const title = [input.title, frontmatter.title, existing?.title].find(
    (v) => typeof v === 'string' && v.trim(),
  ) as string | undefined
  if (!title)
    throw new PublicationApiError(
      400,
      'article_title_missing',
      'A title is required to create or update an article.',
    )
  const fields = articleFields(
    { category: input.category, tags: input.tags, metadata, customFrontmatter: custom },
    source,
    raw === undefined ? existing : undefined,
  )
  if (input.tags !== undefined || metadata.tags !== undefined || custom.tags !== undefined) {
    frontmatter.tags = fields.tags
    changed = true
  }
  if (
    input.category !== undefined ||
    [custom, metadata].some((o) => o.category !== undefined || o.publicationLabel !== undefined)
  ) {
    delete frontmatter.category
    frontmatter.publicationLabel = fields.category || ''
    changed = true
  }
  if (frontmatter.title !== undefined && frontmatter.title !== title.trim()) {
    frontmatter.title = title.trim()
    changed = true
  }
  const body = raw === undefined && typeof input.body === 'string' ? input.body : parsed.body
  const contentMarkdown =
    changed || body !== parsed.body ? formatArticleFrontmatter(frontmatter, body) : source
  return { title: title.trim(), contentMarkdown, ...fields }
}

export function slugifyPublicationTitle(value: string) {
  return (
    value
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '') || 'untitled-publication'
  )
}

export function publicationSummary(article: PublicationArticleRecord) {
  const { contentMarkdown: _markdown, metadata, ...fields } = article
  // Lists should remain bounded even with large transcripts or private reviews.
  return { ...fields, metadata: { attachmentCount: getPublicationAttachments(article).length } }
}

export function assertArticleSlug(slug: string) {
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(slug) || /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(slug))
    throw new PublicationApiError(
      400,
      'invalid_slug',
      'Use a non-UUID slug with letters, digits, underscores or dashes (up to 200 characters).',
    )
}

export async function assertSlugChange(
  platform: PublicationPlatform,
  article: PublicationArticleRecord,
  slug: string,
) {
  if (article.slug === slug) return
  assertArticleSlug(slug)
  if (article.metadata.publicationRevision) {
    throw new PublicationApiError(409, 'revision_slug_fixed', 'A revision keeps the original public slug.')
  }
  if (
    getPublicationAttachments(article).length ||
    (await platform.mediaStore.listMedia(article.slug, 1)).length
  ) {
    throw new PublicationApiError(
      409,
      'media_slug_fixed',
      'This slug owns uploaded files. Keep the slug or create a new draft and upload the files there.',
    )
  }
}

export function validatePublicationBody(article: PublicationArticleRecord) {
  return Boolean(article.title.trim() && parseArticleFrontmatter(article.contentMarkdown).body.trim())
}

export async function validatePublicationFiles(
  article: PublicationArticleRecord,
  slug: string,
  media?: PublicationPlatform['mediaStore'],
) {
  const attachments = getPublicationAttachments(article)
  if (
    Array.isArray(article.metadata.attachments) &&
    attachments.length !== article.metadata.attachments.length
  )
    throw new PublicationApiError(
      400,
      'invalid_attachments',
      'Repair invalid attachment metadata before publishing.',
    )
  const urls = new Set([
    ...attachments.map((file) => file.url),
    ...(article.contentMarkdown.match(
      /\/__publication-(?:local\/media|assets)\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_.-]+/g,
    ) ?? []),
  ])
  if (urls.size > 100)
    throw new PublicationApiError(400, 'too_many_assets', 'Reference at most 100 managed files per article.')
  for (const url of urls) {
    const file = await media?.getMediaByPublicUrl?.(url)
    if (!file || file.articleSlug !== slug || !media?.readMedia)
      throw new PublicationApiError(
        409,
        'media_unavailable',
        'A referenced file is missing or belongs to another article. Repair it before publishing.',
      )
    try {
      const bytes = await media.readMedia(file)
      if (file.sizeBytes != null && file.sizeBytes !== bytes.byteLength)
        throw new Error('Unexpected file size')
    } catch {
      throw new PublicationApiError(
        409,
        'media_unavailable',
        'A referenced file could not be read. Repair it before publishing.',
      )
    }
  }
}

export async function requirePublishable(
  article: PublicationArticleRecord,
  slug: string,
  media?: PublicationPlatform['mediaStore'],
) {
  if (!validatePublicationBody(article))
    throw new PublicationApiError(
      400,
      'empty_publication',
      'Title and non-empty body text are required before publishing.',
    )
  await validatePublicationFiles(article, slug, media)
}

export function publicationMetadataForWrite(
  input: Record<string, unknown>,
  existing?: PublicationArticleRecord,
) {
  // Platform-owned workflow state and attachments are changed only by their dedicated operations.
  const internal = [
    'publicationRevision',
    'publicationEpoch',
    'publicationReview',
    'publicationHistory',
    'publishedAt',
    'attachments',
  ]
  const metadata = { ...input }
  // Indexed fields are represented in the saved document, including explicit clears.
  for (const key of publicFields) delete metadata[key]
  for (const key of internal) {
    delete metadata[key]
    if (existing && Object.hasOwn(existing.metadata, key)) metadata[key] = existing.metadata[key]
  }
  return metadata
}
