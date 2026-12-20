import type { IncomingMessage, ServerResponse } from 'node:http'
import type { PublicationWebsiteOptions } from './index.js'

export function createPublicationWebsiteNodeHandler(
  options: PublicationWebsiteOptions,
): (request: IncomingMessage, response: ServerResponse) => Promise<void>
