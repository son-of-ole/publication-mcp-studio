import { PublicationApiError } from './errors'
import type { PublicationArticleRecord } from './types'

type Position = Pick<PublicationArticleRecord, 'createdAt' | 'id'>

// v0.4 dates remain valid boundaries. New cursors use a unique secondary order.
export function publicationCursor(last?: Position) {
  return last ? 'v1.' + Buffer.from(JSON.stringify([last.createdAt, last.id])).toString('base64url') : undefined
}

export function parsePublicationCursor(cursor?: string): Position | undefined {
  if (!cursor?.trim()) return
  try {
    const versioned = cursor.startsWith('v1.')
    const values = versioned ? JSON.parse(Buffer.from(cursor.slice(3), 'base64url').toString()) : [cursor, '']
    const [createdAt, id] = values
    if (Array.isArray(values) && values.length === 2 && typeof createdAt === 'string' &&
        /^\d{4}-\d\d-\d\d(?:[ T]\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d(?::?\d\d)?)?)?$/.test(createdAt) &&
        Number.isFinite(Date.parse(createdAt)) && typeof id === 'string' &&
        (!versioned || /^[A-Za-z0-9_-]{1,200}$/.test(id))) return { createdAt, id }
  } catch { /* invalid cursor */ }
  throw new PublicationApiError(400, 'invalid_cursor', 'Use the nextCursor returned by the previous page.')
}

export function compareArticlePositions(left: Position, right: Position) {
  return Date.parse(right.createdAt) - Date.parse(left.createdAt) ||
    (right.id === left.id ? 0 : right.id > left.id ? 1 : -1)
}

// Keep microseconds when reading Postgres timestamps so a boundary doesn't round down.
export function articleTimestamp(value: unknown) {
  const date = value ? new Date(String(value)) : new Date(0)
  const tail = String(value).match(/\.\d{3}(\d{1,3})/)?.[1]
  return date.toISOString().replace(/Z$/, (tail || '') + 'Z')
}

export function parsePublicationTags(searchParams: URLSearchParams) {
  const tags = [...searchParams.getAll('tag'), ...searchParams.getAll('tags')]
    .flatMap(tag => tag.split(',')).map(tag => tag.trim()).filter(Boolean)
  return tags.length ? [...new Set(tags)] : undefined
}
