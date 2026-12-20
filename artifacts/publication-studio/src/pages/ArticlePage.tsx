import { publicationMarkdownWithAttachments } from '@publication-mcp-studio/platform/attachments'
import type { PublicationArticleRecord } from '@publication-mcp-studio/platform/types'
import type { PublicationCard } from '@publication-mcp-studio/platform/catalog'
import type { PublicPublicationMetadata } from '@publication-mcp-studio/platform/public'
import { ArrowLeft, ChevronDown, Copy, FileCode2 } from 'lucide-react'
import PublicationRenderer from '@/components/publications/PublicationRenderer'
import {
  buildPublicationAuthorLinkItems,
  extractPublicationHeadings,
  getPublicationPresentation,
  parsePublicationAuthorProfiles,
} from '@/lib/publications'
import { responsiveImage } from '@/lib/images'
import { Page, Byline, Story, articlePath, archiveUrl } from './PublicationsPage'
import type { PublicationBrand } from '../../brand.mjs'

interface ArticleProps {
  article: PublicationArticleRecord
  brand: PublicationBrand
  meta: PublicPublicationMetadata
  card: PublicationCard
  related: PublicationCard[]
}

export function ArticleView({ article, brand, card, meta, related }: ArticleProps) {
  const content = publicationMarkdownWithAttachments(article)
  const { metadata: info } = getPublicationPresentation(
    article.title,
    article.contentMarkdown,
    meta.publishedAt,
  )
  const headings = extractPublicationHeadings(content)
  const profiles = parsePublicationAuthorProfiles(card.authors, info.authorProfiles)
  const source = articlePath(card.slug) + '.md'
  const doi = info.doi.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
  const toc = (
    <ol>
      {headings.map((h) => (
        <li key={h.id} className={h.level > 2 ? 'nested' : ''}>
          <a href={'#' + h.id}>{h.text}</a>
        </li>
      ))}
    </ol>
  )

  return (
    <Page brand={brand}>
      <main id="main" className="reading">
        <div className="toolbar">
          <a href="/publications">
            <ArrowLeft size={16} aria-hidden />
            All articles
          </a>
          <div className="actions">
            <a href={source} data-markdown>
              Markdown
            </a>
            <details className="more-actions" hidden>
              <summary>
                Tools <ChevronDown size={14} aria-hidden />
              </summary>
              <div>
                <button data-copy>
                  <Copy size={14} aria-hidden />
                  Copy Markdown
                </button>
                <button data-toggle aria-pressed="false" aria-controls="source">
                  <FileCode2 size={15} aria-hidden />
                  <span>Source</span>
                </button>
              </div>
            </details>
          </div>
        </div>
        <p className="feedback" role="status" aria-live="polite"></p>
        <article>
          <header className="article-head">
            <div className="eyebrow">
              {card.category && <a href={archiveUrl({ category: card.category })}>{card.category}</a>}
              {card.collections.map((collection) => (
                <a key={collection} href={archiveUrl({ collection })}>
                  {collection}
                </a>
              ))}
            </div>
            <h1>{meta.title}</h1>
            {info.subtitle && <p className="deck">{info.subtitle}</p>}
            <Byline card={card} full />
            {info.affiliations.length > 0 && <p className="affiliations">{info.affiliations.join(' · ')}</p>}
            {profiles.map((profile) => {
              const links = buildPublicationAuthorLinkItems(profile)
              return (
                links.length > 0 && (
                  <div key={profile.name} className="profiles">
                    {profile.name}{' '}
                    {links.map((link) => (
                      <a key={link.href} href={link.href}>
                        {link.label}
                      </a>
                    ))}
                  </div>
                )
              )
            })}
            {(doi || info.repositoryUrl || info.journal || info.revised) && (
              <div className="profiles">
                {info.journal && <span>{info.journal}</span>}
                {info.revised && <span>Revised {info.revised}</span>}
                {doi && <a href={'https://doi.org/' + doi}>DOI {doi}</a>}
                {info.repositoryUrl && (
                  <a href={info.repositoryUrl}>{info.repositoryLabel || 'Repository'}</a>
                )}
              </div>
            )}
            {card.tags.length > 0 && (
              <nav className="tags" aria-label="Topics">
                {card.tags.map((tag) => (
                  <a key={tag} href={archiveUrl({ tag })}>
                    {tag}
                  </a>
                ))}
              </nav>
            )}
          </header>
          {(info.heroVideo || card.image) && (
            <figure className="hero-image">
              {info.heroVideo ? (
                <video
                  controls
                  preload="metadata"
                  src={info.heroVideo}
                  poster={info.heroPoster || card.image}
                  aria-label={info.heroCaption || meta.title}
                />
              ) : (
                <img
                  src={card.image}
                  srcSet={responsiveImage(card.image)}
                  sizes="(min-width: 1100px) 1000px, 94vw"
                  alt={info.heroCaption || ''}
                />
              )}
              {info.heroCaption && <figcaption>{info.heroCaption}</figcaption>}
            </figure>
          )}
          <div className={'body-layout' + (!headings.length ? ' no-toc' : '')} id="rendered">
            {headings.length > 0 && (
              <>
                <aside className="toc">
                  <nav aria-label="On this page">
                    <h2>On this page</h2>
                    {toc}
                  </nav>
                </aside>
                <details className="mobile-toc">
                  <summary>On this page</summary>
                  <nav aria-label="Article contents">{toc}</nav>
                </details>
              </>
            )}
            <div className="prose-body">
              {info.abstract && info.abstract !== info.subtitle && (
                <div className="abstract">
                  <h2>Abstract</h2>
                  <p>{info.abstract}</p>
                </div>
              )}
              <PublicationRenderer markdown={content} />
            </div>
          </div>
          <pre hidden id="source" tabIndex={0} aria-label="Article Markdown"></pre>
        </article>
        {related.length > 0 && (
          <section className="related">
            <h2>Related reading</h2>
            <div className="stories list">
              {related.map((item) => (
                <Story key={item.slug} card={item} />
              ))}
            </div>
          </section>
        )}
      </main>
    </Page>
  )
}
