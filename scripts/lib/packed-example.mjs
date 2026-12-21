import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { cp, readFile, writeFile, mkdir } from 'node:fs/promises'
import { createServer } from 'node:net'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { createHash } from 'node:crypto'

export const root = fileURLToPath(new URL('../../', import.meta.url))
export const exampleEnv = () => {
  const env = {
    ...process.env,
    EXPO_NO_TELEMETRY: '1',
    EXPO_NO_DOTENV: '1',
    NEXT_TELEMETRY_DISABLED: '1',
    ASTRO_TELEMETRY_DISABLED: '1',
    CI: '1',
  }
  for (const key of Object.keys(env)) {
    if (
      /^(?:PUBLICATION_|EXPO_PUBLIC_|SUPABASE_|NEXT_PUBLIC_|AWS_|NEON_|DATABASE_URL|POSTGRES_|VITE_)/.test(
        key,
      )
    )
      delete env[key]
  }
  return env
}

export async function port() {
  const server = createServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const number = server.address().port
  server.close()
  await once(server, 'close')
  return number
}

export async function runCommand(cmd, args, cwd, env) {
  try {
    const { stdout } = await promisify(execFile)(cmd, args, {
      cwd,
      env,
      timeout: 300000,
      maxBuffer: 10 * 1024 * 1024,
    })
    return stdout
  } catch (error) {
    throw new Error(String(error.stdout || '') + '\n' + String(error.stderr || error))
  }
}

const files = {
  expo: [
    'README.md',
    '.env.example',
    'app.json',
    'tsconfig.json',
    'src/app/+middleware.ts',
    'src/app/[...publication]+api.ts',
    'src/app/_layout.tsx',
    'src/app/index.tsx',
    'src/app/read/[slug].tsx',
    'src/reader.ts',
    'src/web-handler.ts',
  ],
  web: [
    'README.md',
    'config.mjs',
    'express.mjs',
    'vite/index.html',
    'vite/main.jsx',
    'vite/style.css',
    'next/app/[[...path]]/route.js',
    'astro/astro.config.mjs',
    'astro/src/pages/[...path].js',
  ],
}
const hash = (data) => createHash('sha256').update(data).digest('hex')

async function assembleTemplate(project, kind, env, archiveDir) {
  const template = join(root, 'examples', kind)
  const run = (cmd, args, cwd = project) => runCommand(cmd, args, cwd, env)
  for (const part of ['.gitignore', '.npmrc', 'package.json', 'package-lock.json', ...files[kind]]) {
    await cp(join(template, part), join(project, part), { recursive: true })
  }
  await cp(join(root, 'LICENSE'), join(project, 'LICENSE'))
  if (kind === 'web') {
    const guide = join(project, 'README.md')
    await writeFile(
      guide,
      (await readFile(guide, 'utf8')).replaceAll(
        '../../docs/',
        'https://github.com/son-of-ole/publication-mcp-studio/blob/main/docs/',
      ),
    )
  }
  const pkg = JSON.parse(await readFile(join(project, 'package.json'), 'utf8'))
  const lock = JSON.parse(await readFile(join(project, 'package-lock.json'), 'utf8'))
  const sdkDir = join(project, 'sdk')
  await mkdir(sdkDir, { recursive: true })
  const sums = archiveDir && (await readFile(join(archiveDir, 'SHA256SUMS'), 'utf8'))
  for (const sdk of ['client', 'react', 'reader']) {
    const name = '@publication-mcp-studio/' + sdk
    const locked = lock.packages['node_modules/' + name]
    const file = 'publication-mcp-studio-' + sdk + '-' + locked.version + '.tgz'
    if (archiveDir) {
      const archive = await readFile(join(archiveDir, file))
      const digest = createHash('sha256').update(archive).digest('hex')
      assert.ok(sums.split('\n').includes(digest + '  ' + file), 'Mismatched archive checksum for ' + file)
      await writeFile(join(sdkDir, file), archive)
    } else {
      await run('pnpm', ['pack', '--pack-destination', sdkDir], join(root, 'packages/publication-' + sdk))
    }
    const spec = 'file:sdk/' + file
    locked.integrity =
      'sha512-' +
      createHash('sha512')
        .update(await readFile(join(sdkDir, file)))
        .digest('base64')
    pkg.dependencies[name] = spec
    lock.packages[''].dependencies[name] = spec
    locked.resolved = spec
  }
  await writeFile(join(project, 'package.json'), JSON.stringify(pkg, null, 2) + '\n')
  await writeFile(join(project, 'package-lock.json'), JSON.stringify(lock, null, 2) + '\n')
}

// Give each portable project a self-contained, checksum-pinned npm installation.
export async function stageExamples(directory, version) {
  const output = []
  const env = { ...exampleEnv(), COPYFILE_DISABLE: '1' }
  for (const kind of Object.keys(files)) {
    const name = 'publication-' + kind + '-' + version
    const project = join(directory, name)
    await mkdir(project)
    await assembleTemplate(project, kind, env, directory)
    const file = name + '.tar.gz'
    await runCommand('tar', ['-czf', file, name], directory, env)
    const bytes = await readFile(join(directory, file))
    output.push({ name, version, file, bytes: bytes.length, sha256: hash(bytes) })
  }
  return output
}

export async function prepareExample(project, kind, env, releaseDir) {
  const run = (cmd, args, cwd = project) => runCommand(cmd, args, cwd, env)
  const arg = process.argv.find((value) => value.startsWith('--archives='))
  if (releaseDir || arg) {
    const archiveDir = releaseDir || resolve(arg.slice('--archives='.length))
    const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
    const file = 'publication-' + kind + '-' + version + '.tar.gz'
    const sums = await readFile(join(archiveDir, 'SHA256SUMS'), 'utf8')
    const archive = join(archiveDir, file)
    assert.ok(
      sums.split('\n').includes(hash(await readFile(archive)) + '  ' + file),
      'Mismatched ' + kind + ' project checksum',
    )
    await run('tar', ['-xzf', archive, '--strip-components', '1'])
    // Confirm that this example carries precisely the SDK bytes that passed the package checks.
    for (const sdk of ['client', 'react', 'reader']) {
      const packageFile = 'publication-mcp-studio-' + sdk + '-' + version + '.tgz'
      const digest = hash(await readFile(join(project, 'sdk', packageFile)))
      assert.ok(sums.split('\n').includes(digest + '  ' + packageFile), 'SDK archive mismatch for ' + sdk)
    }
  } else await assembleTemplate(project, kind, env)
  await run('npm', ['ci', '--no-audit', '--no-fund'])
  return run
}
