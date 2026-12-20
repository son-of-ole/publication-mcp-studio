import { createPublicationRevision, preparePublication, publishPublicationRevision, type PublicationAuthContext } from '@publication-mcp-studio/platform'
import { getPublicationPlatform } from './publication-platform.js'

export async function createRevision(identifier: string, actor: PublicationAuthContext) {
  const article = await createPublicationRevision(getPublicationPlatform().publicationStore, identifier, actor)
  return { article }
}
export async function prepare(identifier: string, actor: PublicationAuthContext) {
  const platform = getPublicationPlatform()
  return preparePublication(platform.publicationStore, identifier, actor, platform.mediaStore)
}
export async function publishRevision(identifier: string, digest: string, actor: PublicationAuthContext) {
  const platform = getPublicationPlatform()
  const article = await publishPublicationRevision(platform.publicationStore, identifier, digest, actor, platform.mediaStore,{requireApproval:process.env.PUBLICATION_REQUIRE_APPROVAL==='true'})
  return { article }
}
