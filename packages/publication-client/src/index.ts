export type PublicationReviewDecision = 'approved' | 'changes_requested' | 'rejected'
export type PublicationReviewComment = {
  id: string
  author: string
  at: string
  message: string
  selection?: string
  suggestion?: string
}
export type PublicationReview = {
  id: string
  digest: string
  status: 'pending' | 'outdated' | PublicationReviewDecision
  requestedBy: string
  requestedAt: string
  expiresAt: string
  canDecide: boolean
  decidedBy?: string
  decidedAt?: string
  scheduledFor?: string
  scheduledBy?: string
  comments: PublicationReviewComment[]
}
export type PublicationReviewState = {
  review: PublicationReview | null
  history: {
    at: string
    actor: string
    action: string
    digest: string
    reviewId: string
    note?: string
    selection?: string
    suggestion?: string
    scheduledFor?: string
  }[]
  notification?: 'disabled' | 'sent' | 'failed'
}
export type PublicationGuidance = {
  warnings: { code: string; message: string; target?: string }[]
  suggestedLinks: { slug: string; title: string; url: string }[]
  externalLinks: string[]
  checkedInternalLinks: number
}

export type PublicationClientOptions = {
  /**
   * Backward-compatible request base. May be either an origin
   * (`https://example.com`) or a full publication API base path
   * (`https://example.com/api/publications`).
   */
  baseUrl?: string
  /**
   * Preferred name for same-origin style integrations. When set, the
   * client appends `pathPrefix`.
   */
  origin?: string
  pathPrefix?: string
  token?: string
  fetch?: typeof globalThis.fetch
  headers?: Record<string, string>
}

export type PublicationListArticlesOptions = {
  status?: 'draft' | 'published' | 'all'
  search?: string
  category?: string
  tag?: string
  tags?: string[]
  limit?: number
  offset?: number
  cursor?: string
  includeContent?: boolean
  signal?: AbortSignal
}

export type PublicationArticleStatus = 'draft' | 'published'

export type PublicationDefaultArticleMetadata = {
  category?: string
  excerpt?: string
  imageUrl?: string
  date?: string
  tags?: string[]
  [key: string]: unknown
}

export type PublicationArticleResponse<
  TMetadata extends Record<string, unknown> = PublicationDefaultArticleMetadata,
> = {
  id: string
  title: string
  slug: string
  status: PublicationArticleStatus
  createdAt: string
  updatedAt: string
  category: string | null
  tags: string[]
  metadata: TMetadata
  contentMarkdown?: string
  document?: unknown
  presentation?: unknown
}

export type PublicationArticleMutationInput<
  TMetadata extends Record<string, unknown> = PublicationDefaultArticleMetadata,
> = {
  title?: string
  slug?: string
  status?: PublicationArticleStatus
  contentMarkdown?: string
  body?: string
  category?: string | null
  tags?: string[]
  metadata?: Partial<TMetadata>
  customFrontmatter?: Record<string, unknown>
}

export type PublicationArticleVersion = Pick<
  PublicationArticleResponse,
  'title' | 'slug' | 'status' | 'createdAt'
> & {
  id: string
  articleId: string
  versionNumber: number
  contentMarkdown: string
  sourceAction: string
  actorLabel: string | null
  actorType: string | null
  metadata: Record<string, unknown> | null
}
export type PublicationVerificationResult = {
  verifierId: string
  label: string
  status: 'pass' | 'warn' | 'fail' | 'unavailable'
  summary: string
  findings: { severity: 'info' | 'warn' | 'error'; message: string; line?: number; code?: string }[]
  data?: Record<string, unknown>
}
export type PublicationPresetResult = Pick<PublicationVerificationResult, 'label' | 'status' | 'summary'> & {
  presetId: string
  results: PublicationVerificationResult[]
}
type CheckDescription = { id: string; label: string; description: string; skillId: string | null }
export type PublicationVerificationResponse = {
  ir: { markdown: string; stats: Record<string, number>; [name: string]: unknown }
} & (
  | { result: PublicationVerificationResult; preset?: never }
  | { preset: PublicationPresetResult; result?: never }
)

export type PublicationVerifyInput = {
  identifier?: string
  markdown?: string
  verifierId?: string
  presetId?: string
  fallbackTitle?: string
}

