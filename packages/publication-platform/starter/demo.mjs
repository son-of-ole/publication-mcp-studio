import { readFile } from 'node:fs/promises'
import { createPublicationClient } from '@publication-mcp-studio/client'
import { enginePort, websitePort } from './publication.config.mjs'

if (process.env.PUBLICATION_PLATFORM_ADAPTER !== 'local')
  throw new Error('The sample article is only available with the local adapter.')
async function role(name) {
  const connection = JSON.parse(await readFile('.private/' + name + '.json', 'utf8')).mcpServers
    .publicationEngine
  return createPublicationClient({
    origin: 'http://127.0.0.1:' + enginePort,
    token: connection.headers.Authorization.slice('Bearer '.length),
  })
}
const writer = await role('writer')
const publisher = await role('publisher')
const { article } = await writer.createArticle({
  slug: 'first-observation',
  title: 'The day the ice melted',
  metadata: {
    authors: ['Field team'],
    publicationLabel: 'Field notes',
    tags: ['Water', 'Spring'],
    abstract: 'Three observations from a lake at the change of seasons.',
  },
  body: '## Morning\n\nA thin layer of ice still covered the shore at dawn.\n\n## Afternoon\n\nBy noon, the open water reached the dock. The first swallows appeared at dusk.',
})
const { digest, ready, issue } = await publisher.preparePublication(article.id)
if (!ready) throw new Error(issue.message)
await writer.requestReview(article.id, digest)
await publisher.decideReview(article.id, digest, 'approved', { message: 'Approved local sample' })
await publisher.publishArticle(article.id, { expectedDigest: digest })
console.log('Read the example at http://127.0.0.1:' + websitePort + '/publications/' + article.slug)
