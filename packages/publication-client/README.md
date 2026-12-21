# @publication-mcp-studio/client

Use `/reader` for published content in browsers, Expo and server rendering. Use the root entry for private REST and MCP workflows. Both are typed ESM exports.

Install a staged archive with `npm install ./publication-mcp-studio-client-1.0.0.tgz` or select `@publication-mcp-studio/client@1.0.0` from the registry once available.

## Read published work

```ts
import { createPublicationReader } from '@publication-mcp-studio/client/reader'

const reader = createPublicationReader({ origin: 'https://journal.example.com' })
const page = await reader.listArticles({ search: 'ice', tag: 'Water', limit: 12 })
const first = page.articles[0]
if (first) {
  const { article, card } = await reader.getArticle(first.slug)
  const markdown = await reader.getMarkdown(first.slug)
  console.log(card.title, reader.articleUrl(article.slug), markdown.length)
}
```

Omit `origin` for same-origin browser requests. For Expo, pass your public website as `origin`. Use `resolveUrl(relativeLink, slug)` for managed images and links. `PublicationReaderError.status` identifies HTTP failures. Missing articles report 404. A response with incomplete cards, malformed JSON or missing attachment fields reports 502 so a screen can show an error and retry. For a direct server-side feed integration set `feedPath: ''`, `origin` to the feed and `siteUrl` to the public website for canonical links and Markdown. No engine authorization is needed.

## Draft on a trusted server

```ts
import { createPublicationClient } from '@publication-mcp-studio/client'

const origin = 'https://engine.example.com'
const writer = createPublicationClient({ origin, token: process.env.WRITER_TOKEN })
const { article } = await writer.createArticle({
  title: 'Lake ice in March',
  slug: 'lake-ice-in-march',
  body: '## Field notes\n\nOpen water reached the dock at noon.',
  category: 'Research',
  tags: ['Water', 'Spring'],
  metadata: { authors: ['Alex Lee'], abstract: 'A study of the spring thaw.' },
})
const prepared = await writer.preparePublication(article.id)
if (!prepared.ready) throw new Error(prepared.issue?.message)
const review = await writer.requestReview(article.id, prepared.digest)
```

Keep `review.reviewUrl` private. Hand off the ID and reviewed digest to the authorized publisher. After an independent decision, the publisher can release the saved draft.

```ts
const publisher = createPublicationClient({ origin, token: process.env.PUBLISHER_TOKEN })
await publisher.decideReview(article.id, prepared.digest, 'approved')
await publisher.publishArticle(article.id, { expectedDigest: prepared.digest })
```

For a future release use `schedulePublication(id, digest, futureIsoDate)` in place of immediate publication. A worker must be running. Editing a reviewed draft invalidates its review and schedule. Changes to a live edition start with `createRevision(liveId)`. Prepare and review the revision ID, then call `publishRevision(revisionId, digest)`. The original slug remains public.

## Attach a file before review

```ts
const { asset } = await writer.uploadMedia({
  identifier: article.id,
  fileName: 'observations.csv',
  contentType: 'text/csv',
  data: new TextEncoder().encode('site,depth\nNorth,48'),
})
await writer.attachMedia(article.id, {
  url: asset.publicUrl,
  label: 'Depth observations',
  textContent: 'The water was 48 cm deep at the north station.',
})
```

Uploads use Web Crypto and the MCP transport. Use Node 24+ for the server code. Select the final slug first. Each file must contain 1 byte to 8 MiB. The public Markdown includes the supplied transcript once published.

## API details

- `origin` defaults the path to `/api/publications`. Set `pathPrefix` for a custom mount. `baseUrl` also accepts a complete API base.
- `listArticles({ status: 'draft', category: 'Research', tags: ['Water', 'Spring'], limit: 10 })` requires both tags. Send the previous `nextCursor` as `cursor` with the same filters. End on an empty page or absent cursor.
- `getArticle(id, false)` returns a summary. Pass a custom metadata type to `createPublicationClient<T>()` for additional stored fields. Shared metadata such as authors is written to Markdown frontmatter. Keep private notes in separate metadata fields.
- `listArticleVersions` and `restoreArticleVersion` support draft history. `listVerifiers` and `verifyDocument` use the token's enabled skills.
- `listTools`, `callTool` and `mcpRequest` return MCP envelopes. Read `result.structuredContent`. The typed workflow methods unwrap their results. `PublicationClientError` carries `status`, `code` and `details`.

Read the [integration guide](https://github.com/son-of-ole/publication-mcp-studio/blob/main/docs/publication-integration-guide.md), [REST contract](https://github.com/son-of-ole/publication-mcp-studio/blob/main/docs/publication-rest-contract.md) and [metadata conventions](https://github.com/son-of-ole/publication-mcp-studio/blob/main/docs/metadata-conventions.md).
