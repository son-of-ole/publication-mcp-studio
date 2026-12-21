# Hosting the reader

Three small server examples consume the same read-only published feed. Express also serves a custom React catalog built with Vite. Each server runs independently. Choose one per port.

For the standalone `publication-web-1.0.0.tar.gz` release, extract the archive and open its directory. It includes the three SDKs in `sdk/`. Start the published feed independently and skip the `cd` below.

For the workspace, with Node.js 24 and pnpm 10.13.1, start the local engine and feed from the repository root with `pnpm dev`. In another terminal at the root, run the following commands.

```sh
cd examples/web
npm ci
npm run build:vite
npm run start:express
```

Open [the server-rendered edition](http://127.0.0.1:3000/publications) or [the React archive](http://127.0.0.1:3000/explore/). The catalog uses `@publication-mcp-studio/react/reader` on the same origin as `/content/articles`. Reader assets are built into the Node handler. The archive is optional.

| Host | Build in this directory | Start in this directory | Entry point |
| --- | --- | --- | --- |
| Express and Vite | `npm run build:vite` | `npm run start:express` | [Express](express.mjs) and [React](vite/main.jsx) |
| Next.js App Router | `npm run build:next` | `npm run start:next` | [Route handler](next/app/%5B%5B...path%5D%5D/route.js) |
| Astro | `npm run build:astro` | `HOST=127.0.0.1 PORT=3000 npm run start:astro` | [Endpoint](astro/src/pages/%5B...path%5D.js) |

The two Fetch handlers use catch-all routes in a dedicated reader application. Their build scripts copy the matching static files to `public/publication-assets` before compiling. Preserve other routes in an existing application by mounting the reader only at its [documented public paths](../../docs/publication-rest-contract.md).

[Server configuration](config.mjs) defaults to the feed at `http://127.0.0.1:8081` and the website at `http://127.0.0.1:3000`. For a hosted deployment set `PUBLICATION_PUBLISHED_ORIGIN` to the reachable published **feed origin**, `PUBLICATION_SITE_URL` to the public canonical origin, and optionally `PUBLICATION_BRAND` to the [brand JSON](../../docs/publication-integration-guide.md). Set the server port with `PORT`. Keep authoring credentials off all reader hosts.

The lockfile uses installed copies of the locally built SDKs. Run `pnpm build:sdk` at the repository root and repeat `npm ci` here after editing a package. To test these hosts from fresh SDK archives, run `pnpm verify:hosts` at the repository root after building the workspace and installing Chromium.
