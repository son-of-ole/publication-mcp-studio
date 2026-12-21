# Expo publications

This Expo SDK 58 project contains a server-rendered publication website and native Android and iOS readers. They consume the same published content. Keep the private engine and its credentials on the authoring host.

## Install

Use Node.js 24 or later. In a standalone release extract `publication-expo-1.0.0.tar.gz` and open the extracted directory. It includes the three SDK archives under `sdk/`. In the repository build the packages first with `pnpm build:sdk` at the root, then change to `examples/expo`.

```sh
npm ci
npm run typecheck
```

`npm ci` installs the SDK copies pinned in the lockfile. Repeat it after rebuilding workspace packages. The asset installer runs before `start`, `web` and `export`. Keep the generated `public/publication-assets` directory in the web build.

To maintain a standalone copy using npm packages, run the following from the extracted project. This replaces the three local SDK references and updates the lockfile. Keep the generated assets step in the project scripts.

```sh
npm install --save-exact @publication-mcp-studio/client@1.0.0 @publication-mcp-studio/react@1.0.0 @publication-mcp-studio/reader@1.0.0
npm ci
npm run typecheck
```

## Try the website

Run the Publication MCP Studio engine with its read-only feed on `http://127.0.0.1:8081`. The workspace command is `pnpm dev`. The standalone starter also uses 8081 and already occupies 8082, so choose another website port if running that starter.

```sh
npm run web
PUBLICATION_PUBLISHED_ORIGIN=http://127.0.0.1:8081 \
PUBLICATION_SITE_URL=http://127.0.0.1:8082 \
npx expo serve --port 8082
```

Open [the directory](http://127.0.0.1:8082/publications), [catalog JSON](http://127.0.0.1:8082/content/articles) and [health endpoint](http://127.0.0.1:8082/healthz). Reading a published article works with JavaScript disabled. Search and filters are URL parameters. The public catalog is refreshed on request.

## Configure a host

| Variable | Where it is read | Example |
| --- | --- | --- |
| `PUBLICATION_PUBLISHED_ORIGIN` | Server only. Direct GET/HEAD published feed with `/articles` and `/healthz` | `https://feed.example.com` |
| `PUBLICATION_SITE_URL` | Server only. Canonical origin for links, feeds and metadata | `https://journal.example.com` |
| `PUBLICATION_BRAND` | Optional server JSON for the name, description, accent, page size and navigation | `{"name":"Field Notes","pageSize":12}` |
| `EXPO_PUBLIC_PUBLICATION_ORIGIN` | Embedded in native apps. Reachable public website serving `/content/articles` | `https://journal.example.com` |
| `EXPO_PUBLIC_PUBLICATION_NAME` | Optional native masthead | `Field Notes` |

Use bare origins with no path, query or credentials. A remote deployment needs a reachable HTTPS feed. A loopback URL points back at the host or device using it. The feed must serve content directly. Redirects are rejected. For local values see [the example environment](.env.example).

## Expo Hosting

The project sets `expo.web.output` to `server`. [Expo Router API routes](https://docs.expo.dev/router/web/api-routes/) handle the article and discovery paths, including `/publications/<slug>.md` and `/feed.xml`. [Middleware](https://docs.expo.dev/router/web/middleware/) sends `/` and native `/read/<slug>` links to their public web destinations. A static-only upload would omit the server routes.

For a future preview, use a dedicated Expo project. Set its slug, scheme, iOS bundle ID and Android package name in `app.json`. Link the project through EAS CLI. Configure the reader variables in the intended [Expo environment](https://docs.expo.dev/eas/environment-variables/). Do not add an engine token, database URL or provider key. When authorized to create a remote preview, run the following commands in that project.

```sh
eas env:pull --environment preview
npm run web
eas deploy --environment preview
```

Check the resulting URL against `/healthz`, the directory, a known article, its Markdown, media, `/sitemap.xml`, `/feed.xml` and `/feed.json`. Verify a withdrawal with a disposable story. Check the canonical origin before promoting a preview. See [Expo Hosting setup](https://docs.expo.dev/eas/hosting/get-started/) and the [Worker runtime](https://docs.expo.dev/eas/hosting/reference/worker-runtime/).

## Native readers

Point the app at a reachable public **website**. For an Android emulator with the example website on the host computer, use `http://10.0.2.2:8082`. The iOS simulator can use `http://127.0.0.1:8082`. Physical devices should use a reachable HTTPS website.

```sh
EXPO_PUBLIC_PUBLICATION_ORIGIN=https://journal.example.com npm start
EXPO_PUBLIC_PUBLICATION_ORIGIN=https://journal.example.com npm run export
```

The first command starts Metro on port 8090. The second builds web plus Android and iOS JavaScript bundles. Set the public variables before building a real native release. Changing the server's environment does not change an installed app's embedded URL.

The native reader supports search, topic filters, paging, refresh, deep links, prose, tables, images and supporting files. The full web edition provides typeset math and interactive charts. Native bundle export and signed device builds are separate checks.

## Verify from the repository

Run `pnpm build`, `pnpm exec playwright install chromium` and `pnpm verify:expo` at the workspace root. The test installs packed SDKs into a disposable project, exports all platforms, runs the API bundle in a local Workers runtime, starts the exported Expo server, and verifies navigation, source, files and withdrawal in Chromium. The test uses synthetic articles and requires no Expo account. The release ZIP check also connects a web-only Expo export to a real CLI starter. It verifies that publishing, revising and withdrawing an article with a CSV updates the starter and Expo sites together.
