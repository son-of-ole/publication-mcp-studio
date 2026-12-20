import { getPublicationPlatform } from './publication-platform.js'
import { publicationEvent, articleFields, assertSlugChange, assertPublicationMutation, updatePublicationIfUnchanged } from '@publication-mcp-studio/platform'
import type { PublicationAuthContext } from '@publication-mcp-studio/platform'
import { PublicationApiError } from './publication-errors.js'

export async function listPublicationArticleVersions(identifier: string) {
  const article = await findPublicationArticleByIdentifier(identifier)

  return {
    article,
    versions: await getPublicationPlatform().versionStore.listVersions(article.id),
  }
}

export async function restorePublicationArticleVersion(input: {
  articleIdentifier: string
  versionId: string
  actor?: PublicationAuthContext
}) {
  const article = await findPublicationArticleByIdentifier(input.articleIdentifier)
  assertPublicationMutation(input.actor, article, 'draft')
  const platform = getPublicationPlatform()
  const version = await platform.versionStore.getVersion(article.id, input.versionId)

  if (!version) {
    throw new PublicationApiError(404, 'article_version_not_found', 'The requested article version could not be found.')
  }

  await assertSlugChange(platform, article, version.slug)
  const restoredAt = new Date().toISOString()
  const updatedArticle = await updatePublicationIfUnchanged(platform.publicationStore, article, {
    ...articleFields({}, version.contentMarkdown),
    title: version.title,
    slug: version.slug,
    contentMarkdown: version.contentMarkdown,
    metadata: { ...(typeof version.metadata?.articleMetadata === 'object' && version.metadata.articleMetadata !== null ? version.metadata.articleMetadata as Record<string, unknown> : article.metadata), ...(article.metadata.publicationRevision ? { publicationRevision: article.metadata.publicationRevision } : {}), ...(article.metadata.publicationEpoch ? { publicationEpoch: article.metadata.publicationEpoch } : {}) },
    status: 'draft',
    updatedAt: restoredAt,
  }, publicationEvent('restore',input.actor, {
    restoredFromVersionId: version.id, restoredFromVersionNumber: version.versionNumber,
  }))

  return {
    article: updatedArticle,
    restoredFromVersion: version,
  }
}

async function findPublicationArticleByIdentifier(identifier: string) {
  const cleanIdentifier = identifier.trim()

  if (!cleanIdentifier) {
    throw new PublicationApiError(400, 'article_identifier_missing', 'An article identifier or slug is required.')
  }

  const article = await getPublicationPlatform().publicationStore.getArticleByIdentifier(cleanIdentifier)

  if (!article) {
    throw new PublicationApiError(404, 'article_not_found', `No article found for "${cleanIdentifier}".`)
  }

  return article
}
