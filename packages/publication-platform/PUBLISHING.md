# Releasing Publication MCP Studio

Version all four public packages together. The reference engine, website and example projects in this repository consume the compiled exports. A successful local build, GitHub release, registry publication and hosted deployment are separate events. Record a receipt for each one actually performed.

## Prepare the candidate

1. Use a clean checkout with Node.js 24 and pnpm 10.13.1. Update package versions, peer ranges, lockfiles, migration notes, [changelog](../../CHANGELOG.md), package changelogs, examples and [OpenAPI](../../docs/openapi.yaml) together. Review the changed public types and compatibility notes.
2. Run the [release checks](../../docs/release-1.0.0.md). Build SDKs again after editing SDK sources. The platform package ships the SQL migration and starter. The reader package ships the browser build, Node handler, Fetch handler, asset installer and third-party notices.
3. Run `pnpm stage:sdk` from the repository root. This rebuilds, packs and installs the actual tarballs into a temporary consumer, type-checks the exported API, exercises the CLI and stages two standalone projects. `pnpm verify:sdk --stage` does the same with already built SDKs.
4. Keep the separate `services/` archives for the intended operators. Check `output/releases/v1.0.0/manifest.json` against the intended commit. A candidate for distribution should have `modified: false`. Check the six files against `SHA256SUMS` and test the extracted project archives. Do not substitute a fresh pack for archives that passed verification.
5. Review the actual CI run and any outstanding provider checks before the release decision. Keep private environments, raw store snapshots, harness files and registry credentials outside release assets.

## Registry release

Only an authorized maintainer should publish. Confirm the package scope, intended registry, account permissions, two-factor authentication and that the exact versions are available. From the verified release directory the maintainer can inspect each archive with `npm publish --dry-run --access public ./<archive>.tgz`. The two example projects are private and are never published to npm.

When approved, publish the exact checked `.tgz` files with public access. Publish `@publication-mcp-studio/client` before `@publication-mcp-studio/react` because the latter declares a client peer. Include `@publication-mcp-studio/platform` and `@publication-mcp-studio/reader` in the same release. Use the team's approved registry workflow for interactive authentication and dist-tags.

For each package check `npm view <name>@1.0.0 version dist.integrity` against the shipped bytes and install all four with React in a clean project from the target registry. Check exports and starter creation without `--archives`. If a step fails, preserve the individual receipts and check the registry before retrying. An already published version cannot be replaced in place.

## Git and hosting

If authorized, tag the tested commit with the project's release tag, publish release notes and attach the verified archives and checksums. Record the tag, commit and registry evidence. Keep deployment approval separate for the private engine, database migration, published feed, public website and Expo project. See [operations](../../docs/secure-operations.md) and [Expo setup](../../examples/expo/README.md).
