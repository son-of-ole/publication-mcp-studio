#!/usr/bin/env node
// pnpm links workspace commands before dist exists on the first installation.
import { existsSync } from 'node:fs'
const cli = new URL('../dist/cli.js', import.meta.url)
if (existsSync(cli)) {
  await import(cli.href)
} else {
  console.error('Publication CLI is not built. In a source checkout, run pnpm build:sdk first.')
  process.exitCode = 1
}
