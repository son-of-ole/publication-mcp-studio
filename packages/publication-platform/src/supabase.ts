import { articleRecordToColumns } from './columns'
import { articleTimestamp, parsePublicationCursor } from './pagination'
import { randomUUID } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import type {
  AdminAuthStore,
  AuditStore,
  MediaStore,
  PublicationArticleListOptions,
  PublicationArticleRecord,
  PublicationArticleVersionRecord,
  PublicationAuditEntry,
  PublicationMediaAsset,
  PublicationMediaUploadPayload,
  PublicationPlatform,
  PublicationStore,
  SupabasePublicationPlatformOptions,
  PublicationTokenInventoryRecord,
  PublicationVersionStore,
  TokenStore,
} from './types'
import { PublicationApiError } from './errors'
import { PUBLICATION_MEDIA_LIMIT, readPublicationBytes } from './limits'

const SUPABASE_MEDIA_BUCKET = 'article-assets'

/** Operator-applied storage setup. Restrictive policy prevents old permissive policies granting draft access. */
export const SUPABASE_PRIVATE_MEDIA_SQL = `
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('article-assets', 'article-assets', false, 8388608)
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = 8388608;
DROP POLICY IF EXISTS publication_engine_private_assets ON storage.objects;
CREATE POLICY publication_engine_private_assets ON storage.objects
AS RESTRICTIVE FOR ALL TO anon, authenticated
USING (bucket_id <> 'article-assets')
WITH CHECK (bucket_id <> 'article-assets');
`

/** Apply after provisioning tables. All provider-client access goes through the engine. */
export const SUPABASE_PRIVATE_ENGINE_SQL = `${SUPABASE_PRIVATE_MEDIA_SQL}
GRANT EXECUTE ON FUNCTION public.publication_revision_v1(jsonb,jsonb,jsonb,jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.publication_update_v1(jsonb,jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.publication_catalog_v1(jsonb) TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.articles, public.publication_article_versions, public.publication_api_tokens, public.publication_api_audit_log, public.publication_media_assets TO service_role;
DO $publication_private$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['articles', 'publication_api_tokens', 'publication_api_audit_log', 'publication_article_versions', 'publication_media_assets']
  LOOP
    IF to_regclass(format('public.%I', table_name)) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
      EXECUTE format('DROP POLICY IF EXISTS publication_engine_only ON public.%I', table_name);
      EXECUTE format('CREATE POLICY publication_engine_only ON public.%I AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false)', table_name);
    END IF;
  END LOOP;
END
$publication_private$;
`

function asString(value: unknown) {
  return value === null || value === undefined ? '' : String(value)
}

function asStringOrNull(value: unknown) {
  return value === null || value === undefined ? null : String(value)
}

function asTimestamp(value: unknown) {
  return value ? new Date(String(value)).toISOString() : new Date(0).toISOString()
}

function asNullableTimestamp(value: unknown) {
  return value ? new Date(String(value)).toISOString() : null
}

function asArray<T = unknown>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : []
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function normalizeArticleRow(row: Record<string, unknown>): PublicationArticleRecord {
  return {
    id: asString(row.id),
    title: asString(row.title),
    slug: asString(row.slug),
    contentMarkdown: asString(row.content_markdown),
    metadata: asObject(row.metadata),
    category: row.category ? asString(row.category) : null,
    tags: asArray<string>(row.tags).filter((tag): tag is string => typeof tag === 'string'),
    status: row.status === 'published' ? 'published' : 'draft',
    createdAt: articleTimestamp(row.created_at),
    updatedAt: asTimestamp(row.updated_at),
  }
}

function normalizeVersionRow(row: Record<string, unknown>): PublicationArticleVersionRecord {
  return {
    id: asString(row.id),
    articleId: asString(row.article_id),
    versionNumber: Number(row.version_number),
    sourceAction: asString(row.source_action),
    title: asString(row.title),
    slug: asString(row.slug),
    contentMarkdown: asString(row.content_markdown),
    status: row.status === 'published' ? 'published' : 'draft',
    actorLabel: asStringOrNull(row.actor_label),
    actorType: asStringOrNull(row.actor_type),
    metadata: row.metadata ? asObject(row.metadata) : null,
    createdAt: asTimestamp(row.created_at),
  }
}

