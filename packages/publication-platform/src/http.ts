import { publicationApiPayload } from './responses'
import { listPublicationVerifiers, listPublicationPresets } from './publication-verifiers'
import { verifyPublicationDocument } from './verification'
import { publicationVersions, restorePublicationVersion } from './versioning'
import { handleReviewRequest } from './review-http'
import type { EditorialOptions } from './editorial'
import { parsePublicationTags, publicationCursor } from './pagination'
import {
  publicationDocumentForWrite,
  slugifyPublicationTitle,
  assertArticleSlug,
  assertSlugChange,
  requirePublishable,
  publicationMetadataForWrite,
  publicationSummary,
} from './article'
import {
  publicationEvent,
  assertPublicationMutation,
  publishInitialArticle,
  requireDraftMutation,
  updatePublicationIfUnchanged,
} from './lifecycle'
import { PUBLICATION_JSON_LIMIT, readPublicationJson } from './limits'
import { executePublicationMcp } from './mcp'
import { randomUUID } from 'node:crypto'
import { createPublicationAssetTools } from './assets'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { PublicationApiError } from './errors'
import { authenticatePublicationRequest, issuePublicationToken, readPublicationToken } from './auth'
import {
  PUBLICATION_MCP_TOOL_SCOPES,
  PUBLICATION_TOKEN_SCOPES,
  type PublicationTokenScope,
} from './token-scopes'
import type { PublicationArticleRecord, PublicationPlatform } from './types'

export type PublicationFetchHandlerOptions = {
  platform: PublicationPlatform
  basePath?: string
  requireReview?: boolean
  requireApproval?: boolean
  editorial?: EditorialOptions
  tokenSecrets?: string[]
  staticTokens?: string[]
}

