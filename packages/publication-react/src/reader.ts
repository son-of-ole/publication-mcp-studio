'use client'
import {
  createPublicationReader,
  type PublicationReaderOptions,
  type PublicationCatalogQuery,
} from '@publication-mcp-studio/client/reader'
import { useRequest } from './request'
export type { PublicationHookState } from './request'

export type UsePublicationReaderOptions = PublicationReaderOptions & { enabled?: boolean }
export function usePublicationCatalog(
  options: UsePublicationReaderOptions & Omit<PublicationCatalogQuery, 'signal'> = {},
) {
  return useRequest(options, options.enabled !== false, (signal) =>
    createPublicationReader(options).listArticles({ ...options, signal }),
  )
}
export function usePublishedArticle(
  slug: string | null | undefined,
  options: UsePublicationReaderOptions = {},
) {
  return useRequest({ slug, ...options }, Boolean(slug) && options.enabled !== false, (signal) =>
    createPublicationReader(options).getArticle(slug!, { signal }),
  )
}
export function usePublicationMarkdown(
  slug: string | null | undefined,
  options: UsePublicationReaderOptions = {},
) {
  return useRequest({ slug, ...options }, Boolean(slug) && options.enabled !== false, (signal) =>
    createPublicationReader(options).getMarkdown(slug!, { signal }),
  )
}
