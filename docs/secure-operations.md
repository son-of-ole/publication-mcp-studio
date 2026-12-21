# Secure operation and deployment gates

## Service boundaries

Run the private engine and reader as separate service accounts or containers.
Only the reader gets public website traffic. It receives a canonical website
origin and published-feed origin; it must have no database/signing/admin/provider
secrets and no mount of the engine state. Both supported reader launchers scrub
the child environment, but environment scrubbing is not an operating-system
sandbox. Enforce filesystem/process/network isolation in the deployment.

The published feed is a distinct GET/HEAD listener in the engine process, not a
separate security sandbox. Permit reader egress to that feed and deny access to
the private engine port. Use separate network policy, a narrow feed relay, or an
independently hosted read-only service to enforce that rule. Never proxy `/api`
through the website. Remote MCP clients need a separately secured HTTPS engine
origin and scoped registered bearer tokens.

The reference production engine requires a bare HTTPS `PUBLICATION_ENGINE_ORIGIN`, a signing
secret of at least 32 characters, scoped tokens, and an owner password of at least 16 characters when
password login is enabled. Static wildcard tokens are rejected at startup.
Supabase deployments additionally require `PUBLICATION_ADMIN_USER_IDS`, containing
verified immutable provider user IDs. Empty or unlisted IDs fail closed; ordinary
provider authentication and editable user metadata cannot grant admin access.

Copy `.env.production.example` privately and configure the intended adapter and
provider credentials. Production startup does not prove provider access, database
policy, TLS or network isolation. Apply and qualify provider schema separately.
Conditional publication uses a single content-matching storage update in the
local, Neon and Supabase adapters, without rounded database timestamps. Custom
adapters must implement `updateArticleIfMatches`; mutation fails closed otherwise.
Cloud database transactions and storage policies still require live qualification.
The bundled adapters commit an article mutation and its requested version snapshot
together. Local storage does this under a write lock with atomic state replacement.
PostgreSQL uses the article row lock and a version trigger. Publishing a revision
also checks both saved editions. Audit events, SMTP delivery and object storage
are separate operations. If a client loses a response, read the current edition
and version history before retrying.

## Upgrade from 0.4

1. Inventory the engine, the published feed, readers and every client. Save a matched
   database or filesystem snapshot, private media and configuration. Rehearse on a copy.
   Pause writers and the scheduling worker during the cutover.
2. For Neon and Supabase, apply the [complete SQL schema](../packages/publication-platform/migrations/neon_schema.sql)
   on a dedicated database using a migration role. It includes catalog columns, the
   version trigger and the conditional write, revision and catalog functions. For
   Supabase, follow with `SUPABASE_PRIVATE_ENGINE_SQL` as described below. Ensure
   PostgREST sees the refreshed schema before starting the engine. The SQL revokes
   general function execution. Grant the intended engine role the necessary table
   and function privileges if it differs from the owner. A local store needs no SQL.
3. From the 1.0.0 checkout run the checks below with an isolated engine environment.
   Use absolute locations for stored data. Existing shell variables take precedence
   over `--env-file`, so verify the target before applying anything.

```sh
pnpm build:sdk
node packages/publication-platform/dist/cli.js doctor --env-file .env.production
node packages/publication-platform/dist/cli.js reindex --env-file .env.production
# After inspecting the private report
node packages/publication-platform/dist/cli.js reindex --env-file .env.production --apply
node packages/publication-platform/dist/cli.js reindex --env-file .env.production
```

4. The dry run lists category, tag and catalog changes without rewriting the source or
   slug. Exit code 2 indicates pending reviews or concurrent changes. Inspect those
   editions privately, finish or revoke affected reviews, and rerun until the dry run
   reports no changes. Recheck preparations after any document change.
5. Upgrade the engine, published feed and reader together. The catalog now returns
   cards. Fetch the individual article to read its body. Start fresh cursor chains
   and confirm the [API defaults](publication-rest-contract.md) against each client.
   Use the [editorial workflow](publications-agent-workflows.md) to verify drafting,
   review, publication, revision and withdrawal on a disposable article.
6. Enable the desired policy before resuming writers. Keep the previous release
   and snapshot for rollback. To roll back, stop writers and schedulers, preserve
   any new work separately, and restore the matched store, media, configuration and
   binaries into an isolated target. Reconcile newer edits, token revocations and
   pending jobs before serving traffic. Do not allow an older worker to publish
   against an unreconciled store.

