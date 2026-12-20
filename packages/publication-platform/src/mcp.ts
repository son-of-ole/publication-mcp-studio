import { publicationToolResult } from './responses'
import { publicationVersionPage } from './versioning'
import { editorialAction, editorialScope, EDITORIAL_TOOLS, type EditorialOptions } from './editorial'
import { buildPublicationDocumentIR } from './publication-document-ir'
import {
  getPublicationSkill,
  listPublicationSkills,
  listEnabledPublicationSkills,
} from './publication-skills'
import { runPublicationSkillWorkflow, resolvePublicationMarkdown } from './verification'
import { PublicationApiError } from './errors'
import { createPublicationRevision, preparePublication, publishPublicationRevision } from './lifecycle'
import type { PublicationPlatform, PublicationAuthContext } from './types'
import type { PublicationTokenScope } from './token-scopes'
import { PUBLICATION_ASSET_TOOLS, publicationAssetToolScope } from './assets'

const text = { type: 'string' }
const source = { identifier: text, markdown: text, fallbackTitle: text }
const tools: Record<
  string,
  {
    scope: PublicationTokenScope
    description: string
    properties: Record<string, unknown>
    required?: string[]
  }
> = {
  list_article_versions: {
    scope: 'articles:read',
    description:
      'List saved version summaries by newest first. Use includeContent with a small limit to read full snapshots.',
    properties: {
      identifier: text,
      includeContent: { type: 'boolean' },
      limit: { type: 'integer', minimum: 1, maximum: 100 },
      offset: { type: 'integer', minimum: 0 },
    },
    required: ['identifier'],
  },
  restore_article_version: {
    scope: 'articles:write',
    description: 'Restore a saved version into a draft and invalidate prior approval.',
    properties: { identifier: text, versionId: text },
    required: ['identifier', 'versionId'],
  },
  get_document_ir: {
    scope: 'articles:read',
    description: 'Parse Markdown into a structured publication.',
    properties: source,
  },
  list_verifiers: {
    scope: 'articles:read',
    description: 'List available checks and publication presets.',
    properties: {},
  },
  verify_document: {
    scope: 'articles:read',
    description: 'Run an enabled document check.',
    properties: { ...source, verifierId: text },
    required: ['verifierId'],
  },
  run_publication_preset: {
    scope: 'articles:read',
    description: 'Run an enabled preset.',
    properties: { ...source, presetId: text },
    required: ['presetId'],
  },
  list_skills: { scope: 'articles:read', description: 'List available publication skills.', properties: {} },
  list_enabled_skills: {
    scope: 'articles:read',
    description: 'List enabled publication skills.',
    properties: {},
  },
  get_skill: {
    scope: 'articles:read',
    description: 'Read a publication skill.',
    properties: { skillId: text },
    required: ['skillId'],
  },
  run_skill_workflow: {
    scope: 'articles:read',
    description: 'Run an enabled publication skill workflow.',
    properties: { ...source, workflowId: text },
    required: ['workflowId'],
  },
  list_articles: {
    scope: 'articles:read',
    description: 'List engine articles, including private drafts.',
    properties: {
      search: { type: 'string' },
      category: { type: 'string' },
      tag: { type: 'string' },
      tags: { type: 'array', items: { type: 'string' } },
      cursor: { type: 'string' },
      includeContent: { type: 'boolean' },
      status: { type: 'string', enum: ['draft', 'published', 'all'] },
      limit: { type: 'integer' },
      offset: { type: 'integer' },
    },
  },
  get_article: {
    scope: 'articles:read',
    description: 'Read an engine article.',
    properties: { identifier: { type: 'string' }, includeContent: { type: 'boolean' } },
    required: ['identifier'],
  },
  create_article: {
    scope: 'articles:write',
    description: 'Create a private Markdown draft.',
    properties: {
      title: { type: 'string' },
      slug: { type: 'string' },
      contentMarkdown: { type: 'string' },
      body: { type: 'string' },
      metadata: { type: 'object' },
      customFrontmatter: { type: 'object' },
      category: { type: 'string' },
      tags: { type: 'array', items: { type: 'string' } },
      status: { type: 'string', enum: ['draft', 'published'] },
    },
    required: ['title', 'slug'],
  },
  update_article: {
    scope: 'articles:write',
    description: 'Edit a private draft. Create a revision before editing live content.',
    properties: {
      identifier: { type: 'string' },
      slug: { type: 'string' },
      title: { type: 'string' },
      contentMarkdown: { type: 'string' },
      body: { type: 'string' },
      metadata: { type: 'object' },
      customFrontmatter: { type: 'object' },
      category: { type: 'string' },
      tags: { type: 'array', items: { type: 'string' } },
      status: { type: 'string', enum: ['draft', 'published'] },
    },
    required: ['identifier'],
  },
  publish_article: {
    scope: 'articles:publish',
    description: 'Publish an initial draft with the reviewed expectedDigest.',
    properties: { expectedDigest: { type: 'string' }, identifier: { type: 'string' } },
    required: ['identifier'],
  },
  unpublish_article: {
    scope: 'articles:publish',
    description: 'Withdraw an article from public delivery.',
    properties: { identifier: { type: 'string' } },
    required: ['identifier'],
  },
  delete_article: {
    scope: 'articles:delete',
    description: 'Delete an article.',
    properties: { identifier: { type: 'string' } },
    required: ['identifier'],
  },
  create_revision: {
    scope: 'articles:write',
    description: 'Fork a live article into a private revision.',
    properties: { identifier: { type: 'string' } },
    required: ['identifier'],
  },
  prepare_publication: {
    scope: 'articles:read',
    description: 'Read the exact draft and review digest.',
    properties: { identifier: { type: 'string' } },
    required: ['identifier'],
  },
  publish_revision: {
    scope: 'articles:publish',
    description: 'Publish the reviewed digest if the live base is unchanged.',
    properties: { identifier: { type: 'string' }, expectedDigest: { type: 'string' } },
    required: ['identifier', 'expectedDigest'],
  },
}

