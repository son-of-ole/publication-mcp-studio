import { build } from 'vite'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { readFile, writeFile, cp, chmod, rm } from 'node:fs/promises'
import { socialCard } from './reader-assets.mjs'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'

const root = fileURLToPath(new URL('./', import.meta.url))
const target = fileURLToPath(new URL('../../packages/publication-reader/', import.meta.url))
const dist = join(target, 'dist')
const publicDir = join(dist, 'public')
const shared = {
  root,
  configFile: false,
  envFile: false,
  mode: 'production',
  publicDir: false,
  logLevel: 'warn',
}
await build({
  ...shared,
  base: '/publication-assets/',
  plugins: [tailwind()],
  build: {
    outDir: publicDir,
    emptyOutDir: true,
    assetsDir: '',
    target: 'es2022',
  },
})
const template = await readFile(join(publicDir, 'index.html'), 'utf8')
const head = (
  template.match(/<script\b[^>]*>[\s\S]*?<\/script>|<link\b[^>]*rel="stylesheet"[^>]*>/g) || []
).join('')
if (!head.includes('/publication-assets/')) throw new Error('Reader head is missing the browser assets.')
await rm(join(publicDir, 'index.html'))
await build({
  ...shared,
  plugins: [react()],
  resolve: {
    alias: [
      { find: '@', replacement: join(root, 'src') },
      { find: /^react-dom\/server$/, replacement: 'react-dom/server.edge' },
    ],
  },
  define: { __PUBLICATION_HEAD__: JSON.stringify(head), 'process.env.NODE_ENV': '"production"' },
  build: {
    outDir: dist,
    emptyOutDir: false,
    target: 'es2022',
    license: true,
    lib: { entry: join(root, 'src/entry-hosted.ts'), formats: ['es'], fileName: () => 'index.js' },
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
})
await cp(join(target, 'src'), dist, { recursive: true })
await chmod(join(dist, 'assets.mjs'), 0o755)
await cp(join(root, 'public/favicon.svg'), join(publicDir, 'favicon.svg'))
const image = await socialCard(
  {
    title: 'Publications',
    slug: 'publications',
    contentMarkdown: '',
    metadata: {},
    tags: [],
    category: null,
    createdAt: '2026-01-01',
    updatedAt: '2026-01-01',
  },
  { name: 'Read the latest articles', accent: '#106658', generic: true },
)
await writeFile(join(publicDir, 'cover.png'), image)
const { createPublicationWebsiteHandler } = await import(
  new URL('../../packages/publication-reader/dist/index.js', import.meta.url)
)
if (typeof createPublicationWebsiteHandler !== 'function') throw new Error('Missing website handler.')
console.log('Built the portable SSR publication reader and browser assets.')
