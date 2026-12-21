# @publication-mcp-studio/react

React 18+ and React Native hooks. Install the client and React SDKs together in a project with React, using both 1.0.0 archives or matching registry versions once available.

```sh
npm install ./publication-mcp-studio-client-1.0.0.tgz ./publication-mcp-studio-react-1.0.0.tgz
```

## Published content

```tsx
'use client'
import { usePublicationCatalog } from '@publication-mcp-studio/react/reader'

export function Latest() {
  const { data, isLoading, error, refetch } = usePublicationCatalog({ limit: 5, sort: 'recent' })
  if (isLoading) return <p role="status">Loading…</p>
  if (error) return <button onClick={() => void refetch()}>Try again</button>
  return <ul>{data?.articles.map(card =>
    <li key={card.slug}><a href={'/publications/' + card.slug}>{card.title}</a></li>
  )}</ul>
}
```

In a browser, the default is the current site's `/content` endpoint. For Expo native, pass `origin: process.env.EXPO_PUBLIC_PUBLICATION_ORIGIN` with the public website origin. A native catalog receives the same cards. Use React Native `Text`, `Pressable` and `FlatList` to render them.

- `usePublicationCatalog({ origin, search, tag, limit, offset })` returns the current page, total and filter options.
- `usePublishedArticle(slug, { origin })` returns `{ article, card }` in `data`.
- `usePublicationMarkdown(slug, { origin })` returns the complete public Markdown text.

All hooks return `{ data, isLoading, error, refetch }`. Set `enabled: false` to suspend requests. A missing slug defers detail reads. Query changes cancel the preceding request.

The root entry also exports the original `useArticles` and `useArticle` for integrations with the private engine. Never embed a publisher token in a public browser or mobile application.

See the [Expo screens](https://github.com/son-of-ole/publication-mcp-studio/tree/main/examples/expo) and the [Vite catalog](https://github.com/son-of-ole/publication-mcp-studio/tree/main/examples/web/vite).
