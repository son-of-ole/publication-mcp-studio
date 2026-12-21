# @publication-mcp-studio/platform

The Node.js 24+ engine SDK for Publication MCP Studio. It supplies the article, media, token and history stores, REST and MCP handlers, review workflow, scheduled publication worker and a separate published feed. Public browsers and Expo screens use `@publication-mcp-studio/client/reader`.

## Start an isolated publication

Install the 1.0.0 platform archive in a tools directory. Once the coordinated versions are available in your registry, the generated project can install its dependencies by version. To use local release archives for all packages, follow the [local installation guide](https://github.com/son-of-ole/publication-mcp-studio/blob/main/docs/publication-integration-guide.md).

```sh
npm install ./publication-mcp-studio-platform-1.0.0.tgz
npx publication-mcp init journal --name "Field Notes" --adapter local
cd journal
npm install
npm run connect
npm run doctor
npm run dev
```

For a staged release, append `--archives /absolute/path/to/v1.0.0` to the init command. It checks the archives against `SHA256SUMS` and copies the three required packages to `journal/sdk`. Use `--interactive` for prompts. The CLI writes only to a new or empty project. The starter creates an engine at `127.0.0.1:8080`, a published feed at `:8081` and an independent reader at `:8082`. A separate terminal can run `npm run demo` for a local sample. The generated writer and publisher roles are distinct and the sample requires a reviewed digest and approval.

Keep `.private` and `.env.engine` on the trusted host. `npm run connect` rotates both connections. The CLI can also save a scoped connection without printing its credential.

```sh
npx publication-mcp issue-token --env-file .env.engine \
  --label Editor --scopes mcp:connect,articles:read,articles:write \
  --skills seo,scientific --connection-file .private/editor.json --rotate
npx publication-mcp stdio --connection-file .private/editor.json
```

The stdio bridge reads credentials from the file for each request. It uses HTTPS or loopback and writes only JSON-RPC to stdout. Restart it if the endpoint changes.

## Embed the services

```ts
import { createServer } from 'node:http'
import {
  createPublicationExpressHandler,
  createPublishedNodeHandler,
  getPublicationPlatform,
  runDuePublications,
} from '@publication-mcp-studio/platform'

const platform = getPublicationPlatform()
const secret = process.env.PUBLICATION_TOKEN_SECRET
if (!secret || secret.length < 32) throw new Error('Configure the engine signing key')
const authoring = createPublicationExpressHandler({
  platform,
  basePath: '/api/publications',
  tokenSecrets: [secret],
  requireReview: true,
  requireApproval: true,
  editorial: { reviewUrl: 'https://engine.example.com/api/publications/review' },
})
createServer(authoring).listen(8080, '127.0.0.1')
createServer(createPublishedNodeHandler(platform)).listen(8081, '127.0.0.1')
```

Use `createPublicationFetchHandler` for Web Requests and `createPublicationNextRouteHandlers` for a private Node App Router host. The portable default base path is `/publications`. Choose `/api/publications` to match the client defaults. Preserve the original URL and supply the unconsumed request body to the Node handler. Mount it before JSON middleware. Begin with the starter's [engine example](https://github.com/son-of-ole/publication-mcp-studio/blob/main/packages/publication-platform/starter/engine.mjs) for a worker that calls `runDuePublications(platform)` on startup and every 30 seconds. Pass `editorial.notify` to deliver review notifications in a custom host.

Serve a public website with `@publication-mcp-studio/reader` pointed at the **feed**. The lower-level `@publication-mcp-studio/platform/public` entry includes `createPublishedPublicationFetchHandler` for the JSON projection and `createPublicPublicationFetchHandler` for custom rendering.

## Persistence

Choose `PUBLICATION_PLATFORM_ADAPTER` explicitly. Server credentials belong on the engine only.

| Adapter | Setup |
| --- | --- |
| `local` | Set `PUBLICATION_LOCAL_ROOT_DIR` to a durable private directory and `PUBLICATION_LOCAL_SEED_DEMO_CONTENT=false`. Use a single host. |
| `neon` | Set `NEON_DATABASE_URL`. Apply [the schema](migrations/neon_schema.sql) or use `migrateNeonPublicationPlatform` with an authorized database connection. Use a persistent local media volume or private S3 storage. |
| `supabase` | Set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. Apply the schema and then `SUPABASE_PRIVATE_ENGINE_SQL` in a dedicated project. The private bucket is `article-assets`. |

`NEON_PUBLICATION_SCHEMA_SQL` matches the shipped migration. `SUPABASE_PRIVATE_MEDIA_SQL` is the storage subset of the full Supabase policy export. For an existing project, back up database and media, inspect `publication-mcp reindex --env-file .env.engine`, apply with `--apply` and repeat the dry run. Resolve pending reviews or conflicting edits first.

Custom adapters can start with `@publication-mcp-studio/platform/template`. Implement conditional draft updates and atomic revision replacement, durable history, efficient catalog and sitemap projections, private media access and due-job enumeration. The handlers reject unsupported conditional writes. See the [REST contract](https://github.com/son-of-ole/publication-mcp-studio/blob/main/docs/publication-rest-contract.md) and [operations guide](https://github.com/son-of-ole/publication-mcp-studio/blob/main/docs/secure-operations.md).
