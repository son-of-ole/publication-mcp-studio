# Publication MCP Studio changelog

## 1.0.0

This release coordinates the private authoring engine, read-only website, four SDKs and a working Expo Router example. See the [release notes](docs/release-1.0.0.md) for verification, package installation and upgrade steps.

### Editing and publishing

- Prepare a nonempty draft or revision, inspect warnings, and publish the exact reviewed digest. Strict first publication and explicit approval are configurable. The starter enables both.
- Share a temporary private preview with comparison, Markdown, managed files, comments and suggestions. Record decisions, revoke links or schedule an approved edition. An edit invalidates the review and its schedule.
- Keep uploaded files reachable by checking their owner and existence. Choose the final slug before the first upload. A rename or restore that would break a managed link is rejected.
- Save version history with the article mutation in the bundled stores. Restore copies content to a draft. Recovered local backups invalidate access tokens, review links and pending publication jobs.
- Use consistent category and tag filters, cursor boundaries for articles with equal timestamps and compact MCP results. Dry-run the reindex command on older data before applying changes.

### Reading and integrations

- Read, search, filter and paginate server-rendered pages without JavaScript. Configure branding, navigation, layout, redirects and discovery feeds. Date-only bylines retain their calendar day.
- Use the public client and React hooks for the web or native apps. Install the reader on a Fetch or Node host. Expo, Next.js, Astro, Express and React/Vite examples consume packed SDKs in automated tests.
- Install the compiled engine and reference website separately from their own runtime archives and lockfiles. The website uses the same rendering build as Expo.
- Scaffold an isolated project, rotate scoped MCP connections, check setup, and use the same document checks and version tools on both engines.

### Compatibility

- `GET /api/publications/articles` defaults to published work. Use `status=draft` or `status=all` with a private read token. MCP `list_articles` defaults to both. Read `result.structuredContent` for complete tool results.
- `GET /content/articles` now returns compact cards. Fetch `/content/articles/{slug}` for the full article. Upgrade the feed and reader together.
- Use a new cursor chain when upgrading. Timestamp-only cursors are accepted as legacy boundaries. The old cursor cannot distinguish items created together.
- A database migration and catalog refresh are required for existing SQL deployments. Follow the [operations guide](docs/secure-operations.md) before changing an active store.

## 0.4.0

The [previous release](docs/release-0.4.0.md) introduced headless publishing, private revisions and managed attachments.
