import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { Readable, Writable } from 'node:stream'
import {
  issuePublicationToken,
  createLocalPublicationPlatform,
  createPublicationFetchHandler,
  createPublishedPublicationFetchHandler,
  runPublicationMcpStdio,
  publicationCard,
  parseArticleFrontmatter,
} from '@publication-mcp-studio/platform'
import { createPublicationClient } from '../../../packages/publication-client/src/index.js'

for (const host of ['reference', 'portable'])
  test(host + ' SDK compatibility', async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'publication-sdk-'))
    t.after(() => rm(root, { recursive: true, force: true }))
    let origin = 'http://localhost'
    const platform = createLocalPublicationPlatform({ rootDir: root, seedDemoContent: false })
    let token = 'temporary'
    const handler = createPublicationFetchHandler({
      platform,
      staticTokens: [token],
      tokenSecrets: ['test-only-secret'],
      basePath: '/api/publications',
      requireReview: true,
    })
    let transport = (async (url, init) => handler(new Request(url, init))) as typeof fetch
    if (host === 'reference') {
      const login = { email: 'reader@example.invalid', password: 'temporary-local-password' }
      const env = {
        PUBLICATION_PLATFORM_ADAPTER: 'local',
        PUBLICATION_LOCAL_ROOT_DIR: root,
        PUBLICATION_LOCAL_SEED_DEMO_CONTENT: 'false',
        PUBLICATION_ADMIN_EMAIL: login.email,
        PUBLICATION_ADMIN_PASSWORD: login.password,
        PUBLICATION_API_SECRET: 'test-only-secret',
        PUBLICATION_ADMIN_ORIGIN: '',
        PUBLICATION_REQUIRE_REVIEW: 'true',
        LOG_LEVEL: 'silent',
      }
      const previous = { ...process.env }
      Object.assign(process.env, env)
      t.after(() => {
        for (const k of Object.keys(env))
          if (previous[k] === undefined) delete process.env[k]
          else process.env[k] = previous[k]
      })
      const { default: app } = await import('../src/app.js')
      const server = app.listen(0, '127.0.0.1')
      await once(server, 'listening')
      t.after(() => {
        server.close()
        server.closeAllConnections()
      })
      origin = 'http://127.0.0.1:' + (server.address() as { port: number }).port
      token = (await createPublicationClient({ origin }).adminLogin(login)).token.token
      transport = fetch
    }
    const client = createPublicationClient({ origin, token, fetch: transport })
    await t.test('health, full and compact reads and deletion return the advertised SDK shapes', async () => {
      assert.equal((await client.health()).ok, true)
      const { article } = await client.createArticle({
        title: 'Short-lived draft',
        slug: 'temporary-draft',
        body: 'For review.',
      })
      assert.match((await client.getArticle(article.id)).article.contentMarkdown!, /For review/)
      assert.equal((await client.getArticle(article.id, false)).article.contentMarkdown, undefined)
      const { deleted, article: removed } = await client.deleteArticle(article.id)
      assert.equal(deleted, true)
      assert.equal(removed.id, article.id)
      await assert.rejects(client.getArticle(article.id), { status: 404 })
    })
    await t.test(
      'review links, decisions, scheduling, cancellation, review history and the MCP tools agree',
      async () => {
        const draft = (
          await client.createArticle({
            title: 'Review test',
            slug: 'review-test',
            body: '## Notes\n\nExample. [Missing](/publications/absent)',
          })
        ).article
        const { digest, guidance } = await client.preparePublication(draft.id)
        assert.ok(guidance?.warnings.some((w) => w.code === 'unpublished_link'))
        const { reviewUrl, review } = await client.requestReview(draft.id, digest, { canDecide: true })
        assert.equal(review.status, 'pending')
        for (const payload of [
          await client.getArticle(draft.id),
          await client.preparePublication(draft.id),
          await client.listArticles({ status: 'all', includeContent: true }),
          await client.listArticleVersions(draft.id),
          await client.callTool('list_article_versions', { identifier: draft.id, includeContent: true }),
        ]) {
          assert.doesNotMatch(JSON.stringify(payload), /keyHash|publicationReview|publicationHistory/)
        }
        assert.ok(reviewUrl.startsWith(origin + '/api/publications/review#'))
        const key = reviewUrl.split('.').pop()!
        const access = (action: string, body: Record<string, string> = {}) =>
          transport(origin + '/api/publications/review/' + action, {
            method: 'POST',
            headers: { Authorization: 'Review ' + key, 'Content-Type': 'application/json' },
            body: JSON.stringify({ identifier: draft.id, ...body }),
          })
        const result = await access('details')
        assert.equal(result.status, 200)
        assert.match((await result.json()).html, /Example/)
        await assert.rejects(client.publishArticle(draft.id, { expectedDigest: digest }), {
          code: 'approval_required',
        })
        await client.commentReview(draft.id, digest, {
          message: 'Check title',
          selection: 'Example',
          suggestion: 'Observation',
        })
        const shared = await access('feedback', {
          expectedDigest: digest,
          name: 'Reviewer',
          decision: 'approved',
          message: 'Ready.',
        })
        assert.equal(shared.status, 200)
        const read = await client.getReview(draft.id)
        assert.equal(read.review?.comments.length, 2)
        assert.equal(read.review?.status, 'approved')
        const rpc = await transport(origin + '/api/publications/mcp', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            method: 'tools/call',
            id: 33,
            params: { name: 'get_review', arguments: { identifier: draft.id } },
          }),
        })
        assert.equal((await rpc.json()).result.structuredContent.review.status, 'approved')
        const when = new Date(Date.now() + 120000).toISOString()
        assert.equal((await client.schedulePublication(draft.id, digest, when)).review?.scheduledFor, when)
        await assert.rejects(client.publishArticle(draft.id, { expectedDigest: digest }), {
          code: 'schedule_changed',
        })
        await client.cancelSchedule(draft.id)
        const live = await client.publishArticle(draft.id, { expectedDigest: digest })
        assert.equal(live.article.status, 'published')
        assert.equal((await access('details')).status, 404)
        assert.ok((await client.getReview(draft.id)).history.some((e) => e.action === 'published'))
        if (host === 'reference') {
          const url = origin + '/api/publications/articles/' + draft.id
          assert.doesNotMatch(
            await (await fetch(url)).text(),
            /Check title|publicationHistory|publicationReview|keyHash/,
          )
        }
        const revision = (await client.createRevision(draft.id)).article
        await client.updateArticle(revision.id, { body: 'New wording.' })
        const prepared = await client.preparePublication(revision.id)
        await client.requestReview(revision.id, prepared.digest)
        await client.decideReview(revision.id, prepared.digest, 'rejected')
        await assert.rejects(client.publishRevision(revision.id, prepared.digest), {
          code: 'approval_required',
        })
        await client.revokeReview(revision.id)
        assert.equal((await client.getReview(revision.id)).review?.status, 'outdated')
      },
    )
    await t.test('version restore, verification and governed workflows have the same contract', async () => {
      const { article } = await client.createArticle({
        title: 'Early notes',
        slug: 'history',
        body: 'Aggregate survey',
        tags: ['Old'],
        category: 'Survey',
      })
      const initial = (await client.listArticleVersions(article.id)).versions[0]
      assert.equal(initial.sourceAction, 'create')
      await client.updateArticle(article.id, { body: 'Different notes', tags: [], category: null })
      const { digest } = await client.preparePublication(article.id)
      await client.requestReview(article.id, digest)
      await client.decideReview(article.id, digest, 'approved')
      const restored = await client.restoreArticleVersion(article.id, initial.id)
      assert.equal(restored.article.status, 'draft')
      assert.deepEqual(restored.article.tags, ['Old'])
      assert.equal(restored.article.category, 'Survey')
      assert.equal(restored.restoredFromVersion.id, initial.id)
      assert.equal((await client.getReview(article.id)).review?.status, 'outdated')
      const { callTool } = client
      const history = await callTool<any>('list_article_versions', { identifier: article.id })
      assert.equal(history.result.structuredContent.versions[0].sourceAction, 'restore')
      assert.doesNotMatch(JSON.stringify(history), /contentMarkdown|Aggregate survey/)
      const page = (
        await callTool<any>('list_article_versions', {
          identifier: article.id,
          includeContent: true,
          limit: 1,
          offset: 1,
        })
      ).result.structuredContent
      assert.equal(page.versions.length, 1)
      assert.equal(page.nextOffset, 2)
      assert.match(page.versions[0].contentMarkdown, /Different notes/)
      const issuedAt = new Date().toISOString(),
        expiresAt = new Date(Date.now() + 3600000).toISOString()
      const inventory = await platform.tokenStore.createTokenRecord({
        label: 'Copy editor',
        profileEnabledSkillIds: ['seo'],
        scopes: ['articles:read', 'mcp:connect'],
        issuedAt,
        expiresAt,
      })
      const issued = issuePublicationToken({
        ...inventory,
        tokenId: inventory.id,
        secret: 'test-only-secret',
      })
      const checking = createPublicationClient({ origin, fetch: transport, token: issued.token })
      const available = await checking.listVerifiers()
      assert.ok(available.verifiers.some((v) => v.id === 'seo'))
      assert.ok(!available.verifiers.some((v) => v.id === 'journal_structure'))
      const checked = await checking.verifyDocument({ identifier: article.id, verifierId: 'seo' })
      assert.equal(checked.result?.verifierId, 'seo')
      assert.match(checked.ir.markdown, /Aggregate survey/)
      const group = await checking.verifyDocument({ identifier: article.id, presetId: 'seo_pass' })
      assert.equal(group.preset?.presetId, 'seo_pass')
      await assert.rejects(
        checking.verifyDocument({ identifier: article.id, verifierId: 'journal_structure' }),
        { status: 403 },
      )
      const skills: any = await checking.listSkills()
      assert.ok(skills.result.structuredContent.skills.some((skill: { id: string }) => skill.id === 'seo'))
      const run: any = await checking.runSkillWorkflow('seo_review_workflow', { identifier: article.id })
      assert.equal(run.result.structuredContent.workflow.workflowId, 'seo_review_workflow')
    })
    await t.test('saved fields, repeated tag filters, summaries and explicit clears agree', async () => {
      const input = {
        title: 'Science',
        slug: 'science',
        body: 'Body',
        category: 'science',
        tags: ['latex', 'math'],
      }
      const draft = (await client.createArticle(input)).article
      const other = (
        await client.createArticle({
          title: 'Second',
          slug: 'second',
          body: 'Body',
          metadata: { publicationLabel: 'science', tags: ['latex', 'math'] },
        })
      ).article
      for (const a of [draft, other]) {
        assert.equal(a.category, 'science')
        assert.deepEqual(a.tags, ['latex', 'math'])
      }
      const query = { status: 'draft' as const, tag: 'latex', tags: ['math', 'latex'], category: 'science' }
      assert.equal((await client.listArticles(query)).total, 2)
      assert.equal((await client.listArticles({ ...query, tags: ['other', 'math'] })).total, 0)
      const summary = (await client.getArticle(other.id, false)).article
      assert.equal(summary.document, undefined)
      assert.equal(summary.contentMarkdown, undefined)
      await client.updateArticle(other.id, { category: null, tags: [] })
      assert.equal((await client.listArticles(query)).total, 1)
      assert.deepEqual((await client.getArticle(other.id)).article.tags, [])
      assert.equal((await client.getArticle(other.id)).article.category, null)
    })
    await t.test(
      'frontmatter and metadata survive partial edits and full Markdown replaces the document',
      async () => {
        const created = await client.createArticle({
          title: 'Working title',
          slug: 'study-notes',
          body: 'First paragraph.',
          metadata: {
            authors: ['Lee, Alex', 'Sam “J” Fox'],
            privateNote: 'For the editorial desk',
            abstract: 'Quoted: "one"\nNext line',
            tags: ['Water'],
            publicationLabel: 'Science',
          },
          customFrontmatter: { collections: ['Journal', 'Highlights'], featured: true },
        })
        const id = created.article.id
        const updated = await client.updateArticle(id, { title: 'Reviewed title', body: 'New prose.' })
        const { body, frontmatter } = parseArticleFrontmatter(updated.article.contentMarkdown!)
        assert.equal(body, 'New prose.')
        assert.deepEqual(frontmatter.authors, ['Lee, Alex', 'Sam “J” Fox'])
        assert.equal(frontmatter.abstract, 'Quoted: "one"\nNext line')
        const card = publicationCard((await platform.publicationStore.getArticleByIdentifier(id))!)
        assert.equal(card.title, 'Reviewed title')
        assert.equal(card.featured, true)
        assert.deepEqual(card.collections, ['Journal', 'Highlights'])
        assert.deepEqual(card.tags, ['Water'])
        const raw = '---\ntitle: Source title\nauthors: ["Lee, Alex", \'Sam Fox\']\n---\n\nField notes'
        await client.updateArticle(id, { contentMarkdown: raw })
        const saved = (await client.getArticle(id)).article
        assert.equal(saved.title, 'Source title')
        assert.equal(saved.metadata.privateNote, 'For the editorial desk')
        assert.doesNotMatch(saved.contentMarkdown!, /For the editorial desk/)
        assert.equal((await client.listArticles({ search: 'Source title' })).total, 0)
        const privateIndex = await client.callTool<any>('list_articles', { search: 'Source title' })
        assert.equal(privateIndex.result.structuredContent.total, 1)
        const summary = await client.callTool<any>('get_article', { identifier: id, includeContent: false })
        assert.equal(summary.result.structuredContent.article.contentMarkdown, undefined)
        assert.deepEqual(saved.tags, [])
        assert.equal(saved.category, null)
        assert.deepEqual(parseArticleFrontmatter(saved.contentMarkdown!).frontmatter.authors, [
          'Lee, Alex',
          'Sam Fox',
        ])
        await client.updateArticle(id, { contentMarkdown: '   \n   ' })
        assert.equal((await client.preparePublication(id)).issue?.code, 'empty_publication')
      },
    )
    await t.test('blank revisions and stale reviews never replace reviewed work', async () => {
      const input = {
        title: 'Reviewed',
        slug: 'reviewed',
        body: ' ',
        metadata: { privateNote: 'Desk note 2026' },
      }
      await assert.rejects(client.createArticle({ ...input, status: 'published' }), {
        code: 'review_required',
      })
      const {
        article: { id },
      } = await client.createArticle(input)
      assert.equal((await client.preparePublication(id)).ready, false)
      await assert.rejects(client.updateArticle(id, { status: 'published' }), { code: 'review_required' })
      await client.updateArticle(id, { body: 'First' })
      const first = await client.preparePublication(id)
      await client.updateArticle(id, { body: 'Second' })
      await assert.rejects(client.publishArticle(id), { code: 'review_required' })
      await assert.rejects(client.publishArticle(id, { expectedDigest: first.digest }), {
        code: 'draft_changed',
      })
      const check = await client.preparePublication(id)
      const sent = await client.callTool<any>('publish_article', {
        identifier: id,
        expectedDigest: check.digest,
      })
      assert.equal(sent.result.structuredContent.article.status, 'published')
      assert.equal(sent.result.structuredContent.article.contentMarkdown, check.article.contentMarkdown)
      assert.ok(sent.result.structuredContent.article.metadata.publishedAt)
      assert.equal((await client.getArticle(id)).article.metadata.privateNote, 'Desk note 2026')
      const feed = createPublishedPublicationFetchHandler(platform.publicationStore)
      for (const path of ['/articles', '/articles/reviewed']) {
        const result = await feed(new Request('http://feed.example' + path))
        assert.equal(result.status, 200)
        assert.doesNotMatch(await result.text(), /Desk note 2026/)
      }
      if (host === 'reference') {
        const guest = createPublicationClient({ origin })
        assert.doesNotMatch(JSON.stringify(await guest.getArticle(id)), /Desk note 2026/)
        assert.doesNotMatch(
          JSON.stringify(await guest.listArticles({ includeContent: true })),
          /Desk note 2026/,
        )
      }
      const rev = (await client.createRevision(id)).article
      await client.updateArticle(rev.id, { contentMarkdown: '---\ntitle: "Only a title"\n---\n\n ' })
      const empty = await client.preparePublication(rev.id)
      assert.equal(empty.ready, false)
      assert.equal(empty.issue?.code, 'empty_publication')
      await assert.rejects(client.publishRevision(rev.id, empty.digest), { code: 'empty_publication' })
      assert.match((await client.getArticle(id)).article.contentMarkdown!, /Second/)
    })
    await t.test('managed media prevents broken renames and missing files block publication', async () => {
      const {
        article: { id },
      } = await client.createArticle({ slug: 'file', title: 'File', body: 'Data' })
      const { asset } = await client.uploadMedia({
        identifier: id,
        fileName: 'data.csv',
        data: new TextEncoder().encode('a,b\n1,2\n'),
      })
      await assert.rejects(client.updateArticle(id, { slug: 'broken' }), { code: 'media_slug_fixed' })
      await client.attachMedia(id, { url: asset.publicUrl })
      const review = await client.preparePublication(id)
      assert.equal(review.ready, true)
      await platform.mediaStore.deleteMedia(asset.path)
      assert.equal((await client.preparePublication(id)).ready, false)
      await assert.rejects(client.publishArticle(id, { expectedDigest: review.digest }), {
        code: 'media_unavailable',
      })
    })
    await t.test('50 tied rows stay compact over stdio and paginate exactly once', async () => {
      const createdAt = '2026-12-01T01:00:00.000Z'
      const expected = new Set<string>()
      for (let i = 0; i < 50; i++) {
        const id = crypto.randomUUID()
        expected.add(id)
        await platform.publicationStore.createArticle({
          id,
          title: 'Entry',
          slug: 'entry-' + i,
          contentMarkdown: 'X'.repeat(45000),
          category: 'batch',
          tags: [],
          status: 'published',
          metadata: {},
          createdAt,
          updatedAt: createdAt,
        })
      }
      let cursor: string | undefined
      for (let i = 0; i < 5; i++) {
        const result = await client.listArticles({ category: 'batch', limit: 10, cursor })
        assert.equal(result.articles.length, 10)
        for (const a of result.articles) assert.ok(expected.delete(a.id))
        cursor = result.nextCursor
      }
      assert.equal(expected.size, 0)
      const payload = {
        jsonrpc: '2.0',
        id: 12,
        method: 'tools/call',
        params: { name: 'list_articles', arguments: { category: 'batch', limit: 50, includeContent: false } },
      }
      let raw = ''
      await runPublicationMcpStdio({
        url: origin + '/api/publications/mcp',
        getAuthorization: async () => 'Bearer ' + token,
        fetch: transport,
        input: Readable.from([JSON.stringify(payload) + '\n']),
        output: new Writable({
          write(data, _, done) {
            raw += String(data)
            done()
          },
        }),
      })
      assert.equal(JSON.parse(raw).result.structuredContent.articles.length, 50)
      assert.ok(raw.length < 50000)
      assert.doesNotMatch(raw, /XXXXXX/)
    })
  })
