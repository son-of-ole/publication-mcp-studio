# Publication MCP Studio 1.0.0

Write and review Markdown in a private publishing engine. Serve the approved edition as a searchable website, a downloadable source document and a native reading experience. A published feed connects the engine to independent readers, including the [Expo Router app](examples/expo/README.md).

| What you want to do | Start here |
| --- | --- |
| Try a publication with sample content | [Create an isolated starter](#create-an-isolated-starter) |
| Embed the reader in a site or app | [Integration guide](docs/publication-integration-guide.md) and [web examples](examples/web/README.md) |
| Connect an MCP client, share a review or schedule a story | [Editorial workflow](docs/publications-agent-workflows.md) |
| Write an integration | [REST and MCP contract](docs/publication-rest-contract.md), [OpenAPI 3.1](docs/openapi.yaml) and [metadata conventions](docs/metadata-conventions.md) |
| Upgrade an existing deployment | [Operations](docs/secure-operations.md), [changelog](CHANGELOG.md) and [release checks](docs/release-1.0.0.md) |

## Create an isolated starter

With Node.js 24 or later, run the following in the parent directory of your new publication.

```sh
npx --package=@publication-mcp-studio/platform@1.0.0 publication-mcp init field-notes --name "Field Notes"
cd field-notes
npm install
npm run connect
npm run doctor
npm run dev
```

To use the release ZIP or build from a checkout with pnpm 10.13.1, follow the [archive instructions](docs/publication-integration-guide.md#install-the-verified-artifacts).

From another terminal in `field-notes`, run `npm run demo`. The local example creates a story, requests review, approves the saved edition with the publisher role and publishes it. Open [the sample story](http://127.0.0.1:8082/publications/first-observation) or [the archive](http://127.0.0.1:8082/publications). The starter uses ports 8080, 8081 and 8082. Stop it before running the reference workspace with its default ports.

Choose the final slug before uploading files. All new starter publications require the reviewed digest and an approval. Edit the name, navigation and layout in `publication.config.mjs`. Credentials and data stay under `.env.engine` and `.private/`. Keep both off the website.

## How publication works

```text
Private MCP / REST clients
         │
   authoring engine :8080 ─── article store, history and private media
         │
   published feed :8081 ───── read-only website ───── public web and native clients
```

The engine serves two listeners. Only the private listener accepts authoring requests. The feed accepts GET and HEAD for published content and referenced assets. The public website receives a feed origin, a canonical site origin and optional branding. It never needs an engine credential, admin password or database connection.

1. A writer drafts the article, attaches supporting files and prepares the exact saved content.
2. An editor can read the private preview, compare it with the live edition, suggest changes and record a decision. A changed draft needs fresh review.
3. A publisher releases the reviewed digest or schedules the approved edition. An update to an existing article uses a private revision and keeps the canonical slug.
4. The reader serves initial HTML, math, tables, article navigation, Markdown, RSS, JSON Feed, sitemap and public JSON. Withdrawing an edition removes it and its managed file references from new website requests without rebuilding the app.

## SDKs

All four packages use version 1.0.0. The [installation guide](docs/publication-integration-guide.md) covers npm, verified archives and separate host configuration.

| Package | Use |
| --- | --- |
| [`@publication-mcp-studio/platform`](packages/publication-platform/README.md) | Node engine, CLI, scoped connections, stores, review tools and published feed |
| [`@publication-mcp-studio/client`](packages/publication-client/README.md) | Typed private REST/MCP client and a tokenless `/reader` for browser and native reads |
| [`@publication-mcp-studio/react`](packages/publication-react/README.md) | React and React Native `/reader` hooks for catalog, article and Markdown reads |
| [`@publication-mcp-studio/reader`](packages/publication-reader/README.md) | Server-rendered website, Fetch routes, `/node` handler and matching browser assets |

## Run the reference workspace

Use Node.js 24 or later and pnpm 10.13.1. From the repository root run `pnpm install --frozen-lockfile`, then `pnpm dev`. This starts the engine and published feed plus [the reference website](http://127.0.0.1:5180/publications). The local runner generates an ignored `.env.local` on first use, isolates records in `.publication-local-dev/`, and limits the website environment. Change `PUBLICATION_WEB_PORT`, `PUBLICATION_API_PORT` or `PUBLICATION_FEED_PORT` in that file to adjust ports. Restart the runner after SDK changes.

Run `pnpm engine:connect` in another terminal for a seven-day, scoped agent connection at `http://127.0.0.1:8080/api/publications/mcp`. The default role can draft, upload and publish. Use `pnpm engine:connect --role writer` and `pnpm engine:connect --role publisher` for separate credentials. Reissuing a role rotates its token. Protect the generated private files.

For a trusted local harness use `.publication-local-dev/mcp-harness.json`. Its stdio bridge can renew the local credential through the owner's private configuration. `pnpm engine:connect:codex` configures the local project only. Remote clients require a separate reachable HTTPS engine and their own credential rotation.

## Package the services

Run `pnpm stage:services` to build, test and save the two standalone services in `output/releases/v1.0.0/services/`. The private engine and public website each include a runtime lockfile and README. The services are separate from the SDK ZIP. The [deployment guide](docs/publication-integration-guide.md#deploy-the-reference-processes-independently) covers scoped configuration and checks for each host.

## Verify the release

```sh
pnpm build
pnpm test
pnpm verify:docs
pnpm verify:production --stage
pnpm verify:recovery
pnpm verify:sdk --stage
pnpm exec playwright install chromium
pnpm verify:browser
pnpm verify:performance
pnpm verify:hosts --archives=output/releases/v1.0.0
pnpm verify:expo --archives=output/releases/v1.0.0
pnpm bundle:release
```

`pnpm bundle:release` uses `zip` and `unzip` to create a single installable kit and retests setup from the extracted copy. Run it on the same clean commit as staging.

`pnpm verify:database` additionally needs PostgreSQL server tools and PostgREST on `PATH`. [CI](.github/workflows/verify.yml) runs these checks in disposable environments. The [release notes](docs/release-1.0.0.md) distinguish local verification from external deployment, provider and device checks.

[MIT license](LICENSE)
