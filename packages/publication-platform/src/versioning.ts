import { publicationApiArticle, publicationToolArticle } from './responses'
import { articleFields, assertSlugChange } from './article'
import { PublicationApiError } from './errors'
import { publicationEvent, assertPublicationMutation, updatePublicationIfUnchanged } from './lifecycle'
import type { PublicationPlatform, PublicationAuthContext } from './types'

async function find(platform: PublicationPlatform, identifier: string) {
  const article = await platform.publicationStore.getArticleByIdentifier(identifier.trim())
  if (!article) throw new PublicationApiError(404, 'article_not_found', 'Article not found.')
  return article
}

export async function publicationVersions(platform: PublicationPlatform, identifier: string) {
  const article = await find(platform, identifier)
  return {
    article: publicationApiArticle(article),
    versions: await platform.versionStore.listVersions(article.id),
  }
}

/** MCP defaults to a bounded index. REST continues to return full snapshots for SDK compatibility. */
export async function publicationVersionPage(
  platform: PublicationPlatform,
  identifier: string,
  options: Record<string, unknown>,
) {
  const { article, versions } = await publicationVersions(platform, identifier)
  const { offset = 0, limit = 50, includeContent = false } = options
  if (
    typeof offset !== 'number' ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    typeof limit !== 'number' ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 100 ||
    typeof includeContent !== 'boolean'
  ) {
    throw new PublicationApiError(
      400,
      'invalid_version_page',
      'Use a nonnegative offset, a limit from 1 to 100 and a boolean includeContent.',
    )
  }
  const page = versions.slice(offset, offset + limit)
  return {
    article: publicationToolArticle(article, includeContent),
    versions: includeContent ? page : page.map(({ contentMarkdown, metadata, ...version }) => version),
    total: versions.length,
    offset,
    limit,
    nextOffset: offset + page.length < versions.length ? offset + page.length : null,
  }
}

export async function restorePublicationVersion(
  platform: PublicationPlatform,
  identifier: string,
  versionId: string,
  actor?: PublicationAuthContext,
) {
  const article = await find(platform, identifier)
  assertPublicationMutation(actor, article, 'draft')
  const version = await platform.versionStore.getVersion(article.id, versionId)
  if (!version)
    throw new PublicationApiError(
      404,
      'article_version_not_found',
      'The requested article version could not be found.',
    )
  await assertSlugChange(platform, article, version.slug)
  const stored = version.metadata?.articleMetadata
  const metadata = {
    ...(stored && typeof stored === 'object' && !Array.isArray(stored)
      ? (stored as Record<string, unknown>)
      : article.metadata),
  }
  // Restore content only. A snapshot cannot reauthorize an old review, job or publication epoch.
  for (const key of [
    'publicationReview',
    'publicationHistory',
    'publicationRevision',
    'publicationEpoch',
    'publishedAt',
  ]) {
    delete metadata[key]
    if (Object.hasOwn(article.metadata, key)) metadata[key] = article.metadata[key]
  }
  const fields = articleFields({}, version.contentMarkdown, {
    category: typeof version.metadata?.category === 'string' ? version.metadata.category : null,
    tags: Array.isArray(version.metadata?.tags)
      ? version.metadata.tags.filter((t) => typeof t === 'string')
      : [],
  })
  const updated = await updatePublicationIfUnchanged(
    platform.publicationStore,
    article,
    {
      ...fields,
      title: version.title,
      slug: version.slug,
      contentMarkdown: version.contentMarkdown,
      metadata,
      status: 'draft',
      updatedAt: new Date().toISOString(),
    },
    publicationEvent('restore', actor, {
      restoredFromVersionId: version.id,
      restoredFromVersionNumber: version.versionNumber,
    }),
  )
  return { article: updated, restoredFromVersion: version }
}
