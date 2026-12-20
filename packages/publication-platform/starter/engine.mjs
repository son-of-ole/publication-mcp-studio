import { createServer } from 'node:http'
import {
  createPublicationExpressHandler,
  createPublishedNodeHandler,
  getPublicationPlatform,
  runDuePublications,
} from '@publication-mcp-studio/platform'
import { enginePort, feedPort } from './publication.config.mjs'

const secret = process.env.PUBLICATION_TOKEN_SECRET
if (!secret || secret.length < 32) throw new Error('Set PUBLICATION_TOKEN_SECRET in .env.engine')
const platform = getPublicationPlatform()
await platform.publicationStore.listArticles({ status: 'published', limit: 1 })
const engine = createServer(
  createPublicationExpressHandler({
    platform,
    basePath: '/api/publications',
    tokenSecrets: [secret],
    requireReview: true,
    requireApproval: process.env.PUBLICATION_REQUIRE_APPROVAL === 'true',
    editorial: { reviewUrl: process.env.PUBLICATION_ENGINE_ORIGIN + '/api/publications/review' },
  }),
)
const feed = createServer(createPublishedNodeHandler(platform))
engine.listen(enginePort, '127.0.0.1', () => console.log('Private MCP engine listening on port', enginePort))
feed.listen(feedPort, '127.0.0.1', () => console.log('Published feed listening on port', feedPort))

let running = false
async function publishDue() {
  if (running) return
  running = true
  try {
    for (const result of await runDuePublications(platform)) console.log(result)
  } catch {
    console.error('Scheduled publication check failed. Pending editions will retry.')
  } finally {
    running = false
  }
}
const timer = setInterval(publishDue, 30_000)
timer.unref()
void publishDue()
for (const signal of ['SIGTERM', 'SIGINT'])
  process.once(signal, () => {
    clearInterval(timer)
    engine.close()
    feed.close()
  })