export function createPublicationFetchHandler(options: PublicationFetchHandlerOptions) {
  const basePath = normalizeBasePath(options.basePath ?? '/publications')
  const assets = createPublicationAssetTools(options.platform)

  return async function publicationFetchHandler(request: Request) {
    const url = new URL(request.url)
    const routePath = stripBasePath(url.pathname, basePath)
    let rpcId: unknown

    try {
      if (request.method === 'OPTIONS') {
        return json({}, 200)
      }

      const editorial = { reviewUrl: new URL(basePath + '/review', request.url).href, ...options.editorial }
      if (/^\/reviews?(?:[./]|$)/.test(routePath)) {
        return await handleReviewRequest(request, routePath, {
          ...editorial,
          platform: options.platform,
          authenticate: (scopes) => authenticate(request, scopes),
        })
      }

      if ((routePath === '/health' || routePath === '/mcp/health') && request.method === 'GET') {
        return json({
          ok: true,
          adapter: options.platform.kind,
          server: 'publication-mcp-studio',
          protocolVersion: '2025-03-26',
        })
      }

      if (routePath === '/admin' && request.method === 'GET') {
        return new Response(STATIC_ADMIN_HTML.replaceAll('__BASE_PATH__', basePath), {
          headers: { 'content-type': 'text/html; charset=utf-8', ...corsHeaders() },
        })
      }

      if (routePath === '/admin/login' && request.method === 'POST') {
        const body = await readJson(request)
        const email = typeof body.email === 'string' ? body.email : ''
        const password = typeof body.password === 'string' ? body.password : ''

        if (!options.platform.adminAuthStore.signInWithPassword) {
          throw new PublicationApiError(
            501,
            'password_auth_unavailable',
            'This platform does not implement password admin auth.',
          )
        }

        const user = await options.platform.adminAuthStore.signInWithPassword({ email, password })
        const tokenRecord = await options.platform.tokenStore.createTokenRecord({
          label: `Admin token for ${user.email ?? 'admin'}`,
          scopes: [...PUBLICATION_TOKEN_SCOPES],
          profileEnabledSkillIds: ['seo', 'scientific'],
          issuedAt: new Date().toISOString(),
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        })
        const [secret] = options.tokenSecrets ?? []
        if (!secret) {
          throw new PublicationApiError(
            500,
            'publication_api_secret_missing',
            'A token secret is required to issue admin tokens.',
          )
        }

        return json(
          {
            user,
            tokenRecord,
            token: issuePublicationToken({
              tokenId: tokenRecord.id,
              label: tokenRecord.label,
              scopes: tokenRecord.scopes,
              secret,
              issuedAt: tokenRecord.issuedAt,
              expiresAt: tokenRecord.expiresAt,
            }),
          },
          201,
        )
      }

      if (routePath === '/tokens' && request.method === 'GET') {
        await authenticate(request, ['tokens:read'])
        const restBaseUrl = url.origin + basePath
        return json({
          restBaseUrl,
          mcpEndpoint: restBaseUrl + '/mcp',
          availableScopes: PUBLICATION_TOKEN_SCOPES,
          tokens: await options.platform.tokenStore.listTokenRecords(),
        })
      }

      const tokenRevokeMatch = /^\/tokens\/([^/]+)\/revoke$/.exec(routePath)
      if (tokenRevokeMatch && request.method === 'POST') {
        await authenticate(request, ['tokens:write'])
        return json({
          token: await options.platform.tokenStore.revokeTokenRecord(decodeURIComponent(tokenRevokeMatch[1])),
        })
      }

      if (routePath === '/articles' && request.method === 'GET') {
        await authenticate(request, ['articles:read'])
        const articles = await options.platform.publicationStore.listArticles({
          status: parseStatus(url.searchParams.get('status')),
          search: url.searchParams.get('search') ?? undefined,
          category: url.searchParams.get('category') ?? undefined,
          tags: parsePublicationTags(url.searchParams),
          limit: parseLimit(url.searchParams.get('limit')),
          offset: parseOffset(url.searchParams.get('offset')),
          cursor: url.searchParams.get('cursor') ?? undefined,
        })
        const total =
          (await options.platform.publicationStore.countArticles?.({
            status: parseStatus(url.searchParams.get('status')),
            search: url.searchParams.get('search') ?? undefined,
            category: url.searchParams.get('category') ?? undefined,
            tags: parsePublicationTags(url.searchParams),
          })) ?? articles.length
        const nextCursor = publicationCursor(articles.at(-1))
        return json({
          articles:
            url.searchParams.get('includeContent') === 'true' ? articles : articles.map(publicationSummary),
          count: total,
          total,
          pageSize: articles.length,
          nextCursor,
        })
      }

      if (routePath === '/articles' && request.method === 'POST') {
        const actor = await authenticate(request, ['articles:write'])
        const body = await readJson(request)
        assertPublicationMutation(actor, null, body.status === 'published' ? 'published' : 'draft')
        const now = new Date().toISOString()
        const document = publicationDocumentForWrite(body)
        const article: PublicationArticleRecord = {
          id: randomUUID(),
          ...document,
          slug:
            body.slug === undefined
              ? slugifyPublicationTitle(document.title)
              : requireString(body.slug, 'slug'),
          metadata: publicationMetadataForWrite(isRecord(body.metadata) ? body.metadata : {}),
          status: body.status === 'published' ? 'published' : 'draft',
          createdAt: now,
          updatedAt: now,
        }
        assertArticleSlug(article.slug)
        if (article.status === 'published') {
          requireDraftMutation(article.status, Boolean(options.requireReview || options.requireApproval))
          await requirePublishable(article, article.slug, options.platform.mediaStore)
          article.metadata.publishedAt = now
          article.metadata.publicationEpoch = randomUUID()
        }
        return json(
          {
            article: await options.platform.publicationStore.createArticle(
              article,
              publicationEvent('create', actor),
            ),
          },
          201,
        )
      }

      const articleActionMatch = /^\/articles\/([^/]+)\/(publish|unpublish)$/.exec(routePath)
      if (articleActionMatch && request.method === 'POST') {
        const actor = await authenticate(request, ['articles:publish'])
        const identifier = decodeURIComponent(articleActionMatch[1])
        const existing = await options.platform.publicationStore.getArticleByIdentifier(identifier)
        if (!existing) {
          throw new PublicationApiError(404, 'article_not_found', 'Article not found.')
        }
        if (articleActionMatch[2] === 'publish') {
          const body = request.body ? await readJson(request) : {}
          const article = await publishInitialArticle(options.platform.publicationStore, existing, {
            actor,
            expectedDigest: body.expectedDigest,
            requireReview: options.requireReview || options.requireApproval,
            requireApproval: options.requireApproval,
            media: options.platform.mediaStore,
          })
          return json({ article })
        }
        if (existing.status === 'draft' && !existing.metadata.publicationReview)
          return json({ article: existing })
        return json({
          article: await updatePublicationIfUnchanged(
            options.platform.publicationStore,
            existing,
            {
              status: 'draft',
              metadata: { ...existing.metadata, publicationEpoch: randomUUID() },
              updatedAt: new Date().toISOString(),
            },
            publicationEvent('unpublish', actor),
          ),
        })
      }

      if (routePath === '/verify' && ['GET', 'POST'].includes(request.method)) {
        const actor = await authenticate(request, ['articles:read'])
        if (request.method === 'GET')
          return json({ verifiers: listPublicationVerifiers(actor), presets: listPublicationPresets(actor) })
        return json(
          await verifyPublicationDocument(options.platform.publicationStore, await readJson(request), actor),
        )
      }
      const versions = /^\/articles\/([^/]+)\/versions(?:\/([^/]+)\/restore)?$/.exec(routePath)
      if (versions && request.method === 'GET' && !versions[2]) {
        await authenticate(request, ['articles:read'])
        return json(await publicationVersions(options.platform, decodeURIComponent(versions[1])))
      }
      if (versions && request.method === 'POST' && versions[2]) {
        const actor = await authenticate(request, ['articles:write'])
        return json(
          await restorePublicationVersion(
            options.platform,
            decodeURIComponent(versions[1]),
            decodeURIComponent(versions[2]),
            actor,
          ),
        )
      }
      const articleMatch = /^\/articles\/([^/]+)$/.exec(routePath)
      if (articleMatch && request.method === 'GET') {
        await authenticate(request, ['articles:read'])
        const article = await options.platform.publicationStore.getArticleByIdentifier(
          decodeURIComponent(articleMatch[1]),
        )
        if (!article) {
          throw new PublicationApiError(404, 'article_not_found', 'Article not found.')
        }
        return json({
          article: url.searchParams.get('includeContent') === 'false' ? publicationSummary(article) : article,
        })
      }

      if (articleMatch && request.method === 'PATCH') {
        const actor = await authenticate(request, ['articles:write'])
        const identifier = decodeURIComponent(articleMatch[1])
        const existing = await options.platform.publicationStore.getArticleByIdentifier(identifier)
        if (!existing) {
          throw new PublicationApiError(404, 'article_not_found', 'Article not found.')
        }
        const body = await readJson(request)
        assertPublicationMutation(
          actor,
          existing,
          body.status === 'published' ? 'published' : existing.status,
        )
        const updates: PublicationArticleRecord = {
          ...existing,
          ...publicationDocumentForWrite(body, existing),
          slug: body.slug === undefined ? existing.slug : requireString(body.slug, 'slug'),
          metadata: publicationMetadataForWrite(
            { ...existing.metadata, ...(isRecord(body.metadata) ? body.metadata : {}) },
            existing,
          ),
          status: body.status === 'published' || body.status === 'draft' ? body.status : existing.status,
          updatedAt: new Date().toISOString(),
        }
        await assertSlugChange(options.platform, existing, updates.slug)
        if (updates.status === 'published') {
          if (existing.metadata.publicationReview)
            throw new PublicationApiError(
              409,
              'approval_required',
              'Publish the approved draft by its digest.',
            )
          requireDraftMutation(updates.status, Boolean(options.requireReview || options.requireApproval))
          await requirePublishable(updates, updates.slug, options.platform.mediaStore)
          updates.metadata.publishedAt ??= updates.updatedAt
          updates.metadata.publicationEpoch = randomUUID()
        }
        return json({
          article: await updatePublicationIfUnchanged(
            options.platform.publicationStore,
            existing,
            updates,
            publicationEvent('update', actor),
          ),
        })
      }

      if (articleMatch && request.method === 'DELETE') {
        await authenticate(request, ['articles:delete'])
        const existing = await options.platform.publicationStore.getArticleByIdentifier(
          decodeURIComponent(articleMatch[1]),
        )
        if (!existing) {
          throw new PublicationApiError(404, 'article_not_found', 'Article not found.')
        }
        await options.platform.publicationStore.deleteArticle(existing.id)
        return json({ deleted: true, article: existing })
      }

      if (routePath === '/mcp' && request.method === 'POST') {
        const payload = await readJson(request)
        rpcId = payload.id ?? null
        return await executePublicationMcp(payload, {
          editorial,
          requireApproval: options.requireApproval,
          platform: options.platform,
          authenticate: (scopes) => authenticate(request, scopes),
          assets: (name, args, actor) =>
            assets(name, args, actor, actor.tokenId || readPublicationToken(request.headers)),
          rest: (path, method, body) =>
            publicationFetchHandler(
              new Request(new URL(`${basePath}${path}`, request.url), {
                method,
                headers: request.headers,
                body: body === undefined ? undefined : JSON.stringify(body),
              }),
            ),
        })
      }

      throw new PublicationApiError(
        404,
        'route_not_found',
        `No publication route matched ${request.method} ${routePath}.`,
      )
    } catch (error) {
      if (rpcId !== undefined) {
        const status = error instanceof PublicationApiError ? error.status : 500
        const code = error instanceof PublicationApiError ? error.code : 'internal_error'
        const message =
          status < 500 && error instanceof Error ? error.message : 'Publication service unavailable.'
        return json(
          { jsonrpc: '2.0', id: rpcId, error: { code: -32000, message, data: { code, status } } },
          status,
        )
      }
      return errorResponse(error)
    }
  }

  function authenticate(request: Request, requiredScopes: PublicationTokenScope[]) {
    return authenticatePublicationRequest({
      headers: request.headers,
      requiredScopes,
      platform: options.platform,
      secrets: options.tokenSecrets,
      staticTokens: options.staticTokens,
      route: new URL(request.url).pathname,
      method: request.method,
    })
  }
}

