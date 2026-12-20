import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import {
  createNeonPublicationPlatform,
  NEON_PUBLICATION_SCHEMA_SQL,
  publicationCursor,
  publicationEvent,
  publishInitialArticle,
  preparePublication,
  publicationCard,
} from '../src/index'
import type { PublicationArticleRecord } from '../src/types'

test('Postgres schema, Neon queries, Supabase RPC, pagination and history rollback work together', async (t) => {
  const db = new PGlite({ extensions: { pgcrypto } })
  t.after(() => db.close())
  const migration = await readFile(new URL('../migrations/neon_schema.sql', import.meta.url), 'utf8')
  assert.ok(migration.includes(NEON_PUBLICATION_SCHEMA_SQL.trim()))
  const platform = createNeonPublicationPlatform({ sql: db })
  await platform.ensureSchema()
  await platform.ensureSchema()
  const store = platform.publicationStore
  const actor = {
    label: 'Editor',
    tokenType: 'signed' as const,
    scopes: ['articles:read' as const],
    enabledSkillIds: [],
  }
  const now = '2026-05-11T10:00:00.123456Z'
  const article: PublicationArticleRecord = {
    id: crypto.randomUUID(),
    title: 'An essay',
    slug: 'essay',
    contentMarkdown:
      '---\nauthors: ["Ada"]\ncollections: ["Science"]\n---\n\nA long sentence. ' + 'x'.repeat(40000),
    category: 'Research',
    tags: ['Water'],
    metadata: {},
    status: 'draft',
    createdAt: now,
    updatedAt: now,
  }
  const created = await store.createArticle(article, publicationEvent('create', actor))
  assert.equal(created.createdAt, now)
  const review = await preparePublication(store, article.id, actor)
  const publish = () => publishInitialArticle(store, created, { actor, expectedDigest: review.digest })
  await db.exec(
    "ALTER TABLE public.publication_article_versions ADD CONSTRAINT fail_snapshot CHECK (source_action <> 'publish')",
  )
  await assert.rejects(publish, /fail_snapshot/)
  assert.equal((await store.getArticleByIdentifier(article.id))?.status, 'draft')
  await db.exec('ALTER TABLE public.publication_article_versions DROP CONSTRAINT fail_snapshot')
  const live = await publish()
  assert.equal(live.status, 'published')
  assert.deepEqual(
    (await platform.versionStore.listVersions(article.id)).map((v) => v.versionNumber),
    [2, 1],
  )
  const other = await store.createArticle({
    ...article,
    id: crypto.randomUUID(),
    slug: 'other',
    status: 'published',
  })
  const first = (await store.listArticles({ tag: 'Water', limit: 1 }))[0]
  const second = await store.listArticles({ cursor: publicationCursor(first), limit: 1 })
  assert.ok(second[0] && second[0].id !== first.id)
  const catalog = await store.listCatalog!({
    offset: 0,
    limit: 1,
    author: 'Ada',
    tag: 'Water',
    collection: 'Science',
    search: 'long sentence',
  })
  assert.equal(catalog.total, 2)
  assert.deepEqual(catalog.tags, ['Water'])
  assert.equal(catalog.articles.length, 1)
  assert.ok(JSON.stringify(catalog).length < 1500)
  assert.equal((await store.listSitemap!(0, 100)).length, 2)
  const columns = {
    id: other.id,
    title: other.title,
    slug: other.slug,
    content_markdown: other.contentMarkdown,
    category: other.category,
    tags: other.tags,
    status: 'published',
    metadata: {},
  }
  const update = () =>
    db.query('SELECT id FROM publication_update_v1($1::jsonb,$2::jsonb)', [
      JSON.stringify(columns),
      JSON.stringify({
        ...columns,
        status: 'draft',
        updated_at: now,
        publication_event: publicationEvent('unpublish', actor),
        publication_card: publicationCard(other),
      }),
    ])
  assert.equal((await update()).rows.length, 1)
  assert.equal((await update()).rows.length, 0)
  assert.equal((await store.listCatalog!({ offset: 0, limit: 10 })).total, 1)
  assert.equal((await platform.versionStore.listVersions(other.id))[0].sourceAction, 'unpublish')
})
