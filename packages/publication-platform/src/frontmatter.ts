export type PublicationFrontmatterValue = string | string[]
export type PublicationFrontmatter = Record<string, PublicationFrontmatterValue>

export const KNOWN_METADATA_KEYS = [
  'title',
  'publicationLabel',
  'subtitle',
  'abstract',
  'authors',
  'authorProfiles',
  'affiliations',
  'tags',
  'doi',
  'journal',
  'repositoryUrl',
  'repositoryLabel',
  'published',
  'revised',
  'canonicalUrl',
  'heroImage',
  'heroVideo',
  'heroPoster',
  'heroCaption',
] as const

const FRONTMATTER_PATTERN = /^---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)(?:[ \t]*\r?\n)*/

export function parseArticleFrontmatter(markdown: string) {
  const match = FRONTMATTER_PATTERN.exec(markdown)

  if (!match) {
    return {
      frontmatter: {} as PublicationFrontmatter,
      body: markdown,
    }
  }

  return {
    frontmatter: parseFrontmatterBlock(match[1] ?? ''),
    body: markdown.slice(match[0].length),
  }
}

export function formatArticleFrontmatter(frontmatter: PublicationFrontmatter, body: string) {
  const serialized = formatFrontmatterBlock(frontmatter)
  const trimmedBody = body.trim()

  if (!serialized) {
    return trimmedBody
  }

  return trimmedBody ? `---\n${serialized}\n---\n\n${trimmedBody}` : `---\n${serialized}\n---`
}

export function parseFrontmatterBlock(block: string): PublicationFrontmatter {
  const frontmatter: PublicationFrontmatter = {}
  const lines = block.split(/\r?\n/)
  let activeListKey: string | null = null

  for (const line of lines) {
    const listItemMatch = /^\s*-\s+(.*)$/.exec(line)
    if (listItemMatch && activeListKey) {
      const currentValue = frontmatter[activeListKey]
      const normalized = stripWrappingQuotes(listItemMatch[1]?.trim() ?? '')
      frontmatter[activeListKey] = Array.isArray(currentValue)
        ? [...currentValue, normalized]
        : currentValue
          ? [currentValue, normalized]
          : [normalized]
      continue
    }

    const pairMatch = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line)
    if (!pairMatch) {
      activeListKey = null
      continue
    }

    const [, rawKey, rawValue] = pairMatch
    const key = rawKey.trim()
    const value = rawValue.trim()

    if (!value) {
      frontmatter[key] = []
      activeListKey = key
      continue
    }

    if (value.startsWith('[') && value.endsWith(']')) {
      frontmatter[key] = inlineList(value)
      activeListKey = null
      continue
    }

    frontmatter[key] = stripWrappingQuotes(value)
    activeListKey = null
  }

  return frontmatter
}

export function formatFrontmatterBlock(frontmatter: PublicationFrontmatter) {
  return Object.entries(frontmatter)
    .filter(([, value]) => (Array.isArray(value) ? value.length > 0 : value.trim().length > 0))
    .map(([key, value]) => {
      if (Array.isArray(value)) {
        return `${key}:\n${value.map((entry) => `  - ${JSON.stringify(entry)}`).join('\n')}`
      }

      return `${key}: ${JSON.stringify(value)}`
    })
    .join('\n')
}

/** Accept legacy unquoted lists and commas in quoted names. */
function inlineList(value: string) {
  const entries: string[] = []
  let start = 1,
    quote = ''
  for (let i = 1; i < value.length; i++) {
    const ch = value[i]
    if (quote) {
      if (ch === '\\' && quote === '"') {
        i++
        continue
      }
      if (ch === quote) quote = ''
    } else if ((ch === '"' || ch === "'") && !value.slice(start, i).trim()) quote = ch
    else if (ch === ',' || i === value.length - 1) {
      const part = stripWrappingQuotes(value.slice(start, i).trim())
      if (part) entries.push(part)
      start = i + 1
    }
  }
  return entries
}

function stripWrappingQuotes(value: string) {
  if (value.startsWith('"') && value.endsWith('"')) {
    try {
      return JSON.parse(value) as string
    } catch {
      /* Accept legacy quoted values. */
    }
  }
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    return value.slice(1, -1)
  }

  return value
}