## Review, scheduling and notifications

`PUBLICATION_REQUIRE_REVIEW=true` on the reference engine requires the prepared
`expectedDigest` for first publication. `PUBLICATION_REQUIRE_APPROVAL=true`
also requires a decision for the saved edition and implies the digest check.
The reference engine leaves both flags off when omitted for compatibility.
The production example and new local starter enable both. The standalone starter
always requires the digest. Existing revision publication requires the digest
even with both flags off. Choose the final slug before the first managed upload.

The reference engine and starter run a private worker immediately on startup and
every 30 seconds, processing up to ten due editions per pass. A custom engine
must call `runDuePublications(platform)` on its own schedule. Use a UTC timestamp
and keep the host clock synchronized. A stopped worker delays jobs until it
restarts. Conditional writes prevent two workers from publishing the same saved
edition twice. Check worker logs for failures and verify the public result.
Transient store failures retry on later passes. A rejected edition can be marked
outdated with a `schedule_failed` event. Fix the cause, request fresh approval and
schedule it again. Editing or revoking a review removes its schedule.

The reference engine can notify a fixed inbox. Set `PUBLICATION_SMTP_URL`,
`PUBLICATION_REVIEW_EMAIL_FROM` and `PUBLICATION_REVIEW_EMAIL_TO` together.
A review message may grant access to an unpublished draft, including any decision
permission given to the link. Restrict that inbox, avoid forwarding or logging
links and revoke unintended shares. Check notification status separately. A mail
failure does not undo a saved action or create a durable retry queue. Custom hosts
can supply an `editorial.notify` callback.

## Local filesystem mode

Use one engine process per local data root. The reference server acquires an exclusive lock
at `<root>/.publication-mcp-studio/engine.lock`; normal shutdown releases it.
Atomic initial creation prevents concurrent readers from reseeding existing state.
State files are written as 0600 and state/media directories are restricted.
New uploaded filenames contain random UUIDs and are immutable. The SDK also
serializes writes by the CLI and engine with a separate, renewable file lock.

If a process is forcibly killed, a stale lock can remain. Read its PID, verify
that process is gone and that no process has this store open, then remove only
that lock. Do not delete a live lock or run two filesystem engines against one
root. Production filesystem mode requires explicit
`PUBLICATION_ALLOW_LOCAL_PRODUCTION=true` and durable single-owner storage;
shared production requires a database adapter and shared sessions/ingress limits.

## Authentication and load controls

The reference engine bounds login attempts and total requests with a process-local
IP limiter; it does not trust forwarded client-IP headers. Put fleet-wide limits
at the trusted TLS ingress before scaling. Request/header deadlines and graceful
shutdown bound draining. Owner cookie sessions are bounded, process-local,
credential-bound, expiring and revocable. Multiple engine instances need a shared
session implementation or token-only operational access.

Default `pnpm engine:connect` issues a seven-day scoped agent token for reading,
authoring, uploads and explicit publication. It cannot delete or administer accounts.
The generated local stdio bridge renews this connection automatically using the
owner configuration on the trusted local engine host. It can read `.env.local`;
do not distribute that bridge configuration to untrusted hosts. Remote HTTP tokens
require secret-manager rotation. Optional `--role writer` and `--role publisher`
provide separate drafting and publication credentials.
`--role owner` grants full authority and should be reserved for trusted operators.
Connection files are 0600 and Git-ignored. Rotation revokes the previous token in
that role's connection file. Never put these files into the website environment,
repository, public storage, logs or AI context that does not need the credential.

Uploads authenticate before buffering. The engine accepts bounded JSON and
multipart requests, counts remote streamed bytes, restricts remote destinations
and redirects, and uses download timeouts. Binary document parsing and native
proof compilation are deliberately unavailable until a separately isolated
worker exists. Do not re-enable host execution with an environment flag.

The production reader uses CSP, referrer/permissions headers and sandboxed embeds.
Approved Google Fonts origins are permitted; scripts stay restricted to the
reader origin. Bibliography metadata is formatted as escaped text rather than
trusting generated HTML. Published provider URLs remain governed by their external
storage policies. Confidential draft objects require private provider storage;
unpublishing cannot revoke an already-public external URL or downloaded copies.

## Backups and recovery

Set `PUBLICATION_BACKUP_PASSPHRASE` privately to a strong passphrase of at least
20 characters through a secret manager. The following workspace commands read
the local adapter and root from `.env.local`. They are for the local reference
engine. Embedded hosts can call `backupLocalPublications` and
`restoreLocalPublications` directly with their own private paths.

