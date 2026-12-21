import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createLocalPublicationPlatform,
  createPublicationFetchHandler,
  publicationContentDigest,
  editorialAction,
  runDuePublications,
  createPublicationRevision,
  publishInitialArticle,
  updatePublicationIfUnchanged,
  publicationEvent,
  createPublishedPublicationFetchHandler,
} from '../src/index'
import type {
  PublicationAuthContext,
  PublicationArticleRecord,
  EditorialOptions,
  EditorialNotification,
} from '../src/index'

const publisher: PublicationAuthContext = {
  label: 'Publisher',
  tokenType: 'static',
  scopes: ['*'],
  enabledSkillIds: [],
}
const writer: PublicationAuthContext = {
  ...publisher,
  label: 'Writer',
  scopes: ['articles:read', 'articles:write'],
}
async function fixture(t: test.TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'pub-reviews-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const platform = createLocalPublicationPlatform({ rootDir: root, seedDemoContent: false })
  const store = platform.publicationStore
  let clock = '2026-12-08T10:00:00.000Z'
  const move = (at: string) => (clock = at)
  const notifications: EditorialNotification[] = []
  const options: EditorialOptions = {
    reviewUrl: 'https://review.example/api/publications/review',
    now: () => new Date(clock),
    notify: async (e) => {
      notifications.push(e)
    },
  }
  const draft: PublicationArticleRecord = await store.createArticle({
    id: crypto.randomUUID(),
    title: 'New study',
    slug: 'study',
    contentMarkdown: '## Results\n\nWe tested a private hypothesis.',
    status: 'draft',
    category: null,
    tags: [],
    createdAt: clock,
    updatedAt: clock,
    metadata: {},
  })
  const digest = publicationContentDigest(draft)
  const action = (name: string, params: Record<string, unknown> = {}, actor = publisher) =>
    editorialAction(
      platform,
      name,
      { identifier: draft.id, expectedDigest: digest, ...params },
      actor,
      options,
    )
  const handler = createPublicationFetchHandler({
    platform,
    staticTokens: ['test-only'],
    basePath: '/api/publications',
    requireApproval: true,
    editorial: options,
  })
  const post = (route: string, body: unknown = {}, method = 'POST') =>
    handler(
      new Request('https://review.example/api/publications/' + route, {
        method,
        headers: { authorization: 'Bearer test-only', 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    )
  return { root, platform, store, draft, digest, action, post, options, notifications, move }
}

test('approval policy, limited delegation, edits, restore and failed email respect reviewed content', async (t) => {
  const { store, draft, digest, action, post, options, notifications } = await fixture(t)
  const publish = () => post('articles/' + draft.id + '/publish', { expectedDigest: digest })
  assert.equal((await publish()).status, 409)
  assert.equal((await post('articles/' + draft.id, { status: 'published' }, 'PATCH')).status, 409)
  await assert.rejects(action('request_review', { canDecide: true }, writer), { code: 'insufficient_scope' })
  await action('request_review', {}, writer)
  assert.equal(notifications.length, 1)
  assert.ok(notifications[0].reviewUrl)
  await assert.rejects(action('decide_review', { decision: 'approved' }, writer), {
    code: 'insufficient_scope',
  })
  await assert.rejects(action('schedule_publication', { scheduledFor: '2026-12-10T00:00:00Z' }), {
    code: 'approval_required',
  })
  await action('decide_review', { decision: 'changes_requested', message: 'Please check the result.' })
  assert.equal((await publish()).status, 409)
  options.notify = async () => {
    throw new Error('transport failure')
  }
  const request = await action('request_review')
  assert.equal((request as { notification: string }).notification, 'failed')
  assert.equal(request.review?.status, 'pending')
  await action('decide_review', { decision: 'approved' })
  const reviewed = (await store.getArticleByIdentifier(draft.id))!
  assert.equal(publicationContentDigest(reviewed), digest)
  await updatePublicationIfUnchanged(
    store,
    reviewed,
    { contentMarkdown: 'Changed privately' },
    publicationEvent('update', writer),
  )
  const changed = (await store.getArticleByIdentifier(draft.id))!
  await updatePublicationIfUnchanged(
    store,
    changed,
    { contentMarkdown: draft.contentMarkdown, metadata: {} },
    publicationEvent('restore', writer),
  )
  assert.equal((await action('get_review')).review?.status, 'outdated')
  assert.equal((await publish()).status, 409)
  assert.equal((await store.getArticleByIdentifier(draft.id))?.status, 'draft')
})

test('scheduled publication survives restart, reaches due time once, and can be cancelled', async (t) => {
  const { root, platform, store, action, options, move, draft, notifications } = await fixture(t)
  await action('request_review')
  await action('decide_review', { decision: 'approved' })
  for (const scheduledFor of ['2026-12-01T00:00:00Z', '2026-12-10T15:00', '2027-02-30T08:00:00Z'])
    await assert.rejects(action('schedule_publication', { scheduledFor }), { code: 'invalid_schedule' })
  await action('schedule_publication', { scheduledFor: '2026-12-08T06:00:00-06:00' })
  assert.deepEqual(await runDuePublications(platform, options), [])
  await action('cancel_schedule')
  move('2026-12-08T12:00:00Z')
  assert.deepEqual(await runDuePublications(platform, options), [])
  await action('schedule_publication', { scheduledFor: '2026-12-08T12:10:00Z' })
  const feed = createPublishedPublicationFetchHandler(store)
  const read = () => feed(new Request('https://feed.example/articles/study'))
  assert.equal((await read()).status, 404)
  move('2026-12-08T12:10:00Z')
  const restarted = createLocalPublicationPlatform({ rootDir: root, seedDemoContent: false })
  const runs = await Promise.all([
    runDuePublications(restarted, options),
    runDuePublications(platform, options),
  ])
  assert.equal(runs.flat().filter((r) => r.status === 'published').length, 1)
  assert.equal(notifications.filter((r) => r.action === 'published').length, 1)
  assert.equal((await read()).status, 200)
  assert.doesNotMatch(await (await read()).text(), /keyHash|publicationHistory|publicationReview|scheduledBy/)
  const saved = (await store.getArticleByIdentifier(draft.id))!
  assert.equal(saved.metadata.publishedAt, '2026-12-08T12:10:00.000Z')
  assert.equal(saved.contentMarkdown, draft.contentMarkdown)
  assert.equal(saved.metadata.publicationReview, undefined)
  assert.equal(
    (await platform.versionStore.listVersions(draft.id)).filter((v) => v.sourceAction === 'publish').length,
    1,
  )
  assert.deepEqual(await runDuePublications(platform, options), [])
})

test('a scheduled revision cannot overwrite a withdrawal or a changed base', async (t) => {
  const { platform, draft, store, options, move, action } = await fixture(t)
  const live = await publishInitialArticle(store, draft)
  const revision = await createPublicationRevision(store, live.id, writer)
  const updated = await store.updateArticle(revision.id, { contentMarkdown: 'Replacement' })
  const params = { identifier: updated.id, expectedDigest: publicationContentDigest(updated) }
  await action('request_review', params)
  await action('decide_review', { ...params, decision: 'approved' })
  await action('schedule_publication', { ...params, scheduledFor: '2026-12-08T12:00:00Z' })
  await store.updateArticle(live.id, { status: 'draft' })
  move('2026-12-08T12:00:00Z')
  const [result] = await runDuePublications(platform, options)
  assert.equal(result.status, 'failed')
  assert.equal(result.code, 'publication_changed')
  assert.equal((await store.getArticleByIdentifier(live.id))?.status, 'draft')
  assert.deepEqual(await runDuePublications(platform, options), [])
})

test('a share expires and cannot retrieve a changed draft or unrelated private files', async (t) => {
  const { platform, draft, action, move, options } = await fixture(t)
  const handler = createPublicationFetchHandler({
    platform,
    editorial: options,
    basePath: '/api/publications',
  })
  const request = await action('request_review', { expiresInHours: 1 }, writer)
  const key = (request as { reviewUrl: string }).reviewUrl.split('.').pop()
  const call = (route: string, params = {}) =>
    handler(
      new Request('https://review.example/api/publications/review/' + route, {
        method: 'POST',
        headers: { authorization: 'Review ' + key },
        body: JSON.stringify({ identifier: draft.id, ...params }),
      }),
    )
  assert.equal((await call('details')).status, 200)
  assert.equal(
    (
      await call('feedback', {
        name: 'Guest',
        decision: 'approved',
        expectedDigest: publicationContentDigest(draft),
      })
    ).status,
    403,
  )
  assert.equal((await call('file', { url: '/__publication-local/media/study/other.pdf' })).status, 404)
  move('2026-12-08T11:00:00Z')
  assert.equal((await call('details')).status, 404)
})

test('withdrawing an approved draft cancels the schedule and keeps its private editing history', async (t) => {
  const { platform, action, post, draft, move, options, store } = await fixture(t)
  await action('request_review')
  await action('comment_review', {
    message: 'Use specific language',
    selection: 'We tested',
    suggestion: 'We measured',
  })
  await action('decide_review', { decision: 'approved' })
  await action('schedule_publication', { scheduledFor: '2026-12-08T12:00:00Z' })
  assert.equal((await post('articles/' + draft.id + '/unpublish')).status, 200)
  move('2026-12-08T13:00:00Z')
  assert.deepEqual(await runDuePublications(platform, options), [])
  const state = await action('get_review')
  assert.equal(state.review?.status, 'outdated')
  assert.equal(state.history.find((e) => e.action === 'comment')?.suggestion, 'We measured')
  const snapshot = (await platform.versionStore.listVersions(draft.id)).find(
    (v) => v.sourceAction === 'review.comment',
  )
  assert.equal(snapshot?.metadata.suggestion, 'We measured')
  const before = (await store.getArticleByIdentifier(draft.id))!
  const updated = await store.updateArticle(draft.id, {
    metadata: { ...before.metadata, attachments: [{ url: '/old.pdf' }] },
  })
  const restored = await updatePublicationIfUnchanged(
    store,
    updated,
    { metadata: {} },
    publicationEvent('restore', writer),
  )
  assert.equal(restored.metadata.attachments, undefined)
  assert.equal((await action('get_review')).review?.status, 'outdated')
})
