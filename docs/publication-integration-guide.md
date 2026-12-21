# Integrating a publication

Use the engine on a trusted host, a read-only feed between services, and a public website for readers. A single published feed can serve several websites or apps. Use the same canonical website for shared articles when the other websites are mirrors.

## Choose an entry point

| Host | SDK or example | Origin it consumes |
| --- | --- | --- |
| Authoring backend | [Platform](../packages/publication-platform/README.md) | Its own private store |
| AI harness or editorial server | [Client](../packages/publication-client/README.md) | Private engine, normally `/api/publications` |
| Node, Express, Next.js or Astro | [Reader host examples](../examples/web/README.md) | Direct published feed |
| Expo Hosting | [Expo Router server](../examples/expo/README.md) | Direct published feed |
| Expo native or React app | [React reader](../packages/publication-react/README.md) | Public website with `/content/articles` |
| Browser or server needing plain data | `@publication-mcp-studio/client/reader` | Public website, or direct feed with `feedPath: ''` |

The default workspace uses ports 8080, 8081 and 5180 for engine, feed and website. The generated starter uses 8082 for the website. The Expo and web examples are independent hosts. Use an unused port when running two websites together.

## Install from npm

Use Node.js 24 or later. To create a local publication, start in a directory where you can create a new `journal` folder.

```sh
npx --package=@publication-mcp-studio/platform@1.0.0 publication-mcp init journal --name "North Woods Journal"
cd journal
npm install
npm run connect
npm run doctor
npm run dev
```

In a second terminal, run `npm run demo` inside `journal` to publish a sample. The generated project pins its Publication dependencies to the CLI version.

For an existing React or Expo app, install the reader hooks and client together. Add the server renderer when the project also hosts the website.

```sh
npm install --save-exact @publication-mcp-studio/client@1.0.0 @publication-mcp-studio/react@1.0.0
# For the server routes
npm install --save-exact @publication-mcp-studio/reader@1.0.0
```

Use the client and React `/reader` entry points in native and browser code. The [Expo project](../examples/expo/README.md) includes the server routes, asset installer and native screens.

## Install the verified artifacts

If you have the release ZIP, extract it in a new folder and open the directory containing `SHA256SUMS`. Run `npm ci` and `npm run create -- ../journal --name "North Woods Journal"`. In the new `journal` folder, run `npm install`, `npm run connect`, `npm run doctor` and `npm run dev`. This setup uses the SDK archives included in the ZIP.

From a checkout use `pnpm install --frozen-lockfile` and `pnpm stage:sdk`. The release directory `output/releases/v1.0.0` contains the SDK tarballs, two self-contained projects, `manifest.json` and `SHA256SUMS`. Read the manifest for the source revision. On macOS run `shasum -a 256 -c SHA256SUMS` from that directory. On Linux use `sha256sum -c SHA256SUMS`.

For a new publication from the release directory, use a dedicated tools folder. npm needs registry access for third-party dependencies. The Publication SDKs come from the verified tarballs.

```sh
release="$PWD"
mkdir ../publication-tools
cd ../publication-tools
npm init -y
npm install "$release/publication-mcp-studio-platform-1.0.0.tgz"
npx publication-mcp init ../journal --archives "$release" --name "North Woods Journal"
cd ../journal
npm install
npm run connect
npm run doctor
npm run dev
```

In a separate terminal run `npm run demo` from `journal` for a local sample. The publisher and writer use distinct credentials. The CLI checks the SDK checksums and copies the required packages to the new project. The optional `--adapter neon` and `--adapter supabase` choices need a configured database and private media storage before connecting. See [operations](secure-operations.md).

For an existing React application set `release` to the absolute release directory and run the following in that application.

```sh
npm install "$release/publication-mcp-studio-client-1.0.0.tgz" \
            "$release/publication-mcp-studio-react-1.0.0.tgz"
```

For a separate website server install `publication-mcp-studio-reader-1.0.0.tgz`. Keep local archives at a stable path in the consuming project if CI relies on `file:` dependencies. To switch to npm, install the matching versions above and commit the updated lockfile.

