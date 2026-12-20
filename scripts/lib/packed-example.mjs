import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { cp, readFile, writeFile } from 'node:fs/promises'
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

// Install actual archives outside the workspace. Only copy versioned example inputs.
export async function prepareExample(project, kind, parts, env) {
  const template = join(root, 'examples', kind)
  const run = (cmd, args, cwd = project) => runCommand(cmd, args, cwd, env)
  for (const part of ['.npmrc', 'package.json', 'package-lock.json', ...parts]) {
    await cp(join(template, part), join(project, part), { recursive: true })
  }
  const pkg = JSON.parse(await readFile(join(project, 'package.json'), 'utf8'))
  const lock = JSON.parse(await readFile(join(project, 'package-lock.json'), 'utf8'))
  const arg = process.argv.find((value) => value.startsWith('--archives='))
  const archiveDir = arg && resolve(arg.slice('--archives='.length))
  const sums = archiveDir && (await readFile(join(archiveDir, 'SHA256SUMS'), 'utf8'))
  for (const sdk of ['client', 'react', 'reader']) {
    const name = '@publication-mcp-studio/' + sdk
    const locked = lock.packages['node_modules/' + name]
    const file = 'publication-mcp-studio-' + sdk + '-' + locked.version + '.tgz'
    if (archiveDir) {
      const archive = await readFile(join(archiveDir, file))
      const digest = createHash('sha256').update(archive).digest('hex')
      assert.ok(sums.split('\n').includes(digest + '  ' + file), 'Mismatched archive checksum for ' + file)
      await writeFile(join(project, file), archive)
    } else {
      await run('pnpm', ['pack', '--pack-destination', project], join(root, 'packages/publication-' + sdk))
    }
    const spec = 'file:' + file
    pkg.dependencies[name] = spec
    lock.packages[''].dependencies[name] = spec
    locked.resolved = spec
  }
  await writeFile(join(project, 'package.json'), JSON.stringify(pkg))
  await writeFile(join(project, 'package-lock.json'), JSON.stringify(lock))
  await run('npm', ['ci', '--no-audit', '--no-fund'])
  return run
}
