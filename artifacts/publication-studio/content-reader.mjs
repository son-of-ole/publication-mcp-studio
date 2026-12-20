/** Shared by development and production. This is an allowlisted reader, never an API proxy. */
export function createPublishedContentReader(publishedOrigin) {
  const origin = new URL(publishedOrigin)
  if (
    !['http:', 'https:'].includes(origin.protocol) ||
    origin.username ||
    origin.password ||
    origin.pathname !== '/' ||
    origin.search ||
    origin.hash
  )
    throw new Error('PUBLICATION_PUBLISHED_ORIGIN must be a bare HTTP(S) origin')
  return async function read(path) {
    const url = new URL(path, 'http://reader.invalid')
    if (
      url.pathname !== '/locations' &&
      url.pathname !== '/healthz' &&
      !/^\/articles(?:\/[^/]+)?$/.test(url.pathname) &&
      !/^\/__publication-(?:local\/media|assets)\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_.-]+$/.test(url.pathname)
    )
      return new Response('Not found', { status: 404 })
    const target = new URL(url.pathname, origin)
    for (const key of [
      'offset',
      'limit',
      'q',
      'search',
      'author',
      'category',
      'collection',
      'tag',
      'page',
      'sort',
      'exclude',
    ])
      if (url.searchParams.has(key)) target.searchParams.set(key, url.searchParams.get(key))
    // No visitor headers, cookies, bearer tokens, arbitrary queries or redirects.
    // Workers deployments support manual redirects without requiring a compatibility flag.
    const response = await fetch(target, {
      method: 'GET',
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    })
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel()
      throw new Error('The published origin must serve content directly.')
    }
    return response
  }
}
