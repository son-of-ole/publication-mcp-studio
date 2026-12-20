# Your publication

Use Node 24 or later. Run these commands in this directory.

```sh
npm install
npm run connect
npm run doctor
npm run dev
```

For the local adapter, run `npm run demo` in another terminal once the servers are ready. It creates a draft, requests review, approves it and publishes a sample at `/publications/first-observation`. Running it again leaves the existing article intact.

## Connect a writing assistant

Use `.private/writer.json` for a writer and `.private/publisher.json` for the person authorized to approve and release. They are separate 30-day HTTP connection files. Keep them private. Use `npm run connect` again to rotate the pair. For a stdio client, run the installed `publication-mcp stdio --connection-file` with the absolute path to the appropriate connection. Do not put tokens in prompts or browser code.

The writer can call `create_article`, `update_article`, `prepare_publication` and `request_review`. The publisher checks the saved draft, calls `decide_review`, then `publish_article` with the approved digest. To change a published article, use `create_revision` and `publish_revision`. Editing or restoring a draft invalidates review and cancels scheduling.

## Serve your own publication

Edit `publication.config.mjs` for the publication name, description, navigation, and public URL. The local servers bind to loopback. Serve only the reader website to visitors. Run `npm run engine` on a trusted host with its private environment and a persistent data volume. Run `npm run website` separately, with only `PUBLICATION_SITE_URL` and `PUBLICATION_PUBLISHED_ORIGIN` if the defaults need to change. The feed origin serves `/articles` and `/healthz`. An Expo site can use that feed as well.

Local data, credentials, and the engine environment stay outside source control. Use `npm run reindex` to preview legacy index repairs, then `npm run reindex -- --apply` to apply. Keep a backup before upgrading. Never expose the data directory through a static file server.

For Neon or Supabase, configure `.env.engine` before connecting. Apply `node_modules/@publication-mcp-studio/platform/migrations/neon_schema.sql` in a dedicated database. For Supabase also apply `SUPABASE_PRIVATE_ENGINE_SQL` from the platform package, including its private storage policies. Use a persistent private bucket for managed media. The demo command is local only.

See the [project guides](https://github.com/son-of-ole/publication-mcp-studio/tree/main/docs) for the complete engine, Expo, and operating instructions.
