# Publication MCP Studio 1.0.0

This release includes a private publishing engine, a separate reader website, four TypeScript SDKs, a CLI starter and projects for Expo, Next.js, Astro, Express and React. The [changelog](../CHANGELOG.md) lists the behavior changes. The [integration guide](publication-integration-guide.md) shows installation from local archives before a registry release.

## Before upgrading

- Save and rehearse restoring the original store and media. Apply the [database schema](../packages/publication-platform/migrations/neon_schema.sql) to SQL stores. Supabase also needs the engine policy export. Preview `reindex`, resolve conflicts and review holds, apply it and repeat. See [upgrade and rollback](secure-operations.md#upgrade-from-04).
- Upgrade the feed and website together. The catalog returns compact cards. Fetch the individual article for its body. Start fresh cursor chains. Private REST lists default to published articles, MCP lists default to all articles. See [REST and MCP](publication-rest-contract.md).
- Use the final slug before uploading files. Empty and frontmatter-only drafts cannot go live. Updates to a published story go through a private revision. The strict workflow preserves the saved Markdown and tracks publication time separately.
- The starter requires a digest and approval. Existing reference installations opt in with `PUBLICATION_REQUIRE_REVIEW` and `PUBLICATION_REQUIRE_APPROVAL`. Update clients to send `expectedDigest` first. See [review and scheduling](publications-agent-workflows.md).
- Give Expo Hosting an HTTPS published feed and canonical site origin. Native readers use the public website URL. No Expo or browser bundle needs an engine credential. Follow [Expo setup](../examples/expo/README.md) for the server export and separate native builds.

## Local verification

The 1.0.0 workspace was exercised on macOS with Node.js 24.24.0 and pnpm 10.13.1. These checks use disposable articles, local services and package consumers.

| Area | What was exercised |
| --- | --- |
| Workspace | Production builds, type checks and 119 tests across the four packages, reference API and website |
| SDKs | All four packed exports and declarations, clean TypeScript consumer, CLI, writer and publisher rotation, stdio, REST, MCP, managed files, private revisions and withdrawal |
| Private workflow | Browser previews, source comparison, feedback and invalidation. Compiled services recovered an approved schedule after a restart, published the exact reviewed edition once and withdrew it. A loopback SMTP receiver captured four notifications |
| Data | PostgreSQL 17.12, Neon adapter with local media, Supabase SDK through PostgREST 16.8 with local storage fixtures. Both adapters delivered 50 records sharing a timestamp across five pages, rolled back a failed history insert and passed concurrent scheduling, revision and withdrawal checks |
| Recovery | An encrypted local restore retained published and draft content, three versions and file bytes. Previous tokens, review links and schedules stayed inactive. Four writers retained all 40 records |
| Website | Chromium at five viewport widths from 320 to 1350 pixels, keyboard navigation, Pacific time, search, paging, no-JavaScript delivery, charts, clipboard fallback, canonical URLs, Markdown, feeds, sitemap and media withdrawal |
| Host examples | Production Next.js and Astro routes, Express and a React catalog built with Vite. Expo Router server export under `expo serve` and local `workerd`, with HTML, discovery feeds, managed files and withdrawal |
| Native | Android and iOS Hermes exports. Expo Go on an Android API 35 emulator exercised search, topic filters, article navigation, scrolling, tables and following a story link. Use the web edition for typeset math and interactive charts |

### Directory performance

A repeatable fixture uses 20,000 characters per article and a first page of 12 cards. Sizes are uncompressed bytes. The standalone reader's initial JavaScript was 3,683 bytes, or 1,633 bytes gzipped. Styles, fonts, media and optional chart code are separate downloads.

| Articles | Initial HTML | First feed response | First-page feed requests |
| ---: | ---: | ---: | ---: |
| 500 | 11,252 | 6,503 | 1 |
| 5,000 | 11,277 | 6,526 | 1 |

The original 0.4 review measured roughly 10.56 MB of directory HTML for 500 sample articles. The new directory renders cards and fetches the article body when a reader opens it. These are synthetic response sizes. Local filesystem startup time and deployed network latency will vary.

## Reproduce

Use Node.js 24, pnpm 10.13.1, npm, Git, tar, zip and unzip. Install Chromium with Playwright. Database checks require `initdb`, `pg_ctl` and PostgREST on `PATH` under an unprivileged user. The [CI configuration](../.github/workflows/verify.yml) describes the Linux setup.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm test
node packages/publication-platform/scripts/verify-tarball.mjs
pnpm verify:docs
pnpm verify:production --stage
pnpm verify:recovery
pnpm verify:database
pnpm exec playwright install chromium
pnpm verify:browser
pnpm verify:performance
pnpm verify:sdk --stage
pnpm verify:hosts --archives=output/releases/v1.0.0
pnpm verify:expo --archives=output/releases/v1.0.0
pnpm bundle:release
```

The production check builds archives of the compiled engine and website, installs each with `npm ci --omit=dev` away from the checkout and verifies them together. The `--stage` option retains the tested service archives in `output/releases/v1.0.0/services/` with their own checksums and source manifest. See [deployment instructions](publication-integration-guide.md#deploy-the-reference-processes-independently).

The docs check validates the [OpenAPI 3.1 file](openapi.yaml), compares route coverage, checks real response examples and verifies local guide links. Staging writes four npm tarballs, two self-contained example projects, `manifest.json` and `SHA256SUMS` under `output/releases/v1.0.0/`. Check the manifest's source revision and working tree flag. Verify hashes with `shasum -a 256 -c SHA256SUMS` on macOS or `sha256sum -c SHA256SUMS` on Linux from that directory.

Run `pnpm bundle:release` on the same clean Git revision as staging. It verifies the six archive checksums, packages them with a locked npm installer and integration guides, then extracts the ZIP and exercises the starter from it. A web-only Expo export and the starter website share that generated feed. The test publishes a story with a CSV, updates it through an approved revision and withdraws it from both websites without rebuilding. The ZIP and its SHA-256 sidecar appear alongside the six archives. Extract it in a new directory and follow its README.

## Before a public launch

1. Check hosted CI and the exact release artifacts against the release commit. Follow the [registry process](../packages/publication-platform/PUBLISHING.md) if publishing to npm.
2. Qualify actual database roles, private object storage, backups, ingress, email delivery and network isolation in the chosen environment. The local tests do not establish hosted provider behavior.
3. On the intended Expo project, check a preview against its actual public HTTPS feed and canonical domain. Test the same disposable article before publication, after release, after a revision and after withdrawal. Confirm any CDN respects withdrawal.
4. Verify installed native builds on intended Android and iOS devices, including iOS runtime behavior, before distributing them. Native bundle export alone does not establish signed build or device behavior.

No GitHub push, npm release, live provider modification, public deployment, external email or app store submission is implied by these local results.