export type PublicationMcpRequest = {
  id?: string | number | null
  method: string
  params?: Record<string, unknown>
}

export type PublicationTokenScope =
  | 'mcp:connect'
  | 'articles:read'
  | 'articles:write'
  | 'articles:publish'
  | 'articles:delete'
  | 'agent:generate'
  | 'audit:read'
  | 'tokens:read'
  | 'tokens:write'

export const PUBLICATION_SCOPES = [
  'mcp:connect',
  'articles:read',
  'articles:write',
  'articles:publish',
  'articles:delete',
  'agent:generate',
  'audit:read',
  'tokens:read',
  'tokens:write',
] as const

/** Normal harness authority: author and publish, without account administration or deletion. */
export const PUBLICATION_AGENT_SCOPES = [
  'mcp:connect',
  'articles:read',
  'articles:write',
  'articles:publish',
] as const

export type PublicationAttachment = {
  id: string
  url: string
  fileName: string
  contentType: string
  sizeBytes: number | null
  kind: 'image' | 'video' | 'audio' | 'document' | 'other'
  label: string
  description: string
  textContent?: string
}
export type PublicationMediaAsset = {
  bucket: string
  path: string
  publicUrl: string
  fileName: string
  contentType: string
  sizeBytes: number | null
  kind: PublicationAttachment['kind']
  articleSlug: string
  embedMarkdown: string
}

export type PublicationTokenRecord = {
  id: string
  label: string
  scopes: PublicationTokenScope[]
  revokedAt: string | null
  expiresAt: string
  issuedAt?: string
  createdAt: string
  lastUsedAt?: string | null
  raw?: unknown
}

export class PublicationClientError extends Error {
  status: number
  code?: string
  details?: unknown

  constructor(input: { status: number; message: string; code?: string; details?: unknown }) {
    super(input.message)
    this.name = 'PublicationClientError'
    this.status = input.status
    this.code = input.code
    this.details = input.details
  }
}

export function defineArticleMetadataSchema<TSchema>(schema: TSchema) {
  return schema
}

export type PublicationClient<TMetadata extends Record<string, unknown> = PublicationDefaultArticleMetadata> =
  ReturnType<typeof createPublicationClient<TMetadata>>

export function createPublicationClient<
  TMetadata extends Record<string, unknown> = PublicationDefaultArticleMetadata,
