import { createPublicationWebsiteHandler } from '@publication-mcp-studio/reader'
import { publicationOptions } from '../../../config.mjs'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export function GET(request) {
  return createPublicationWebsiteHandler(publicationOptions())(request)
}
export const HEAD = GET
