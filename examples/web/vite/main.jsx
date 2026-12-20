import React from 'react'
import { createRoot } from 'react-dom/client'
import { usePublicationCatalog } from '@publication-mcp-studio/react/reader'
import { createPublicationReader } from '@publication-mcp-studio/client/reader'
import './style.css'

const reader = createPublicationReader()
const query = new URLSearchParams(location.search)
const search = query.get('q')?.trim() || ''
const page = Math.max(1, Number.parseInt(query.get('page'), 10) || 1)
const pageUrl = (number) => '?' + new URLSearchParams({ q: search, page: String(number) })

function Archive() {
  const { data, isLoading, error, refetch } = usePublicationCatalog({ search, page, limit: 6 })
  return (
    <main>
      <a href="/publications">All publications</a>
      <h1>Explore the archive</h1>
      <form role="search">
        <label htmlFor="term">Search articles, authors or topics</label>
        <div>
          <input id="term" name="q" type="search" defaultValue={search} />
          <button>Search</button>
        </div>
      </form>
      <p role="status">
        {isLoading
          ? 'Searching…'
          : error
            ? 'The archive is unavailable.'
            : data?.total === 1
              ? '1 result'
              : (data?.total || 0) + ' results'}
        {search && (
          <>
            {' '}
            · <a href="./">Reset</a>
          </>
        )}
      </p>
      {error && <button onClick={refetch}>Try again</button>}
      {data?.articles.map((card) => (
        <article key={card.slug}>
          <small>{[card.category, ...card.authors].filter(Boolean).join(' · ')}</small>
          <h2>
            <a href={reader.articleUrl(card.slug)}>{card.title}</a>
          </h2>
          <p>{card.description}</p>
        </article>
      ))}
      <nav aria-label="Archive pages">
        {page > 1 && <a href={pageUrl(page - 1)}>Previous</a>}
        {data && data.offset + data.limit < data.total && <a href={pageUrl(page + 1)}>Next</a>}
      </nav>
    </main>
  )
}

createRoot(document.getElementById('root')).render(<Archive />)