>(options: PublicationClientOptions) {
  const fetchImpl = options.fetch ?? globalThis.fetch

  if (!fetchImpl) {
    throw new Error('A fetch implementation is required to use @publication-mcp-studio/client.')
  }

  const endpoint = resolveEndpoint(options)

  async function request<T>(
    pathname: string,
    init: RequestInit & { query?: Record<string, string | number | boolean | string[] | undefined> } = {},
  ) {
    let url = buildRequestUrl(endpoint, pathname)

    if (init.query) {
      const query = new URLSearchParams(url.includes('?') ? url.slice(url.indexOf('?') + 1) : '')
      for (const [key, value] of Object.entries(init.query)) {
        if (value === undefined || value === null || value === '') {
          continue
        }
        if (Array.isArray(value)) {
          for (const entry of value) {
            query.append(key, entry)
          }
        } else {
          query.set(key, String(value))
        }
      }
      const [pathOnly] = url.split('?')
      const serialized = query.toString()
      url = serialized ? `${pathOnly}?${serialized}` : pathOnly
    }

    const headers = new Headers(options.headers)
    if (options.token) {
      headers.set('Authorization', `Bearer ${options.token}`)
    }

    if (init.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json')
    }

    if (init.headers) {
      const incoming = new Headers(init.headers)
      incoming.forEach((value, key) => headers.set(key, value))
    }

    const { query: _query, ...requestInit } = init
    const response = await fetchImpl(url, {
      ...requestInit,
      headers,
    })
    const data = await parseJsonSafely(response)

    if (!response.ok) {
      const record = data && typeof data === 'object' ? (data as Record<string, unknown>) : {}
      const rpc =
        typeof record.error === 'object' && record.error !== null
          ? (record.error as { message?: string; data?: { code?: string } })
          : undefined
      throw new PublicationClientError({
        status: response.status,
        message:
          typeof record.error === 'string'
            ? record.error
            : rpc?.message || 'Publication request failed with status ' + response.status + '.',
        code: typeof record.code === 'string' ? record.code : rpc?.data?.code,
        details: record.details ?? rpc?.data,
      })
    }

    return data as T
  }

  async function toolResult<T>(
    name: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<T> {
    const response = await request<{
      error?: { code?: number; message?: string }
      result?: { isError?: boolean; structuredContent?: T; content?: Array<{ text?: string }> }
    }>('/mcp', {
      method: 'POST',
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: `sdk-${name}`,
        method: 'tools/call',
        params: { name, arguments: args },
      }),
      signal,
    })
    if (response.error || response.result?.isError)
      throw new PublicationClientError({
        status: 400,
        code: 'mcp_tool_failed',
        message: response.error?.message || response.result?.content?.[0]?.text || 'MCP tool failed.',
      })
    if (response.result?.structuredContent !== undefined) return response.result.structuredContent
    const text = response.result?.content?.find((item) => typeof item.text === 'string')?.text
    if (text) {
      try {
        return JSON.parse(text) as T
      } catch {
        /* Invalid host response. */
      }
    }
    throw new PublicationClientError({
      status: 502,
      code: 'invalid_mcp_result',
      message: 'The engine did not return structured tool output.',
    })
  }

  const client = {
    baseUrl: endpoint.baseUrl,
    origin: endpoint.origin,
    pathPrefix: endpoint.pathPrefix,

    requestReview(
      identifier: string,
      expectedDigest: string,
      input: { canDecide?: boolean; expiresInHours?: number; signal?: AbortSignal } = {},
    ) {
      return request<PublicationReviewState & { reviewUrl: string; review: PublicationReview }>(
        '/reviews/request_review',
        {
          method: 'POST',
          body: JSON.stringify({
            identifier,
            expectedDigest,
            canDecide: input.canDecide,
            expiresInHours: input.expiresInHours,
          }),
          signal: input.signal,
        },
      )
    },
    getReview(identifier: string, init: { signal?: AbortSignal } = {}) {
      return request<PublicationReviewState>('/reviews/get_review', {
        method: 'POST',
        body: JSON.stringify({ identifier }),
        signal: init.signal,
      })
    },
    commentReview(
      identifier: string,
      expectedDigest: string,
      input: { message: string; selection?: string; suggestion?: string; signal?: AbortSignal },
    ) {
      const { signal, ...comment } = input
      return request<PublicationReviewState>('/reviews/comment_review', {
        method: 'POST',
        body: JSON.stringify({ identifier, expectedDigest, ...comment }),
        signal,
      })
    },
    decideReview(
      identifier: string,
      expectedDigest: string,
      decision: PublicationReviewDecision,
      init: { message?: string; signal?: AbortSignal } = {},
    ) {
      return request<PublicationReviewState>('/reviews/decide_review', {
        method: 'POST',
        body: JSON.stringify({ identifier, expectedDigest, decision, message: init.message }),
        signal: init.signal,
      })
    },
    revokeReview(identifier: string, init: { signal?: AbortSignal } = {}) {
      return request<PublicationReviewState>('/reviews/revoke_review', {
        method: 'POST',
        body: JSON.stringify({ identifier }),
        signal: init.signal,
      })
    },
    schedulePublication(
      identifier: string,
      expectedDigest: string,
      scheduledFor: string,
      init: { signal?: AbortSignal } = {},
    ) {
      return request<PublicationReviewState>('/reviews/schedule_publication', {
        method: 'POST',
        body: JSON.stringify({ identifier, expectedDigest, scheduledFor }),
        signal: init.signal,
      })
    },
    cancelSchedule(identifier: string, init: { signal?: AbortSignal } = {}) {
      return request<PublicationReviewState>('/reviews/cancel_schedule', {
        method: 'POST',
        body: JSON.stringify({ identifier }),
        signal: init.signal,
      })
    },
    createRevision(identifier: string, init: { signal?: AbortSignal } = {}) {
      return toolResult<{ article: PublicationArticleResponse<TMetadata> }>(
        'create_revision',
        { identifier },
        init.signal,
      )
    },
    preparePublication(identifier: string, init: { signal?: AbortSignal } = {}) {
      return toolResult<{
        article: PublicationArticleResponse<TMetadata>
        digest: string
        ready: boolean
        guidance?: PublicationGuidance
        issue?: { code: string; message: string }
      }>('prepare_publication', { identifier }, init.signal)
    },
    publishRevision(identifier: string, expectedDigest: string, init: { signal?: AbortSignal } = {}) {
      return toolResult<{ article: PublicationArticleResponse<TMetadata> }>(
        'publish_revision',
        { identifier, expectedDigest },
        init.signal,
      )
    },
    attachMedia(
      identifier: string,
      input: { url: string; label?: string; description?: string; textContent?: string },
      init: { signal?: AbortSignal } = {},
    ) {
      return toolResult<{
        article: PublicationArticleResponse<TMetadata>
        attachments: PublicationAttachment[]
      }>('attach_media', { identifier, ...input }, init.signal)
    },
    detachMedia(identifier: string, attachmentId: string, init: { signal?: AbortSignal } = {}) {
      return toolResult<{
        article: PublicationArticleResponse<TMetadata>
        attachments: PublicationAttachment[]
      }>('detach_media', { identifier, attachmentId }, init.signal)
    },
    listAttachments(identifier: string, init: { signal?: AbortSignal } = {}) {
      return toolResult<{ attachments: PublicationAttachment[] }>(
        'list_attachments',
        { identifier },
        init.signal,
      )
    },
    async uploadMedia(
      input: { identifier: string; fileName: string; contentType?: string; data: Uint8Array },
      init: { signal?: AbortSignal } = {},
    ) {
      if (!input.data.byteLength || input.data.byteLength > 8 * 1024 * 1024)
        throw new PublicationClientError({
          status: 413,
          code: 'payload_too_large',
          message: 'Files must contain between 1 byte and 8 MiB.',
        })
      const digest = new Uint8Array(
        await globalThis.crypto.subtle.digest('SHA-256', new Uint8Array(input.data)),
      )
      const sha256 = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')
      const started = await toolResult<{ uploadId: string; chunkBytes: number }>(
        'begin_media_upload',
        {
          identifier: input.identifier,
          fileName: input.fileName,
          contentType: input.contentType,
          sizeBytes: input.data.byteLength,
          sha256,
        },
        init.signal,
      )
      if (
        !Number.isSafeInteger(started.chunkBytes) ||
        started.chunkBytes < 1 ||
        started.chunkBytes > 256 * 1024
      )
        throw new PublicationClientError({ status: 502, message: 'Invalid engine upload chunk size.' })
      try {
        for (let offset = 0, index = 0; offset < input.data.length; offset += started.chunkBytes, index++) {
          const chunk = input.data.subarray(offset, offset + started.chunkBytes)
          let binary = ''
          for (const byte of chunk) binary += String.fromCharCode(byte)
          await toolResult(
            'upload_media_chunk',
            { uploadId: started.uploadId, index, dataBase64: globalThis.btoa(binary) },
            init.signal,
          )
        }
        return await toolResult<{ asset: PublicationMediaAsset }>(
          'complete_media_upload',
          { uploadId: started.uploadId },
          init.signal,
        )
      } catch (error) {
        await toolResult(
          'abort_media_upload',
          { uploadId: started.uploadId },
          AbortSignal.timeout(5000),
        ).catch(() => undefined)
        throw error
      }
    },

    health(init: { signal?: AbortSignal } = {}) {
      return request<{
        ok: boolean
        protocolVersion?: string
        server?: string
        tools?: number
        toolNames?: string[]
      }>('/mcp/health', { signal: init.signal })
    },

    getAccessInfo(init: { signal?: AbortSignal } = {}) {
      return request<{
        mcpEndpoint: string
        restBaseUrl: string
        availableScopes: PublicationTokenScope[]
        tokens: PublicationTokenRecord[]
      }>('/tokens', { signal: init.signal }).then(normalizeTokenListResponse)
    },

    adminLogin(input: { email: string; password: string; signal?: AbortSignal }) {
      return request<{
        token: { token: string; tokenId: string; expiresAt: string }
        tokenRecord?: PublicationTokenRecord
      }>('/admin/login', {
        method: 'POST',
        body: JSON.stringify({ email: input.email, password: input.password }),
        signal: input.signal,
      }).then((response) => ({
        ...response,
        tokenRecord: response.tokenRecord ? normalizeTokenRecord(response.tokenRecord) : undefined,
      }))
    },

    listTokens(init: { signal?: AbortSignal } = {}) {
      return client.getAccessInfo(init)
    },

    revokeToken(tokenId: string, init: { signal?: AbortSignal } = {}) {
      return request<{ token: PublicationTokenRecord }>(`/tokens/${encodeURIComponent(tokenId)}/revoke`, {
        method: 'POST',
        signal: init.signal,
      }).then((response) => ({ token: normalizeTokenRecord(response.token) }))
    },

    listArticles(options: PublicationListArticlesOptions = {}) {
      const { signal, ...query } = options
      return request<{
        articles: PublicationArticleResponse<TMetadata>[]
        count: number
        total?: number
        pageSize?: number
        nextCursor?: string
      }>('/articles', {
        method: 'GET',
        query,
        signal,
      })
    },

    getArticle(identifier: string, includeContent = true, init: { signal?: AbortSignal } = {}) {
      return request<{ article: PublicationArticleResponse<TMetadata> }>(
        `/articles/${encodeURIComponent(identifier)}`,
        {
          method: 'GET',
          query: { includeContent },
          signal: init.signal,
        },
      )
    },

    createArticle(input: PublicationArticleMutationInput<TMetadata>, init: { signal?: AbortSignal } = {}) {
      return request<{ article: PublicationArticleResponse<TMetadata> }>('/articles', {
        method: 'POST',
        body: JSON.stringify(input),
        signal: init.signal,
      })
    },

    updateArticle(
      identifier: string,
      input: PublicationArticleMutationInput<TMetadata>,
      init: { signal?: AbortSignal } = {},
    ) {
      return request<{ article: PublicationArticleResponse<TMetadata> }>(
        `/articles/${encodeURIComponent(identifier)}`,
        {
          method: 'PATCH',
          body: JSON.stringify(input),
          signal: init.signal,
        },
      )
    },

    publishArticle(identifier: string, init: { signal?: AbortSignal; expectedDigest?: string } = {}) {
      return request<{ article: PublicationArticleResponse<TMetadata> }>(
        `/articles/${encodeURIComponent(identifier)}/publish`,
        {
          method: 'POST',
          body:
            init.expectedDigest !== undefined
              ? JSON.stringify({ expectedDigest: init.expectedDigest })
              : undefined,
          signal: init.signal,
        },
      )
    },

    unpublishArticle(identifier: string, init: { signal?: AbortSignal } = {}) {
      return request<{ article: PublicationArticleResponse<TMetadata> }>(
        `/articles/${encodeURIComponent(identifier)}/unpublish`,
        {
          method: 'POST',
          signal: init.signal,
        },
      )
    },

    deleteArticle(identifier: string, init: { signal?: AbortSignal } = {}) {
      return request<{ deleted: true; article: PublicationArticleResponse<TMetadata> }>(
        `/articles/${encodeURIComponent(identifier)}`,
        {
          method: 'DELETE',
          signal: init.signal,
        },
      )
    },

    listArticleVersions(identifier: string, init: { signal?: AbortSignal } = {}) {
      return request<{
        article: PublicationArticleResponse<TMetadata>
        versions: PublicationArticleVersion[]
      }>(`/articles/${encodeURIComponent(identifier)}/versions`, { signal: init.signal })
    },
    restoreArticleVersion(identifier: string, versionId: string, init: { signal?: AbortSignal } = {}) {
      return request<{
        article: PublicationArticleResponse<TMetadata>
        restoredFromVersion: PublicationArticleVersion
      }>(`/articles/${encodeURIComponent(identifier)}/versions/${encodeURIComponent(versionId)}/restore`, {
        method: 'POST',
        signal: init.signal,
      })
    },
    listVerifiers(init: { signal?: AbortSignal } = {}) {
      return request<{
        verifiers: CheckDescription[]
        presets: (CheckDescription & { verifierIds: string[] })[]
      }>('/verify', { signal: init.signal })
    },
    verifyDocument(input: PublicationVerifyInput, init: { signal?: AbortSignal } = {}) {
      return request<PublicationVerificationResponse>('/verify', {
        method: 'POST',
        body: JSON.stringify(input),
        signal: init.signal,
      })
    },

    mcpRequest<T = unknown>(input: PublicationMcpRequest, init: { signal?: AbortSignal } = {}) {
      return request<T>('/mcp', {
        method: 'POST',
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: input.id ?? 'publication-client',
          method: input.method,
          params: input.params,
        }),
        signal: init.signal,
      })
    },

    listTools(init: { signal?: AbortSignal } = {}) {
      return client.mcpRequest<{ result: { tools: Array<{ name: string; inputSchema?: unknown }> } }>(
        {
          id: 'tools-list',
          method: 'tools/list',
        },
        init,
      )
    },

    callTool<T = unknown>(
      name: string,
      args: Record<string, unknown> = {},
      init: { signal?: AbortSignal } = {},
    ) {
      return client.mcpRequest<T>(
        {
          id: `call-${name}`,
          method: 'tools/call',
          params: {
            name,
            arguments: args,
          },
        },
        init,
      )
    },

    listSkills(init: { signal?: AbortSignal } = {}) {
      return client.callTool('list_skills', {}, init)
    },

    runSkillWorkflow(
      workflowId: string,
      input: Omit<PublicationVerifyInput, 'verifierId' | 'presetId'> = {},
      init: { signal?: AbortSignal } = {},
    ) {
      return client.callTool('run_skill_workflow', { workflowId, ...input }, init)
    },
  }
  return client
}