## Customize the website

The Node SDK accepts a `branding` object. The reference server and Expo accept the same object as a JSON string in `PUBLICATION_BRAND`. The starter exports it in `publication.config.mjs`.

```json
{
  "name": "North Woods Journal",
  "description": "Research from northern lakes",
  "accent": "#115c50",
  "typeface": "serif",
  "layout": "grid",
  "pageSize": 12,
  "navigation": [
    { "label": "Field notes", "href": "/publications?collection=Field+Notes" },
    { "label": "About", "href": "https://example.com/about" }
  ],
  "footer": "Independent field observations",
  "redirects": { "old-shoreline": "shoreline" }
}
```

Use `serif` or `sans`, `grid` or `list`, a six-digit hex accent and 2–48 stories per page. A `logo` can use an HTTPS or site-relative URL served by the host. Keep enough contrast for links. Up to six navigation links are displayed. Redirects map an old slug to a published target. Test both the HTML link and its Markdown alternative. Set `canonicalUrl` in public frontmatter only when the preferred edition is elsewhere.

## Deploy the reference processes independently

From source, `pnpm stage:services` builds, packs and exercises the private engine and public website in separate clean directories. It writes two tested archives, `manifest.json` and `SHA256SUMS` to `output/releases/v1.0.0/services/`. This directory is separate from the SDK ZIP. Inspect the source revision and verify the checksums there.

- Extract `publication-engine-1.0.0.tar.gz` on the trusted engine host. Apply the [store migration and policy](secure-operations.md) first for a SQL deployment. The private archive includes the base schema and Supabase policy SQL. Run `npm ci --omit=dev` and start the engine with `node --env-file=/private/path/to/engine.env dist/index.mjs`. Alternatively inject the private settings and run `npm start`. Ensure durable storage is separate from the release directory.
- Extract `publication-website-1.0.0.tar.gz` on the public reader host. Run `npm ci --omit=dev` on the intended OS and architecture. Set `PUBLICATION_SITE_URL`, `PUBLICATION_PUBLISHED_ORIGIN` and optionally `PUBLICATION_BRAND`, `HOST` and `PORT`. Run `npm start`. The browser and server bundles are included. Express and Sharp are installed locally. The website needs no engine SDK, database or authoring credentials.
- If Expo is the only reader host, use the [Expo project](../examples/expo/README.md) with the engine's published feed. A separate Node website is optional.

### Running directly from source

Build with `pnpm build`. Configure the engine with a private environment based on [the example](../.env.production.example). The engine and feed default to loopback. Put the engine behind its own HTTPS origin. Give the reader a direct route to the published feed. A remote Expo host needs an HTTPS feed it can reach.

```sh
node --env-file=.env.production artifacts/api-server/dist/index.mjs
```

In a separate process with only reader configuration and the built website assets, run the following.

```sh
PUBLICATION_SITE_URL=https://journal.example.com \
PUBLICATION_PUBLISHED_ORIGIN=https://feed.example.com \
PORT=19344 NODE_ENV=production \
pnpm --filter @workspace/publication-studio start
```

The public service needs the SSR handler and its browser assets. A static HTML shell alone cannot refresh the publication or serve withdrawal responses. The Node SDK includes these files. Fetch-based examples copy them with `publication-reader-assets` before export. Keep the canonical origin and the upstream feed origin distinct. Do not proxy the private engine as a public website route.

## Verify the connection

1. Read `/healthz` on the feed and the website. Check `/articles` on the feed and `/content/articles` on the website for a JSON catalog.
2. Create a disposable draft on the private engine. Its public HTML, Markdown, JSON and uploaded media should be unavailable until publication.
3. Follow the [editorial workflow](publications-agent-workflows.md). Inspect the directory, canonical URL, full article without JavaScript, Markdown, media and discovery feeds.
4. Verify that editing a private revision leaves the live edition unchanged. Withdraw the disposable article and repeat the public reads. Clear any incorrectly configured CDN caches before opening the site to readers.

See [the contract](publication-rest-contract.md) for paths and [the metadata guide](metadata-conventions.md) for the published fields.
