# Article metadata

An article has indexed fields, a Markdown document and a private metadata object. **Anything in the Markdown document, including its frontmatter, can be published.** Keep editorial notes and workflow data out of that document.

## A complete document

```markdown
---
title: "Spring thaw at Pine Lake"
publicationLabel: "Fieldwork"
authors: ["Alex Lee", "Jamie Chen"]
tags: ["Ecology", "Lakes"]
collections: ["Field Notes"]
abstract: "We recorded the first week of open water at two sampling stations."
published: "2026-03-17"
featured: "true"
---

## Observations

The south station reached open water three days before the north station.
```

Use text values, quoted text with escapes, inline string lists or simple dash lists. This is a small frontmatter format. Avoid nested objects and executable markup. To read or write it in code, use `parseArticleFrontmatter` and `formatArticleFrontmatter` from `@publication-mcp-studio/platform/frontmatter`.

## Where to put each value

| Input | Meaning |
| --- | --- |
| `title` and `slug` | The explicit title wins over the document title. A title is required. Slugs use letters, digits, underscore and hyphen. Set a stable slug before the first upload. |
| `category` and `tags` | Indexed filters. A category is a string or `null`. Tags are strings. Clear them with `category: null` and `tags: []`. |
| `metadata.publicationLabel`, `metadata.category` and `metadata.tags` | Compatibility inputs for category and tags. They become document fields and indexed columns. |
| `metadata.authors` and `metadata.authorProfiles` | Ordered lists of display names and profile entries. Match profiles by name or author order. Author links filter the public archive. |
| `metadata.abstract`, `description` and `subtitle` | The card uses the first available value in this order, then the opening paragraph. A short abstract makes previews more predictable. |
| `metadata.collections` and `featured` | Collections are named lists of work. Featured items lead the default archive. `sort=recent` orders by publication date without promotion. |
| `metadata.published` and `revised` | Use `YYYY-MM-DD` for calendar dates. A supplied publication date intentionally backdates or dates the work. Use a scheduled release to delay visibility. |
| `metadata.heroImage`, `imageUrl`, `heroVideo`, `heroPoster` and `heroCaption` | Managed media paths or suitable public links. The card image prefers `heroImage` then `imageUrl`. Include a meaningful caption and describe media in the article. |
| `metadata.doi`, `journal`, `affiliations`, `repositoryUrl` and `repositoryLabel` | Public bibliographic and source details. |
| `metadata.canonicalUrl` | Optional preferred public edition. Normally the website origin and slug supply it. |
| `customFrontmatter` | Other public text fields and lists. Use simple field names. The Markdown source includes them. |
| Unrecognized `metadata` keys | Application-specific fields retained on private records, omitted from the published metadata projection. Avoid storing credentials in article data. |

Platform-managed values include `attachments`, `publishedAt`, `publicationEpoch`, `publicationRevision`, `publicationReview` and `publicationHistory`. Use attachment and review methods to change them.

## Edits, filters and legacy data

- A `body` patch preserves existing frontmatter. A `contentMarkdown` patch replaces the entire document, including frontmatter. If both are supplied, the complete document wins. A title alone is insufficient for publication.
- For indexed fields the priority is explicit top-level values, recognized metadata, custom frontmatter, then the saved or supplied source. Within a single source `publicationLabel` precedes `category`. Omitted values on a partial edit retain the existing values. A replacement document drops omitted tags and category unless supplied separately.
- Private API lists support `tag`, repeated `tags` and comma-separated tag values. Multiple tags require all selected tags. Directory cards expose `tags`, `category`, `authors` and `collections` for the public filters. Fetch a full edition for the article text.
- First publication records a timestamp for ordering. A date-only value displays in UTC so that a timezone west of UTC keeps the intended day. Revisions retain the first publication unless the author supplies a different publication date.
- For existing records with stale indexed fields, preview the CLI `reindex` report. It compares saved frontmatter and stored values without rewriting article prose or URLs. Follow the [upgrade procedure](secure-operations.md) before applying it.

## Supporting files

Upload to the intended draft or revision, then attach the returned URL. A link in Markdown or a structured attachment makes the file available with the owning published edition. Keep the original slug when revising a story. The private engine verifies ownership and availability during preparation and publication. For an accessible PDF or dataset supply `label`, `description` and the relevant `textContent`. These fields appear in the public edition.
