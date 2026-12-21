# Editorial workflows for MCP and the client SDK

The private engine holds drafts, managed uploads, decisions and history. The public website reads a published feed. The [SDK guide](../packages/publication-client/README.md) and [HTTP contract](publication-rest-contract.md) cover the equivalent TypeScript and REST operations.

## Choose a connection

Every MCP connection requires `mcp:connect`. The following roles also have `articles:read`. A token may have fewer capabilities than the host. Check `tools/list` on the connection you intend to use.

| Role | Additional scopes | Typical responsibilities |
| --- | --- | --- |
| Writer | `articles:write` | Create and edit drafts, attach files, open a comment-only review and respond to comments |
| Publisher | `articles:publish` | Inspect a draft, decide, schedule, publish, cancel, revoke or withdraw |
| Combined agent | Both | Complete a workflow when explicitly authorized, including delegation of review decisions |

The default local workspace connection is the combined agent. Use separate writer and publisher credentials when different people control those steps. None of these roles can delete content or manage tokens. Do not put credentials or private review links in published content.

## Review a new draft

1. Call `create_article` with a title, final slug, body or complete Markdown and `status: "draft"`. Use `update_article` for edits and `get_article` to reread the saved result. See [metadata](metadata-conventions.md).
2. Attach supporting files. Call `prepare_publication` on the saved ID. Stop on `ready: false` and resolve `issue`. A title or attachments alone do not count as prose.
3. Read the saved Markdown, attachments and `guidance`. Inspect missing internal targets, byline and social preview warnings. Suggested links are candidates for editorial review. External URLs are listed without fetching them. Retain the exact returned `digest`.
4. Call `request_review` with `identifier` and `expectedDigest`. Treat the returned `reviewUrl` as private. Anyone holding the full link can view this draft, its comparison and referenced managed files. The key follows the URL fragment. The link lasts 168 hours by default, configurable from 1 through 720 via `expiresInHours`.
5. Use `get_review` for status and history. Use `comment_review` with the digest, `message` and optional `selection` and `suggestion`. Suggestions are feedback and do not edit the document.
6. An authorized publisher calls `decide_review` with `approved`, `changes_requested` or `rejected` as `decision`. A combined role may set `canDecide: true` when creating the link to delegate a decision to the recipient. The recipient cannot publish or schedule. Each decision closes feedback on that review.
7. Only after release is authorized, call `publish_article` with the ID and approved `expectedDigest`. Confirm the website's HTML, Markdown, public JSON and managed files. Decision and publication are separate operations.

The reference engine accepts `PUBLICATION_REQUIRE_REVIEW=true` for mandatory first-publication digests and `PUBLICATION_REQUIRE_APPROVAL=true` for an approved review plus digest. The portable options are `requireReview` and `requireApproval`. The starter enables both. Compatibility mode allows an authorized publisher to release a first draft without a digest when no review is open. Once a review is opened, publication requires approval of that saved edition. Revision publication always needs the reviewed digest.

## Scheduling and changes

- For a future release, use `schedule_publication` with `identifier`, `expectedDigest` and a future `scheduledFor` ISO timestamp with `Z` or a numeric timezone offset. An approved review is required. The reference engine and starter check persisted schedules at startup and every 30 seconds.
- `cancel_schedule` preserves the approval and clears the due time. Cancel before publishing manually. `revoke_review` closes the link and removes approval and scheduling. Expiry ends access through the link. It does not cancel a publisher's existing scheduled decision.
- Editing, changing attachments or restoring content invalidates review and scheduling. Request a fresh review after changes. Inspect `get_review` before retrying a failed operation. A failed notification does not undo a saved decision.
- The reference engine can notify a fixed inbox. See [operations](secure-operations.md) before enabling real email delivery.

## Update or withdraw a live edition