export function createPublicationExpressHandler(options: PublicationFetchHandlerOptions) {
  const fetchHandler = createPublicationFetchHandler(options)

  return async function publicationExpressHandler(req: IncomingMessage, res: ServerResponse) {
    try {
      const request = await incomingMessageToRequest(req)
      const response = await fetchHandler(request)
      res.statusCode = response.status
      response.headers.forEach((value, key) => {
        res.setHeader(key, value)
      })
      res.end(Buffer.from(await response.arrayBuffer()))
    } catch (error) {
      const response = errorResponse(error)
      res.statusCode = response.status
      response.headers.forEach((value, key) => {
        res.setHeader(key, value)
      })
      res.end(Buffer.from(await response.arrayBuffer()))
    }
  }
}

export function createPublicationNextRouteHandlers(options: PublicationFetchHandlerOptions) {
  const handler = createPublicationFetchHandler(options)
  const routeHandler = (request: Request) => handler(request)

  return {
    GET: routeHandler,
    POST: routeHandler,
    PATCH: routeHandler,
    DELETE: routeHandler,
    OPTIONS: routeHandler,
  }
}

function normalizeBasePath(basePath: string) {
  const normalized = `/${basePath.replace(/^\/+|\/+$/g, '')}`
  return normalized === '/' ? '' : normalized
}

