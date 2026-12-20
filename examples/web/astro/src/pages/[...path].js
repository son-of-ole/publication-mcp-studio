import { createPublicationWebsiteHandler } from '@publication-mcp-studio/reader'
import { publicationOptions } from '../../../config.mjs'

export function ALL({ request }) {
  return createPublicationWebsiteHandler(publicationOptions())(request)
}
