#!/usr/bin/env node
import { randomUUID } from 'node:crypto'
import { getPublicationPlatform } from './index'
import { initPublications, saveConnection, inspectStore } from './cli-setup'
import { readFile } from 'node:fs/promises'
import { runPublicationMcpStdio } from './stdio'
import { issuePublicationToken } from './auth'
import { PUBLICATION_TOKEN_SCOPES, type PublicationTokenScope } from './token-scopes'

type ParsedArgs = {
  command?: string
  label: string
  skills: string[]
  scopes: PublicationTokenScope[]
  expiresInDays: number
  json: boolean
  connectionFile?: string
  rotate?: boolean
}

async function main() {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    printHelp()
    return
  }
  if (process.argv[2] === 'stdio') {
    const index = process.argv.indexOf('--connection-file')
    const file = index >= 0 ? process.argv[index + 1] : undefined
    if (!file) throw new Error('stdio requires --connection-file /private/path/to/connection.json')
    async function connection() {
      const data = JSON.parse(await readFile(file!, 'utf8')).mcpServers?.publicationEngine
      if (typeof data?.url !== 'string' || typeof data?.headers?.Authorization !== 'string')
        throw new Error('Invalid publication connection file.')
      return data as { url: string; headers: { Authorization: string } }
    }
    const first = await connection()
    await runPublicationMcpStdio({
      url: first.url,
      getAuthorization: async () => {
        const next = await connection()
        if (next.url !== first.url) throw new Error('Connection origin changed; restart the harness bridge.')
        return next.headers.Authorization
      },
    })
    return
  }
  const [command, ...params] = process.argv.slice(2)
  if (command === 'init') return initPublications(params)
  const environment = params.indexOf('--env-file')
  if (environment !== -1) {
    const file = params[environment + 1]
    if (!file || file.startsWith('--')) throw new Error('Provide a file after --env-file.')
    process.loadEnvFile(file)
    params.splice(environment, 2)
  }
  if (command === 'doctor' || command === 'reindex')
    return inspectStore(command, params, getPublicationPlatform())
  const args = parseArgs([command, ...params])

  if (args.command !== 'issue-token') {
    printHelp()
    process.exitCode = args.command ? 1 : 0
    return
  }

  if (args.rotate && !args.connectionFile) throw new Error('--rotate requires --connection-file.')
  if (args.connectionFile && args.json) throw new Error('Use either --connection-file or --json.')
  const secret = readRequiredEnv(['PUBLICATION_TOKEN_SECRET', 'PUBLICATION_API_SECRET'])
  if (secret.length < 32) throw new Error('Use a signing secret of at least 32 characters.')
  const issuedAt = new Date().toISOString()
  const expiresAt = new Date(Date.now() + args.expiresInDays * 24 * 60 * 60 * 1000).toISOString()

  const platform = getPublicationPlatform()
  await platform.ensureSchema()
  const tokenRecord = await platform.tokenStore.createTokenRecord({
    label: args.label,
    profileEnabledSkillIds: args.skills,
    scopes: args.scopes,
    issuedAt,
    expiresAt,
  })
  const token = issuePublicationToken({
    tokenId: tokenRecord.id || randomUUID(),
    label: tokenRecord.label,
    scopes: tokenRecord.scopes,
    issuedAt: tokenRecord.issuedAt,
    expiresAt: tokenRecord.expiresAt,
    secret,
  })

  if (args.connectionFile) {
    try {
      await saveConnection(platform, secret, args.connectionFile, token.token, Boolean(args.rotate))
    } catch (error) {
      await platform.tokenStore.revokeTokenRecord(tokenRecord.id)
      throw error
    }
    return
  }
  if (args.json) {
    console.log(JSON.stringify({ token, tokenRecord }, null, 2))
    return
  }

  console.log(token.token)
  console.error(`Issued ${token.label} (${token.tokenId}) with scopes: ${token.scopes.join(', ')}`)
  console.error(`Expires: ${token.expiresAt}`)
}

function parseArgs(argv: string[]): ParsedArgs {
  const args: ParsedArgs = {
    command: argv[0],
    label: 'Publication MCP Integration Token',
    skills: [],
    scopes: ['mcp:connect', 'articles:read', 'articles:write', 'articles:publish'],
    expiresInDays: 30,
    json: false,
  }

  for (let index = 1; index < argv.length; index += 1) {
    const arg = argv[index]
    const next = argv[index + 1]

    if (arg === '--label' && next) {
      args.label = next
      index += 1
    } else if (arg === '--skills' && next) {
      args.skills = [...new Set(next.split(',').map((name) => name.trim()))]
      if (args.skills.some((skill) => !['seo', 'scientific'].includes(skill)))
        throw new Error('Supported skills are seo and scientific.')
      index++
    } else if (arg === '--scopes' && next) {
      args.scopes = normalizeScopes(next)
      index += 1
    } else if (arg === '--expires-in-days' && next) {
      const parsed = Number(next)
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 365)
        throw new Error('Expiry must be an integer between 1 and 365 days.')
      args.expiresInDays = parsed
      index += 1
    } else if (arg === '--connection-file' && next && !next.startsWith('--')) {
      args.connectionFile = next
      index++
    } else if (arg === '--rotate') {
      args.rotate = true
    } else if (arg === '--json') {
      args.json = true
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg}`)
    }
  }

  return args
}

function normalizeScopes(value: string): PublicationTokenScope[] {
  const requested = value.split(',').map((scope) => scope.trim())
  if (
    !requested.length ||
    requested.some((scope) => !(PUBLICATION_TOKEN_SCOPES as readonly string[]).includes(scope))
  )
    throw new Error('Every requested scope must be a supported publication scope.')
  const scopes = value
    .split(',')
    .map((scope) => scope.trim())
    .filter((scope): scope is PublicationTokenScope =>
      (PUBLICATION_TOKEN_SCOPES as readonly string[]).includes(scope),
    )

  return scopes.length > 0 ? [...new Set(scopes)] : ['mcp:connect', 'articles:read']
}

function readRequiredEnv(names: string[]) {
  const value = names.map((name) => process.env[name]?.trim()).find(Boolean)
  if (!value) {
    throw new Error(`Missing required env var. Set one of: ${names.join(', ')}`)
  }
  return value
}

function printHelp() {
  console.log(`Publication MCP Studio CLI

Usage:
  publication-mcp init [directory] [--name "Field Notes"] [--adapter local|neon|supabase] [--interactive]
    [--archives ./v1.0.0] [--site-url https://journal.example] [--engine-port 8080] [--feed-port 8081] [--web-port 8082]
  publication-mcp doctor [--env-file .env.engine] [--json]
  publication-mcp reindex [--env-file .env.engine] [--apply]
  publication-mcp issue-token --env-file .env.engine --connection-file .private/agent.json [--rotate]
  publication-mcp issue-token --label "My App" --scopes mcp:connect,articles:read --skills seo,scientific --json
  publication-mcp stdio --connection-file /private/path/to/connection.json

Environment:
  PUBLICATION_PLATFORM_ADAPTER=local|neon|supabase and its private configuration
  PUBLICATION_TOKEN_SECRET or PUBLICATION_API_SECRET
`)
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
