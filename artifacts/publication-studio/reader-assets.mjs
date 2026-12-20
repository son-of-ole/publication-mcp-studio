import sharp from 'sharp'
import { escapePublicationHtml } from '@publication-mcp-studio/platform/public'
import { publicationCard } from '@publication-mcp-studio/platform/catalog'

export async function resizedImage(source, width) {
  const image = sharp(source, { limitInputPixels: 32_000_000, failOn: 'warning' })
  const meta = await image.metadata()
  if (!['jpeg', 'png', 'webp', 'avif', 'heif'].includes(meta.format) || (meta.pages || 1) > 1) return null
  return image.rotate().resize({ width, withoutEnlargement: true }).webp({ quality: 84 }).toBuffer()
}

export async function socialCard(article, brand) {
  const card = publicationCard(article)
  const escape = escapePublicationHtml
  const lines = []
  for (const word of card.title.split(/\s+/)) {
    if (lines.length && lines.at(-1).length + word.length < 29) lines[lines.length - 1] += ' ' + word
    else lines.push(word.length > 27 ? word.slice(0, 26) + '…' : word)
  }
  if (lines.length > 4) lines[3] = lines[3].slice(0, 26) + '…'
  const accent = brand.accent || '#106658'
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">
  <rect width="1200" height="630" fill="#f7f6ef"/><rect width="24" height="630" fill="${accent}"/>
  <g font-family="sans-serif" fill="${accent}"><text x="90" y="88" font-size="32" font-weight="bold">${escape(brand.name.slice(0, 46))}</text>
  <path d="M90 123 H1110" stroke="${accent}"/></g>
  <g fill="#102f31" font-family="serif" font-weight="bold" font-size="62">${lines
    .slice(0, 4)
    .map((line, i) => `<text x="90" y="${223 + 77 * i}">${escape(line)}</text>`)
    .join('')}</g>
  <text x="90" y="560" font-family="sans-serif" font-size="27" fill="#476068">${brand.generic ? '' : escape([card.authors.join(', ').slice(0, 46), card.publishedAt.slice(0, 10)].filter(Boolean).join('   /   '))}</text></svg>`
  return sharp(Buffer.from(svg)).png().toBuffer()
}