function stripBasePath(pathname: string, basePath: string) {
  if (!basePath) {
    return pathname || '/'
  }

  return pathname.startsWith(basePath) ? pathname.slice(basePath.length) || '/' : pathname
}

function parseStatus(status: string | null) {
  return status === 'draft' || status === 'published' || status === 'all' ? status : 'published'
}

function parseLimit(limit: string | null) {
  if (!limit) {
    return undefined
  }

  const parsed = Number(limit)
  return Number.isFinite(parsed) ? parsed : undefined
}

function parseOffset(offset: string | null) {
  if (!offset) {
    return undefined
  }

  const parsed = Number(offset)
  return Number.isFinite(parsed) ? parsed : undefined
}

async function readJson(request: Request) {
  return readPublicationJson(request)
}

function requireString(value: unknown, field: string) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new PublicationApiError(400, 'invalid_request', `${field} is required.`)
  }

  return value.trim()
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

async function incomingMessageToRequest(req: IncomingMessage) {
  const protocol = req.headers['x-forwarded-proto'] ?? 'http'
  const host = req.headers.host ?? 'localhost'
  const url = `${Array.isArray(protocol) ? protocol[0] : protocol}://${host}${req.url ?? '/'}`
  const headers = new Headers()
  for (const [key, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) {
      for (const entry of value) {
        headers.append(key, entry)
      }
    } else if (value !== undefined) {
      headers.set(key, value)
    }
  }
  const method = req.method ?? 'GET'
  const body = method === 'GET' || method === 'HEAD' ? undefined : await readIncomingBody(req)

  return new Request(url, { method, headers, body })
}

