#!/usr/bin/env node
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join, resolve } from 'node:path'

const directory = resolve(process.argv[2] || 'public', 'publication-assets')
const source = fileURLToPath(new URL('./public/', import.meta.url))
await mkdir(directory, { recursive: true })
for (const file of await readdir(source)) {
  const data = await readFile(join(source, file))
  const destination = join(directory, file)
  try {
    await writeFile(destination, data, { flag: 'wx' })
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
    if (!data.equals(await readFile(destination))) {
      if (file === 'cover.png') continue // An optional publisher-supplied social card.
      throw new Error('File already exists with different content at ' + destination)
    }
  }
}
console.log('Publication reader assets installed at ' + directory)
