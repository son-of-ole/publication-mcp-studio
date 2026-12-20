import {
  publicationVersions,
  restorePublicationVersion,
  type PublicationAuthContext,
} from '@publication-mcp-studio/platform'
import { getPublicationPlatform } from './publication-platform.js'

export function listPublicationArticleVersions(identifier: string) {
  return publicationVersions(getPublicationPlatform(), identifier)
}
export function restorePublicationArticleVersion(input: {
  articleIdentifier: string
  versionId: string
  actor?: PublicationAuthContext
}) {
  return restorePublicationVersion(
    getPublicationPlatform(),
    input.articleIdentifier,
    input.versionId,
    input.actor,
  )
}
