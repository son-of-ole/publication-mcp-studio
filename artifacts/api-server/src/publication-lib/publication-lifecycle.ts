import { createPublicationRevision, preparePublication, publishPublicationRevision, type PublicationAuthContext } from '@publication-mcp-studio/platform'
import { getPublicationPlatform } from './publication-platform.js'
import { createPublicationArticleVersionSnapshot } from './publication-versioning.js'

export async function createRevision(identifier: string, actor: PublicationAuthContext) {
  const article = await createPublicationRevision(getPublicationPlatform().publicationStore, identifier, actor)
  await createPublicationArticleVersionSnapshot({ article, sourceAction: 'revision.create', actor })
  return { article }
}
export async function prepare(identifier: string, actor: PublicationAuthContext) {
  const platform = getPublicationPlatform()
  return preparePublication(platform.publicationStore, identifier, actor, platform.mediaStore)
}
export async function publishRevision(identifier: string, digest: string, actor: PublicationAuthContext) {
  const platform = getPublicationPlatform()
  const article = await publishPublicationRevision(platform.publicationStore, identifier, digest, actor, platform.mediaStore)
  await createPublicationArticleVersionSnapshot({ article, sourceAction: 'revision.publish', actor })
  return { article }
}