1. Use `create_revision` on the original article. Edit the returned private revision ID. Its uploads use the original article's namespace. The live article remains readable throughout review.
2. Prepare and review the revision as above. Use `publish_revision` with its ID and `expectedDigest`, or schedule its approved publication. Both preserve the original slug.
3. Read the canonical website and Markdown again. A changed live base, withdrawal or competing publication requires inspection and a new revision. Never retry a stale digest blindly.

`unpublish_article` explicitly withdraws the live edition from HTML, Markdown, JSON, discovery and managed media. For rollback without withdrawing, inspect `list_article_versions`. Use a small page with `includeContent: true` to retrieve the selected snapshot. Copy its source and desired attachment references into a private revision and complete a fresh review. `restore_article_version` works on a draft and cannot overwrite a live edition.

## Tools and limits

Both engines support article, revision, attachment, version, editorial, verifier and skill workflow tools. Look up the authorized checks with `list_verifiers` and `list_enabled_skills`. The reference engine adds legacy media, text import/export and optional private AI generation. Binary PDF and DOCX parsing and native proof compilation are disabled. Structural checks do not certify a proof. External AI clients can write using MCP without an engine generation provider.

JSON requests are limited to 1 MiB. Read large results from `result.structuredContent`. The stdio bridge caps replies at 4 MiB. Request compact pages and read individual documents as needed. `list_articles` accepts `cursor`, and `list_article_versions` accepts `offset` and `limit`.

## Images, PDFs and supporting data

Keep the same MCP connection throughout each upload.

1. Compute the file SHA-256 in the harness. Call `begin_media_upload` with the draft
   `identifier`, simple `fileName`, MIME `contentType`, `sizeBytes`, and hex `sha256`.
2. Use its `uploadId` and `chunkBytes` to send `upload_media_chunk` in zero-based
   index order. Every chunk except the final chunk must have the returned size;
   send canonical base64. Retrying the same index and bytes is safe.
3. Call `complete_media_upload`. The engine verifies total length and checksum.
   Retrying completion returns the same asset while the staging receipt exists.
4. Call `attach_media` with the draft `identifier`, returned `asset.publicUrl` as
   `url`, human-readable `label`, and `description`. Optional `textContent` carries
   text extracted by the harness or a readable data excerpt. The engine never runs
   PDF/DOCX parsers. These fields become public with the article.
5. Inspect `list_attachments`, prepare the saved edition and finish the review process above.

Upload completion alone does not attach or publish a file. `attach_media` validates
inventory and article ownership. A draft/revision can have up to 30 attachments and
256 KiB of combined attachment metadata/text, with up to 16,000 characters of
supporting text per attachment. For a long PDF, the harness should put the desired
full text in the article body, subject to the document request limit, or provide a
summary plus the original PDF. Never claim an attached PDF was automatically read.

Completed files remain private until their owning live article references them.
The HTML and single-file Markdown include attachment descriptions, download links,
images and supplied text/data. JSON-LD includes associated media. Removing an
attachment in a private revision does not change the live edition until publication.
`detach_media` removes the record and retains the stored bytes. If the body also links the
same asset, remove that link to withdraw the file. The harness cannot delete assets;
operator cleanup requires deletion authority.

Files are bounded to 8 MiB, staged for 15 minutes, and bound to the uploading
credential. An engine allows 16 unfinished uploads / 64 MiB of reserved bytes,
plus a bounded completion-receipt cache. Restarting the engine or rotating the
credential requires restarting incomplete uploads. `abort_media_upload` frees an
unfinished slot. Route all calls in one upload to a single engine instance. No client-supplied
filesystem paths, executable document parsers or unrestricted remote URLs are used
by this upload flow.

For a typed integration, use `client.uploadMedia`, `attachMedia`, `listAttachments`,
`detachMedia`, `createRevision`, `preparePublication`, and `publishRevision`.
`uploadMedia` computes the digest and sends the chunks; all of these methods use MCP.
Use `@publication-mcp-studio/platform/attachments` in a browser renderer to append
structured attachments to the readable article, as the reference website does.