```sh
pnpm engine:backup ./recovery.publication-backup
pnpm engine:restore ./recovery.publication-backup /absolute/path/to/a-new-data-root
```

Backups encrypt an atomic state-file snapshot and inventory-backed local media
with AES-256-GCM, a random salt/IV and a scrypt-derived key. They exclude environment
files, MCP client credentials and process locks. Output must be a new file; restore
must use a new root. Keep the key separately and test recovery. Concurrent media
deletion can make backup fail; pause authoring for a coordinated recovery point.
The bounded local backup helper is for small local stores (64 MiB raw data budget),
not a replacement for production database/volume backups.

Restore authenticates the archive before creating the destination, validates media
paths, and revokes all restored tokens so an old backup cannot resurrect credentials
revoked later. It invalidates restored review links and schedules. Existing data
cannot be overwritten by restore. Reissue scoped tokens, verify history and
media, and obtain new approvals before rescheduling. Cloud adapters need provider-native database backups and
separately coordinated object storage recovery; the local helper does not export them.

## Health, CI and launch qualification

| Probe | What to expect |
| --- | --- |
| Reference engine `/api/healthz` | Process liveness |
| Reference engine `/api/readyz` | Selected store can be read |
| Feed `/healthz` | Published store can be read |
| Website `/healthz` | Website can reach the published feed |

Before launch verify the chosen provider, least-privilege roles, TLS, private
engine origin, network and filesystem separation, shared limits and session
behavior where applicable. Exercise recovery and the complete publication and
withdrawal path on a test edition, including public Markdown, search, sitemap,
feeds and media. Monitor overdue schedules, failed email notifications, storage
errors, backup age and readiness. Check actual hosted CI results for the release
commit. See the [release checklist](release-1.0.0.md) for local test coverage
and remaining deployment checks.

## Private cloud media and upgrading from 0.3

New cloud media URLs are relative `/__publication-assets/<slug>/<immutable-name>`
paths. Mount `createPublishedMediaFetchHandler(platform)` on the published feed,
or supply `mediaStore` to `createPublicPublicationFetchHandler`. The reference feed
and website already do this. Never expose a provider bucket URL as a draft URL.
The adapters use private provider reads after the owning article is checked.

For Neon, set `PUBLICATION_MEDIA_DRIVER=s3` for shared object storage. For a single
engine with local media use a durable private volume. With AWS S3, use a dedicated
private bucket, enable all four Block Public
Access flags, and grant the engine only the required object operations and
`s3:GetBucketPublicAccessBlock`. Uploads verify those flags and fail closed without
them. Do not add public bucket policies, public access points, or CDN origins that
bypass the engine. Custom S3 providers must support equivalent block-public-access
verification; unsupported providers fail closed. `publicBaseUrl` is no longer used
for new uploads. Verify database roles and durable provider backups independently.

For Supabase, apply the operator setup exported as `SUPABASE_PRIVATE_ENGINE_SQL`
from the platform SDK to provision `article-assets` as private with an 8 MiB limit
and a restrictive policy denying direct anon/authenticated object access. This
policy also blocks old permissive storage policies from granting draft access.
Keep the service-role key only in the engine. Uploads and reads reject a public or
missing bucket. This setup enables restrictive RLS on existing engine tables, denying direct
provider-client access to drafts, versions, tokens and audit entries, even if old
permissive policies exist. Apply it after provisioning the tables and review any
exposed views/functions separately. `SUPABASE_PRIVATE_MEDIA_SQL` is the storage-only
subset for hosts managing database policy elsewhere.
The website uses only the engine's published feed, never a Supabase browser key.
The local verification uses PostgreSQL, PostgREST, modeled storage and provider
test doubles. Qualify the actual configured provider and network before launch.

Old public provider URLs cannot be made private by changing their article status.
Migrate those objects and references before launch, revoke old public ACL/policies,
and verify an anonymous request to the original object URL fails. Do not mutate an
existing provider bucket from a runtime upload request. Apply policy changes as
an operator-controlled deployment step and test a draft, published file and
withdrawal both through the website and directly against the provider.

Attachment revisions preserve structured metadata in reference-engine history.
Staged upload receipts
are process-local and expire; completed private objects are durable. Interrupted
or detached uploads may leave unreferenced private objects for operator cleanup.