async function readIncomingBody(req: IncomingMessage) {
  const chunks: Buffer[] = []
  let bytes = 0
  for await (const chunk of req) {
    bytes += Buffer.byteLength(chunk)
    if (bytes > PUBLICATION_JSON_LIMIT)
      throw new PublicationApiError(413, 'payload_too_large', 'Request body too large.')
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  }
  return Buffer.concat(chunks)
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(publicationApiPayload(body)), {
    status,
    headers: {
      'content-type': 'application/json',
      ...corsHeaders(),
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  })
}

function corsHeaders() {
  return {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'Authorization, Content-Type, x-publication-token',
    'access-control-allow-methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  }
}

function errorResponse(error: unknown) {
  if (error instanceof PublicationApiError) {
    return json(
      { error: error.status >= 500 ? 'Publication service unavailable' : error.message, code: error.code },
      error.status,
    )
  }

  return json(
    {
      error: 'Publication service unavailable',
      code: 'internal_error',
    },
    500,
  )
}

const STATIC_ADMIN_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Publication MCP Studio Admin</title>
    <style>
      body { font-family: ui-sans-serif, system-ui, sans-serif; margin: 2rem; max-width: 760px; }
      label { display: block; margin-top: 1rem; font-weight: 700; }
      input, button, textarea { box-sizing: border-box; font: inherit; padding: .7rem; width: 100%; }
      button { margin-top: 1rem; cursor: pointer; }
      textarea { min-height: 8rem; }
      pre { background: #111; color: #f8f8f2; overflow: auto; padding: 1rem; }
    </style>
  </head>
  <body>
    <h1>Publication MCP Studio Admin</h1>
    <p>Sign in to mint a short-lived publication API token for this host.</p>
    <form id="login">
      <label>Email <input name="email" type="email" autocomplete="username" /></label>
      <label>Password <input name="password" type="password" autocomplete="current-password" /></label>
      <button>Issue Token</button>
    </form>
    <h2>Result</h2>
    <textarea id="token" readonly></textarea>
    <pre id="raw">{}</pre>
    <script>
      document.getElementById('login').addEventListener('submit', async (event) => {
        event.preventDefault()
        const form = new FormData(event.currentTarget)
        const response = await fetch('__BASE_PATH__/admin/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email: form.get('email'), password: form.get('password') })
        })
        const data = await response.json()
        document.getElementById('token').value = data.token?.token || ''
        document.getElementById('raw').textContent = JSON.stringify(data, null, 2)
      })
    </script>
  </body>
</html>`
