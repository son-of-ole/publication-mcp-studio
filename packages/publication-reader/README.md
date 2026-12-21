# @publication-mcp-studio/reader

Serve a read-only publication website from a published feed. The reader renders HTML on the server, including headings, links, tables and math. Search, topics, pagination and Markdown work without browser JavaScript. Readers can also subscribe through RSS or JSON Feed.

Install the 1.0.0 reader archive locally with `npm install ./publication-mcp-studio-reader-1.0.0.tgz`. For a registry installation, use `@publication-mcp-studio/reader@1.0.0` once available.

## Express or Node

```js
import { createServer } from 'node:http'
import { createPublicationWebsiteNodeHandler } from '@publication-mcp-studio/reader/node'

const website = createPublicationWebsiteNodeHandler({
  siteUrl: 'http://127.0.0.1:8082',
  publishedOrigin: 'http://127.0.0.1:8081',
  branding: { name: 'Field Notes', layout: 'list', pageSize: 12 },
})
createServer(website).listen(8082, '127.0.0.1')
```

The Node handler includes its browser assets. In Express, register `app.use(website)` after any custom routes. It handles the rest of the request space, including unknown paths.

## Fetch and Expo Router

```ts
import { createPublicationWebsiteHandler } from '@publication-mcp-studio/reader'

export function GET(request: Request) {
  return createPublicationWebsiteHandler({
    publishedOrigin: process.env.PUBLICATION_PUBLISHED_ORIGIN!,
    siteUrl: process.env.PUBLICATION_SITE_URL!,
    branding: { name: 'Field Notes', accent: '#106658' },
  })(request)
}
export const HEAD = GET
```

Use a dedicated server route. Run `npx publication-reader-assets public` before the host build to install the matching files under `public/publication-assets`. The installer leaves an existing custom `cover.png` in place. Serve the files at `/publication-assets/*`. Keep the handler and assets on the same release.

Use a bare canonical site origin and a direct feed origin that serves `/articles`. The website never needs an API token or a database connection. Keep the private engine on its own origin. For native screens and custom browser views use the tokenless `@publication-mcp-studio/client/reader` and `@publication-mcp-studio/react/reader` entries.

See the [Expo application](https://github.com/son-of-ole/publication-mcp-studio/tree/main/examples/expo), [web host examples](https://github.com/son-of-ole/publication-mcp-studio/tree/main/examples/web) and [integration guide](https://github.com/son-of-ole/publication-mcp-studio/blob/main/docs/publication-integration-guide.md).
