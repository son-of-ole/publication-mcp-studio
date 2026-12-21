# Publication MCP Studio workspace

This is a pnpm 10.13.1 workspace on Node.js 24. The four TypeScript SDKs under `packages/` ship with the same version. The Express engine in `artifacts/api-server` and server-rendered reader in `artifacts/publication-studio` demonstrate the two sides of the platform. Implement portable behavior in the SDKs and keep the reference hosts aligned.

## Local development

- Run `pnpm install --frozen-lockfile`, then `pnpm dev` for the isolated filesystem engine, published feed and reader. SDK exports point at `dist/`. Rebuild with `pnpm build:sdk` after changing SDK source.
- Run `pnpm build` for the SDKs, type checks and production artifacts. Run `pnpm test` for the unit and integration suites. See the [release checklist](docs/release-1.0.0.md) for the browser, database, recovery, production, Expo and package tests.
- Use [the OpenAPI contract](docs/openapi.yaml) for publication clients. The `lib/api-spec` code generation project describes the workspace health endpoint only.
- Start with the [README](README.md), [integration guide](docs/publication-integration-guide.md), [Expo example](examples/expo/README.md) or [package release instructions](packages/publication-platform/PUBLISHING.md).

## Website deployment

The public Replit port is 19344. Serve the reference reader with the built server and browser assets. Configure `PUBLICATION_SITE_URL` and `PUBLICATION_PUBLISHED_ORIGIN` for the public website and direct read-only feed. Optional branding uses `PUBLICATION_BRAND`. A static wildcard rewrite would break server-rendered and withdrawn articles.

Keep the engine on a separate secured origin. Only the engine needs authoring credentials, persistent state and provider access. Never proxy the engine's `/api` through the website. Use the platform migration for the article store and follow [the operations guide](docs/secure-operations.md) before changing a shared database.
