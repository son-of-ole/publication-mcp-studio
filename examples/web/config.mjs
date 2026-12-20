// Server configuration shared by Express, Next and Astro. Use only a published feed.
export const port = Number(process.env.PORT || 3000)
export function publicationOptions() {
  return {
    publishedOrigin: process.env.PUBLICATION_PUBLISHED_ORIGIN || 'http://127.0.0.1:8081',
    siteUrl: process.env.PUBLICATION_SITE_URL || 'http://127.0.0.1:' + port,
    branding: process.env.PUBLICATION_BRAND || {
      name: 'Field Notes',
      description: 'Dispatches from the field',
    },
  }
}