function normalizeTokenRow(row: Record<string, unknown>): PublicationTokenInventoryRecord {
  return {
    id: asString(row.id),
    label: asString(row.label),
    tokenType: 'signed',
    scopes: asArray<PublicationTokenInventoryRecord['scopes'][number]>(row.scopes),
    profileId: asStringOrNull(row.profile_id),
    profileLabel: asStringOrNull(row.profile_label),
    profileEnabledSkillIds: asArray<string>(row.profile_enabled_skill_ids),
    tokenEnabledSkillIds: row.token_enabled_skill_ids ? asArray<string>(row.token_enabled_skill_ids) : null,
    allowProfileSkillOverrides: row.allow_profile_skill_overrides === true,
    issuedAt: asTimestamp(row.issued_at),
    expiresAt: asTimestamp(row.expires_at),
    revokedAt: asNullableTimestamp(row.revoked_at),
    lastUsedAt: asNullableTimestamp(row.last_used_at),
    lastUsedRoute: asStringOrNull(row.last_used_route),
    lastUsedMethod: asStringOrNull(row.last_used_method),
    createdAt: asTimestamp(row.created_at),
    updatedAt: asTimestamp(row.updated_at),
  }
}

function normalizeAuditRow(row: Record<string, unknown>): PublicationAuditEntry {
  return {
    id: asString(row.id),
    action: row.action as PublicationAuditEntry['action'],
    actorLabel: asString(row.actor_label),
    actorType: asString(row.actor_type),
    scopes: asArray<string>(row.scopes),
    route: asString(row.route),
    method: asString(row.method),
    articleId: asStringOrNull(row.article_id),
    articleSlug: asStringOrNull(row.article_slug),
    status: asString(row.status),
    metadata: row.metadata ? asObject(row.metadata) : null,
    createdAt: asTimestamp(row.created_at),
  }
}

