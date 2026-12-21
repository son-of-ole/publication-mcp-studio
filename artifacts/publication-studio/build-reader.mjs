import { build } from 'vite'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { readFile, writeFile, cp, chmod, rm, rename, rmdir } from 'node:fs/promises'
import { socialCard } from './reader-assets.mjs'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'

const root = fileURLToPath(new URL('./', import.meta.url))
const shared = {
  root,
  configFile: false,
  envFile: false,
  mode: 'production',
  publicDir: false,
  logLevel: 'warn',
}

// Resolve the web version of the citation formatter consistently. Both builds
// must work without the checkout or the platform SDK at runtime.
async function buildRenderer(dist, { hosted = false, head = '' } = {}) {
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
      emptyOutDir: !hosted,
      target: 'es2022',
      license: true,
      lib: {
        entry: join(root, hosted ? 'src/entry-hosted.ts' : 'src/entry-server.mjs'),
        formats: ['es'],
        fileName: () => (hosted ? 'index.js' : 'entry-public.js'),
      },
      rollupOptions: { external: hosted ? [] : ['sharp'], output: { inlineDynamicImports: true } },
    },
  })
  await rename(join(dist, '.vite/license.md'), join(dist, 'SERVER-NOTICES.md'))
  await rmdir(join(dist, '.vite'))
}

if (process.argv.includes('--reference')) {
  await buildRenderer(join(root, 'dist/server'))
  await rename(join(root, 'dist/public/.vite/license.md'), join(root, 'dist/server/BROWSER-NOTICES.md'))
  await rmdir(join(root, 'dist/public/.vite'))
} else {
  const target = fileURLToPath(new URL('../../packages/publication-reader/', import.meta.url))
  const dist = join(target, 'dist')
  const publicDir = join(dist, 'public')
  await rm(dist, { recursive: true, force: true })
  await build({
    ...shared,
    base: '/publication-assets/',
    plugins: [tailwind()],
    build: {
      outDir: publicDir,
      license: true,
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
  await rename(join(publicDir, '.vite/license.md'), join(dist, 'BROWSER-NOTICES.md'))
  await rmdir(join(publicDir, '.vite'))
  await buildRenderer(dist, { hosted: true, head })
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
}
