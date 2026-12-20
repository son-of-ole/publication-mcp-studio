import express from 'express'
import { createPublishedNodeHandler, type PublicationStore } from '@publication-mcp-studio/platform'
import { getPublicationPlatform } from './publication-lib/publication-platform.js'

/** Only this read-only handler is mounted on the feed listener. */
export function createPublishedApp(
  getStore?: () => Pick<PublicationStore, 'listArticles' | 'getArticleByIdentifier'>,
) {
  const app = express()
  app.disable('x-powered-by')
  const platform = getPublicationPlatform()
  // Reuse the projection cache. The data file stamp invalidates it on the next read after a write.
  app.use(
    createPublishedNodeHandler({
      publicationStore: getStore?.() ?? platform.publicationStore,
      mediaStore: platform.mediaStore,
    }),
  )
  return app
}