type SupabaseArticleQuery = {
  eq(column: string, value: string): SupabaseArticleQuery
  or(filters: string): SupabaseArticleQuery
  contains(column: string, value: string[]): SupabaseArticleQuery
  range(from: number, to: number): SupabaseArticleQuery
  lt(column: string, value: string): SupabaseArticleQuery
  then<TResult1 = unknown, TResult2 = never>(
    onfulfilled?:
      | ((value: {
          data?: unknown[] | null
          count?: number | null
          error?: { message: string } | null
        }) => TResult1 | PromiseLike<TResult1>)
      | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2>
}

function escapeSupabaseOrValue(value: string) {
  return value.replace(/[%(),]/g, (match) => `\\${match}`)
}

function applyArticleFilters<TQuery extends SupabaseArticleQuery>(
  query: TQuery,
  options: PublicationArticleListOptions | Omit<PublicationArticleListOptions, 'limit' | 'offset' | 'cursor'>,
) {
  let nextQuery = query

  if (options.status && options.status !== 'all') {
    nextQuery = nextQuery.eq('status', options.status) as TQuery
  }

  if (options.category?.trim()) {
    nextQuery = nextQuery.eq('category', options.category.trim()) as TQuery
  }

  const requestedTags = [
    ...(options.tag?.trim() ? [options.tag.trim()] : []),
    ...(Array.isArray(options.tags) ? options.tags.map((tag) => tag.trim()).filter(Boolean) : []),
  ]
  if (requestedTags.length > 0) {
    nextQuery = nextQuery.contains('tags', [...new Set(requestedTags)]) as TQuery
  }

  if (options.search?.trim()) {
    const search = escapeSupabaseOrValue(options.search.trim())
    nextQuery = nextQuery.or(
      `title.ilike.%${search}%,slug.ilike.%${search}%,category.ilike.%${search}%`,
    ) as TQuery
  }

  return nextQuery
}

export function createSupabasePublicationPlatform(
  options: SupabasePublicationPlatformOptions = {},
): PublicationPlatform {
  const url =
    options.url?.trim() || process.env.SUPABASE_URL?.trim() || process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()
  const serviceRoleKey = options.serviceRoleKey?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  const connect = () => {
    if (!url || !serviceRoleKey)
      throw new PublicationApiError(
        500,
        'supabase_service_role_missing',
        'Configure SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY on the engine.',
      )
    return createClient(url, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      ...(options.fetch ? { global: { fetch: options.fetch } } : {}),
    })
  }
  let client: ReturnType<typeof connect> | undefined
  function createSupabaseServiceClient() {
    return (client ??= connect())
  }

  const publicationStore: PublicationStore = {
    async readIndexCards(ids) {
      const { data, error } = await createSupabaseServiceClient()
        .from('articles')
        .select('id,publication_card')
        .in('id', ids)
      if (error) throw new PublicationApiError(500, 'index_read_failed', error.message)
      return new Map((data ?? []).map((row) => [row.id, row.publication_card]))
    },
    async listDue(at, limit) {
      const { data, error } = await createSupabaseServiceClient()
        .from('articles')
        .select('*')
        .eq('status', 'draft')
        .lte('metadata->publicationReview->>scheduledFor', at)
        .order('metadata->publicationReview->>scheduledFor')
        .limit(limit)
      if (error) throw new PublicationApiError(500, 'schedule_list_failed', error.message)
      return (data ?? []).map(normalizeArticleRow)
    },
    async publishRevisionIfMatches(live, draft, replacement, closed, event) {
      const { data, error } = await createSupabaseServiceClient()
        .rpc('publication_revision_v1', {
          original: articleRecordToColumns(live),
          revision: articleRecordToColumns(draft),
          replacement: { ...articleRecordToColumns(replacement), publication_event: event },
          retired: articleRecordToColumns(closed),
        })
        .maybeSingle()
      if (error) throw new PublicationApiError(500, 'revision_update_failed', error.message)
      return data ? normalizeArticleRow(data as Record<string, unknown>) : null
    },
    async listCatalog(filters) {
      const { data, error } = await createSupabaseServiceClient().rpc('publication_catalog_v1', { filters })
      if (error) throw new PublicationApiError(500, 'catalog_failed', error.message)
      return data
    },
    async listSitemap(offset, limit) {
      const { data, error } = await createSupabaseServiceClient()
        .from('articles')
        .select('slug,updated_at')
        .eq('status', 'published')
        .order('slug')
        .range(offset, offset + limit - 1)
      if (error) throw new PublicationApiError(500, 'sitemap_failed', error.message)
      return (data ?? []).map((row) => ({ slug: row.slug, updatedAt: asTimestamp(row.updated_at) }))
    },
    async listArticles(options: PublicationArticleListOptions = {}) {
      const supabase = createSupabaseServiceClient()
      const limit =
        options.limit && !Number.isNaN(options.limit)
          ? Math.min(100, Math.max(1, Math.floor(options.limit)))
          : 50
      const offset =
        options.offset && !Number.isNaN(options.offset) ? Math.max(0, Math.floor(options.offset)) : 0

      let query = applyArticleFilters(
        supabase
          .from('articles')
          .select('*')
          .order('created_at', { ascending: false })
          .order('id', { ascending: false }) as unknown as SupabaseArticleQuery,
        options,
      ).range(offset, offset + limit - 1)

      const cursor = parsePublicationCursor(options.cursor)
      if (cursor) {
        query = cursor.id
          ? query.or(
              `created_at.lt.${cursor.createdAt},and(created_at.eq.${cursor.createdAt},id.lt.${cursor.id})`,
            )
          : query.lt('created_at', cursor.createdAt)
      }

      const { data, error } = await query
      if (error) {
        throw new PublicationApiError(500, 'articles_list_failed', error.message, error)
      }

      return ((data ?? []) as Record<string, unknown>[]).map(normalizeArticleRow)
    },

    async countArticles(options: Omit<PublicationArticleListOptions, 'limit' | 'offset' | 'cursor'> = {}) {
      const supabase = createSupabaseServiceClient()
      const { count, error } = await applyArticleFilters(
        supabase
          .from('articles')
          .select('id', { count: 'exact', head: true }) as unknown as SupabaseArticleQuery,
        options,
      )

      if (error) {
        throw new PublicationApiError(500, 'articles_count_failed', error.message, error)
      }

      return count ?? 0
    },

    async getArticleByIdentifier(identifier: string) {
      const supabase = createSupabaseServiceClient()
      const cleanIdentifier = identifier.trim()
      if (!cleanIdentifier) {
        return null
      }

      if (
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(cleanIdentifier)
      ) {
        const { data, error } = await supabase
          .from('articles')
          .select('*')
          .eq('id', cleanIdentifier)
          .maybeSingle()
        if (error) {
          throw new PublicationApiError(500, 'article_lookup_failed', error.message, error)
        }
        if (data) {
          return normalizeArticleRow(data as Record<string, unknown>)
        }
      }

      const { data, error } = await supabase
        .from('articles')
        .select('*')
        .eq('slug', cleanIdentifier)
        .maybeSingle()
      if (error) {
        throw new PublicationApiError(500, 'article_lookup_failed', error.message, error)
      }

      return data ? normalizeArticleRow(data as Record<string, unknown>) : null
    },

    async createArticle(input, event) {
      const supabase = createSupabaseServiceClient()
      const { data, error } = await supabase
        .from('articles')
        .insert({ ...articleRecordToColumns(input), publication_event: event || null })
        .select('*')
        .single()
      if (error) {
        throw new PublicationApiError(500, 'article_create_failed', error.message, error)
      }
      return normalizeArticleRow(data as Record<string, unknown>)
    },

    async updateArticle(id, updates) {
      const current = await publicationStore.getArticleByIdentifier(id)
      if (!current) throw new PublicationApiError(404, 'article_not_found', 'Article not found.')
      const updated = await publicationStore.updateArticleIfMatches!(current, updates)
      if (!updated) throw new PublicationApiError(409, 'article_changed', 'Article changed during update.')
      return updated
    },

    async updateArticleIfMatches(expected, updates, event) {
      const { data, error } = await createSupabaseServiceClient()
        .rpc('publication_update_v1', {
          expected: articleRecordToColumns(expected),
          replacement: {
            ...articleRecordToColumns({ ...expected, ...updates }),
            publication_event: event || null,
          },
        })
        .maybeSingle()
      if (error) throw new PublicationApiError(500, 'article_update_failed', error.message)
      return data ? normalizeArticleRow(data as Record<string, unknown>) : null
    },

    async deleteArticle(id: string) {
      const supabase = createSupabaseServiceClient()
      const { error } = await supabase.from('articles').delete().eq('id', id)
      if (error) {
        throw new PublicationApiError(500, 'article_delete_failed', error.message, error)
      }
    },
  }

  const versionStore: PublicationVersionStore = {
    async createVersion(input) {
      const supabase = createSupabaseServiceClient()
      const { data, error } = await supabase
        .from('publication_article_versions')
        .insert({
          article_id: input.articleId,
          version_number: input.versionNumber,
          source_action: input.sourceAction,
          title: input.title,
          slug: input.slug,
          content_markdown: input.contentMarkdown,
          status: input.status,
          actor_label: input.actorLabel,
          actor_type: input.actorType,
          metadata: input.metadata ?? null,
        })
        .select('*')
        .single()
      if (error) {
        throw new PublicationApiError(500, 'article_version_create_failed', error.message, error)
      }
      return normalizeVersionRow(data as Record<string, unknown>)
    },

    async listVersions(articleId: string) {
      const supabase = createSupabaseServiceClient()
      const { data, error } = await supabase
        .from('publication_article_versions')
        .select('*')
        .eq('article_id', articleId)
        .order('version_number', { ascending: false })

      if (error) {
        throw new PublicationApiError(500, 'article_versions_list_failed', error.message, error)
      }

      return ((data ?? []) as Record<string, unknown>[]).map(normalizeVersionRow)
    },

    async getVersion(articleId: string, versionId: string) {
      const supabase = createSupabaseServiceClient()
      const { data, error } = await supabase
        .from('publication_article_versions')
        .select('*')
        .eq('id', versionId)
        .eq('article_id', articleId)
        .maybeSingle()

      if (error) {
        throw new PublicationApiError(500, 'article_version_restore_lookup_failed', error.message, error)
      }

      return data ? normalizeVersionRow(data as Record<string, unknown>) : null
    },
  }

  const tokenStore: TokenStore = {
    async createTokenRecord(input) {
      const supabase = createSupabaseServiceClient()
      const { data, error } = await supabase
        .from('publication_api_tokens')
        .insert({
          label: input.label,
          token_type: 'signed',
          scopes: input.scopes,
          profile_id: input.profileId ?? null,
          profile_label: input.profileLabel ?? null,
          profile_enabled_skill_ids: input.profileEnabledSkillIds ?? [],
          ...(input.tokenEnabledSkillIds ? { token_enabled_skill_ids: input.tokenEnabledSkillIds } : {}),
          allow_profile_skill_overrides: input.allowProfileSkillOverrides ?? false,
          issued_at: input.issuedAt,
          expires_at: input.expiresAt,
        })
        .select('*')
        .single()

      if (error) {
        throw new PublicationApiError(500, 'token_inventory_create_failed', error.message, error)
      }

      return normalizeTokenRow(data as Record<string, unknown>)
    },

    async listTokenRecords(limit = 50) {
      const supabase = createSupabaseServiceClient()
      const { data, error } = await supabase
        .from('publication_api_tokens')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(Math.min(100, Math.max(1, Math.floor(limit))))

      if (error) {
        throw new PublicationApiError(500, 'token_inventory_list_failed', error.message, error)
      }

      return ((data ?? []) as Record<string, unknown>[]).map(normalizeTokenRow)
    },

    async getTokenRecord(tokenId: string) {
      const supabase = createSupabaseServiceClient()
      const { data, error } = await supabase
        .from('publication_api_tokens')
        .select('*')
        .eq('id', tokenId)
        .maybeSingle()

      if (error) {
        throw new PublicationApiError(500, 'token_inventory_lookup_failed', error.message, error)
      }

      return data ? normalizeTokenRow(data as Record<string, unknown>) : null
    },

    async revokeTokenRecord(tokenId: string) {
      const supabase = createSupabaseServiceClient()
      const revokedAt = new Date().toISOString()
      const { data, error } = await supabase
        .from('publication_api_tokens')
        .update({
          revoked_at: revokedAt,
          updated_at: revokedAt,
        })
        .eq('id', tokenId)
        .select('*')
        .single()

      if (error) {
        throw new PublicationApiError(500, 'token_inventory_revoke_failed', error.message, error)
      }

      return normalizeTokenRow(data as Record<string, unknown>)
    },

    async touchTokenRecord(tokenId: string, route: string, method: string) {
      const supabase = createSupabaseServiceClient()
      const touchedAt = new Date().toISOString()
      const { error } = await supabase
        .from('publication_api_tokens')
        .update({
          last_used_at: touchedAt,
          last_used_route: route,
          last_used_method: method,
          updated_at: touchedAt,
        })
        .eq('id', tokenId)

      if (error) {
        console.error('Failed to update publication token last-used metadata:', error)
      }
    },
  }

  const auditStore: AuditStore = {
    async recordEvent(input) {
      const supabase = createSupabaseServiceClient()
      const { error } = await supabase.from('publication_api_audit_log').insert({
        action: input.action,
        actor_label: input.actorLabel,
        actor_type: input.actorType,
        scopes: input.scopes,
        route: input.route,
        method: input.method,
        article_id: input.articleId,
        article_slug: input.articleSlug,
        status: input.status,
        metadata: input.metadata ?? null,
      })

      if (error) {
        if (error.message.toLowerCase().includes('publication_api_audit_log')) {
          return
        }
        console.error('Publication audit logging failed:', error)
      }
    },

    async listEvents(limit = 30) {
      const supabase = createSupabaseServiceClient()
      const { data, error } = await supabase
        .from('publication_api_audit_log')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(Math.min(100, Math.max(1, Math.floor(limit))))

      if (error) {
        if (error.message.toLowerCase().includes('publication_api_audit_log')) {
          return []
        }
        throw error
      }

      return ((data ?? []) as Record<string, unknown>[]).map(normalizeAuditRow)
    },
  }

  const mediaStore: MediaStore = {
    async getMediaByPublicUrl(url) {
      const match = /^\/__publication-assets\/([a-zA-Z0-9_-]+)\/([a-zA-Z0-9_.-]+)$/.exec(url)
      if (!match) return null
      const supabase = createSupabaseServiceClient()
      const storagePath = `publications/${match[1]}/${match[2]}`
      const { data, error } = await supabase.storage.from(SUPABASE_MEDIA_BUCKET).info(storagePath)
      if (error || !data) return null
      return {
        bucket: SUPABASE_MEDIA_BUCKET,
        path: storagePath,
        publicUrl: url,
        fileName: match[2],
        contentType: data.contentType || 'application/octet-stream',
        sizeBytes: data.size ?? null,
        kind: data.contentType?.startsWith('image/')
          ? 'image'
          : data.contentType === 'application/pdf'
            ? 'document'
            : 'other',
        articleSlug: match[1],
        embedMarkdown: `[${match[2]}](${url})`,
      }
    },

    async readMedia(asset) {
      const supabase = createSupabaseServiceClient()
      await assertSupabasePrivateMediaBucket(supabase)
      const { data, error } = await supabase.storage
        .from(SUPABASE_MEDIA_BUCKET)
        .download(asset.path, {}, { signal: AbortSignal.timeout(10_000) })
        .asStream()
      if (error || !data) throw new PublicationApiError(404, 'asset_not_found', 'Media not found.')
      return readPublicationBytes(data, PUBLICATION_MEDIA_LIMIT)
    },

    async uploadMedia(input: PublicationMediaUploadPayload) {
      const supabase = createSupabaseServiceClient()
      await assertSupabasePrivateMediaBucket(supabase)
      const storagePath = `publications/${input.articleSlug}/${Date.now()}-${randomUUID()}-${input.fileName}`

      const { error } = await supabase.storage.from(SUPABASE_MEDIA_BUCKET).upload(storagePath, input.data, {
        cacheControl: '3600',
        contentType: input.contentType,
        upsert: false,
      })

      if (error) {
        throw new PublicationApiError(500, 'media_upload_failed', error.message, error)
      }

      const publicUrl = `/__publication-assets/${input.articleSlug}/${storagePath.split('/').pop()}`

      return {
        bucket: SUPABASE_MEDIA_BUCKET,
        path: storagePath,
        publicUrl,
        fileName: input.fileName,
        contentType: input.contentType,
        sizeBytes: input.data.byteLength,
        kind: input.kind,
        articleSlug: input.articleSlug,
        embedMarkdown: input.embedMarkdown.replaceAll(`/${input.articleSlug}/${input.fileName}`, publicUrl),
      } satisfies PublicationMediaAsset
    },

    async listMedia(articleSlug: string, limit?: number) {
      const supabase = createSupabaseServiceClient()
      const { data, error } = await supabase.storage
        .from(SUPABASE_MEDIA_BUCKET)
        .list(`publications/${articleSlug}`, {
          limit: limit && !Number.isNaN(limit) ? Math.min(200, Math.max(1, Math.floor(limit))) : 50,
          sortBy: { column: 'updated_at', order: 'desc' },
        })

      if (error) {
        throw new PublicationApiError(500, 'media_list_failed', error.message, error)
      }

      return (data ?? [])
        .filter((entry) => entry.name && entry.id)
        .map((entry) => {
          const assetPath = `publications/${articleSlug}/${entry.name}`
          const publicUrl = `/__publication-assets/${articleSlug}/${entry.name}`

          return {
            bucket: SUPABASE_MEDIA_BUCKET,
            path: assetPath,
            publicUrl,
            fileName: entry.name,
            contentType:
              typeof entry.metadata?.mimetype === 'string'
                ? entry.metadata.mimetype
                : 'application/octet-stream',
            sizeBytes:
              typeof entry.metadata?.size === 'number'
                ? entry.metadata.size
                : typeof entry.metadata?.size === 'string'
                  ? Number(entry.metadata.size)
                  : null,
            kind: 'other',
            articleSlug,
            embedMarkdown: '',
            createdAt: entry.created_at ?? undefined,
            updatedAt: entry.updated_at ?? undefined,
          } satisfies PublicationMediaAsset
        })
    },

    async deleteMedia(pathToDelete: string) {
      const supabase = createSupabaseServiceClient()
      const { error } = await supabase.storage.from(SUPABASE_MEDIA_BUCKET).remove([pathToDelete])
      if (error) {
        throw new PublicationApiError(500, 'media_delete_failed', error.message, error)
      }
    },
  }

  async function assertSupabasePrivateMediaBucket(supabase: ReturnType<typeof createSupabaseServiceClient>) {
    const { data, error } = await supabase.storage.getBucket(SUPABASE_MEDIA_BUCKET)
    if (error || !data || data.public !== false)
      throw new PublicationApiError(
        503,
        'private_bucket_required',
        'Provision article-assets as a private Supabase bucket before uploading or reading files.',
      )
  }

  const adminAuthStore: AdminAuthStore = {
    ...(options.adminAuthStore ?? {}),
    kind: 'supabase',

    async getCurrentUser() {
      return options.adminAuthStore?.getCurrentUser?.() ?? null
    },

    async signOut() {
      await options.adminAuthStore?.signOut?.()
    },
  }

  return {
    kind: 'supabase',
    async ensureSchema() {},
    publicationStore,
    versionStore,
    tokenStore,
    auditStore,
    mediaStore,
    adminAuthStore,
  }
}
