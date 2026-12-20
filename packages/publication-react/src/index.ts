'use client'
import {
  createPublicationClient,
  type PublicationClientOptions,
  type PublicationDefaultArticleMetadata,
  type PublicationListArticlesOptions,
} from '@publication-mcp-studio/client'
import { useRequest } from './request'
export * from './reader'

/** Compatibility hooks for trusted engine integrations. Use ./reader in public apps. */
export type UsePublicationOptions = PublicationClientOptions & { enabled?: boolean }

export function useArticles<TMetadata extends Record<string, unknown> = PublicationDefaultArticleMetadata>(
  options: UsePublicationOptions & PublicationListArticlesOptions = {},
) {
  const { enabled = true, origin, baseUrl, pathPrefix, token, fetch, headers, ...query } = options
  return useRequest(options, enabled, (signal) =>
    createPublicationClient<TMetadata>({ origin, baseUrl, pathPrefix, token, fetch, headers }).listArticles({
      ...query,
      signal,
    }),
  )
}

export function useArticle<TMetadata extends Record<string, unknown> = PublicationDefaultArticleMetadata>(
  identifier: string | null | undefined,
  options: UsePublicationOptions & { includeContent?: boolean } = {},
) {
  return useRequest({ identifier, ...options }, Boolean(identifier) && options.enabled !== false, (signal) =>
    createPublicationClient<TMetadata>(options).getArticle(identifier!, options.includeContent ?? true, {
      signal,
    }),
  )
}
