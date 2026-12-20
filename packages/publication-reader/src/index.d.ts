export type PublicationBrand = {
  name: string
  description: string
  logo: string
  navigation: { href: string; label: string }[]
  footer: string
  accent: string
  typeface: 'serif' | 'sans'
  layout: 'grid' | 'list'
  pageSize: number
  redirects: Record<string, string>
}
export interface PublicationWebsiteOptions {
  publishedOrigin: string
  siteUrl: string
  branding?: Partial<PublicationBrand> | string
  fallbackImage?: string
}
export function createPublicationWebsiteHandler(
  options: PublicationWebsiteOptions,
): (request: Request) => Promise<Response>
