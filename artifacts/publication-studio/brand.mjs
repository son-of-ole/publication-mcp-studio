function link(value) {
  return typeof value === 'string' &&
    (/^https:\/\/[a-z0-9.-]+(?:\/|$)/i.test(value) || /^\/(?![\\/])/.test(value))
    ? value
    : undefined
}

export function readerBrand(input) {
  const cfg = typeof input === 'string' && input.trim() ? JSON.parse(input) : input || {}
  const text = (key, fallback = '') =>
    typeof cfg[key] === 'string' ? cfg[key].trim().slice(0, 250) || fallback : fallback
  const nav = Array.isArray(cfg.navigation)
    ? cfg.navigation.filter((item) => item && typeof item.label === 'string' && link(item.href)).slice(0, 6)
    : []
  const hex = text('accent')
  const redirects = Object.fromEntries(
    Object.entries(cfg.redirects || {}).filter(
      ([key, value]) => /^[\w-]+$/.test(key) && typeof value === 'string' && /^[\w-]+$/.test(value),
    ),
  )
  return {
    name: text('name', 'Publications'),
    description: text('description', 'Research, evidence and ideas'),
    logo: link(cfg.logo),
    navigation: nav,
    footer: text('footer'),
    accent: /^#[0-9a-f]{6}$/i.test(hex) ? hex : '#106658',
    typeface: cfg.typeface === 'sans' ? 'sans' : 'serif',
    layout: cfg.layout === 'list' ? 'list' : 'grid',
    pageSize:
      Number.isSafeInteger(cfg.pageSize) && cfg.pageSize >= 2 && cfg.pageSize <= 48 ? cfg.pageSize : 12,
    redirects,
  }
}
