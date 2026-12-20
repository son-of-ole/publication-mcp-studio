import { publicationCard } from './catalog'
import { parseArticleFrontmatter } from './frontmatter'
import type { PublicationArticleRecord, PublicationStore } from './types'

export type PublicationGuidance = {
  warnings: { code: string; message: string; target?: string }[]
  suggestedLinks: { slug: string; title: string; url: string }[]
  checkedInternalLinks: number
  externalLinks: string[]
}

/** Inspect links without making requests to arbitrary author-supplied hosts. */
export async function inspectPublication(
  store: PublicationStore,
  article: PublicationArticleRecord,
  slug = article.slug,
): Promise<PublicationGuidance> {
  const card = publicationCard(article)
  const { frontmatter, body } = parseArticleFrontmatter(article.contentMarkdown)
  const guidance: PublicationGuidance = {
    warnings: [],
    suggestedLinks: [],
    checkedInternalLinks: 0,
    externalLinks: [],
  }
  function warn(code: string, message: string, target?: string) {
    if (guidance.warnings.length < 40)
      guidance.warnings.push({ code, message, target: target?.slice(0, 300) })
  }
  if (!card.authors.length) warn('missing_author', 'Add authors for the byline and search metadata.')
  if (!frontmatter.description && !frontmatter.abstract && !frontmatter.subtitle)
    warn(
      'automatic_description',
      'Consider a short summary. The first paragraph supplies the current excerpt.',
    )
  if (card.title.length > 80)
    warn('long_title', 'Consider a shorter title for small screens and search results.')
  if (card.description.length > 180)
    warn('long_description', 'Consider a shorter description for search and sharing.')
  if (!card.image)
    warn('automatic_cover', 'A hero image can make the article easier to recognize when shared.')
  if (frontmatter.canonicalUrl) {
    try {
      const url = new URL(String(frontmatter.canonicalUrl))
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new TypeError()
    } catch {
      warn('invalid_canonical', 'Use a complete HTTP(S) canonical URL.')
    }
  }
  const prose = body.replace(/(```|~~~)[\s\S]*?\1/g, '').replace(/`[^`\n]*`/g, '')
  const targets = new Set<string>()
  const external = new Set<string>()
  for (const match of prose.matchAll(/(!?)\[([^\]\n]*)\]\(([^\s)]+)[^)\n]*\)|^\s*\[[^\]\n]+\]:\s*(\S+)/gm)) {
    const value = match[3] || match[4]
    if (match[1] && !match[2]?.trim())
      warn('empty_alt', 'Describe informative images with alternative text.', value)
    if (!value || value.startsWith('#') || /^(?:mailto:|tel:)/i.test(value)) continue
    try {
      const target = new URL(value, 'https://publication.invalid/publications/' + slug)
      if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password)
        throw new TypeError()
      if (target.origin !== 'https://publication.invalid') {
        if (external.size < 50) external.add(target.href.slice(0, 300))
        continue
      }
      const internal = /^\/publications\/([\w-]+)(?:\.md|\/raw)?\/?$/.exec(target.pathname)
      if (internal && internal[1] !== slug) targets.add(internal[1])
    } catch {
      warn('invalid_link', 'Check the format of this link.', value)
    }
  }
  guidance.externalLinks = [...external]
  for (const key of targets) {
    if (guidance.checkedInternalLinks >= 30) {
      warn('link_limit', 'Check the remaining internal links manually.')
      break
    }
    const record = await store.getArticleByIdentifier(key)
    guidance.checkedInternalLinks++
    if (record?.status !== 'published' || record.slug !== key)
      warn('unpublished_link', 'This article link has no published destination.', '/publications/' + key)
  }
  if (store.listCatalog && (card.tags.length || card.category)) {
    const related = await store.listCatalog({
      offset: 0,
      limit: 8,
      exclude: slug,
      tag: card.tags[0],
      category: card.tags.length ? undefined : card.category || undefined,
    })
    guidance.suggestedLinks = related.articles
      .filter((a) => !targets.has(a.slug))
      .slice(0, 3)
      .map((a) => ({ title: a.title, slug: a.slug, url: '/publications/' + a.slug }))
  }
  return guidance
}