type PublicationResolvedEndpoint = {
  baseUrl: string
  origin: string
  pathPrefix: string
}

function resolveEndpoint(options: PublicationClientOptions): PublicationResolvedEndpoint {
  const rawBase = options.baseUrl?.trim()
  const rawOrigin = options.origin?.trim()
  const pathPrefix = normalizePathPrefix(options.pathPrefix ?? '/api/publications')
  const base = rawBase || rawOrigin

  if (!base) {
    throw new Error('Publication client requires a non-empty baseUrl or origin.')
  }

  const trimmed = base.replace(/\/+$/g, '')
  const baseIncludesPrefix = trimmed.endsWith(pathPrefix)
  const origin = baseIncludesPrefix ? trimmed.slice(0, -pathPrefix.length) || '/' : trimmed
  return {
    baseUrl: baseIncludesPrefix ? trimmed : `${trimmed}${pathPrefix}`,
    origin,
    pathPrefix,
  }
}

function normalizePathPrefix(pathPrefix: string) {
  const normalized = `/${pathPrefix.replace(/^\/+|\/+$/g, '')}`
  return normalized === '/' ? '' : normalized
}

function buildRequestUrl(endpoint: PublicationResolvedEndpoint, pathname: string) {
  const path = pathname.startsWith('/') ? pathname : `/${pathname}`
  const base = endpoint.baseUrl.replace(/\/+$/g, '')
  if (/^https?:\/\//i.test(base)) {
    return `${base}${path}`
  }

  return `${base}${path}`
}

