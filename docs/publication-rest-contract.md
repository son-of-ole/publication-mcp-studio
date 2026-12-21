# Publication HTTP and MCP contract

[OpenAPI 3.1](openapi.yaml) defines the v1.0.0 operations, data shapes and required scopes. The workspace [health specification](../lib/api-spec/openapi.yaml) stays separate for its generated health client. Run `pnpm verify:docs` after building to validate the publication specification, request routing, sample responses and links.

## Service origins

| Service | Example | Callers |
| --- | --- | --- |
| Private engine | `https://engine.example.com/api/publications` | Scoped editorial clients and operators |
| Published feed | `https://feed.example.com` | Reader servers |
| Website | `https://journal.example.com` | Web browsers, native readers and crawlers |

The same path can mean different things on different listeners. A website should never proxy an arbitrary engine route. Web and feed reads use GET or HEAD. Send JSON to the engine with `Content-Type: application/json` and `Authorization: Bearer <token>`. Legacy integrations may use `x-publication-token`. Keep engine credentials out of URLs.

## Engine endpoints

Paths below are relative to `/api/publications`. The portable handler accepts a configurable `basePath`. Set it to `/api/publications` when using the client defaults.

| Operation | Required scope | Result |
| --- | --- | --- |
| `GET /mcp/health` | None | Protocol and service health |
| `POST /mcp` | `mcp:connect` and the tool's scopes | JSON-RPC result or correlated error |
| `GET /articles` | `articles:read` | `articles`, `count`, `total`, `pageSize` and an optional `nextCursor` |
| `GET /articles/{identifier}` | `articles:read` | One `article` by slug or UUID |
| `POST /articles` and `PATCH /articles/{identifier}` | `articles:write` | Saved `article`. Creation returns 201 |
| `POST /articles/{identifier}/publish` | `articles:publish` | Published `article` after checking `expectedDigest` |
| `POST /articles/{identifier}/unpublish` | `articles:publish` | Withdrawn draft |
| `DELETE /articles/{identifier}` | `articles:delete` | `deleted: true` and the previous `article` |
| `GET /articles/{identifier}/versions` | `articles:read` | Article and full saved snapshots |
| `POST /articles/{identifier}/versions/{versionId}/restore` | `articles:write` | Restored draft and `restoredFromVersion` |
| `GET /verify` and `POST /verify` | `articles:read` and any enabled skill required by the check | Available verifiers and presets, or the requested check and document structure |
| `POST /reviews/{tool}` | `articles:read` and the [editorial scope](publications-agent-workflows.md) | `review`, `history` and optional delivery state. Creation also returns `reviewUrl` once |
| `GET /tokens` and `POST /tokens/{tokenId}/revoke` | `tokens:read` or `tokens:write` respectively | Inventory or revoked record |

The reference engine also exposes anonymous compatibility reads of published articles. Portable clients should supply a scoped read credential to the engine. Use the published website for public applications. The reference-only routes include token creation, owner audit, legacy private media endpoints, text import/export and optional agent generation. See the specification for their request formats.

### Filtering and pagination

- REST lists default to `status=published`. Authorized clients can request `draft` or `all`. MCP `list_articles` defaults to `all`.
- Use `search`, `category`, `tag` and `tags`. Send repeated tags or a comma-separated list. Both `tag=math&tags=latex` and `tags=math,latex` require both tags.
- Results are ordered by descending creation timestamp and ID. The default limit is 50, capped at 100. Choose offset or cursor pagination. Pass the opaque cursor back unchanged with the same filters, ending on an empty page or absent cursor. A last nonempty page may supply a cursor.
- Lists default to `includeContent=false`. Summaries omit Markdown, parsed documents and attachment transcripts. A single article includes content by default. The [metadata guide](metadata-conventions.md) defines patch behavior.

### MCP messages

Send JSON-RPC 2.0 via POST. Use `initialize` and `tools/list` to discover the current host and token's operations. A preparation request looks like this.

```json
{
  "jsonrpc": "2.0",
  "id": "check-1",
  "method": "tools/call",
  "params": {
    "name": "prepare_publication",
    "arguments": { "identifier": "lake-ice-in-march" }
  }
}
```

Inspect `result.structuredContent.ready` and the returned `article`, `digest` and `guidance`. A blocking problem supplies `issue`. `prepare_publication`, revisions and chunked uploads are MCP tools used by the typed client. The seven editorial actions also accept JSON at `/reviews/<tool_name>`. The human preview under `/review` uses its own expiring link. Treat the whole link as private.

Large results use concise text fallbacks. `list_article_versions` returns summaries, `total` and nullable `nextOffset`. Supply `offset`, `limit` and `includeContent: true` to read a small page of snapshots. The stdio bridge caps response bytes at 4 MiB. JSON input is capped at 1 MiB. For larger files use the [chunked upload workflow](publications-agent-workflows.md).

## Public reads

| Website path | Response |
| --- | --- |
| `/` | Redirect to the archive, preserving query parameters |
| `/publications` | Server-rendered directory. Supports `q`, `author`, `category`, `tag`, `collection`, `sort` and `page` |
| `/publications/{slug}` | Complete HTML with canonical link, social metadata, structured data and Markdown alternate |
| `/publications/{slug}.md` or `/publications/{slug}/raw` | Markdown with absolute links, attachment text and canonical metadata |
| `/content/articles` | Compact catalog with cards, `total`, `limit`, `offset` and facet names |
| `/content/articles/{slug}` | Published `article` and display `card` |
| `/feed.xml` and `/feed.json` | RSS and JSON Feed for up to 25 recent editions |
| `/sitemap.xml` and `/robots.txt` | Discovery and crawl instructions |
| `/healthz` | Published service readiness |
| `/__publication-local/media/{slug}/{file}` and `/__publication-assets/{slug}/{file}` | Managed file while referenced by its published owner |

The feed serves `/articles`, `/articles/{slug}`, `/locations?offset=0`, managed files and `/healthz`. Location pages contain at most 500 records. Use `limit` from 1–100, a one-based `page` or zero-based `offset` on the catalog. The website defaults to 12 cards. `sort=recent` orders by publication date and `sort=featured` promotes featured stories first. `exclude` removes one slug from suggestions.

Reader credentials cannot expand visibility. A draft, missing article, unpublished file or deleted article returns 404. A configured old slug can return 308 for a published destination. Dynamic responses use `no-store`. Reader upstream failures return 503. The public applications have no publication write route.

## Failure handling

For REST inspect the HTTP status and machine-readable `code` when supplied. For JSON-RPC inspect `error.code`, `error.message` and `error.data`. The typed client preserves the business code on `PublicationClientError`.

| Status | Handling |
| --- | --- |
| 400 | Repair invalid input, including blank prose or an invalid cursor |
| 401 or 403 | Verify the connection, role, expiry and required skill |
| 404 | Confirm the identifier and the service origin. Public reads require a published slug |
| 409 | Read the latest edition and review status. Re-prepare after an edit, create a new revision if the live base changed, or cancel an outstanding schedule |
| 413 | Reduce the request or use bounded file uploads |
| 429 | Honor the reference engine's retry interval |
| 503 | Check the feed origin, readiness and store. Reconcile the saved article and history before retrying a write |