export async function executePublicationMcp(
  payload: Record<string, unknown>,
  options: {
    platform: PublicationPlatform
    requireApproval?: boolean
    editorial?: EditorialOptions
    authenticate: (scopes: PublicationTokenScope[]) => Promise<PublicationAuthContext>
    rest: (path: string, method: string, body?: unknown) => Promise<Response>
    assets: (name: string, args: Record<string, unknown>, actor: PublicationAuthContext) => Promise<unknown>
  },
) {
  const auth = await options.authenticate(['mcp:connect'])
  if (payload.jsonrpc !== '2.0' || typeof payload.method !== 'string')
    throw new PublicationApiError(400, 'invalid_rpc', 'A JSON-RPC 2.0 request is required.')
  const id = payload.id ?? null
  const result = (data: unknown) =>
    Response.json({ jsonrpc: '2.0', id, result: data }, { headers: { 'Cache-Control': 'no-store' } })
  if (payload.method === 'notifications/initialized') return new Response(null, { status: 204 })
  if (payload.method === 'initialize')
    return result({
      protocolVersion: '2025-03-26',
      serverInfo: { name: 'publication-mcp-studio', version: '1.0.0' },
      capabilities: { tools: {} },
    })
  if (payload.method === 'ping') return result({})
  if (payload.method === 'tools/list')
    return result({
      tools: [
        ...Object.entries(tools)
          .filter(([, tool]) => auth.scopes.includes('*') || auth.scopes.includes(tool.scope))
          .map(([name, tool]) => ({
            name,
            description: tool.description,
            inputSchema: {
              type: 'object',
              properties: tool.properties,
              required: tool.required ?? [],
              additionalProperties: false,
            },
          })),
        ...EDITORIAL_TOOLS.filter(
          (tool) =>
            auth.scopes.includes('*') ||
            (auth.scopes.includes('articles:read') && auth.scopes.includes(editorialScope(tool.name)!)),
        ),
        ...PUBLICATION_ASSET_TOOLS.filter(
          (tool) => auth.scopes.includes('*') || auth.scopes.includes(publicationAssetToolScope(tool.name)),
        ),
      ],
    })
  if (payload.method !== 'tools/call')
    return Response.json(
      { jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } },
      { status: 400 },
    )
  const params = payload.params as { name?: string; arguments?: Record<string, unknown> } | undefined
  const name = params?.name || '',
    tool = tools[name]
  if (editorialScope(name)) {
    const args = params?.arguments || {}
    if (typeof args !== 'object' || Array.isArray(args))
      throw new PublicationApiError(400, 'invalid_arguments', 'Tool arguments must be an object.')
    const data = await editorialAction(options.platform, name, args, auth, options.editorial)
    return result(publicationToolResult(name, data))
  }
  if (PUBLICATION_ASSET_TOOLS.some((tool) => tool.name === name)) {
    const actor = await options.authenticate([publicationAssetToolScope(name)])
    const args = params?.arguments ?? {}
    if (!args || typeof args !== 'object' || Array.isArray(args))
      throw new PublicationApiError(400, 'invalid_arguments', 'Tool arguments must be an object.')
    const data = await options.assets(name, args, actor)
    return result(publicationToolResult(name, data))
  }
  if (!Object.hasOwn(tools, name) || !tool)
    throw new PublicationApiError(400, 'unknown_tool', 'Unknown publication tool.')
  await options.authenticate([tool.scope])
  const args = params?.arguments ?? {}
  if (!args || typeof args !== 'object' || Array.isArray(args))
    throw new PublicationApiError(400, 'invalid_arguments', 'Tool arguments must be an object.')
  for (const key of tool.required ?? [])
    if (typeof args[key] !== 'string' || !(args[key] as string).trim())
      throw new PublicationApiError(400, 'invalid_arguments', `${key} is required.`)
  const identifier = typeof args.identifier === 'string' ? args.identifier : ''
  let data: unknown
  if (name === 'list_article_versions')
    data = await publicationVersionPage(options.platform, identifier, args)
  else if (name === 'list_skills') data = { skills: listPublicationSkills({ auth }) }
  else if (name === 'list_enabled_skills') data = { skills: listEnabledPublicationSkills(auth) }
  else if (name === 'get_skill') data = { skill: getPublicationSkill(String(args.skillId), { auth }) }
  else if (name === 'run_skill_workflow')
    data = await runPublicationSkillWorkflow(options.platform.publicationStore, args, auth)
  else if (name === 'get_document_ir')
    data = {
      ir: buildPublicationDocumentIR(
        await resolvePublicationMarkdown(options.platform.publicationStore, args),
        typeof args.fallbackTitle === 'string' ? args.fallbackTitle : '',
      ),
    }
  else if (name === 'create_revision')
    data = { article: await createPublicationRevision(options.platform.publicationStore, identifier, auth) }
  else if (name === 'prepare_publication')
    data = await preparePublication(
      options.platform.publicationStore,
      identifier,
      auth,
      options.platform.mediaStore,
    )
  else if (name === 'publish_revision')
    data = {
      article: await publishPublicationRevision(
        options.platform.publicationStore,
        identifier,
        String(args.expectedDigest || ''),
        auth,
        options.platform.mediaStore,
        { requireApproval: options.requireApproval },
      ),
    }
  else {
    let route = '/articles',
      method = 'GET',
      body: unknown
    if (['list_verifiers', 'verify_document', 'run_publication_preset'].includes(name)) {
      route = '/verify'
      if (name !== 'list_verifiers') {
        method = 'POST'
        body = name === 'verify_document' ? { ...args, presetId: undefined } : args
      }
    } else if (name === 'list_articles') {
      const query = new URLSearchParams({ status: 'all' })
      for (const key of [
        'status',
        'limit',
        'offset',
        'cursor',
        'search',
        'category',
        'tag',
        'tags',
        'includeContent',
      ])
        if (args[key] !== undefined) query.set(key, String(args[key]))
      route += '?' + query
    } else if (name === 'create_article') {
      method = 'POST'
      body = args
    } else {
      route += '/' + encodeURIComponent(identifier)
      if (name === 'get_article' && args.includeContent === false) route += '?includeContent=false'
      if (name === 'restore_article_version') {
        route += '/versions/' + encodeURIComponent(String(args.versionId)) + '/restore'
        method = 'POST'
      }
      if (name === 'update_article') {
        method = 'PATCH'
        body = args
      }
      if (name === 'delete_article') method = 'DELETE'
      if (name === 'publish_article' || name === 'unpublish_article') {
        method = 'POST'
        body = { expectedDigest: args.expectedDigest }
        route += name === 'publish_article' ? '/publish' : '/unpublish'
      }
    }
    const response = await options.rest(route, method, body)
    data = await response.json()
    if (!response.ok) {
      const detail = data as { code?: string; error?: string }
      throw new PublicationApiError(
        response.status,
        detail.code || 'mcp_tool_failed',
        detail.error || 'MCP tool failed.',
      )
    }
  }
  return result(publicationToolResult(name, data))
}
