export type PublicationBrand = {
  name: string
  description: string
  logo?: string
  navigation: { href: string; label: string }[]
  footer: string
  accent: string
  typeface: 'sans' | 'serif'
  layout: 'grid' | 'list'
  pageSize: number
  redirects: Record<string, string>
}
export function readerBrand(input?: unknown): PublicationBrand
