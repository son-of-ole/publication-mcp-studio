import { createServer } from 'node:http'
import { createPublicationWebsiteNodeHandler } from '@publication-mcp-studio/reader/node'
import { branding, feedPort, siteUrl, websitePort } from './publication.config.mjs'

const serve = createPublicationWebsiteNodeHandler({
  publishedOrigin: process.env.PUBLICATION_PUBLISHED_ORIGIN || 'http://127.0.0.1:' + feedPort,
  siteUrl: process.env.PUBLICATION_SITE_URL || siteUrl,
  branding,
})
const website = createServer(serve)
website.listen(websitePort, '127.0.0.1', () =>
  console.log('Open http://127.0.0.1:' + websitePort + '/publications'),
)
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => website.close())