function normalizeTokenListResponse<T extends { tokens: PublicationTokenRecord[] }>(response: T) {
  return {
    ...response,
    tokens: response.tokens.map(normalizeTokenRecord),
  }
}

function normalizeTokenRecord(
  record: PublicationTokenRecord | Record<string, unknown>,
): PublicationTokenRecord {
  const raw = record as Record<string, unknown>
  return {
    id: String(raw.id),
    label: String(raw.label),
    scopes: Array.isArray(raw.scopes)
      ? raw.scopes.filter((scope): scope is PublicationTokenScope =>
          (PUBLICATION_SCOPES as readonly string[]).includes(String(scope)),
        )
      : [],
    revokedAt: readStringOrNull(raw.revokedAt ?? raw.revoked_at),
    expiresAt: readString(raw.expiresAt ?? raw.expires_at),
    issuedAt: readOptionalString(raw.issuedAt ?? raw.issued_at),
    createdAt: readString(raw.createdAt ?? raw.created_at),
    lastUsedAt: readStringOrNull(raw.lastUsedAt ?? raw.last_used_at),
    raw: record,
  }
}

function readString(value: unknown) {
  return typeof value === 'string' ? value : ''
}

function readOptionalString(value: unknown) {
  return typeof value === 'string' ? value : undefined
}

function readStringOrNull(value: unknown) {
  return typeof value === 'string' ? value : null
}

async function parseJsonSafely(response: Response) {
  const text = await response.text()
  if (!text) {
    return null
  }

  try {
    return JSON.parse(text) as unknown
  } catch {
    return { error: text }
  }
}
